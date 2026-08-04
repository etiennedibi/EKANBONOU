import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { DatabaseService } from '../../database/database.service';
import { ErreurMetier } from '../../common/erreurs';
import type { UtilisateurConnecte } from '../../common/auth';
import {
  champ,
  dateLongue,
  enLettres,
  entete,
  espace,
  fcfa,
  filet,
  nombreFr,
  nouveauDocument,
  paragraphe,
  pied,
  texte,
  VERT,
  type Societe,
} from './pdf';

const MODE_LIBELLE: Record<string, string> = {
  especes: 'Espèces',
  mobile_money: 'Mobile money',
  virement: 'Virement',
  cheque: 'Chèque',
  autre: 'Autre',
};

interface LigneRecu {
  id: string;
  numero_recu: string;
  montant_fcfa: string;
  date_paiement: string;
  mode: string;
  statut: 'actif' | 'annule';
  observation: string | null;
  annule_motif: string | null;
  actionnaire_id: string;
  matricule: string;
  nom: string | null;
  prenoms: string | null;
  raison_sociale: string | null;
  categorie: string | null;
  saisi_par: string | null;
  // Situation du membre à ce jour.
  total_du_fcfa: string;
  total_paye_fcfa: string;
  solde_fcfa: string;
}

/**
 * Reçu de paiement de cotisation.
 *
 * Comme les autres pièces, il est composé directement avec pdf-lib et servi par
 * une route authentifiée qui laisse une trace au journal d'audit — jamais par
 * une URL publique ou signée.
 */
@Injectable()
export class RecuService {
  constructor(private readonly db: DatabaseService) {}

  private async societe(): Promise<Societe> {
    const s = await this.db.queryUn<Societe>(
      `select denomination, forme_juridique, siege_social, ville, rccm,
              capital_fcfa, nombre_actions, valeur_nominale_fcfa
         from societe limit 1`,
    );
    if (!s) throw new ErreurMetier('ERREUR_INTERNE', 500);
    return s;
  }

  private nomAffiche(l: LigneRecu): string {
    return l.raison_sociale ?? [l.nom, l.prenoms].filter(Boolean).join(' ');
  }

  /**
   * Reçu d'un paiement. Un membre ne peut obtenir que ses propres reçus ;
   * les profils internes ceux de n'importe quel membre.
   */
  async recu(paiementId: string, par: UtilisateurConnecte): Promise<Buffer> {
    const l = await this.db.queryUn<LigneRecu>(
      `select p.id, p.numero_recu, p.montant_fcfa,
              to_char(p.date_paiement, 'YYYY-MM-DD') as date_paiement, p.mode, p.statut,
              p.observation, p.annule_motif, p.actionnaire_id,
              a.matricule, a.nom, a.prenoms, a.raison_sociale,
              cat.nom as categorie,
              u.nom_complet as saisi_par,
              s.total_du_fcfa, s.total_paye_fcfa, s.solde_fcfa
         from paiements_cotisation p
         join actionnaires a on a.id = p.actionnaire_id
         left join categories_membre cat on cat.id = a.categorie_membre_id
         left join utilisateurs u on u.id = p.saisi_par
         left join v_situation_cotisation s on s.actionnaire_id = p.actionnaire_id
        where p.id = $1`,
      [paiementId],
    );
    if (!l) throw new ErreurMetier('PAIEMENT_INTROUVABLE', 404);

    if (par.role === 'actionnaire' && par.actionnaireId !== l.actionnaire_id) {
      throw new ErreurMetier('ACCES_REFUSE', 403);
    }

    const s = await this.societe();
    const dateFr = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeZone: 'Africa/Abidjan' })
      .format(new Date(`${l.date_paiement}T12:00:00Z`))
      .replace(/[  ]/g, ' ');
    const solde = Number(l.solde_fcfa);

    const c = await nouveauDocument(`Recu de cotisation - ${l.numero_recu}`, s.denomination);
    await entete(c, s, 'Reçu de cotisation');
    espace(c, 6);

    texte(c, l.numero_recu, { taille: 13, police: 'grasse', alignement: 'centre', couleur: VERT, interligne: 24 });

    if (l.statut === 'annule') {
      espace(c, 2);
      texte(c, 'REÇU ANNULÉ', { taille: 12, police: 'grasse', alignement: 'centre', interligne: 22 });
      if (l.annule_motif) {
        texte(c, `Motif : ${l.annule_motif}`, { taille: 9.5, alignement: 'centre', interligne: 18 });
      }
    }
    espace(c, 8);

    paragraphe(
      c,
      `L'association ${s.denomination} reconnait avoir recu de son membre designe ci-dessous ` +
        'le paiement de cotisation suivant :',
    );
    espace(c, 8);
    filet(c);

    champ(c, 'Membre', this.nomAffiche(l));
    champ(c, 'Numero de membre', l.matricule);
    if (l.categorie) champ(c, 'Categorie', l.categorie);
    champ(c, 'Montant recu', fcfa(l.montant_fcfa));
    champ(c, 'Soit en toutes lettres', `${enLettres(Number(l.montant_fcfa))} francs CFA`);
    champ(c, 'Mode de reglement', MODE_LIBELLE[l.mode] ?? l.mode);
    champ(c, 'Date du paiement', dateFr);
    if (l.observation) champ(c, 'Observation', l.observation);

    filet(c);
    espace(c, 10);

    texte(c, 'Situation de cotisation a ce jour', { taille: 11, police: 'grasse', interligne: 20 });
    champ(c, 'Total du depuis l\'adhesion', fcfa(l.total_du_fcfa));
    champ(c, 'Total verse', fcfa(l.total_paye_fcfa));
    champ(
      c,
      solde < 0 ? 'Reste a payer (arriere)' : solde > 0 ? 'Avance' : 'Solde',
      solde === 0 ? 'A jour' : fcfa(Math.abs(solde)),
    );

    espace(c, 24);
    texte(c, `Fait a ${s.ville}, le ${dateLongue()}`, { alignement: 'droite', taille: 10 });
    espace(c, 40);
    texte(c, 'Le Tresorier', { alignement: 'droite', taille: 9.5, police: 'grasse' });

    pied(c, `Recu ${l.numero_recu}`);

    const octets = Buffer.from(await c.doc.save());
    await this.db.query(
      `insert into journal_audit
         (utilisateur_id, role_utilisateur, action, entite, entite_id, donnees_apres)
       values ($1, $2, 'document.recu_cotisation', 'documents', $3, $4::jsonb)`,
      [
        par.id,
        par.role,
        l.id,
        JSON.stringify({
          recu: l.numero_recu,
          membre: l.matricule,
          montant: Number(l.montant_fcfa),
          empreinte: createHash('sha256').update(octets).digest('hex').slice(0, 16),
        }),
      ],
    );
    return octets;
  }
}
