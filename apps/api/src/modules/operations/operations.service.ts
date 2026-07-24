import { Injectable, Logger } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { DatabaseService } from '../../database/database.service';
import { ErreurMetier } from '../../common/erreurs';
import type { UtilisateurConnecte } from '../../common/auth';

export type TypeOperation =
  | 'souscription'
  | 'cession'
  | 'transfert'
  | 'donation'
  | 'succession'
  | 'annulation'
  | 'contre_passation';

export interface SaisieOperation {
  typeOperation: TypeOperation;
  actionnaireId: string;
  contrepartieId?: string | null;
  quantite: number;
  prixUnitaireFcfa?: number | null;
  dateOperation: string;
  dateEffet: string;
  referenceDocument?: string | null;
  observation?: string | null;
  mouvementSourceId?: string | null;
}

/**
 * Sens du mouvement produit au registre, par type d'opération.
 * Une annulation retire des titres ; tout le reste en attribue au bénéficiaire,
 * la contrepartie étant débitée par le trigger de la base.
 */
const SENS: Record<TypeOperation, 'entree' | 'sortie'> = {
  souscription: 'entree',
  cession: 'entree',
  transfert: 'entree',
  donation: 'entree',
  succession: 'entree',
  annulation: 'sortie',
  contre_passation: 'sortie',
};

@Injectable()
export class OperationsService {
  private readonly logger = new Logger(OperationsService.name);

  constructor(private readonly db: DatabaseService) {}

  // --- Soumission ------------------------------------------------------------

  async soumettre(s: SaisieOperation, par: UtilisateurConnecte) {
    if (!Number.isInteger(s.quantite) || s.quantite <= 0) {
      throw new ErreurMetier('QUANTITE_INVALIDE', 422);
    }

    return this.db.transaction(async (client) => {
      await this.verifierActionnaire(client, s.actionnaireId);
      if (s.contrepartieId) await this.verifierActionnaire(client, s.contrepartieId);

      // Contrôle de faisabilité au moment de la saisie. Il ne remplace pas la
      // vérification faite à la validation : la position peut avoir changé
      // entre les deux, et seule la base fait foi.
      const debiteur = s.contrepartieId ?? (SENS[s.typeOperation] === 'sortie' ? s.actionnaireId : null);
      if (debiteur) {
        const { rows } = await client.query<{ quantite: number }>(
          'select quantite from positions where actionnaire_id = $1',
          [debiteur],
        );
        const solde = rows[0]?.quantite ?? 0;
        if (solde < s.quantite) {
          throw new ErreurMetier(
            'SOLDE_INSUFFISANT',
            409,
            `Position actuelle : ${solde} action(s), opération portant sur ${s.quantite}.`,
          );
        }
      }

      const { rows } = await client.query(
        `insert into operations
           (type_operation, actionnaire_id, contrepartie_id, quantite, prix_unitaire_fcfa,
            date_operation, date_effet, reference_document, observation,
            mouvement_source_id, soumis_par)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         returning id, numero, statut`,
        [
          s.typeOperation,
          s.actionnaireId,
          s.contrepartieId ?? null,
          s.quantite,
          s.prixUnitaireFcfa ?? null,
          s.dateOperation,
          s.dateEffet,
          s.referenceDocument ?? null,
          s.observation ?? null,
          s.mouvementSourceId ?? null,
          par.id,
        ],
      );

      const op = rows[0]!;
      await this.journaliser(client, par, 'operation.soumission', op.id, {
        numero: op.numero,
        type: s.typeOperation,
        quantite: s.quantite,
      });

      return op;
    });
  }

  // --- Validation ------------------------------------------------------------

