import { Injectable, Logger } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { DatabaseService } from '../../database/database.service';
import { ErreurMetier } from '../../common/erreurs';
import type { UtilisateurConnecte } from '../../common/auth';

export interface SaisieDistribution {
  exercice: number;
  dateClotureExercice: string;
  beneficeNetFcfa: number;
  pertesAnterieuresFcfa?: number;
  reportBeneficiaireFcfa?: number;
  reserveLegaleExistanteFcfa?: number;
  capitauxPropresFcfa: number;
  reservesNonDistribuablesFcfa?: number;
}

export interface SaisieCalcul {
  reservesFacultativesFcfa?: number;
  reportANouveauFcfa?: number;
  montantDistribueFcfa: number;
  tauxRetenueSource?: number;
  dateArreteRegistre: string;
  assembleeId?: string | null;
  resolutionId?: string | null;
}

@Injectable()
export class DividendesService {
  private readonly logger = new Logger(DividendesService.name);

  constructor(private readonly db: DatabaseService) {}

  // --- Consultation ----------------------------------------------------------

  async lister() {
    return this.db.query('select * from v_distributions order by exercice desc');
  }

  async parId(id: string) {
    const d = await this.db.queryUn('select * from v_distributions where id = $1', [id]);
    if (!d) throw new ErreurMetier('DISTRIBUTION_INTROUVABLE', 404);

    const lignes = await this.db.query(
      `select l.*, a.numero as actionnaire_numero, a.nom, a.prenoms, a.raison_sociale,
              a.banque, a.numero_compte
         from dividendes l
         join actionnaires a on a.id = l.actionnaire_id
        where l.distribution_id = $1
        order by l.montant_brut_fcfa desc`,
      [id],
    );

    return { ...d, lignes };
  }

  // --- Étape 1 : éléments comptables -----------------------------------------

  /**
   * Ouvre une campagne et fixe ses éléments comptables.
   * Le calcul de la répartition vient ensuite, une fois le montant à distribuer
   * arrêté par l'assemblée.
   */
  async creer(saisie: SaisieDistribution, par: UtilisateurConnecte) {
    return this.db.transaction(async (client) => {
      const distribuable =
        saisie.beneficeNetFcfa -
        (saisie.pertesAnterieuresFcfa ?? 0) +
        (saisie.reportBeneficiaireFcfa ?? 0);

      // Dotation légale suggérée : l'assemblée reste souveraine, mais l'ordre de
      // grandeur guide la saisie.
      const { rows: dot } = await client.query<{ d: string }>(
        'select app.dotation_reserve_legale($1, $2, $3)::text as d',
        [
          saisie.beneficeNetFcfa,
          saisie.pertesAnterieuresFcfa ?? 0,
          saisie.reserveLegaleExistanteFcfa ?? 0,
        ],
      );

      const { rows } = await client.query(
        `insert into distributions
           (exercice, date_cloture_exercice, benefice_net_fcfa, pertes_anterieures_fcfa,
            report_beneficiaire_fcfa, reserve_legale_existante_fcfa, capitaux_propres_fcfa,
            reserves_non_distribuables_fcfa, dotation_reserve_legale_fcfa,
            benefice_distribuable_fcfa, soumis_par, created_by)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $11)
         returning id, numero, statut`,
        [
          saisie.exercice,
          saisie.dateClotureExercice,
          saisie.beneficeNetFcfa,
          saisie.pertesAnterieuresFcfa ?? 0,
          saisie.reportBeneficiaireFcfa ?? 0,
          saisie.reserveLegaleExistanteFcfa ?? 0,
          saisie.capitauxPropresFcfa,
          saisie.reservesNonDistribuablesFcfa ?? 0,
          Number(dot[0]!.d),
          Math.max(distribuable, 0),
          par.id,
        ],
      );

      const d = rows[0]!;
      await this.journaliser(client, par, 'distribution.creation', d.id, {
        numero: d.numero,
        exercice: saisie.exercice,
        distribuable,
        dotationSuggeree: Number(dot[0]!.d),
      });
      return { ...d, beneficeDistribuableFcfa: Math.max(distribuable, 0), dotationReserveSuggeree: Number(dot[0]!.d) };
    });
  }

  // --- Étape 2 : calcul de la répartition ------------------------------------

