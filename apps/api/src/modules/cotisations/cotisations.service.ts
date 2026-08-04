import { Injectable, Logger } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { DatabaseService } from '../../database/database.service';
import { ErreurMetier } from '../../common/erreurs';
import type { UtilisateurConnecte } from '../../common/auth';

export type ModePaiement = 'especes' | 'mobile_money' | 'virement' | 'cheque' | 'autre';

@Injectable()
export class CotisationsService {
  private readonly logger = new Logger(CotisationsService.name);

  constructor(private readonly db: DatabaseService) {}

  // --- Catégories et barème --------------------------------------------------

  async categories() {
    return this.db.query(
      `select c.id, c.code, c.nom, c.description, c.actif,
              app.montant_cotisation(c.id, date_trunc('month', current_date)::date) as montant_mensuel_fcfa,
              (select count(*) from actionnaires a
                where a.categorie_membre_id = c.id and a.statut not in ('archive','sorti'))::int as nb_membres
         from categories_membre c
        order by c.nom`,
    );
  }

  async creerCategorie(
    saisie: { code: string; nom: string; description?: string | null },
    par: UtilisateurConnecte,
  ) {
    const rows = await this.db.query<{ id: string; code: string; nom: string }>(
      `insert into categories_membre (code, nom, description)
       values (lower($1), $2, $3) returning id, code, nom`,
      [saisie.code.trim(), saisie.nom.trim(), saisie.description ?? null],
    );
    await this.journaliser(this.db, par, 'cotisation.categorie_creation', rows[0]!.id, {
      code: rows[0]!.code,
    });
    return rows[0];
  }

  /** Historique du barème d'une catégorie. */
  async bareme(categorieId: string) {
    return this.db.query(
      `select b.id, b.montant_mensuel_fcfa, b.applicable_du, b.created_at,
              u.nom_complet as defini_par
         from bareme_cotisation b
         left join utilisateurs u on u.id = b.created_by
        where b.categorie_id = $1
        order by b.applicable_du desc`,
      [categorieId],
    );
  }

  /**
   * Fixe le montant mensuel d'une catégorie à partir d'une date.
   * Le barème est versionné : les mois passés gardent leur montant d'alors.
   */
  async definirBareme(
    categorieId: string,
    saisie: { montantMensuelFcfa: number; applicableDu: string },
    par: UtilisateurConnecte,
  ) {
    if (!Number.isInteger(saisie.montantMensuelFcfa) || saisie.montantMensuelFcfa < 0) {
      throw new ErreurMetier('MONTANT_INVALIDE', 422);
    }
    const rows = await this.db.query<{
      id: string;
      montant_mensuel_fcfa: string;
      applicable_du: string;
    }>(
      `insert into bareme_cotisation (categorie_id, montant_mensuel_fcfa, applicable_du, created_by)
       values ($1, $2, $3, $4)
       on conflict (categorie_id, applicable_du) do update
          set montant_mensuel_fcfa = excluded.montant_mensuel_fcfa, created_by = excluded.created_by
       returning id, montant_mensuel_fcfa, applicable_du`,
      [categorieId, saisie.montantMensuelFcfa, saisie.applicableDu, par.id],
    );
    await this.journaliser(this.db, par, 'cotisation.bareme', categorieId, {
      montant: saisie.montantMensuelFcfa,
      applicableDu: saisie.applicableDu,
    });
    return rows[0];
  }

  // --- Situation des membres -------------------------------------------------

  /**
   * Situation de cotisation par membre.
   * `filtre` : 'a_jour' | 'en_retard' | 'en_avance' | undefined (tous).
   */
  async situations(filtre?: string, recherche?: string) {
    const clauses: string[] = ['1=1'];
    const params: unknown[] = [];

    if (filtre === 'en_retard') clauses.push('solde_fcfa < 0');
    else if (filtre === 'a_jour') clauses.push('solde_fcfa = 0');
    else if (filtre === 'en_avance') clauses.push('solde_fcfa > 0');

    if (recherche) {
      params.push(`%${recherche}%`);
      clauses.push(
        `unaccent(coalesce(nom,'') || ' ' || coalesce(prenoms,'') || ' ' || matricule) ilike unaccent($${params.length})`,
      );
    }

    return this.db.query(
      `select actionnaire_id, numero, matricule, nom, prenoms, raison_sociale, categorie,
              total_du_fcfa, total_paye_fcfa, solde_fcfa, montant_mensuel_fcfa,
              case when solde_fcfa < 0 then 'en_retard'
                   when solde_fcfa > 0 then 'en_avance'
                   else 'a_jour' end as etat
         from v_situation_cotisation
        where ${clauses.join(' and ')}
        order by solde_fcfa asc, nom asc
        limit 1000`,
      params,
    );
  }

