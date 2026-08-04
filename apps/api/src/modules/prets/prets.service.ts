import { Injectable } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { DatabaseService } from '../../database/database.service';
import { ErreurMetier } from '../../common/erreurs';
import type { UtilisateurConnecte } from '../../common/auth';

export type ModePaiement = 'especes' | 'mobile_money' | 'virement' | 'cheque' | 'autre';

/**
 * Prêts aux membres et leur remboursement.
 *
 * Cycle : demande → approuve → decaisse. Le décaissement génère un échéancier
 * immuable (intérêt simple) et une sortie de caisse. Les remboursements sont
 * append-only et créent une recette de caisse. Le taux et la pénalité sont
 * figés sur le prêt à l'accord.
 */
@Injectable()
export class PretsService {
  constructor(private readonly db: DatabaseService) {}

  // --- Paramètres ------------------------------------------------------------

  async parametres() {
    const p = await this.db.queryUn(
      `select plafond_pret_fcfa, duree_max_pret_mois, taux_interet_pret,
              taux_penalite_retard, conditions_pret, updated_at
         from parametres_financiers where id = true`,
    );
    return p;
  }

  async definirParametres(
    s: {
      plafondPretFcfa: number;
      dureeMaxPretMois: number;
      tauxInteretPret: number;
      tauxPenaliteRetard: number;
      conditionsPret?: string | null;
    },
    par: UtilisateurConnecte,
  ) {
    const rows = await this.db.query(
      `update parametres_financiers
          set plafond_pret_fcfa = $1, duree_max_pret_mois = $2, taux_interet_pret = $3,
              taux_penalite_retard = $4, conditions_pret = $5, updated_at = now(), updated_by = $6
        where id = true
      returning plafond_pret_fcfa, duree_max_pret_mois, taux_interet_pret, taux_penalite_retard, conditions_pret`,
      [
        s.plafondPretFcfa,
        s.dureeMaxPretMois,
        s.tauxInteretPret,
        s.tauxPenaliteRetard,
        s.conditionsPret ?? null,
        par.id,
      ],
    );
    await this.journaliser(this.db, par, 'pret.parametres', null, { ...s });
    return rows[0];
  }

  // --- Demande / décision ----------------------------------------------------

  async demander(
    s: { actionnaireId: string; montantDemandeFcfa: number; objet?: string | null },
    par: UtilisateurConnecte,
  ) {
    if (!Number.isInteger(s.montantDemandeFcfa) || s.montantDemandeFcfa <= 0) {
      throw new ErreurMetier('MONTANT_INVALIDE', 422);
    }
    const membre = await this.db.queryUn<{ numero: string }>(
      `select numero from actionnaires where id = $1 and statut not in ('archive','sorti')`,
      [s.actionnaireId],
    );
    if (!membre) throw new ErreurMetier('ACTIONNAIRE_INTROUVABLE', 404);

    const rows = await this.db.query<{ id: string; numero: string }>(
      `insert into prets (actionnaire_id, montant_demande_fcfa, objet, saisi_par)
       values ($1, $2, $3, $4) returning id, numero`,
      [s.actionnaireId, s.montantDemandeFcfa, s.objet ?? null, par.id],
    );
    await this.journaliser(this.db, par, 'pret.demande', rows[0]!.id, {
      numero: rows[0]!.numero,
      membre: membre.numero,
      montant: s.montantDemandeFcfa,
    });
    return rows[0];
  }

