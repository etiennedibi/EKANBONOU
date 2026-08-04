import { Injectable } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { DatabaseService } from '../../database/database.service';
import { ErreurMetier } from '../../common/erreurs';
import type { UtilisateurConnecte } from '../../common/auth';

export type ModePaiement = 'especes' | 'mobile_money' | 'virement' | 'cheque' | 'autre';
export type TypeEvenement = 'maladie' | 'deces' | 'sinistre' | 'mariage' | 'naissance' | 'autre';

/**
 * Fonds de solidarité : contributions mensuelles des membres et aides versées.
 * Le fonds a un solde propre (journal operations_fonds), distinct de la caisse.
 */
@Injectable()
export class SolidariteService {
  constructor(private readonly db: DatabaseService) {}

  // --- Barème ----------------------------------------------------------------

  async bareme() {
    return this.db.query(
      `select b.id, b.montant_mensuel_fcfa, b.applicable_du, b.created_at, u.nom_complet as defini_par
         from bareme_solidarite b left join utilisateurs u on u.id = b.created_by
        order by b.applicable_du desc`,
    );
  }

  async definirBareme(
    s: { montantMensuelFcfa: number; applicableDu: string },
    par: UtilisateurConnecte,
  ) {
    if (!Number.isInteger(s.montantMensuelFcfa) || s.montantMensuelFcfa < 0) {
      throw new ErreurMetier('MONTANT_INVALIDE', 422);
    }
    const rows = await this.db.query<{ montant_mensuel_fcfa: string; applicable_du: string }>(
      `insert into bareme_solidarite (montant_mensuel_fcfa, applicable_du, created_by)
       values ($1, $2, $3)
       on conflict (applicable_du) do update
          set montant_mensuel_fcfa = excluded.montant_mensuel_fcfa, created_by = excluded.created_by
       returning montant_mensuel_fcfa, applicable_du`,
      [s.montantMensuelFcfa, s.applicableDu, par.id],
    );
    await this.journaliser(this.db, par, 'solidarite.bareme', null, { ...s });
    return rows[0];
  }

  // --- Situation des membres -------------------------------------------------

  async situations(filtre?: string, recherche?: string) {
    const clauses: string[] = ['1=1'];
    const params: unknown[] = [];
    if (filtre === 'en_retard') clauses.push('solde_fcfa < 0');
    else if (filtre === 'a_jour') clauses.push('solde_fcfa = 0');
    else if (filtre === 'en_avance') clauses.push('solde_fcfa > 0');
    if (recherche) {
      params.push(`%${recherche}%`);
      clauses.push(
        `unaccent(coalesce(nom,'') || ' ' || coalesce(prenoms,'') || ' ' || coalesce(raison_sociale,'') || ' ' || matricule) ilike unaccent($${params.length})`,
      );
    }
    return this.db.query(
      `select actionnaire_id, numero, matricule, nom, prenoms, raison_sociale,
              total_du_fcfa, total_verse_fcfa, solde_fcfa, montant_mensuel_fcfa,
              case when solde_fcfa < 0 then 'en_retard' when solde_fcfa > 0 then 'en_avance' else 'a_jour' end as etat
         from v_situation_solidarite where ${clauses.join(' and ')}
        order by solde_fcfa asc, nom asc limit 1000`,
      params,
    );
  }

  async situationMembre(actionnaireId: string, demandeur: UtilisateurConnecte) {
    if (demandeur.role === 'actionnaire' && demandeur.actionnaireId !== actionnaireId) {
      throw new ErreurMetier('ACCES_REFUSE', 403);
    }
    const situation = await this.db.queryUn(
      `select actionnaire_id, numero, matricule, nom, prenoms, raison_sociale,
              total_du_fcfa, total_verse_fcfa, solde_fcfa, montant_mensuel_fcfa,
              case when solde_fcfa < 0 then 'en_retard' when solde_fcfa > 0 then 'en_avance' else 'a_jour' end as etat
         from v_situation_solidarite where actionnaire_id = $1`,
      [actionnaireId],
    );
    if (!situation) throw new ErreurMetier('ACTIONNAIRE_INTROUVABLE', 404);
    const contributions = await this.db.query(
      `select c.id, c.numero_recu, c.montant_fcfa, c.date_contribution, c.mode, c.statut,
              c.annule_motif, u.nom_complet as saisi_par
         from contributions_solidarite c left join utilisateurs u on u.id = c.saisi_par
        where c.actionnaire_id = $1 order by c.date_contribution desc, c.numero_recu desc`,
      [actionnaireId],
    );
    return { ...situation, contributions };
  }