  async situationMembre(actionnaireId: string, demandeur: UtilisateurConnecte) {
    if (demandeur.role === 'actionnaire' && demandeur.actionnaireId !== actionnaireId) {
      throw new ErreurMetier('ACCES_REFUSE', 403);
    }

    const situation = await this.db.queryUn(
      `select actionnaire_id, numero, matricule, nom, prenoms, raison_sociale, categorie,
              total_du_fcfa, total_paye_fcfa, solde_fcfa, montant_mensuel_fcfa,
              case when solde_fcfa < 0 then 'en_retard'
                   when solde_fcfa > 0 then 'en_avance'
                   else 'a_jour' end as etat
         from v_situation_cotisation where actionnaire_id = $1`,
      [actionnaireId],
    );
    if (!situation) throw new ErreurMetier('ACTIONNAIRE_INTROUVABLE', 404);

    const paiements = await this.db.query(
      `select p.id, p.numero_recu, p.montant_fcfa, p.date_paiement, p.mode, p.statut,
              p.observation, p.annule_motif, u.nom_complet as saisi_par
         from paiements_cotisation p
         left join utilisateurs u on u.id = p.saisi_par
        where p.actionnaire_id = $1
        order by p.date_paiement desc, p.numero_recu desc`,
      [actionnaireId],
    );

    return { ...situation, paiements };
  }

  // --- Paiements -------------------------------------------------------------

  /**
   * Enregistre un paiement de cotisation et la recette de caisse correspondante,
   * dans la même transaction : la trésorerie reflète toujours les cotisations.
   * Les paiements partiels et multiples sont admis (modèle de solde).
   */
  async enregistrerPaiement(
    saisie: {
      actionnaireId: string;
      montantFcfa: number;
      datePaiement: string;
      mode: ModePaiement;
      observation?: string | null;
    },
    par: UtilisateurConnecte,
  ) {
    if (!Number.isInteger(saisie.montantFcfa) || saisie.montantFcfa <= 0) {
      throw new ErreurMetier('MONTANT_INVALIDE', 422);
    }

    return this.db.transaction(async (client) => {
      const { rows: act } = await client.query<{ numero: string; matricule: string }>(
        `select numero, matricule from actionnaires
          where id = $1 and statut not in ('archive','sorti')`,
        [saisie.actionnaireId],
      );
      if (!act[0]) throw new ErreurMetier('ACTIONNAIRE_INTROUVABLE', 404);

      const { rows: pai } = await client.query<{ id: string; numero_recu: string }>(
        `insert into paiements_cotisation
           (actionnaire_id, montant_fcfa, date_paiement, mode, observation, saisi_par)
         values ($1, $2, $3, $4, $5, $6)
         returning id, numero_recu`,
        [
          saisie.actionnaireId,
          saisie.montantFcfa,
          saisie.datePaiement,
          saisie.mode,
          saisie.observation ?? null,
          par.id,
        ],
      );
      const paiement = pai[0]!;

      // Recette de caisse liée.
      const { rows: op } = await client.query<{ id: string; numero: string }>(
        `insert into operations_caisse
           (sens, categorie, montant_fcfa, date_operation, libelle, paiement_cotisation_id, saisi_par)
         values ('entree', 'cotisation', $1, $2, $3, $4, $5)
         returning id, numero`,
        [
          saisie.montantFcfa,
          saisie.datePaiement,
          `Cotisation ${act[0].matricule} — reçu ${paiement.numero_recu}`,
          paiement.id,
          par.id,
        ],
      );

      await client.query(
        'update paiements_cotisation set operation_caisse_id = $2 where id = $1',
        [paiement.id, op[0]!.id],
      );

      await this.journaliser(client, par, 'cotisation.paiement', paiement.id, {
        recu: paiement.numero_recu,
        membre: act[0].matricule,
        montant: saisie.montantFcfa,
        caisse: op[0]!.numero,
      });

      return { numeroRecu: paiement.numero_recu, id: paiement.id, operationCaisse: op[0]!.numero };
    });
  }