  /** Approbation : fixe montant, durée, taux (figés) et calcule le dû. */
  async approuver(
    pretId: string,
    s: {
      montantAccordeFcfa: number;
      dureeMois: number;
      tauxInteret?: number | null;
      tauxPenalite?: number | null;
    },
    par: UtilisateurConnecte,
  ) {
    const pret = await this.chargerPret(pretId);
    if (pret.statut !== 'demande') throw new ErreurMetier('PRET_ETAT_INVALIDE', 409);
    if (!Number.isInteger(s.montantAccordeFcfa) || s.montantAccordeFcfa <= 0) {
      throw new ErreurMetier('MONTANT_INVALIDE', 422);
    }

    const p = (await this.parametres()) as {
      plafond_pret_fcfa: string;
      duree_max_pret_mois: number;
      taux_interet_pret: string;
      taux_penalite_retard: string;
    };
    const plafond = Number(p.plafond_pret_fcfa);
    if (plafond > 0 && s.montantAccordeFcfa > plafond) throw new ErreurMetier('PLAFOND_DEPASSE', 422);
    if (s.dureeMois < 1 || s.dureeMois > p.duree_max_pret_mois) throw new ErreurMetier('DUREE_INVALIDE', 422);

    const taux = s.tauxInteret ?? Number(p.taux_interet_pret);
    const penalite = s.tauxPenalite ?? Number(p.taux_penalite_retard);

    const rows = await this.db.query<{ numero: string; montant_total_du_fcfa: string }>(
      `update prets
          set statut = 'approuve', montant_accorde_fcfa = $2, duree_mois = $3,
              taux_interet = $4, taux_penalite = $5,
              interet_total_fcfa = round($2::bigint * $4::numeric)::bigint,
              montant_total_du_fcfa = $2::bigint + round($2::bigint * $4::numeric)::bigint,
              date_decision = current_date, decide_par = $6
        where id = $1
      returning numero, montant_total_du_fcfa`,
      [pretId, s.montantAccordeFcfa, s.dureeMois, taux, penalite, par.id],
    );
    await this.journaliser(this.db, par, 'pret.approbation', pretId, {
      numero: rows[0]!.numero,
      montant: s.montantAccordeFcfa,
      duree: s.dureeMois,
      taux,
      penalite,
    });
    return rows[0];
  }

  async rejeter(pretId: string, motif: string, par: UtilisateurConnecte) {
    const pret = await this.chargerPret(pretId);
    if (pret.statut !== 'demande') throw new ErreurMetier('PRET_ETAT_INVALIDE', 409);
    const rows = await this.db.query<{ numero: string }>(
      `update prets set statut = 'rejete', motif_rejet = $2, date_decision = current_date, decide_par = $3
        where id = $1 returning numero`,
      [pretId, motif, par.id],
    );
    await this.journaliser(this.db, par, 'pret.rejet', pretId, { numero: rows[0]!.numero, motif });
    return rows[0];
  }

  /**
   * Décaissement : génère l'échéancier immuable et la sortie de caisse.
   * La première échéance tombe un mois après le décaissement.
   */
  async decaisser(pretId: string, dateDecaissement: string, par: UtilisateurConnecte) {
    return this.db.transaction(async (client) => {
      const { rows: prets } = await client.query<{
        id: string;
        numero: string;
        statut: string;
        actionnaire_id: string;
        montant_accorde_fcfa: string;
        duree_mois: number;
        taux_interet: string;
        matricule: string;
      }>(
        `select p.id, p.numero, p.statut, p.actionnaire_id, p.montant_accorde_fcfa,
                p.duree_mois, p.taux_interet, a.matricule
           from prets p join actionnaires a on a.id = p.actionnaire_id
          where p.id = $1 for update`,
        [pretId],
      );
      const pret = prets[0];
      if (!pret) throw new ErreurMetier('PRET_INTROUVABLE', 404);
      if (pret.statut !== 'approuve') throw new ErreurMetier('PRET_ETAT_INVALIDE', 409);

      // Sortie de caisse pour le montant décaissé.
      const { rows: op } = await client.query<{ id: string; numero: string }>(
        `insert into operations_caisse (sens, categorie, montant_fcfa, date_operation, libelle, saisi_par)
         values ('sortie', 'pret', $1, $2, $3, $4) returning id, numero`,
        [
          Number(pret.montant_accorde_fcfa),
          dateDecaissement,
          `Décaissement prêt ${pret.numero} — ${pret.matricule}`,
          par.id,
        ],
      );

      await client.query(
        `update prets
            set statut = 'decaisse', date_decaissement = $2::date,
                date_premiere_echeance = ($2::date + interval '1 month')::date,
                decaisse_par = $3, operation_caisse_id = $4
          where id = $1`,
        [pretId, dateDecaissement, par.id, op[0]!.id],
      );

      await client.query(
        `insert into echeances_pret (pret_id, numero_echeance, date_echeance, principal_fcfa, interet_fcfa, montant_fcfa)
         select $1, numero_echeance, date_echeance, principal_fcfa, interet_fcfa, montant_fcfa
           from app.calculer_echeancier($2::bigint, $3::numeric, $4::int, ($5::date + interval '1 month')::date)`,
        [pretId, Number(pret.montant_accorde_fcfa), pret.taux_interet, pret.duree_mois, dateDecaissement],
      );

      await this.journaliser(client, par, 'pret.decaissement', pretId, {
        numero: pret.numero,
        montant: Number(pret.montant_accorde_fcfa),
        caisse: op[0]!.numero,
      });

      return { numero: pret.numero, operationCaisse: op[0]!.numero };
    });
  }