  // --- Contributions ---------------------------------------------------------

  async contribuer(
    s: { actionnaireId: string; montantFcfa: number; dateContribution: string; mode: ModePaiement; observation?: string | null },
    par: UtilisateurConnecte,
  ) {
    if (!Number.isInteger(s.montantFcfa) || s.montantFcfa <= 0) throw new ErreurMetier('MONTANT_INVALIDE', 422);
    return this.db.transaction(async (client) => {
      const { rows: act } = await client.query<{ matricule: string }>(
        `select matricule from actionnaires where id = $1 and statut not in ('archive','sorti')`,
        [s.actionnaireId],
      );
      if (!act[0]) throw new ErreurMetier('ACTIONNAIRE_INTROUVABLE', 404);

      const { rows: c } = await client.query<{ id: string; numero_recu: string }>(
        `insert into contributions_solidarite (actionnaire_id, montant_fcfa, date_contribution, mode, observation, saisi_par)
         values ($1, $2, $3, $4, $5, $6) returning id, numero_recu`,
        [s.actionnaireId, s.montantFcfa, s.dateContribution, s.mode, s.observation ?? null, par.id],
      );
      const { rows: op } = await client.query<{ id: string; numero: string }>(
        `insert into operations_fonds (sens, categorie, montant_fcfa, date_operation, libelle, contribution_id, saisi_par)
         values ('entree', 'contribution', $1, $2, $3, $4, $5) returning id, numero`,
        [s.montantFcfa, s.dateContribution, `Contribution ${act[0].matricule} — reçu ${c[0]!.numero_recu}`, c[0]!.id, par.id],
      );
      await client.query('update contributions_solidarite set operation_fonds_id = $2 where id = $1', [c[0]!.id, op[0]!.id]);
      await this.journaliser(client, par, 'solidarite.contribution', c[0]!.id, {
        recu: c[0]!.numero_recu, membre: act[0].matricule, montant: s.montantFcfa,
      });
      return { numeroRecu: c[0]!.numero_recu, id: c[0]!.id };
    });
  }

  async annulerContribution(id: string, motif: string, par: UtilisateurConnecte) {
    return this.db.transaction(async (client) => {
      const { rows } = await client.query<{ statut: string; montant_fcfa: string; numero_recu: string }>(
        'select statut, montant_fcfa, numero_recu from contributions_solidarite where id = $1 for update',
        [id],
      );
      const c = rows[0];
      if (!c) throw new ErreurMetier('CONTRIBUTION_INTROUVABLE', 404);
      if (c.statut === 'annule') throw new ErreurMetier('CONTRIBUTION_DEJA_ANNULEE', 409);
      await client.query(
        `update contributions_solidarite set statut = 'annule', annule_motif = $2, annule_at = now(), annule_par = $3 where id = $1`,
        [id, motif, par.id],
      );
      await client.query(
        `insert into operations_fonds (sens, categorie, montant_fcfa, date_operation, libelle, saisi_par)
         values ('sortie', 'contribution', $1, current_date, $2, $3)`,
        [Number(c.montant_fcfa), `Annulation contribution ${c.numero_recu} : ${motif}`, par.id],
      );
      await this.journaliser(client, par, 'solidarite.annulation_contribution', id, { recu: c.numero_recu, motif });
      return { numeroRecu: c.numero_recu };
    });
  }

  // --- Fonds -----------------------------------------------------------------

  async fonds(sens?: string, limite = 200) {
    const clauses: string[] = ['1=1'];
    const params: unknown[] = [];
    if (sens === 'entree' || sens === 'sortie') {
      params.push(sens);
      clauses.push(`o.sens = $${params.length}`);
    }
    params.push(Math.min(Math.max(limite, 1), 1000));
    const operations = await this.db.query(
      `select o.id, o.numero, o.sens, o.categorie, o.montant_fcfa, o.date_operation, o.libelle,
              o.contre_passation_de, u.nom_complet as saisi_par
         from operations_fonds o left join utilisateurs u on u.id = o.saisi_par
        where ${clauses.join(' and ')} order by o.date_operation desc, o.created_at desc limit $${params.length}`,
      params,
    );
    const totaux = await this.db.queryUn('select * from v_fonds');
    return { operations, totaux };
  }

