import { Injectable, Logger } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { DatabaseService } from '../../database/database.service';
import { ErreurMetier } from '../../common/erreurs';
import type { UtilisateurConnecte } from '../../common/auth';

export type TypeAssemblee = 'ago' | 'age' | 'speciale';
export type ModePresence =
  | 'present'
  | 'represente'
  | 'correspondance'
  | 'visioconference'
  | 'absent';

@Injectable()
export class AssembleesService {
  private readonly logger = new Logger(AssembleesService.name);

  constructor(private readonly db: DatabaseService) {}

  // --- Consultation ----------------------------------------------------------

  async lister(statut?: string) {
    const params: unknown[] = [];
    let where = '';
    if (statut) {
      params.push(statut);
      where = 'where statut = $1';
    }
    return this.db.query(
      `select * from v_assemblees ${where} order by date_assemblee desc limit 100`,
      params,
    );
  }

  async parId(id: string) {
    const a = await this.db.queryUn(`select * from v_assemblees where id = $1`, [id]);
    if (!a) throw new ErreurMetier('ASSEMBLEE_INTROUVABLE', 404);

    const resolutions = await this.db.query(
      `select * from resolutions where assemblee_id = $1 order by numero_ordre`,
      [id],
    );

    const presences = await this.db.query(
      `select p.*, a.numero as actionnaire_numero, a.nom, a.prenoms,
              m.numero as mandataire_numero, m.nom as mandataire_nom_registre
         from presences p
         join actionnaires a on a.id = p.actionnaire_id
         left join actionnaires m on m.id = p.mandataire_id
        where p.assemblee_id = $1
        order by a.nom`,
      [id],
    );

    return { ...a, resolutions, presences };
  }

  /** État de la joignabilité : condition de possibilité d'une convocation régulière. */
  async joignabilite() {
    return this.db.queryUn('select * from v_joignabilite');
  }

  // --- Cycle de vie ----------------------------------------------------------

  async creer(
    saisie: {
      typeAssemblee: TypeAssemblee;
      intitule: string;
      exerciceConcerne?: number | null;
      dateAssemblee: string;
      lieu: string;
      ordreDuJour?: string | null;
      rangConvocation?: number;
      assembleePrecedenteId?: string | null;
    },
    par: UtilisateurConnecte,
  ) {
    return this.db.transaction(async (client) => {
      const { rows } = await client.query(
        `insert into assemblees
           (type_assemblee, intitule, exercice_concerne, date_assemblee, lieu,
            ordre_du_jour, rang_convocation, assemblee_precedente_id, created_by)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         returning id, numero, type_assemblee, date_assemblee, date_arrete_registre,
                   quorum_requis_fraction, statut`,
        [
          saisie.typeAssemblee,
          saisie.intitule,
          saisie.exerciceConcerne ?? null,
          saisie.dateAssemblee,
          saisie.lieu,
          saisie.ordreDuJour ?? null,
          saisie.rangConvocation ?? 1,
          saisie.assembleePrecedenteId ?? null,
          par.id,
        ],
      );

      const ag = rows[0]!;
      await this.journaliser(client, par, 'assemblee.creation', ag.id, {
        numero: ag.numero,
        type: saisie.typeAssemblee,
        date: saisie.dateAssemblee,
      });
      return ag;
    });
  }