  /**
   * Calcule la répartition et génère les lignes de dividende.
   *
   * Le dividende par action est la division ENTIÈRE du montant à distribuer par
   * le nombre d'actions réparties. Le reliquat — le reste de cette division —
   * est reporté à nouveau, de sorte que la somme des lignes plus le reliquat
   * égale exactement le montant voté, au franc près.
   *
   * La position de chaque actionnaire est reconstruite à la date d'arrêté, comme
   * pour le corps électoral d'une assemblée : une cession postérieure ne modifie
   * pas les droits au dividende de l'exercice clos.
   */
  async calculer(id: string, saisie: SaisieCalcul, par: UtilisateurConnecte) {
    return this.db.transaction(async (client) => {
      const d = await this.charger(client, id);
      if (d.statut !== 'projet' && d.statut !== 'calculee') {
        throw new ErreurMetier('DISTRIBUTION_FIGEE', 409, `Statut actuel : ${d.statut}.`);
      }

      if (saisie.montantDistribueFcfa > Number(d.benefice_distribuable_fcfa)) {
        throw new ErreurMetier(
          'MONTANT_SUPERIEUR_DISTRIBUABLE',
          422,
          `Bénéfice distribuable : ${d.benefice_distribuable_fcfa} FCFA.`,
        );
      }

      const taux = saisie.tauxRetenueSource ?? 0;

      // Positions à la date d'arrêté, reconstruites depuis le registre.
      const { rows: positions } = await client.query<{ actionnaire_id: string; actions: string }>(
        `select actionnaire_id, sum(mouvement)::text as actions
           from (
             select actionnaire_id,
                    case when sens = 'entree' then quantite else -quantite end as mouvement
               from mouvements_titres where date_effet <= $1
             union all
             select contrepartie_id as actionnaire_id, -quantite as mouvement
               from mouvements_titres
              where contrepartie_id is not null and date_effet <= $1
           ) t
          where actionnaire_id is not null
          group by actionnaire_id
         having sum(mouvement) > 0`,
        [saisie.dateArreteRegistre],
      );

      if (positions.length === 0) {
        throw new ErreurMetier('AUCUN_BENEFICIAIRE', 422);
      }

      const totalActions = positions.reduce((s, p) => s + Number(p.actions), 0);
      const dividendeParAction = Math.floor(saisie.montantDistribueFcfa / totalActions);

      if (dividendeParAction === 0) {
        throw new ErreurMetier(
          'MONTANT_TROP_FAIBLE',
          422,
          `Le montant ne permet pas d'attribuer au moins un franc par action (${totalActions} actions).`,
        );
      }

      // On repart de zéro : un calcul remplace le précédent.
      await client.query('delete from dividendes where distribution_id = $1', [id]);

      let totalReparti = 0;
      for (const p of positions) {
        const actions = Number(p.actions);
        const brut = actions * dividendeParAction;
        const retenue = Math.round(brut * taux);
        const net = brut - retenue;
        totalReparti += brut;

        await client.query(
          `insert into dividendes
             (distribution_id, actionnaire_id, actions, montant_brut_fcfa, retenue_source_fcfa, montant_net_fcfa)
           values ($1, $2, $3, $4, $5, $6)`,
          [id, p.actionnaire_id, actions, brut, retenue, net],
        );
      }

      const reliquat = saisie.montantDistribueFcfa - totalReparti;

      await client.query(
        `update distributions
            set reserves_facultatives_fcfa = $2, report_a_nouveau_fcfa = $3,
                montant_distribue_fcfa = $4, taux_retenue_source = $5,
                date_arrete_registre = $6, actions_reparties = $7,
                dividende_par_action_fcfa = $8, montant_reparti_fcfa = $9, reliquat_fcfa = $10,
                assemblee_id = $11, resolution_id = $12, statut = 'calculee'
          where id = $1`,
        [
          id,
          saisie.reservesFacultativesFcfa ?? 0,
          // Le reliquat d'arrondi s'ajoute au report à nouveau saisi.
          (saisie.reportANouveauFcfa ?? 0) + reliquat,
          saisie.montantDistribueFcfa,
          taux,
          saisie.dateArreteRegistre,
          totalActions,
          dividendeParAction,
          totalReparti,
          reliquat,
          saisie.assembleeId ?? null,
          saisie.resolutionId ?? null,
        ],
      );

      await this.journaliser(client, par, 'distribution.calcul', id, {
        numero: d.numero,
        beneficiaires: positions.length,
        actions: totalActions,
        dividendeParAction,
        montantReparti: totalReparti,
        reliquat,
        taux,
      });

      this.logger.log(
        `${d.numero} calculée : ${dividendeParAction} FCFA/action sur ${totalActions} actions, reliquat ${reliquat} FCFA.`,
      );

      return {
        numero: d.numero,
        beneficiaires: positions.length,
        actionsReparties: totalActions,
        dividendeParAction,
        montantReparti: totalReparti,
        reliquat,
        message: `${positions.length} bénéficiaires, ${dividendeParAction} FCFA par action. Reliquat de ${reliquat} FCFA reporté à nouveau.`,
      };
    });
  }