  /**
   * Annule un paiement : statut « annulé » et opération de caisse inverse.
   * Le paiement n'est jamais supprimé — sa trace et son reçu subsistent.
   */
  async annulerPaiement(paiementId: string, motif: string, par: UtilisateurConnecte) {
    return this.db.transaction(async (client) => {
      const { rows } = await client.query<{
        statut: string;
        montant_fcfa: string;
        date_paiement: string;
        numero_recu: string;
        operation_caisse_id: string | null;
      }>('select * from paiements_cotisation where id = $1 for update', [paiementId]);
      const p = rows[0];
      if (!p) throw new ErreurMetier('PAIEMENT_INTROUVABLE', 404);
      if (p.statut === 'annule') throw new ErreurMetier('PAIEMENT_DEJA_ANNULE', 409);

      await client.query(
        `update paiements_cotisation
            set statut = 'annule', annule_motif = $2, annule_at = now(), annule_par = $3
          where id = $1`,
        [paiementId, motif, par.id],
      );

      // Sortie de caisse contre-passant la recette.
      await client.query(
        `insert into operations_caisse
           (sens, categorie, montant_fcfa, date_operation, libelle, contre_passation_de, saisi_par)
         values ('sortie', 'cotisation', $1, current_date, $2, $3, $4)`,
        [
          Number(p.montant_fcfa),
          `Annulation reçu ${p.numero_recu} : ${motif}`,
          p.operation_caisse_id,
          par.id,
        ],
      );

      await this.journaliser(client, par, 'cotisation.annulation', paiementId, {
        recu: p.numero_recu,
        motif,
      });

      return { numeroRecu: p.numero_recu };
    });
  }

  // --- Caisse ----------------------------------------------------------------

  /** Journal de caisse : opérations récentes et totaux. */
  async caisse(sens?: string, limite = 200) {
    const clauses: string[] = ['1=1'];
    const params: unknown[] = [];
    if (sens === 'entree' || sens === 'sortie') {
      params.push(sens);
      clauses.push(`o.sens = $${params.length}`);
    }
    params.push(Math.min(Math.max(limite, 1), 1000));

    const operations = await this.db.query(
      `select o.id, o.numero, o.sens, o.categorie, o.montant_fcfa, o.date_operation,
              o.libelle, o.paiement_cotisation_id, o.contre_passation_de,
              u.nom_complet as saisi_par
         from operations_caisse o
         left join utilisateurs u on u.id = o.saisi_par
        where ${clauses.join(' and ')}
        order by o.date_operation desc, o.created_at desc
        limit $${params.length}`,
      params,
    );
    const totaux = await this.db.queryUn('select * from v_caisse');
    return { operations, totaux };
  }

  /**
   * Opération de caisse saisie à la main : dépense (achat, frais) ou recette
   * hors cotisation (don, subvention). La catégorie « cotisation » est réservée
   * aux paiements, qui seuls maintiennent le lien avec le membre et son reçu.
   */
  async enregistrerOperationCaisse(
    saisie: {
      sens: 'entree' | 'sortie';
      categorie: string;
      montantFcfa: number;
      dateOperation: string;
      libelle: string;
    },
    par: UtilisateurConnecte,
  ) {
    if (!Number.isInteger(saisie.montantFcfa) || saisie.montantFcfa <= 0) {
      throw new ErreurMetier('MONTANT_INVALIDE', 422);
    }
    if (saisie.categorie === 'cotisation') {
      throw new ErreurMetier('CATEGORIE_RESERVEE', 422);
    }
    const rows = await this.db.query<{ id: string; numero: string }>(
      `insert into operations_caisse (sens, categorie, montant_fcfa, date_operation, libelle, saisi_par)
       values ($1, $2, $3, $4, $5, $6) returning id, numero`,
      [saisie.sens, saisie.categorie, saisie.montantFcfa, saisie.dateOperation, saisie.libelle, par.id],
    );
    await this.journaliser(this.db, par, 'caisse.operation', rows[0]!.id, {
      numero: rows[0]!.numero,
      sens: saisie.sens,
      montant: saisie.montantFcfa,
    });
    return rows[0];
  }