  /**
   * Convocation.
   *
   * Deux effets indissociables : le corps électoral est SCELLÉ à la date
   * d'arrêté, et une ligne de convocation est ouverte par actionnaire pour
   * porter la preuve de notification.
   *
   * Le corps électoral est reconstruit depuis le registre à la date d'arrêté,
   * et non depuis les positions courantes : une cession survenue entre-temps ne
   * doit ni ajouter ni retirer de voix.
   */
  async convoquer(id: string, par: UtilisateurConnecte) {
    return this.db.transaction(async (client) => {
      const ag = await this.charger(client, id);
      if (ag.statut !== 'projet') {
        throw new ErreurMetier(
          'ASSEMBLEE_DEJA_CONVOQUEE',
          409,
          `Statut actuel : ${ag.statut}.`,
        );
      }

      // Délai statutaire : 15 jours sur première convocation, 6 sur les
      // suivantes (art. 29.1). Un délai plus court rend la convocation
      // irrégulière et la délibération attaquable.
      const joursRequis = ag.rang_convocation === 1 ? 15 : 6;
      const joursRestants = Math.floor(
        (new Date(ag.date_assemblee).getTime() - Date.now()) / 86_400_000,
      );
      if (joursRestants < joursRequis) {
        throw new ErreurMetier(
          'DELAI_CONVOCATION_INSUFFISANT',
          422,
          `Les statuts imposent ${joursRequis} jours au moins avant l'assemblée ; il en reste ${joursRestants}.`,
        );
      }

      // Positions reconstruites à la date d'arrêté du registre.
      const { rows: corps } = await client.query<{ actionnaire_id: string; actions: string }>(
        `select actionnaire_id, sum(mouvement)::text as actions
           from (
             -- Titres entrés ou sortis au nom de l'actionnaire lui-même
             select actionnaire_id,
                    case when sens = 'entree' then quantite else -quantite end as mouvement
               from mouvements_titres
              where date_effet <= $1
             union all
             -- Titres sortis en tant que cédant d'une cession
             select contrepartie_id as actionnaire_id, -quantite as mouvement
               from mouvements_titres
              where contrepartie_id is not null and date_effet <= $1
           ) t
          where actionnaire_id is not null
          group by actionnaire_id
         having sum(mouvement) > 0`,
        [ag.date_arrete_registre],
      );

      if (corps.length === 0) {
        throw new ErreurMetier(
          'CORPS_ELECTORAL_VIDE',
          422,
          `Aucun actionnaire ne détenait d'actions au ${ag.date_arrete_registre}.`,
        );
      }

      let totalActions = 0;
      for (const c of corps) {
        const n = Number(c.actions);
        totalActions += n;
        // Une action ordinaire donne une voix : catégorie unique, actions
        // entièrement libérées (statuts art. 7).
        await client.query(
          `insert into corps_electoral (assemblee_id, actionnaire_id, actions, voix)
           values ($1, $2, $3, $3)`,
          [id, c.actionnaire_id, n],
        );
      }

      // Une ligne de convocation par actionnaire, en attente d'envoi. Le canal
      // est choisi selon ce que l'on sait de chacun.
      const { rows: canaux } = await client.query<{
        actionnaire_id: string;
        canal: string;
        destinataire: string | null;
      }>(
        `select c.actionnaire_id,
                case
                  when a.accord_courriel and a.email is not null and a.email <> '' then 'courriel'
                  when a.adresse is not null and a.adresse <> ''                   then 'lettre_recommandee'
                  else 'non_joignable'
                end as canal,
                case
                  when a.accord_courriel and a.email is not null and a.email <> '' then a.email
                  when a.adresse is not null and a.adresse <> ''                   then a.adresse
                  else null
                end as destinataire
           from corps_electoral c
           join actionnaires a on a.id = c.actionnaire_id
          where c.assemblee_id = $1`,
        [id],
      );

      for (const c of canaux) {
        await client.query(
          `insert into convocations (assemblee_id, actionnaire_id, canal, destinataire, statut, created_by)
           values ($1, $2, $3, $4, $5, $6)`,
          [
            id,
            c.actionnaire_id,
            c.canal,
            c.destinataire,
            c.canal === 'non_joignable' ? 'non_joignable' : 'a_envoyer',
            par.id,
          ],
        );
      }

      const nonJoignables = canaux.filter((c) => c.canal === 'non_joignable').length;

      await client.query(
        `update assemblees
            set statut = 'convoquee', convoquee_at = now(), actions_ayant_droit = $2
          where id = $1`,
        [id, totalActions],
      );

      await this.journaliser(client, par, 'assemblee.convocation', id, {
        numero: ag.numero,
        inscrits: corps.length,
        actions: totalActions,
        nonJoignables,
        dateArrete: ag.date_arrete_registre,
      });

      this.logger.log(
        `${ag.numero} convoquée — ${corps.length} inscrits, ${totalActions} actions, ${nonJoignables} non joignables.`,
      );

      return {
        numero: ag.numero,
        inscrits: corps.length,
        actionsAyantDroit: totalActions,
        nonJoignables,
        dateArrete: ag.date_arrete_registre,
      };
    });
  }

