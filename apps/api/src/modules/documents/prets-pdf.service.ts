import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { DatabaseService } from '../../database/database.service';
import { ErreurMetier } from '../../common/erreurs';
import type { UtilisateurConnecte } from '../../common/auth';
import {
  assurerPlace,
  cellule,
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
  NOIR,
  VERT,
  type Societe,
} from './pdf';

const MODE_LIBELLE: Record<string, string> = {
  especes: 'Espèces', mobile_money: 'Mobile money', virement: 'Virement', cheque: 'Chèque', autre: 'Autre',
};

interface PretContrat {
  id: string;
  numero: string;
  actionnaire_id: string;
  matricule: string;
  nom: string | null;
  prenoms: string | null;
  raison_sociale: string | null;
  adresse: string | null;
  ville: string | null;
  statut: string;
  montant_accorde_fcfa: string;
  duree_mois: number;
  taux_interet: string;
  taux_penalite: string;
  interet_total_fcfa: string;
  montant_total_du_fcfa: string;
  date_decaissement: string | null;
  date_premiere_echeance: string | null;
}

interface RecuRb {
  id: string;
  numero_recu: string;
  montant_fcfa: string;
  date_remboursement: string;
  mode: string;
  statut: string;
  annule_motif: string | null;
  pret_numero: string;
  actionnaire_id: string;
  matricule: string;
  nom: string | null;
  prenoms: string | null;
  raison_sociale: string | null;
  total_rembourse_fcfa: string;
  solde_fcfa: string;
}

@Injectable()
export class PretsPdfService {
  constructor(private readonly db: DatabaseService) {}

  private async societe(): Promise<Societe> {
    const s = await this.db.queryUn<Societe>(
      `select denomination, forme_juridique, siege_social, ville, rccm,
              capital_fcfa, nombre_actions, valeur_nominale_fcfa from societe limit 1`,
    );
    if (!s) throw new ErreurMetier('ERREUR_INTERNE', 500);
    return s;
  }

  private nomAffiche(x: { nom: string | null; prenoms: string | null; raison_sociale: string | null }): string {
    return x.raison_sociale ?? [x.nom, x.prenoms].filter(Boolean).join(' ');
  }

  private pct(taux: string): string {
    return `${Number(taux).toFixed(2).replace('.', ',')} %`;
  }