  // --- Remboursements --------------------------------------------------------

  async rembourser(
    s: { pretId: string; montantFcfa: number; dateRemboursement: string; mode: ModePaiement; observation?: string | null },
    par: UtilisateurConnecte,
  ) {
    if (!Number.isInteger(s.montantFcfa) || s.montantFcfa <= 0) {
      throw new ErreurMetier('MONTANT_INVALIDE', 422);
    }
    return this.db.transaction(async (client) => {
      const { rows: prets } = await client.query<{ numero: string; statut: string; matricule: string }>(
        `select p.numero, p.statut, a.matricule
           from prets p join actionnaires a on a.id = p.actionnaire_id
          where p.id = $1 for update`,
        [s.pretId],
      );
      const pret = prets[0];
      if (!pret) throw new ErreurMetier('PRET_INTROUVABLE', 404);
      if (pret.statut !== 'decaisse') throw new ErreurMetier('PRET_ETAT_INVALIDE', 409);

      const { rows: rem } = await client.query<{ id: string; numero_recu: string }>(
        `insert into remboursements_pret (pret_id, montant_fcfa, date_remboursement, mode, observation, saisi_par)
         values ($1, $2, $3, $4, $5, $6) returning id, numero_recu`,
        [s.pretId, s.montantFcfa, s.dateRemboursement, s.mode, s.observation ?? null, par.id],
      );
      const remboursement = rem[0]!;

      const { rows: op } = await client.query<{ id: string; numero: string }>(
        `insert into operations_caisse (sens, categorie, montant_fcfa, date_operation, libelle, saisi_par)
         values ('entree', 'remboursement_pret', $1, $2, $3, $4) returning id, numero`,
        [
          s.montantFcfa,
          s.dateRemboursement,
          `Remboursement prêt ${pret.numero} — reçu ${remboursement.numero_recu}`,
          par.id,
        ],
      );
      await client.query('update remboursements_pret set operation_caisse_id = $2 where id = $1', [
        remboursement.id,
        op[0]!.id,
      ]);

      await this.journaliser(client, par, 'pret.remboursement', remboursement.id, {
        recu: remboursement.numero_recu,
        pret: pret.numero,
        montant: s.montantFcfa,
        caisse: op[0]!.numero,
      });

      return { numeroRecu: remboursement.numero_recu, id: remboursement.id };
    });
  }

  async annulerRemboursement(id: string, motif: string, par: UtilisateurConnecte) {
    return this.db.transaction(async (client) => {
      const { rows } = await client.query<{
        statut: string;
        montant_fcfa: string;
        numero_recu: string;
      }>('select statut, montant_fcfa, numero_recu from remboursements_pret where id = $1 for update', [id]);
      const r = rows[0];
      if (!r) throw new ErreurMetier('REMBOURSEMENT_INTROUVABLE', 404);
      if (r.statut === 'annule') throw new ErreurMetier('REMBOURSEMENT_DEJA_ANNULE', 409);

      await client.query(
        `update remboursements_pret set statut = 'annule', annule_motif = $2, annule_at = now(), annule_par = $3
          where id = $1`,
        [id, motif, par.id],
      );
      await client.query(
        `insert into operations_caisse (sens, categorie, montant_fcfa, date_operation, libelle, saisi_par)
         values ('sortie', 'remboursement_pret', $1, current_date, $2, $3)`,
        [Number(r.montant_fcfa), `Annulation remboursement ${r.numero_recu} : ${motif}`, par.id],
      );
      await this.journaliser(client, par, 'pret.annulation_remboursement', id, {
        recu: r.numero_recu,
        motif,
      });
      return { numeroRecu: r.numero_recu };
    });
  }