  /**
   * Ouverture de la séance.
   * Le quorum est constaté à cet instant, sur la feuille de présence, et figé.
   */
  async ouvrir(id: string, bureau: {
    presidentNom: string;
    scrutateur1Nom: string;
    scrutateur2Nom: string;
    secretaireNom: string;
  }, par: UtilisateurConnecte) {
    return this.db.transaction(async (client) => {
      const ag = await this.charger(client, id);
      if (ag.statut !== 'convoquee') {
        throw new ErreurMetier('ASSEMBLEE_NON_CONVOQUEE', 409, `Statut actuel : ${ag.statut}.`);
      }

      const { rows } = await client.query<{ representees: string }>(
        `select coalesce(sum(voix), 0)::text as representees
           from presences where assemblee_id = $1 and mode <> 'absent'`,
        [id],
      );
      const representees = Number(rows[0]!.representees);
      const ayantDroit = Number(ag.actions_ayant_droit);
      const fraction = Number(ag.quorum_requis_fraction);
      const requises = Math.ceil(ayantDroit * fraction);
      const atteint = representees >= requises;

      await client.query(
        `update assemblees
            set statut = $2, ouverte_at = now(), actions_representees = $3, quorum_atteint = $4,
                president_nom = $5, scrutateur_1_nom = $6, scrutateur_2_nom = $7, secretaire_nom = $8
          where id = $1`,
        [
          id,
          atteint ? 'ouverte' : 'sans_quorum',
          representees,
          atteint,
          bureau.presidentNom,
          bureau.scrutateur1Nom,
          bureau.scrutateur2Nom,
          bureau.secretaireNom,
        ],
      );

      await this.journaliser(client, par, 'assemblee.ouverture', id, {
        numero: ag.numero,
        representees,
        requises,
        quorumAtteint: atteint,
      });

      return {
        numero: ag.numero,
        actionsAyantDroit: ayantDroit,
        actionsRepresentees: representees,
        actionsRequises: requises,
        fractionRequise: fraction,
        quorumAtteint: atteint,
        message: atteint
          ? 'Quorum atteint : l’assemblée peut délibérer.'
          : `Quorum non atteint (${representees} voix sur ${requises} requises). L’assemblée doit être reconvoquée.`,
      };
    });
  }

  async clore(id: string, par: UtilisateurConnecte) {
    return this.db.transaction(async (client) => {
      const ag = await this.charger(client, id);
      if (ag.statut !== 'ouverte') {
        throw new ErreurMetier('ASSEMBLEE_NON_OUVERTE', 409, `Statut actuel : ${ag.statut}.`);
      }

      const { rows } = await client.query<{ n: string }>(
        'select count(*)::text as n from resolutions where assemblee_id = $1 and cloture_at is null',
        [id],
      );
      if (Number(rows[0]!.n) > 0) {
        throw new ErreurMetier(
          'RESOLUTIONS_EN_COURS',
          409,
          `${rows[0]!.n} résolution(s) dont le scrutin n'est pas clos.`,
        );
      }

      await client.query(
        "update assemblees set statut = 'close', close_at = now() where id = $1",
        [id],
      );
      await this.journaliser(client, par, 'assemblee.cloture', id, { numero: ag.numero });

      return { numero: ag.numero };
    });
  }

  // --- Résolutions -----------------------------------------------------------

  async ajouterResolution(
    assembleeId: string,
    saisie: { intitule: string; texte?: string | null; typeMajorite?: string },
    par: UtilisateurConnecte,
  ) {
    return this.db.transaction(async (client) => {
      const ag = await this.charger(client, assembleeId);
      if (!['projet', 'convoquee', 'ouverte'].includes(ag.statut)) {
        throw new ErreurMetier('ASSEMBLEE_CLOSE', 409);
      }

      const { rows: rang } = await client.query<{ suivant: number }>(
        'select coalesce(max(numero_ordre), 0) + 1 as suivant from resolutions where assemblee_id = $1',
        [assembleeId],
      );

      // La majorité par défaut découle du type d'assemblée : simple en AGO
      // (art. 30.1.2), deux tiers en AGE et assemblée spéciale (art. 31.2, 32.2).
      const majorite =
        saisie.typeMajorite ?? (ag.type_assemblee === 'ago' ? 'simple' : 'deux_tiers');

      const { rows } = await client.query(
        `insert into resolutions (assemblee_id, numero_ordre, intitule, texte, type_majorite)
         values ($1, $2, $3, $4, $5)
         returning id, numero_ordre, intitule, type_majorite`,
        [assembleeId, rang[0]!.suivant, saisie.intitule, saisie.texte ?? null, majorite],
      );

      await this.journaliser(client, par, 'resolution.creation', assembleeId, {
        resolution: rows[0]!.numero_ordre,
        intitule: saisie.intitule,
      });

      return rows[0];
    });
  }

