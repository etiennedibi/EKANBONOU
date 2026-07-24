import { Injectable, Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import parsePhoneNumber from 'libphonenumber-js';
import { DatabaseService } from '../../database/database.service';
import { ErreurMetier } from '../../common/erreurs';
import type { Role, UtilisateurConnecte } from '../../common/auth';
import { chargerConfig } from '../../config';

/** Verrouillage progressif : 5 échecs → 1 min, puis 5, 15, 60 min. */
const PALIERS_VERROUILLAGE = [1, 5, 15, 60];
const SEUIL_VERROUILLAGE = 5;

interface LigneUtilisateur {
  id: string;
  telephone: string;
  nom_complet: string;
  role: Role;
  actionnaire_id: string | null;
  statut: string;
  mot_de_passe_hash: string | null;
  doit_changer_mdp: boolean;
  tentatives_echouees: number;
  verrouille_jusqu_a: Date | null;
}

export interface Jetons {
  accessToken: string;
  refreshToken: string;
  expiresIn: string;
  utilisateur: UtilisateurConnecte & { doitChangerMotDePasse: boolean };
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly config = chargerConfig();

  constructor(
    private readonly db: DatabaseService,
    private readonly jwt: JwtService,
  ) {}

  /**
   * Normalise un numéro au format E.164.
   * La validité est vérifiée par libphonenumber-js, jamais par un comptage de
   * caractères : la Côte d'Ivoire est passée à 10 chiffres nationaux en 2021.
   */
  normaliserTelephone(saisie: string, paysDefaut = 'CI'): string {
    const n = parsePhoneNumber(saisie, paysDefaut as never);
    if (!n?.isValid()) throw new ErreurMetier('TELEPHONE_INVALIDE', 422);
    return n.number;
  }

  /** Politique de mot de passe : 12 caractères minimum, 3 familles sur 4. */
  verifierPolitiqueMotDePasse(mdp: string): void {
    if (mdp.length < 12) throw new ErreurMetier('MOT_DE_PASSE_FAIBLE', 422, 'Minimum 12 caractères.');
    const familles = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^a-zA-Z0-9]/].filter((r) => r.test(mdp)).length;
    if (familles < 3) {
      throw new ErreurMetier(
        'MOT_DE_PASSE_FAIBLE',
        422,
        'Au moins trois familles parmi : minuscules, majuscules, chiffres, caractères spéciaux.',
      );
    }
  }

  async hacher(mdp: string): Promise<string> {
    return argon2.hash(mdp, { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 });
  }

  // --- Connexion -------------------------------------------------------------

  async connexion(
    telephoneSaisi: string,
    motDePasse: string,
    contexte: { ip?: string; userAgent?: string },
  ): Promise<Jetons> {
    const telephone = this.normaliserTelephone(telephoneSaisi);

    const u = await this.db.queryUn<LigneUtilisateur>(
      `select id, telephone, nom_complet, role, actionnaire_id, statut,
              mot_de_passe_hash, doit_changer_mdp, tentatives_echouees, verrouille_jusqu_a
         from utilisateurs where telephone = $1`,
      [telephone],
    );

    // Vérification du mot de passe même sans compte : le temps de réponse ne
    // doit pas révéler l'existence du numéro.
    if (!u?.mot_de_passe_hash) {
      await argon2.hash(motDePasse, { type: argon2.argon2id });
      await this.journaliserConnexion(null, telephone, false, 'compte_inexistant', contexte);
      throw new ErreurMetier('IDENTIFIANTS_INVALIDES', 401);
    }

    if (u.verrouille_jusqu_a && u.verrouille_jusqu_a > new Date()) {
      await this.journaliserConnexion(u.id, telephone, false, 'compte_verrouille', contexte);
      throw new ErreurMetier('COMPTE_VERROUILLE', 423);
    }

    if (u.statut !== 'actif') {
      await this.journaliserConnexion(u.id, telephone, false, `statut_${u.statut}`, contexte);
      throw new ErreurMetier('COMPTE_SUSPENDU', 403);
    }

    if (!(await argon2.verify(u.mot_de_passe_hash, motDePasse))) {
      await this.enregistrerEchec(u);
      await this.journaliserConnexion(u.id, telephone, false, 'mot_de_passe_incorrect', contexte);
      throw new ErreurMetier('IDENTIFIANTS_INVALIDES', 401);
    }

    await this.db.query(
      `update utilisateurs
          set tentatives_echouees = 0, verrouille_jusqu_a = null, derniere_connexion_at = now()
        where id = $1`,
      [u.id],
    );
    await this.journaliserConnexion(u.id, telephone, true, null, contexte);

    return this.emettreJetons(u, randomUUID(), contexte);
  }

  private async enregistrerEchec(u: LigneUtilisateur): Promise<void> {
    const tentatives = u.tentatives_echouees + 1;
    let verrouJusqua: Date | null = null;

    if (tentatives >= SEUIL_VERROUILLAGE) {
      const palier = Math.min(
        Math.floor(tentatives / SEUIL_VERROUILLAGE) - 1,
        PALIERS_VERROUILLAGE.length - 1,
      );
      const minutes = PALIERS_VERROUILLAGE[palier] ?? 60;
      verrouJusqua = new Date(Date.now() + minutes * 60_000);
      this.logger.warn(`Compte ${u.id} verrouillé ${minutes} min (${tentatives} échecs).`);
    }

    await this.db.query(
      'update utilisateurs set tentatives_echouees = $2, verrouille_jusqu_a = $3 where id = $1',
      [u.id, tentatives, verrouJusqua],
    );
  }

  // --- Jetons ----------------------------------------------------------------

  private async emettreJetons(
    u: LigneUtilisateur,
    familleId: string,
    contexte: { ip?: string; userAgent?: string },
  ): Promise<Jetons> {
    const accessToken = await this.jwt.signAsync({
      sub: u.id,
      tel: u.telephone,
      nom: u.nom_complet,
      role: u.role,
      act: u.actionnaire_id,
    });

    const refreshToken = randomBytes(48).toString('base64url');
    const expire = new Date(
      Date.now() + this.config.REFRESH_TOKEN_EXPIRES_IN_DAYS * 86_400_000,
    );

    await this.db.query(
      `insert into refresh_tokens (famille_id, utilisateur_id, token_hash, expire_at, adresse_ip, user_agent)
       values ($1, $2, $3, $4, $5, $6)`,
      [familleId, u.id, this.hachEmpreinte(refreshToken), expire, contexte.ip ?? null, contexte.userAgent ?? null],
    );

    return {
      accessToken,
      refreshToken,
      expiresIn: this.config.JWT_EXPIRES_IN,
      utilisateur: {
        id: u.id,
        telephone: u.telephone,
        nomComplet: u.nom_complet,
        role: u.role,
        actionnaireId: u.actionnaire_id,
        doitChangerMotDePasse: u.doit_changer_mdp,
      },
    };
  }

  /**
   * Rotation du jeton de rafraîchissement.
   * Un jeton déjà consommé qui se représente signale un vol : toute la famille
   * est révoquée, pas seulement le jeton.
   */
  async rafraichir(refreshToken: string, contexte: { ip?: string; userAgent?: string }): Promise<Jetons> {
    const empreinte = this.hachEmpreinte(refreshToken);

    const jeton = await this.db.queryUn<{
      id: string;
      famille_id: string;
      utilisateur_id: string;
      expire_at: Date;
      consomme_at: Date | null;
      revoque_at: Date | null;
    }>(
      `select id, famille_id, utilisateur_id, expire_at, consomme_at, revoque_at
         from refresh_tokens where token_hash = $1`,
      [empreinte],
    );

    if (!jeton) throw new ErreurMetier('JETON_INVALIDE', 401);

    if (jeton.consomme_at || jeton.revoque_at) {
      await this.db.query(
        `update refresh_tokens
            set revoque_at = now(), motif_revocation = 'reutilisation_detectee'
          where famille_id = $1 and revoque_at is null`,
        [jeton.famille_id],
      );
      this.logger.error(`Réutilisation de jeton détectée — famille ${jeton.famille_id} révoquée.`);
      throw new ErreurMetier('JETON_REUTILISE', 401);
    }

    if (jeton.expire_at < new Date()) throw new ErreurMetier('JETON_EXPIRE', 401);

    const u = await this.db.queryUn<LigneUtilisateur>(
      `select id, telephone, nom_complet, role, actionnaire_id, statut,
              mot_de_passe_hash, doit_changer_mdp, tentatives_echouees, verrouille_jusqu_a
         from utilisateurs where id = $1`,
      [jeton.utilisateur_id],
    );
    if (!u || u.statut !== 'actif') throw new ErreurMetier('COMPTE_SUSPENDU', 403);

    await this.db.query('update refresh_tokens set consomme_at = now() where id = $1', [jeton.id]);
    return this.emettreJetons(u, jeton.famille_id, contexte);
  }

  async deconnexion(refreshToken: string): Promise<void> {
    await this.db.query(
      `update refresh_tokens
          set revoque_at = now(), motif_revocation = 'deconnexion'
        where token_hash = $1 and revoque_at is null`,
      [this.hachEmpreinte(refreshToken)],
    );
  }

  // --- Mot de passe ----------------------------------------------------------

  async changerMotDePasse(utilisateurId: string, ancien: string, nouveau: string): Promise<void> {
    const u = await this.db.queryUn<{ mot_de_passe_hash: string | null }>(
      'select mot_de_passe_hash from utilisateurs where id = $1',
      [utilisateurId],
    );
    if (!u?.mot_de_passe_hash || !(await argon2.verify(u.mot_de_passe_hash, ancien))) {
      throw new ErreurMetier('IDENTIFIANTS_INVALIDES', 401);
    }

    this.verifierPolitiqueMotDePasse(nouveau);

    await this.db.query(
      `update utilisateurs
          set mot_de_passe_hash = $2, mot_de_passe_maj_at = now(), doit_changer_mdp = false
        where id = $1`,
      [utilisateurId, await this.hacher(nouveau)],
    );

    // Un changement de mot de passe invalide toutes les sessions ouvertes.
    await this.db.query(
      `update refresh_tokens
          set revoque_at = now(), motif_revocation = 'changement_mot_de_passe'
        where utilisateur_id = $1 and revoque_at is null`,
      [utilisateurId],
    );
  }

  // --- Utilitaires -----------------------------------------------------------

  private hachEmpreinte(valeur: string): string {
    return createHash('sha256').update(valeur).digest('hex');
  }

  private async journaliserConnexion(
    utilisateurId: string | null,
    telephone: string,
    succes: boolean,
    motif: string | null,
    contexte: { ip?: string; userAgent?: string },
  ): Promise<void> {
    await this.db.query(
      `insert into journal_connexions (utilisateur_id, telephone_saisi, succes, motif_echec, adresse_ip, user_agent)
       values ($1, $2, $3, $4, $5, $6)`,
      [utilisateurId, telephone, succes, motif, contexte.ip ?? null, contexte.userAgent ?? null],
    );
  }
}