  // --- Aides -----------------------------------------------------------------

  async aides(filtre?: string, recherche?: string) {
    const clauses: string[] = ['1=1'];
    const params: unknown[] = [];
    if (filtre) {
      params.push(filtre);
      clauses.push(`a.statut = $${params.length}`);
    }
    if (recherche) {
      params.push(`%${recherche}%`);
      clauses.push(
        `unaccent(coalesce(m.nom,'') || ' ' || coalesce(m.prenoms,'') || ' ' || coalesce(m.raison_sociale,'') || ' ' || m.matricule || ' ' || a.numero) ilike unaccent($${params.length})`,
      );
    }
    return this.db.query(
      `select a.id, a.numero, a.actionnaire_id, a.type_evenement, a.montant_demande_fcfa,
              a.montant_accorde_fcfa, a.motif, a.statut, a.date_demande, a.date_versement, a.motif_rejet,
              m.matricule, m.nom, m.prenoms, m.raison_sociale
         from aides_solidarite a join actionnaires m on m.id = a.actionnaire_id
        where ${clauses.join(' and ')}
        order by case a.statut when 'demande' then 0 when 'approuve' then 1 else 2 end, a.date_demande desc`,
      params,
    );
  }

  async aideDetail(id: string, demandeur: UtilisateurConnecte) {
    const a = await this.db.queryUn<{ actionnaire_id: string }>(
      `select a.id, a.numero, a.actionnaire_id, a.type_evenement, a.montant_demande_fcfa,
              a.montant_accorde_fcfa, a.motif, a.statut, a.date_demande, a.date_decision, a.motif_rejet,
              a.date_versement, a.mode_versement, m.matricule, m.nom, m.prenoms, m.raison_sociale,
              d.nom_complet as decide_par, s.nom_complet as saisi_par
         from aides_solidarite a
         join actionnaires m on m.id = a.actionnaire_id
         left join utilisateurs d on d.id = a.decide_par
         left join utilisateurs s on s.id = a.saisi_par
        where a.id = $1`,
      [id],
    );
    if (!a) throw new ErreurMetier('AIDE_INTROUVABLE', 404);
    if (demandeur.role === 'actionnaire' && demandeur.actionnaireId !== a.actionnaire_id) {
      throw new ErreurMetier('ACCES_REFUSE', 403);
    }
    return a;
  }

  async demanderAide(
    s: { actionnaireId: string; typeEvenement: TypeEvenement; montantDemandeFcfa?: number | null; motif?: string | null },
    par: UtilisateurConnecte,
  ) {
    const membre = await this.db.queryUn<{ matricule: string }>(
      `select matricule from actionnaires where id = $1 and statut not in ('archive','sorti')`,
      [s.actionnaireId],
    );
    if (!membre) throw new ErreurMetier('ACTIONNAIRE_INTROUVABLE', 404);
    const rows = await this.db.query<{ id: string; numero: string }>(
      `insert into aides_solidarite (actionnaire_id, type_evenement, montant_demande_fcfa, motif, saisi_par)
       values ($1, $2, $3, $4, $5) returning id, numero`,
      [s.actionnaireId, s.typeEvenement, s.montantDemandeFcfa ?? null, s.motif ?? null, par.id],
    );
    await this.journaliser(this.db, par, 'solidarite.aide_demande', rows[0]!.id, {
      numero: rows[0]!.numero, membre: membre.matricule, type: s.typeEvenement,
    });
    return rows[0];
  }

  async approuverAide(id: string, montantAccordeFcfa: number, par: UtilisateurConnecte) {
    const a = await this.chargerAide(id);
    if (a.statut !== 'demande') throw new ErreurMetier('AIDE_ETAT_INVALIDE', 409);
    if (!Number.isInteger(montantAccordeFcfa) || montantAccordeFcfa <= 0) throw new ErreurMetier('MONTANT_INVALIDE', 422);
    const rows = await this.db.query<{ numero: string }>(
      `update aides_solidarite set statut = 'approuve', montant_accorde_fcfa = $2,
              date_decision = current_date, decide_par = $3 where id = $1 returning numero`,
      [id, montantAccordeFcfa, par.id],
    );
    await this.journaliser(this.db, par, 'solidarite.aide_approbation', id, { numero: rows[0]!.numero, montant: montantAccordeFcfa });
    return rows[0];
  }

