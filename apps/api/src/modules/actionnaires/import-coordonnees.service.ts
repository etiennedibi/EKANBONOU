import { Injectable } from '@nestjs/common';
import type { PoolClient } from 'pg';
import parsePhoneNumber from 'libphonenumber-js';
import { DatabaseService } from '../../database/database.service';
import { ErreurMetier } from '../../common/erreurs';
import type { UtilisateurConnecte } from '../../common/auth';

/**
 * Import en masse des coordonnées des actionnaires.
 *
 * Le rapprochement se fait sur le NUMÉRO (ACT-2026-…), jamais sur le nom :
 * le numéro est unique et stable, un nom ne l'est pas. Le modèle à remplir est
 * donc pré-généré avec le numéro et l'identité de chaque actionnaire ; celui
 * qui collecte n'a qu'à compléter les colonnes vides.
 *
 * Deux modes : SIMULATION (aucune écriture, on montre ce qui se passerait) et
 * import réel. Le cahier des charges impose cette étape de simulation.
 *
 * Un champ vide dans le fichier ne fait rien : il n'efface jamais une valeur
 * déjà présente. Seule une valeur renseignée met à jour.
 */

/** Colonnes du modèle, dans l'ordre. Clé technique → en-tête lisible. */
const COLONNES = [
  ['numero', 'Numéro'],
  ['nom', 'Nom'],
  ['prenoms', 'Prénoms'],
  ['telephone', 'Téléphone'],
  ['email', 'Adresse électronique'],
  ['adresse', 'Adresse postale'],
  ['ville', 'Ville'],
  ['date_naissance', 'Date de naissance (AAAA-MM-JJ)'],
  ['lieu_naissance', 'Lieu de naissance'],
  ['nationalite', 'Nationalité (code, ex. CI)'],
  ['antenne_regionale', 'Antenne régionale'],
  ['banque', 'Banque'],
  ['numero_compte', 'Numéro de compte'],
] as const;

/** Champs modifiables par l'import (le numéro et l'identité ne le sont pas). */
const CHAMPS_MODIFIABLES = [
  'telephone',
  'email',
  'adresse',
  'ville',
  'date_naissance',
  'lieu_naissance',
  'nationalite',
  'antenne_regionale',
  'banque',
  'numero_compte',
] as const;

type Champ = (typeof CHAMPS_MODIFIABLES)[number];

const COLONNE_SQL: Record<Champ, string> = {
  telephone: 'telephone',
  email: 'email',
  adresse: 'adresse',
  ville: 'ville',
  date_naissance: 'date_naissance',
  lieu_naissance: 'lieu_naissance',
  nationalite: 'nationalite',
  antenne_regionale: 'antenne_regionale',
  banque: 'banque',
  numero_compte: 'numero_compte',
};

export interface LigneRapport {
  ligne: number;
  numero: string;
  nom: string;
  statut: 'mis_a_jour' | 'inchange' | 'introuvable' | 'erreur';
  champsModifies: string[];
  erreurs: string[];
}

export interface RapportImport {
  simulation: boolean;
  lignesLues: number;
  misAJour: number;
  inchanges: number;
  introuvables: number;
  enErreur: number;
  details: LigneRapport[];
}

@Injectable()
export class ImportCoordonneesService {
  constructor(private readonly db: DatabaseService) {}