  // --- Étape 3 : validation à deux -------------------------------------------

  /**
   * Valide la distribution. Le bouclage et l'interdiction de l'article 35.3
   * sont revérifiés par la base à ce moment ; le service ajoute le contrôle de
   * séparation des pouvoirs et l'exigence d'une résolution adoptée.
   */
  async valider(id: string, par: UtilisateurConnecte) {
    return this.db.transaction(async (client) => {
      const d = await this.charger(client, id);
      if (d.statut !== 'calculee') {
        throw new ErreurMetier('DISTRIBUTION_NON_CALCULEE', 409, `Statut actuel : ${d.statut}.`);
      }
      if (d.soumis_par === par.id) {
        throw new ErreurMetier('VALIDATION_PAR_SOUMETTEUR', 403);
      }
      if (!d.resolution_id) {
        throw new ErreurMetier(
          'RESOLUTION_REQUISE',
          422,
          "Aucune résolution d'assemblée n'est rattachée : la distribution serait un dividende fictif.",
        );
      }

      // La résolution doit être adoptée.
      const { rows: res } = await client.query<{ adoptee: boolean | null }>(
        'select adoptee from resolutions where id = $1',
        [d.resolution_id],
      );
      if (!res[0]?.adoptee) {
        throw new ErreurMetier(
          'RESOLUTION_NON_ADOPTEE',
          422,
          "La résolution rattachée n'a pas été adoptée.",
        );
      }

      // Le trigger de bouclage et l'interdiction 35.3 s'appliquent ici.
      await client.query(
        "update distributions set statut = 'validee', valide_par = $2, valide_at = now() where id = $1",
        [id, par.id],
      );

      await this.journaliser(client, par, 'distribution.validation', id, {
        numero: d.numero,
        soumisPar: d.soumis_par,
        montantReparti: d.montant_reparti_fcfa,
      });

      return { numero: d.numero, message: 'Distribution validée. Les lignes sont désormais figées.' };
    });
  }

  async rejeter(id: string, motif: string, par: UtilisateurConnecte) {
    return this.db.transaction(async (client) => {
      const d = await this.charger(client, id);
      if (d.statut !== 'calculee') {
        throw new ErreurMetier('DISTRIBUTION_NON_CALCULEE', 409);
      }
      await client.query(
        "update distributions set statut = 'projet', motif_rejet = $2 where id = $1",
        [id, motif],
      );
      await this.journaliser(client, par, 'distribution.rejet', id, { numero: d.numero, motif });
      return { numero: d.numero };
    });
  }

  // --- Étape 4 : paiement ----------------------------------------------------

  /** Pointe une ligne comme payée, avec sa référence. */
  async pointerPaiement(
    ligneId: string,
    saisie: { reference: string; datePaiement?: string | null },
    par: UtilisateurConnecte,
  ) {
    return this.db.transaction(async (client) => {
      const { rows } = await client.query<{
        distribution_id: string;
        statut_distribution: string;
        actionnaire_numero: string;
      }>(
        `select l.distribution_id, d.statut as statut_distribution, a.numero as actionnaire_numero
           from dividendes l
           join distributions d on d.id = l.distribution_id
           join actionnaires a on a.id = l.actionnaire_id
          where l.id = $1`,
        [ligneId],
      );
      const l = rows[0];
      if (!l) throw new ErreurMetier('DIVIDENDE_INTROUVABLE', 404);
      if (l.statut_distribution !== 'validee' && l.statut_distribution !== 'payee') {
        throw new ErreurMetier(
          'DISTRIBUTION_NON_VALIDEE',
          409,
          'Un paiement ne peut être pointé que sur une distribution validée.',
        );
      }

      await client.query(
        `update dividendes
            set statut = 'paye', reference_paiement = $2,
                date_paiement = coalesce($3, current_date)
          where id = $1`,
        [ligneId, saisie.reference, saisie.datePaiement ?? null],
      );

      // La campagne passe à « payee » quand toutes ses lignes le sont.
      const { rows: reste } = await client.query<{ n: string }>(
        "select count(*)::text as n from dividendes where distribution_id = $1 and statut <> 'paye'",
        [l.distribution_id],
      );
      if (Number(reste[0]!.n) === 0) {
        await client.query(
          "update distributions set statut = 'payee', date_paiement = current_date where id = $1",
          [l.distribution_id],
        );
      }

      await this.journaliser(client, par, 'dividende.paiement', l.distribution_id, {
        ligne: ligneId,
        actionnaire: l.actionnaire_numero,
        reference: saisie.reference,
      });

      return { toutesPayees: Number(reste[0]!.n) === 0 };
    });
  }