  /**
   * Applique l'opération au registre.
   *
   * Le mouvement, l'opération et la trace d'audit sont écrits dans la MÊME
   * transaction : si l'un échoue — solde devenu insuffisant, plafond de capital
   * atteint — rien n'est écrit et l'opération reste en attente.
   */
  async valider(id: string, par: UtilisateurConnecte) {
    return this.db.transaction(async (client) => {
      const op = await this.chargerPourDecision(client, id, par);

      const sens = SENS[op.type_operation as TypeOperation];
      const nature =
        op.type_operation === 'contre_passation' ? 'contre_passation' : op.type_operation;

      const { rows: mvt } = await client.query<{ id: string; numero: string; nouveau_solde: number }>(
        `insert into mouvements_titres
           (nature, actionnaire_id, sens, quantite, contrepartie_id,
            ancien_solde, nouveau_solde, prix_unitaire_fcfa, montant_total_fcfa,
            date_operation, date_effet, reference_document, observation,
            contre_passation_de, created_by)
         values ($1, $2, $3, $4, $5, 0, 0, $6, $7, $8, $9, $10, $11, $12, $13)
         returning id, numero, nouveau_solde`,
        [
          nature,
          op.actionnaire_id,
          sens,
          op.quantite,
          op.contrepartie_id,
          op.prix_unitaire_fcfa,
          op.prix_unitaire_fcfa === null ? null : Number(op.prix_unitaire_fcfa) * op.quantite,
          op.date_operation,
          op.date_effet,
          op.reference_document,
          op.observation,
          op.mouvement_source_id,
          par.id,
        ],
      );

      const m = mvt[0]!;

      await client.query(
        `update operations
            set statut = 'validee', valide_par = $2, valide_at = now(), mouvement_id = $3
          where id = $1`,
        [id, par.id, m.id],
      );

      await this.journaliser(client, par, 'operation.validation', id, {
        numero: op.numero,
        mouvement: m.numero,
        soumisPar: op.soumis_par,
      });

      this.logger.log(`Opération ${op.numero} validée — mouvement ${m.numero}.`);
      return { numero: op.numero, mouvement: m.numero, nouveauSolde: m.nouveau_solde };
    });
  }

  async rejeter(id: string, motif: string, par: UtilisateurConnecte) {
    return this.db.transaction(async (client) => {
      const op = await this.chargerPourDecision(client, id, par);

      await client.query(
        `update operations
            set statut = 'rejetee', valide_par = $2, valide_at = now(), motif_rejet = $3
          where id = $1`,
        [id, par.id, motif],
      );

      await this.journaliser(client, par, 'operation.rejet', id, {
        numero: op.numero,
        motif,
      });

      return { numero: op.numero };
    });
  }

  // --- Consultation ----------------------------------------------------------

  async lister(filtres: { statut?: string; actionnaireId?: string }) {
    const clauses: string[] = ['1=1'];
    const params: unknown[] = [];

    if (filtres.statut) {
      params.push(filtres.statut);
      clauses.push(`statut = $${params.length}`);
    }
    if (filtres.actionnaireId) {
      params.push(filtres.actionnaireId);
      clauses.push(
        `(id in (select id from operations
                  where actionnaire_id = $${params.length}
                     or contrepartie_id = $${params.length}))`,
      );
    }

    return this.db.query(
      `select * from v_operations
        where ${clauses.join(' and ')}
        order by case statut when 'soumise' then 0 else 1 end, soumis_at desc
        limit 200`,
      params,
    );
  }

  async enAttente() {
    return this.db.query(
      `select * from v_operations where statut = 'soumise' order by soumis_at asc`,
    );
  }

  // --- Interne ---------------------------------------------------------------

  private async verifierActionnaire(client: PoolClient, id: string): Promise<void> {
    const { rows } = await client.query<{ statut: string }>(
      'select statut from actionnaires where id = $1',
      [id],
    );
    if (!rows[0]) throw new ErreurMetier('ACTIONNAIRE_INTROUVABLE', 404);
  }

  /** Charge une opération en attente et vérifie qu'un second regard est possible. */
  private async chargerPourDecision(client: PoolClient, id: string, par: UtilisateurConnecte) {
    const { rows } = await client.query(
      'select * from operations where id = $1 for update',
      [id],
    );
    const op = rows[0];
    if (!op) throw new ErreurMetier('OPERATION_INTROUVABLE', 404);

    if (op.statut !== 'soumise') {
      throw new ErreurMetier(
        'OPERATION_DEJA_TRANCHEE',
        409,
        `Statut actuel : ${op.statut}.`,
      );
    }

    // Séparation des pouvoirs : celui qui saisit ne décide pas.
    if (op.soumis_par === par.id) {
      throw new ErreurMetier('VALIDATION_PAR_SOUMETTEUR', 403);
    }

    return op;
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
       values ($1, $2, $3, 'operations', $4, $5::jsonb)`,
      [par.id, par.role, action, entiteId, JSON.stringify(donnees)],
    );
  }
}