  // ------------------------------------------------------------- Contrat
  async contrat(pretId: string, par: UtilisateurConnecte): Promise<Buffer> {
    const p = await this.db.queryUn<PretContrat>(
      `select p.id, p.numero, p.actionnaire_id, p.statut, p.montant_accorde_fcfa, p.duree_mois,
              p.taux_interet, p.taux_penalite, p.interet_total_fcfa, p.montant_total_du_fcfa,
              to_char(p.date_decaissement, 'YYYY-MM-DD') as date_decaissement,
              to_char(p.date_premiere_echeance, 'YYYY-MM-DD') as date_premiere_echeance,
              a.matricule, a.nom, a.prenoms, a.raison_sociale, a.adresse, a.ville
         from prets p join actionnaires a on a.id = p.actionnaire_id
        where p.id = $1`,
      [pretId],
    );
    if (!p) throw new ErreurMetier('PRET_INTROUVABLE', 404);
    if (p.statut !== 'decaisse') throw new ErreurMetier('PRET_ETAT_INVALIDE', 409);
    if (par.role === 'actionnaire' && par.actionnaireId !== p.actionnaire_id) {
      throw new ErreurMetier('ACCES_REFUSE', 403);
    }

    const echeances = await this.db.query<{
      numero_echeance: number;
      date_echeance: string;
      principal_fcfa: string;
      interet_fcfa: string;
      montant_fcfa: string;
    }>(
      `select numero_echeance, to_char(date_echeance,'DD/MM/YYYY') as date_echeance,
              principal_fcfa, interet_fcfa, montant_fcfa
         from echeances_pret where pret_id = $1 order by numero_echeance`,
      [pretId],
    );

    const s = await this.societe();
    const c = await nouveauDocument(`Contrat de pret - ${p.numero}`, s.denomination);
    await entete(c, s, 'Contrat de prêt');
    espace(c, 4);
    texte(c, p.numero, { taille: 12, police: 'grasse', alignement: 'centre', couleur: VERT, interligne: 22 });
    espace(c, 6);

    paragraphe(
      c,
      `Entre l'association ${s.denomination}, ci-apres « le Preteur », d'une part, et ` +
        `${this.nomAffiche(p)}, membre immatricule ${p.matricule}` +
        `${p.ville ? `, demeurant a ${[p.adresse, p.ville].filter(Boolean).join(', ')}` : ''}, ` +
        `ci-apres « l'Emprunteur », d'autre part, il a ete convenu ce qui suit :`,
    );
    espace(c, 8);

    texte(c, 'Article 1 — Montant du prêt', { taille: 10.5, police: 'grasse', interligne: 18 });
    paragraphe(
      c,
      `Le Preteur consent a l'Emprunteur un pret d'un montant de ${fcfa(p.montant_accorde_fcfa)} ` +
        `(${enLettres(Number(p.montant_accorde_fcfa))} francs CFA), decaisse le ${p.date_decaissement}.`,
    );
    espace(c, 6);

    texte(c, 'Article 2 — Intérêt', { taille: 10.5, police: 'grasse', interligne: 18 });
    paragraphe(
      c,
      Number(p.interet_total_fcfa) > 0
        ? `Le pret porte interet au taux forfaitaire de ${this.pct(String(Number(p.taux_interet) * 100))} du ` +
            `capital, soit un interet total de ${fcfa(p.interet_total_fcfa)}. Le montant total du s'eleve ` +
            `ainsi a ${fcfa(p.montant_total_du_fcfa)}.`
        : `Le pret est consenti sans interet. Le montant total du s'eleve a ${fcfa(p.montant_total_du_fcfa)}.`,
    );
    espace(c, 6);

    texte(c, 'Article 3 — Remboursement', { taille: 10.5, police: 'grasse', interligne: 18 });
    paragraphe(
      c,
      `L'Emprunteur s'engage a rembourser en ${nombreFr(p.duree_mois)} mensualites, selon l'echeancier ` +
        `ci-dessous, la premiere echeance etant fixee au ${p.date_premiere_echeance}.`,
    );
    espace(c, 6);

    texte(c, 'Article 4 — Retard', { taille: 10.5, police: 'grasse', interligne: 18 });
    paragraphe(
      c,
      Number(p.taux_penalite) > 0
        ? `Toute echeance echue et impayee porte une penalite de ${this.pct(String(Number(p.taux_penalite) * 100))} ` +
            `de son montant, par mois de retard.`
        : `Aucune penalite de retard n'est appliquee ; les retards sont neanmoins suivis.`,
    );
    espace(c, 10);

    // Échéancier
    texte(c, 'Échéancier de remboursement', { taille: 11, police: 'grasse', interligne: 18 });
    espace(c, 2);
    const colonnes: [string, number][] = [
      ['N°', 56], ['Échéance', 120], ['Principal', 250], ['Intérêt', 350], ['Montant', 450],
    ];
    const enTete = (): void => {
      const y = c.y;
      for (const [l, x] of colonnes) cellule(c, l, x, y, { police: 'grasse', taille: 8.5 });
      c.y -= 13;
      filet(c);
    };
    enTete();
    for (const e of echeances) {
      assurerPlace(c, 20);
      if (c.y < 90) {
        enTete();
      }
      const y = c.y;
      cellule(c, String(e.numero_echeance), 56, y);
      cellule(c, e.date_echeance, 120, y);
      cellule(c, nombreFr(e.principal_fcfa), 250, y);
      cellule(c, nombreFr(e.interet_fcfa), 350, y);
      cellule(c, nombreFr(e.montant_fcfa), 450, y, { police: 'grasse' });
      c.y -= 13;
    }
    espace(c, 4);
    filet(c);
    champ(c, 'Total à rembourser', fcfa(p.montant_total_du_fcfa));

    espace(c, 20);
    texte(c, `Fait a ${s.ville}, le ${dateLongue()}`, { alignement: 'droite', taille: 10 });
    espace(c, 34);
    const yS = c.y;
    texte(c, "L'Emprunteur", { taille: 9.5, police: 'grasse', x: 56 });
    c.page.drawText('Le President', { x: 400, y: yS, size: 9.5, font: c.grasse, color: NOIR });
    c.y = yS - 14;

    pied(c, `Contrat ${p.numero}`);

    const octets = Buffer.from(await c.doc.save());
    await this.journaliser(par, 'document.contrat_pret', p.id, {
      pret: p.numero, membre: p.matricule, montant: Number(p.montant_accorde_fcfa),
      empreinte: createHash('sha256').update(octets).digest('hex').slice(0, 16),
    });
    return octets;
  }