  /** Modèle CSV pré-rempli avec le numéro et l'identité de chaque actionnaire actif. */
  async modele(): Promise<string> {
    const lignes = await this.db.query<{ numero: string; nom: string; prenoms: string | null; raison_sociale: string | null }>(
      `select numero, nom, prenoms, raison_sociale from actionnaires
        where statut not in ('archive', 'sorti') order by numero`,
    );

    const echap = (v: string): string => {
      const s = v.replace(/"/g, '""');
      return /[";\n]/.test(s) ? `"${s}"` : s;
    };

    const entete = COLONNES.map(([, libelle]) => libelle).join(';');
    const corps = lignes.map((a) => {
      const cellules = COLONNES.map(([cle]) => {
        if (cle === 'numero') return a.numero;
        if (cle === 'nom') return echap(a.raison_sociale ?? a.nom);
        if (cle === 'prenoms') return echap(a.prenoms ?? '');
        return ''; // colonnes à compléter
      });
      return cellules.join(';');
    });

    // BOM UTF-8 pour Excel sous Windows.
    return '﻿' + [entete, ...corps].join('\r\n') + '\r\n';
  }

  /**
   * Analyse un fichier CSV et, hors simulation, applique les mises à jour.
   * Chaque ligne est rapprochée sur le numéro, validée, puis appliquée.
   */
  async analyser(
    contenu: Buffer,
    simulation: boolean,
    par: UtilisateurConnecte,
  ): Promise<RapportImport> {
    const table = this.parserCsv(contenu.toString('utf8'));
    if (table.length < 2) {
      throw new ErreurMetier('FICHIER_VIDE', 422, 'Le fichier ne contient aucune ligne de données.');
    }

    const enTete = table[0]!.map((h) => this.normaliserEntete(h));
    const idxNumero = enTete.indexOf('numero');
    if (idxNumero < 0) {
      throw new ErreurMetier(
        'COLONNE_NUMERO_ABSENTE',
        422,
        'La colonne « Numéro » est obligatoire pour le rapprochement.',
      );
    }

    // Correspondance en-tête du fichier → champ modifiable.
    const idxChamp = new Map<Champ, number>();
    for (const champ of CHAMPS_MODIFIABLES) {
      const i = enTete.indexOf(champ);
      if (i >= 0) idxChamp.set(champ, i);
    }

    // Détection des téléphones en doublon DANS le fichier : deux personnes ne
    // peuvent pas partager un numéro qui sert d'identifiant de connexion.
    const telVus = new Map<string, number>();

    const details: LigneRapport[] = [];

    const traiter = async (client: PoolClient) => {
      for (let i = 1; i < table.length; i++) {
        const cellules = table[i]!;
        if (cellules.every((v) => v.trim() === '')) continue;

        const numero = (cellules[idxNumero] ?? '').trim();
        const rapport: LigneRapport = {
          ligne: i + 1,
          numero,
          nom: '',
          statut: 'inchange',
          champsModifies: [],
          erreurs: [],
        };

        if (!numero) {
          rapport.statut = 'erreur';
          rapport.erreurs.push('Numéro absent.');
          details.push(rapport);
          continue;
        }

        const { rows } = await client.query(
          `select a.id, a.nom, a.prenoms, a.raison_sociale,
                  a.telephone, a.email, a.adresse, a.ville, a.date_naissance,
                  a.lieu_naissance, a.nationalite, a.antenne_regionale, a.banque, a.numero_compte
             from actionnaires a where a.numero = $1`,
          [numero],
        );
        const a = rows[0];
        if (!a) {
          rapport.statut = 'introuvable';
          rapport.erreurs.push(`Aucun actionnaire au numéro ${numero}.`);
          details.push(rapport);
          continue;
        }
        rapport.nom = (a.raison_sociale as string) ?? `${a.nom} ${a.prenoms ?? ''}`.trim();

        // Construction des mises à jour, champ par champ, avec validation.
        const affectations: string[] = [];
        const valeurs: unknown[] = [a.id];

        for (const [champ, idx] of idxChamp) {
          const brut = (cellules[idx] ?? '').trim();
          if (brut === '') continue; // vide = ne pas toucher

          let valeur: string = brut;

          if (champ === 'telephone') {
            const n = parsePhoneNumber(brut, 'CI');
            if (!n?.isValid()) {
              rapport.erreurs.push(`Téléphone invalide : « ${brut} ».`);
              continue;
            }
            valeur = n.number;
            const precedent = telVus.get(valeur);
            if (precedent) {
              rapport.erreurs.push(`Téléphone déjà utilisé à la ligne ${precedent} du fichier.`);
              continue;
            }
            telVus.set(valeur, i + 1);

            // Collision avec un AUTRE actionnaire déjà en base.
            const { rows: col } = await client.query(
              "select numero from actionnaires where telephone = $1 and id <> $2 and statut <> 'archive'",
              [valeur, a.id],
            );
            if (col[0]) {
              rapport.erreurs.push(`Téléphone déjà rattaché à ${col[0].numero}.`);
              continue;
            }
          } else if (champ === 'email') {
            if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(brut)) {
              rapport.erreurs.push(`Adresse électronique invalide : « ${brut} ».`);
              continue;
            }
            valeur = brut.toLowerCase();
          } else if (champ === 'date_naissance') {
            if (!/^\d{4}-\d{2}-\d{2}$/.test(brut)) {
              rapport.erreurs.push(`Date de naissance attendue au format AAAA-MM-JJ : « ${brut} ».`);
              continue;
            }
          } else if (champ === 'nationalite') {
            valeur = brut.toUpperCase().slice(0, 2);
          }

          // Ne consigner que les changements réels.
          const actuel = a[COLONNE_SQL[champ]];
          const actuelStr =
            actuel instanceof Date ? actuel.toISOString().slice(0, 10) : String(actuel ?? '');
          if (actuelStr === valeur) continue;

          valeurs.push(valeur);
          affectations.push(`${COLONNE_SQL[champ]} = $${valeurs.length}`);
          rapport.champsModifies.push(champ);
        }

        if (rapport.erreurs.length > 0 && rapport.champsModifies.length === 0) {
          rapport.statut = 'erreur';
        } else if (rapport.champsModifies.length === 0) {
          rapport.statut = 'inchange';
        } else {
          rapport.statut = 'mis_a_jour';
          if (!simulation) {
            valeurs.push(par.id);
            affectations.push(`updated_by = $${valeurs.length}`);
            await client.query(
              `update actionnaires set ${affectations.join(', ')} where id = $1`,
              valeurs,
            );
          }
          // Une erreur partielle (ex. téléphone rejeté mais reste appliqué) est
          // signalée sans faire échouer la ligne.
          if (rapport.erreurs.length > 0) rapport.erreurs.unshift('Champs valides appliqués ;');
        }

        details.push(rapport);
      }
    };

    // Toujours dans une transaction. En simulation, aucun UPDATE n'est émis
    // (le drapeau est vérifié plus haut) : le commit est alors sans effet.
    await this.db.transaction(async (client) => {
      await traiter(client);
      if (!simulation) {
        const misAJour = details.filter((d) => d.statut === 'mis_a_jour').length;
        await client.query(
          `insert into journal_audit (utilisateur_id, role_utilisateur, action, entite, donnees_apres)
           values ($1, $2, 'actionnaire.import_coordonnees', 'actionnaires', $3::jsonb)`,
          [par.id, par.role, JSON.stringify({ lignes: table.length - 1, misAJour })],
        );
      }
    });

    return {
      simulation,
      lignesLues: details.length,
      misAJour: details.filter((d) => d.statut === 'mis_a_jour').length,
      inchanges: details.filter((d) => d.statut === 'inchange').length,
      introuvables: details.filter((d) => d.statut === 'introuvable').length,
      enErreur: details.filter((d) => d.statut === 'erreur').length,
      details,
    };
  }

  // --- Analyse de complétude -------------------------------------------------

  async completude() {
    // Les compteurs se calculent d'abord sur actionnaires seul (colonnes non
    // ambiguës), puis le nombre de comptes se joint à part : « telephone »
    // existe dans actionnaires ET utilisateurs, un join direct l'ambiguïse.
    const global = await this.db.queryUn(`
      select
        (select count(*) from actionnaires where statut not in ('archive','sorti'))::int as total,
        (select count(*) from actionnaires where statut not in ('archive','sorti')
           and telephone is not null)::int                                               as telephone,
        (select count(*) from actionnaires where statut not in ('archive','sorti')
           and email is not null and email <> '')::int                                   as email,
        (select count(*) from actionnaires where statut not in ('archive','sorti')
           and adresse is not null and adresse <> '')::int                               as adresse,
        (select count(*) from actionnaires where statut not in ('archive','sorti')
           and accord_courriel)::int                                                     as accord_courriel,
        (select count(*) from actionnaires where statut not in ('archive','sorti')
           and banque is not null and banque <> ''
           and numero_compte is not null and numero_compte <> '')::int                   as coordonnees_bancaires,
        (select count(*) from actionnaires where statut not in ('archive','sorti')
           and date_naissance is not null)::int                                          as date_naissance,
        (select count(*) from actionnaires where statut not in ('archive','sorti')
           and telephone is null and (email is null or email = '')
           and (adresse is null or adresse = ''))::int                                   as sans_contact,
        (select count(distinct u.actionnaire_id) from utilisateurs u
           join actionnaires a on a.id = u.actionnaire_id
          where a.statut not in ('archive','sorti'))::int                                as avec_compte
    `);

    const parAntenne = await this.db.query(`
      select coalesce(nullif(antenne_regionale, ''), '(non renseignée)') as antenne,
             count(*)::int as total,
             count(*) filter (where telephone is not null)::int as avec_telephone
        from actionnaires
       where statut not in ('archive', 'sorti')
       group by 1 order by 2 desc
    `);

    return { global, parAntenne };
  }

  // --- Interne ---------------------------------------------------------------

  private normaliserEntete(h: string): string {
    const sansAccent = h
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .trim();
    if (sansAccent.startsWith('numero')) return 'numero';
    if (sansAccent.startsWith('nom')) return 'nom';
    if (sansAccent.startsWith('prenom')) return 'prenoms';
    if (sansAccent.startsWith('telephone') || sansAccent.startsWith('tel')) return 'telephone';
    if (sansAccent.includes('electronique') || sansAccent.startsWith('email') || sansAccent.startsWith('e-mail') || sansAccent.startsWith('courriel')) return 'email';
    if (sansAccent.startsWith('adresse post') || sansAccent === 'adresse') return 'adresse';
    if (sansAccent.startsWith('ville')) return 'ville';
    if (sansAccent.includes('date de naissance') || sansAccent.startsWith('date_naissance')) return 'date_naissance';
    if (sansAccent.includes('lieu')) return 'lieu_naissance';
    if (sansAccent.startsWith('nationalite')) return 'nationalite';
    if (sansAccent.includes('antenne')) return 'antenne_regionale';
    if (sansAccent.startsWith('banque')) return 'banque';
    if (sansAccent.includes('compte')) return 'numero_compte';
    return sansAccent;
  }

  /** Analyse un CSV. Gère les guillemets et détecte le séparateur (; ou ,). */
  private parserCsv(texte: string): string[][] {
    if (texte.charCodeAt(0) === 0xfeff) texte = texte.slice(1);

    const premiereLigne = texte.slice(
      0,
      texte.indexOf('\n') >= 0 ? texte.indexOf('\n') : texte.length,
    );
    const delim = premiereLigne.split(';').length >= premiereLigne.split(',').length ? ';' : ',';

    const table: string[][] = [];
    let champ = '';
    let ligne: string[] = [];
    let entreGuillemets = false;

    for (let i = 0; i < texte.length; i++) {
      const ch = texte[i];
      if (entreGuillemets) {
        if (ch === '"') {
          if (texte[i + 1] === '"') {
            champ += '"';
            i++;
          } else {
            entreGuillemets = false;
          }
        } else {
          champ += ch;
        }
      } else if (ch === '"') {
        entreGuillemets = true;
      } else if (ch === delim) {
        ligne.push(champ);
        champ = '';
      } else if (ch === '\n') {
        ligne.push(champ);
        table.push(ligne);
        ligne = [];
        champ = '';
      } else if (ch !== '\r') {
        champ += ch;
      }
    }
    if (champ !== '' || ligne.length > 0) {
      ligne.push(champ);
      table.push(ligne);
    }
    return table;
  }
}