  // --- Exports CSV -----------------------------------------------------------

  /**
   * Une cellule CSV. Séparateur « ; » (Excel francophone), guillemets doublés.
   * Le BOM UTF-8 est ajouté à l'assemblage pour qu'Excel lise les accents.
   */
  private cellule(v: unknown): string {
    const t = v === null || v === undefined ? '' : String(v);
    return /[";\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  }

  private assembler(entetes: string[], lignes: (string | number | null)[][]): string {
    const corps = [entetes, ...lignes].map((l) => l.map((c) => this.cellule(c)).join(';')).join('\r\n');
    return `﻿${corps}\r\n`;
  }

  /** État des cotisations en CSV, avec les mêmes filtres que la liste. */
  async situationsCsv(filtre?: string, recherche?: string): Promise<string> {
    const lignes = (await this.situations(filtre, recherche)) as unknown as Array<{
      matricule: string;
      nom: string | null;
      prenoms: string | null;
      raison_sociale: string | null;
      categorie: string | null;
      total_du_fcfa: string;
      total_paye_fcfa: string;
      solde_fcfa: string;
      etat: string;
    }>;
    return this.assembler(
      ['Matricule', 'Membre', 'Categorie', 'Du (FCFA)', 'Paye (FCFA)', 'Solde (FCFA)', 'Etat'],
      lignes.map((l) => [
        l.matricule,
        l.raison_sociale ?? [l.nom, l.prenoms].filter(Boolean).join(' '),
        l.categorie,
        l.total_du_fcfa,
        l.total_paye_fcfa,
        l.solde_fcfa,
        l.etat,
      ]),
    );
  }

  /** Journal de caisse en CSV. */
  async caisseCsv(sens?: string): Promise<string> {
    const { operations } = (await this.caisse(sens, 100000)) as unknown as {
      operations: Array<{
        numero: string;
        date_operation: string;
        sens: string;
        categorie: string;
        libelle: string;
        montant_fcfa: string;
        saisi_par: string | null;
      }>;
    };
    return this.assembler(
      ['Numero', 'Date', 'Sens', 'Nature', 'Libelle', 'Montant (FCFA)', 'Saisi par'],
      operations.map((o) => [
        o.numero,
        // date_operation revient en Date de pg : on ne garde que le jour.
        new Date(o.date_operation).toISOString().slice(0, 10),
        o.sens === 'entree' ? 'Recette' : 'Depense',
        o.categorie,
        o.libelle,
        o.montant_fcfa,
        o.saisi_par,
      ]),
    );
  }

  // --- Tableau de bord -------------------------------------------------------

  async tableauBord() {
    const membres = await this.db.queryUn(
      `select
         (select count(*) from actionnaires where statut not in ('archive','sorti'))::int as total_membres,
         (select count(*) from actionnaires where statut = 'actif')::int                  as membres_actifs,
         (select count(*) from v_situation_cotisation where solde_fcfa < 0)::int          as membres_en_retard,
         (select count(*) from v_situation_cotisation where solde_fcfa >= 0)::int         as membres_a_jour`,
    );

    const cotisations = await this.db.queryUn(
      `select
         coalesce(sum(total_du_fcfa), 0)                                as total_du_fcfa,
         coalesce(sum(total_paye_fcfa), 0)                              as total_encaisse_fcfa,
         coalesce(sum(case when solde_fcfa < 0 then -solde_fcfa else 0 end), 0) as total_impaye_fcfa
         from v_situation_cotisation`,
    );

    const caisse = await this.db.queryUn('select * from v_caisse');

    return { membres, cotisations, caisse };
  }

  // --- Interne ---------------------------------------------------------------

  private async journaliser(
    exec: { query: (sql: string, params?: unknown[]) => Promise<unknown> } | PoolClient,
    par: UtilisateurConnecte,
    action: string,
    entiteId: string,
    donnees: Record<string, unknown>,
  ): Promise<void> {
    await exec.query(
      `insert into journal_audit
         (utilisateur_id, role_utilisateur, action, entite, entite_id, donnees_apres)
       values ($1, $2, $3, 'cotisations', $4, $5::jsonb)`,
      [par.id, par.role, action, entiteId, JSON.stringify(donnees)],
    );
  }
}