  // -------------------------------------------------- Reçu de remboursement
  async recuRemboursement(remboursementId: string, par: UtilisateurConnecte): Promise<Buffer> {
    const r = await this.db.queryUn<RecuRb>(
      `select r.id, r.numero_recu, r.montant_fcfa,
              to_char(r.date_remboursement,'YYYY-MM-DD') as date_remboursement, r.mode, r.statut, r.annule_motif,
              p.numero as pret_numero, p.actionnaire_id,
              a.matricule, a.nom, a.prenoms, a.raison_sociale,
              v.total_rembourse_fcfa, v.solde_fcfa
         from remboursements_pret r
         join prets p on p.id = r.pret_id
         join actionnaires a on a.id = p.actionnaire_id
         left join v_pret_situation v on v.pret_id = p.id
        where r.id = $1`,
      [remboursementId],
    );
    if (!r) throw new ErreurMetier('REMBOURSEMENT_INTROUVABLE', 404);
    if (par.role === 'actionnaire' && par.actionnaireId !== r.actionnaire_id) {
      throw new ErreurMetier('ACCES_REFUSE', 403);
    }

    const s = await this.societe();
    const c = await nouveauDocument(`Recu de remboursement - ${r.numero_recu}`, s.denomination);
    await entete(c, s, 'Reçu de remboursement de prêt');
    espace(c, 6);
    texte(c, r.numero_recu, { taille: 13, police: 'grasse', alignement: 'centre', couleur: VERT, interligne: 24 });
    if (r.statut === 'annule') {
      texte(c, 'REÇU ANNULÉ', { taille: 12, police: 'grasse', alignement: 'centre', interligne: 20 });
      if (r.annule_motif) texte(c, `Motif : ${r.annule_motif}`, { taille: 9.5, alignement: 'centre', interligne: 16 });
    }
    espace(c, 8);

    paragraphe(
      c,
      `L'association ${s.denomination} reconnait avoir recu de ${this.nomAffiche(r)} (membre ${r.matricule}) ` +
        `le remboursement suivant, au titre du pret ${r.pret_numero} :`,
    );
    espace(c, 8);
    filet(c);
    champ(c, 'Montant recu', fcfa(r.montant_fcfa));
    champ(c, 'Soit en toutes lettres', `${enLettres(Number(r.montant_fcfa))} francs CFA`);
    champ(c, 'Mode de reglement', MODE_LIBELLE[r.mode] ?? r.mode);
    champ(c, 'Date', r.date_remboursement);
    champ(c, 'Prêt concerné', r.pret_numero);
    filet(c);
    espace(c, 8);
    texte(c, 'Situation du prêt après ce remboursement', { taille: 11, police: 'grasse', interligne: 18 });
    champ(c, 'Total rembourse', fcfa(r.total_rembourse_fcfa));
    champ(c, 'Solde restant du', fcfa(r.solde_fcfa));

    espace(c, 24);
    texte(c, `Fait a ${s.ville}, le ${dateLongue()}`, { alignement: 'droite', taille: 10 });
    espace(c, 40);
    texte(c, 'Le Tresorier', { alignement: 'droite', taille: 9.5, police: 'grasse' });
    pied(c, `Recu ${r.numero_recu}`);

    const octets = Buffer.from(await c.doc.save());
    await this.journaliser(par, 'document.recu_remboursement', r.id, {
      recu: r.numero_recu, pret: r.pret_numero, montant: Number(r.montant_fcfa),
      empreinte: createHash('sha256').update(octets).digest('hex').slice(0, 16),
    });
    return octets;
  }

  private async journaliser(
    par: UtilisateurConnecte, action: string, entiteId: string, donnees: Record<string, unknown>,
  ): Promise<void> {
    await this.db.query(
      `insert into journal_audit (utilisateur_id, role_utilisateur, action, entite, entite_id, donnees_apres)
       values ($1, $2, $3, 'documents', $4, $5::jsonb)`,
      [par.id, par.role, action, entiteId, JSON.stringify(donnees)],
    );
  }
}