  async rejeterAide(id: string, motif: string, par: UtilisateurConnecte) {
    const a = await this.chargerAide(id);
    if (a.statut !== 'demande') throw new ErreurMetier('AIDE_ETAT_INVALIDE', 409);
    const rows = await this.db.query<{ numero: string }>(
      `update aides_solidarite set statut = 'rejete', motif_rejet = $2, date_decision = current_date, decide_par = $3
        where id = $1 returning numero`,
      [id, motif, par.id],
    );
    await this.journaliser(this.db, par, 'solidarite.aide_rejet', id, { numero: rows[0]!.numero, motif });
    return rows[0];
  }

  /** Versement de l'aide : sortie du fonds. Bloqué si le fonds est insuffisant. */
  async verserAide(id: string, s: { mode: ModePaiement; dateVersement: string }, par: UtilisateurConnecte) {
    return this.db.transaction(async (client) => {
      const { rows } = await client.query<{
        numero: string; statut: string; montant_accorde_fcfa: string; matricule: string;
      }>(
        `select a.numero, a.statut, a.montant_accorde_fcfa, m.matricule
           from aides_solidarite a join actionnaires m on m.id = a.actionnaire_id
          where a.id = $1 for update`,
        [id],
      );
      const a = rows[0];
      if (!a) throw new ErreurMetier('AIDE_INTROUVABLE', 404);
      if (a.statut !== 'approuve') throw new ErreurMetier('AIDE_ETAT_INVALIDE', 409);

      const { rows: f } = await client.query<{ solde_fcfa: string }>('select solde_fcfa from v_fonds');
      if (Number(f[0]!.solde_fcfa) < Number(a.montant_accorde_fcfa)) {
        throw new ErreurMetier('FONDS_INSUFFISANT', 409);
      }

      const { rows: op } = await client.query<{ id: string; numero: string }>(
        `insert into operations_fonds (sens, categorie, montant_fcfa, date_operation, libelle, aide_id, saisi_par)
         values ('sortie', 'aide', $1, $2, $3, $4, $5) returning id, numero`,
        [Number(a.montant_accorde_fcfa), s.dateVersement, `Aide ${a.numero} — ${a.matricule}`, id, par.id],
      );
      await client.query(
        `update aides_solidarite set statut = 'verse', date_versement = $2::date, mode_versement = $3,
                operation_fonds_id = $4, verse_par = $5 where id = $1`,
        [id, s.dateVersement, s.mode, op[0]!.id, par.id],
      );
      await this.journaliser(client, par, 'solidarite.aide_versement', id, {
        numero: a.numero, montant: Number(a.montant_accorde_fcfa), fonds: op[0]!.numero,
      });
      return { numero: a.numero, operationFonds: op[0]!.numero };
    });
  }

  // --- Tableau de bord -------------------------------------------------------

  async tableauBord() {
    return this.db.queryUn(
      `select
         (select solde_fcfa from v_fonds)                                            as solde_fonds_fcfa,
         (select coalesce(sum(montant_fcfa),0) from operations_fonds where sens='entree' and categorie='contribution') as total_contributions_fcfa,
         (select coalesce(sum(montant_fcfa),0) from operations_fonds where sens='sortie' and categorie='aide')          as total_aides_fcfa,
         (select count(*) from v_situation_solidarite where solde_fcfa < 0)::int     as membres_en_retard,
         (select count(*) from aides_solidarite where statut = 'demande')::int       as aides_en_attente,
         (select count(distinct actionnaire_id) from aides_solidarite where statut = 'verse')::int as beneficiaires`,
    );
  }

  // --- Interne ---------------------------------------------------------------

  private async chargerAide(id: string) {
    const a = await this.db.queryUn<{ id: string; statut: string; actionnaire_id: string }>(
      'select id, statut, actionnaire_id from aides_solidarite where id = $1',
      [id],
    );
    if (!a) throw new ErreurMetier('AIDE_INTROUVABLE', 404);
    return a;
  }

  private async journaliser(
    exec: { query: (sql: string, params?: unknown[]) => Promise<unknown> } | PoolClient,
    par: UtilisateurConnecte,
    action: string,
    entiteId: string | null,
    donnees: Record<string, unknown>,
  ): Promise<void> {
    await exec.query(
      `insert into journal_audit (utilisateur_id, role_utilisateur, action, entite, entite_id, donnees_apres)
       values ($1, $2, $3, 'solidarite', $4, $5::jsonb)`,
      [par.id, par.role, action, entiteId, JSON.stringify(donnees)],
    );
  }
}