  // --- Export comptable ------------------------------------------------------

  /**
   * Export comptable au format CSV.
   * Une ligne par bénéficiaire : identité, coordonnées bancaires, brut, retenue,
   * net. Sert à alimenter la comptabilité et à préparer les virements.
   */
  async exportComptable(id: string): Promise<{ csv: string; numero: string }> {
    const d = await this.db.queryUn<{ numero: string; statut: string }>(
      'select numero, statut from distributions where id = $1',
      [id],
    );
    if (!d) throw new ErreurMetier('DISTRIBUTION_INTROUVABLE', 404);

    const lignes = await this.db.query<{
      actionnaire_numero: string;
      nom: string;
      prenoms: string | null;
      raison_sociale: string | null;
      banque: string | null;
      numero_compte: string | null;
      actions: number;
      montant_brut_fcfa: string;
      retenue_source_fcfa: string;
      montant_net_fcfa: string;
      statut: string;
      reference_paiement: string | null;
    }>(
      `select a.numero as actionnaire_numero, a.nom, a.prenoms, a.raison_sociale,
              a.banque, a.numero_compte,
              l.actions, l.montant_brut_fcfa, l.retenue_source_fcfa, l.montant_net_fcfa,
              l.statut, l.reference_paiement
         from dividendes l
         join actionnaires a on a.id = l.actionnaire_id
        where l.distribution_id = $1
        order by a.nom, a.prenoms`,
      [id],
    );

    // Point-virgule comme séparateur : le tableur français en fait le défaut,
    // et les montants n'ont pas de décimale à confondre avec lui.
    const echap = (v: string | null): string => {
      const s = (v ?? '').replace(/"/g, '""');
      return /[";\n]/.test(s) ? `"${s}"` : s;
    };
    const entete = [
      'Numero',
      'Nom',
      'Prenoms',
      'Raison sociale',
      'Banque',
      'Compte',
      'Actions',
      'Brut FCFA',
      'Retenue FCFA',
      'Net FCFA',
      'Statut',
      'Reference paiement',
    ].join(';');

    const corps = lignes.map((l) =>
      [
        l.actionnaire_numero,
        echap(l.nom),
        echap(l.prenoms),
        echap(l.raison_sociale),
        echap(l.banque),
        echap(l.numero_compte),
        l.actions,
        l.montant_brut_fcfa,
        l.retenue_source_fcfa,
        l.montant_net_fcfa,
        l.statut,
        echap(l.reference_paiement),
      ].join(';'),
    );

    // BOM UTF-8 : sans lui, Excel sous Windows affiche mal les accents.
    const csv = '﻿' + [entete, ...corps].join('\r\n') + '\r\n';
    return { csv, numero: d.numero };
  }

  // --- Interne ---------------------------------------------------------------

  private async charger(client: PoolClient, id: string) {
    const { rows } = await client.query('select * from distributions where id = $1 for update', [id]);
    if (!rows[0]) throw new ErreurMetier('DISTRIBUTION_INTROUVABLE', 404);
    return rows[0];
  }

  private async journaliser(
    client: PoolClient,
    par: UtilisateurConnecte,
    action: string,
    entiteId: string,
    donnees: Record<string, unknown>,
  ): Promise<void> {
    await client.query(
      `insert into journal_audit
         (utilisateur_id, role_utilisateur, action, entite, entite_id, donnees_apres)
       values ($1, $2, $3, 'distributions', $4, $5::jsonb)`,
      [par.id, par.role, action, entiteId, JSON.stringify(donnees)],
    );
  }
}