  /**
   * Clôture d'un scrutin.
   *
   * La majorité se calcule sur les voix EXPRIMÉES — pour et contre. Les
   * abstentions et bulletins blancs en sont exclus (art. 30.1.2, 31.2, 32.2).
   * Les compter fausserait le résultat dans le sens du rejet.
   */
  async cloreResolution(resolutionId: string, par: UtilisateurConnecte) {
    return this.db.transaction(async (client) => {
      const { rows: res } = await client.query(
        `select r.*, a.statut as statut_assemblee, a.numero as numero_assemblee
           from resolutions r join assemblees a on a.id = r.assemblee_id
          where r.id = $1 for update of r`,
        [resolutionId],
      );
      const r = res[0];
      if (!r) throw new ErreurMetier('RESOLUTION_INTROUVABLE', 404);
      if (r.cloture_at) throw new ErreurMetier('SCRUTIN_DEJA_CLOS', 409);
      if (r.statut_assemblee !== 'ouverte') {
        throw new ErreurMetier('ASSEMBLEE_NON_OUVERTE', 409);
      }

      const { rows: d } = await client.query<{
        pour: string;
        contre: string;
        abstention: string;
      }>(
        `select coalesce(sum(voix) filter (where sens = 'pour'), 0)::text       as pour,
                coalesce(sum(voix) filter (where sens = 'contre'), 0)::text     as contre,
                coalesce(sum(voix) filter (where sens = 'abstention'), 0)::text as abstention
           from votes where resolution_id = $1`,
        [resolutionId],
      );

      const pour = Number(d[0]!.pour);
      const contre = Number(d[0]!.contre);
      const abstention = Number(d[0]!.abstention);
      const exprimees = pour + contre;

      // Voix totales présentes, pour l'unanimité (art. 31.2 : « unanimité des
      // membres présents ou représentés »).
      const { rows: pres } = await client.query<{ total: string }>(
        `select coalesce(sum(voix), 0)::text as total
           from presences where assemblee_id = $1 and mode <> 'absent'`,
        [r.assemblee_id],
      );
      const presentes = Number(pres[0]!.total);

      let adoptee: boolean;
      switch (r.type_majorite) {
        case 'unanimite':
          adoptee = presentes > 0 && pour === presentes;
          break;
        case 'deux_tiers':
          adoptee = exprimees > 0 && pour * 3 >= exprimees * 2;
          break;
        default:
          adoptee = exprimees > 0 && pour * 2 > exprimees;
      }

      await client.query(
        `update resolutions
            set voix_pour = $2, voix_contre = $3, voix_abstention = $4,
                voix_exprimees = $5, adoptee = $6, cloture_at = now(), cloture_par = $7
          where id = $1`,
        [resolutionId, pour, contre, abstention, exprimees, adoptee, par.id],
      );

      await this.journaliser(client, par, 'resolution.cloture', r.assemblee_id, {
        resolution: r.numero_ordre,
        pour,
        contre,
        abstention,
        exprimees,
        adoptee,
      });

      return {
        numeroOrdre: r.numero_ordre,
        intitule: r.intitule,
        typeMajorite: r.type_majorite,
        pour,
        contre,
        abstention,
        exprimees,
        adoptee,
        message: adoptee ? 'Résolution adoptée.' : 'Résolution rejetée.',
      };
    });
  }

  // --- Présences -------------------------------------------------------------

  async enregistrerPresence(
    assembleeId: string,
    saisie: {
      actionnaireId: string;
      mode: ModePresence;
      mandataireId?: string | null;
      mandataireNom?: string | null;
      procurationReference?: string | null;
    },
    par: UtilisateurConnecte,
  ) {
    return this.db.transaction(async (client) => {
      const ag = await this.charger(client, assembleeId);
      if (!['convoquee', 'ouverte'].includes(ag.statut)) {
        throw new ErreurMetier(
          'ASSEMBLEE_NON_CONVOQUEE',
          409,
          `La feuille de présence n'est ouverte qu'entre la convocation et la clôture. Statut : ${ag.statut}.`,
        );
      }

      const { rows: corps } = await client.query<{ actions: number; voix: number }>(
        'select actions, voix from corps_electoral where assemblee_id = $1 and actionnaire_id = $2',
        [assembleeId, saisie.actionnaireId],
      );
      if (!corps[0]) {
        throw new ErreurMetier(
          'HORS_CORPS_ELECTORAL',
          422,
          `Cet actionnaire ne détenait pas d'actions au ${ag.date_arrete_registre}.`,
        );
      }

      const { rows } = await client.query(
        `insert into presences
           (assemblee_id, actionnaire_id, mode, mandataire_id, mandataire_nom,
            procuration_reference, actions, voix, emarge_at, created_by)
         values ($1, $2, $3, $4, $5, $6, $7, $8, now(), $9)
         on conflict (assemblee_id, actionnaire_id) do update
            set mode = excluded.mode,
                mandataire_id = excluded.mandataire_id,
                mandataire_nom = excluded.mandataire_nom,
                procuration_reference = excluded.procuration_reference,
                emarge_at = now()
         returning id, mode, voix`,
        [
          assembleeId,
          saisie.actionnaireId,
          saisie.mode,
          saisie.mandataireId ?? null,
          saisie.mandataireNom ?? null,
          saisie.procurationReference ?? null,
          corps[0].actions,
          corps[0].voix,
          par.id,
        ],
      );

      return rows[0];
    });
  }