  // --- Consultation ----------------------------------------------------------

  /** Situations de prêt, filtre par état (en_cours / en_retard / solde / demande…). */
  async situations(filtre?: string, recherche?: string) {
    const clauses: string[] = ['1=1'];
    const params: unknown[] = [];
    if (filtre) {
      params.push(filtre);
      clauses.push(`etat = $${params.length}`);
    }
    if (recherche) {
      params.push(`%${recherche}%`);
      clauses.push(
        `unaccent(coalesce(nom,'') || ' ' || coalesce(prenoms,'') || ' ' || coalesce(raison_sociale,'') || ' ' || matricule || ' ' || numero) ilike unaccent($${params.length})`,
      );
    }
    return this.db.query(
      `select * from v_pret_situation where ${clauses.join(' and ')}
        order by case etat when 'en_retard' then 0 when 'en_cours' then 1 when 'approuve' then 2
                           when 'demande' then 3 else 4 end,
                 date_demande desc`,
      params,
    );
  }

  async pretDetail(pretId: string, demandeur: UtilisateurConnecte) {
    const pret = await this.db.queryUn<{ actionnaire_id: string; statut: string }>(
      'select * from v_pret_situation where pret_id = $1',
      [pretId],
    );
    if (!pret) throw new ErreurMetier('PRET_INTROUVABLE', 404);
    if (demandeur.role === 'actionnaire' && demandeur.actionnaireId !== pret.actionnaire_id) {
      throw new ErreurMetier('ACCES_REFUSE', 403);
    }

    const echeancier =
      pret.statut === 'decaisse'
        ? await this.db.query('select * from app.echeancier_pret($1) order by numero_echeance', [pretId])
        : [];

    const remboursements = await this.db.query(
      `select r.id, r.numero_recu, r.montant_fcfa, r.date_remboursement, r.mode, r.statut,
              r.observation, r.annule_motif, u.nom_complet as saisi_par
         from remboursements_pret r
         left join utilisateurs u on u.id = r.saisi_par
        where r.pret_id = $1
        order by r.date_remboursement desc, r.numero_recu desc`,
      [pretId],
    );

    return { ...pret, echeancier, remboursements };
  }

  async tableauBord() {
    return this.db.queryUn(
      `select
         (select count(*) from v_pret_situation where etat = 'en_cours')::int   as prets_en_cours,
         (select count(*) from v_pret_situation where etat = 'en_retard')::int  as prets_en_retard,
         (select count(*) from v_pret_situation where etat = 'demande')::int    as demandes,
         (select coalesce(sum(montant_accorde_fcfa),0) from prets where statut = 'decaisse') as total_accorde_fcfa,
         (select coalesce(sum(solde_fcfa),0) from v_pret_situation where etat in ('en_cours','en_retard')) as total_a_recouvrer_fcfa,
         (select count(*) from echeances_pret e
            join prets p on p.id = e.pret_id and p.statut = 'decaisse'
           where e.date_echeance between current_date and current_date + 30
             and e.montant_fcfa > 0)::int as echeances_a_venir_30j`,
    );
  }

  // --- Interne ---------------------------------------------------------------

  private async chargerPret(pretId: string) {
    const p = await this.db.queryUn<{ id: string; statut: string; actionnaire_id: string }>(
      'select id, statut, actionnaire_id from prets where id = $1',
      [pretId],
    );
    if (!p) throw new ErreurMetier('PRET_INTROUVABLE', 404);
    return p;
  }

  private async journaliser(
    exec: { query: (sql: string, params?: unknown[]) => Promise<unknown> } | PoolClient,
    par: UtilisateurConnecte,
    action: string,
    entiteId: string | null,
    donnees: Record<string, unknown>,
  ): Promise<void> {
    await exec.query(
      `insert into journal_audit
         (utilisateur_id, role_utilisateur, action, entite, entite_id, donnees_apres)
       values ($1, $2, $3, 'prets', $4, $5::jsonb)`,
      [par.id, par.role, action, entiteId, JSON.stringify(donnees)],
    );
  }
}