  // --- Votes -----------------------------------------------------------------

  /**
   * Saisie d'un bulletin en séance.
   * Les contrôles de fond — séance ouverte, scrutin non clos, appartenance au
   * corps électoral, présence, voix disponibles, unicité — sont portés par la
   * base : ils tiendraient même si cette méthode était contournée.
   */
  async voter(
    resolutionId: string,
    saisie: { actionnaireId: string; sens: 'pour' | 'contre' | 'abstention'; voix?: number },
    par: UtilisateurConnecte,
  ) {
    return this.db.transaction(async (client) => {
      const { rows: r } = await client.query<{ assemblee_id: string; numero_ordre: number }>(
        'select assemblee_id, numero_ordre from resolutions where id = $1',
        [resolutionId],
      );
      if (!r[0]) throw new ErreurMetier('RESOLUTION_INTROUVABLE', 404);

      const { rows: corps } = await client.query<{ voix: number }>(
        'select voix from corps_electoral where assemblee_id = $1 and actionnaire_id = $2',
        [r[0].assemblee_id, saisie.actionnaireId],
      );
      if (!corps[0]) throw new ErreurMetier('HORS_CORPS_ELECTORAL', 422);

      const { rows } = await client.query(
        `insert into votes (resolution_id, actionnaire_id, sens, voix, saisi_par)
         values ($1, $2, $3, $4, $5)
         on conflict (resolution_id, actionnaire_id) do update
            set sens = excluded.sens, voix = excluded.voix,
                saisi_par = excluded.saisi_par, saisi_at = now()
         returning id, sens, voix`,
        [resolutionId, saisie.actionnaireId, saisie.sens, saisie.voix ?? corps[0].voix, par.id],
      );

      return rows[0];
    });
  }

  // --- Convocations ----------------------------------------------------------

  async listerConvocations(assembleeId: string) {
    return this.db.query(
      `select c.*, a.numero as actionnaire_numero, a.nom, a.prenoms,
              a.email, a.adresse, a.accord_courriel
         from convocations c
         join actionnaires a on a.id = c.actionnaire_id
        where c.assemblee_id = $1
        order by c.statut, a.nom`,
      [assembleeId],
    );
  }

  /** Consigne la preuve d'envoi d'une convocation. */
  async attesterConvocation(
    id: string,
    saisie: { statut: string; referencePreuve?: string | null; motifEchec?: string | null },
    par: UtilisateurConnecte,
  ) {
    return this.db.transaction(async (client) => {
      const { rows } = await client.query(
        `update convocations
            set statut = $2,
                reference_preuve = coalesce($3, reference_preuve),
                motif_echec = $4,
                envoyee_at = case when $2 in ('envoyee','remise') then coalesce(envoyee_at, now()) else envoyee_at end,
                remise_at  = case when $2 = 'remise' then now() else remise_at end
          where id = $1
         returning id, assemblee_id, statut, canal`,
        [id, saisie.statut, saisie.referencePreuve ?? null, saisie.motifEchec ?? null],
      );
      if (!rows[0]) throw new ErreurMetier('CONVOCATION_INTROUVABLE', 404);

      await this.journaliser(client, par, 'convocation.preuve', rows[0].assemblee_id, {
        convocation: id,
        statut: saisie.statut,
        canal: rows[0].canal,
        reference: saisie.referencePreuve,
      });

      return rows[0];
    });
  }

  // --- Interne ---------------------------------------------------------------

  private async charger(client: PoolClient, id: string) {
    const { rows } = await client.query('select * from assemblees where id = $1 for update', [id]);
    if (!rows[0]) throw new ErreurMetier('ASSEMBLEE_INTROUVABLE', 404);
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
       values ($1, $2, $3, 'assemblees', $4, $5::jsonb)`,
      [par.id, par.role, action, entiteId, JSON.stringify(donnees)],
    );
  }
}
