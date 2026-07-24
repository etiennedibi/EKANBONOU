import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../../database/database.service';
import { ErreurMetier } from '../../common/erreurs';
import type { UtilisateurConnecte } from '../../common/auth';

@Injectable()
export class AnomaliesService {
  constructor(private readonly db: DatabaseService) {}

  async lister(filtres: { resolue?: boolean; gravite?: string; type?: string }) {
    const clauses: string[] = ['1=1'];
    const params: unknown[] = [];

    if (filtres.resolue !== undefined) {
      params.push(filtres.resolue);
      clauses.push(`an.resolue = $${params.length}`);
    }
    if (filtres.gravite) {
      params.push(filtres.gravite);
      clauses.push(`an.gravite = $${params.length}`);
    }
    if (filtres.type) {
      params.push(filtres.type);
      clauses.push(`an.type_anomalie = $${params.length}`);
    }

    return this.db.query(
      `select an.id, an.type_anomalie, an.gravite, an.description,
              an.valeur_attendue, an.valeur_trouvee, an.ligne_source, an.reference_source,
              an.resolue, an.resolution, an.resolue_at,
              a.id as actionnaire_id, a.numero as actionnaire_numero,
              a.nom, a.prenoms, a.statut as actionnaire_statut,
              coalesce(p.quantite, 0) as actions
         from import_anomalies an
         left join actionnaires a on a.id = an.actionnaire_id
         left join positions p on p.actionnaire_id = a.id
        where ${clauses.join(' and ')}
        order by an.resolue asc,
                 case an.gravite when 'bloquant' then 1 when 'avertissement' then 2 else 3 end,
                 an.ligne_source asc`,
      params,
    );
  }

  async synthese() {
    const parType = await this.db.query(
      `select type_anomalie, gravite,
              count(*) filter (where not resolue)::int as ouvertes,
              count(*) filter (where resolue)::int     as resolues
         from import_anomalies
        group by type_anomalie, gravite
        order by ouvertes desc`,
    );
    const invariants = await this.db.queryUn('select * from v_controle_invariants');
    return { parType, invariants };
  }

  /**
   * Résolution d'une anomalie.
   *
   * L'anomalie est marquée résolue avec sa justification, et l'actionnaire
   * repasse en statut « actif » si plus aucune anomalie ouverte ne le concerne.
   * Aucune donnée du registre n'est modifiée ici : corriger une position exige
   * un mouvement de contre-passation, opération distincte et tracée.
   */
  async resoudre(id: number, resolution: string, par: UtilisateurConnecte) {
    return this.db.transaction(async (client) => {
      const { rows } = await client.query<{ resolue: boolean; actionnaire_id: string | null }>(
        'select resolue, actionnaire_id from import_anomalies where id = $1 for update',
        [id],
      );
      const a = rows[0];
      if (!a) throw new ErreurMetier('ANOMALIE_INTROUVABLE', 404);
      if (a.resolue) throw new ErreurMetier('ANOMALIE_DEJA_RESOLUE', 409);

      await client.query(
        `update import_anomalies
            set resolue = true, resolution = $2, resolue_at = now(), resolue_par = $3
          where id = $1`,
        [id, resolution, par.id],
      );

      let actionnaireReactive = false;
      if (a.actionnaire_id) {
        const { rows: restantes } = await client.query<{ n: string }>(
          'select count(*)::text as n from import_anomalies where actionnaire_id = $1 and not resolue',
          [a.actionnaire_id],
        );
        if (Number(restantes[0]?.n ?? 0) === 0) {
          await client.query(
            `update actionnaires set statut = 'actif', updated_by = $2
              where id = $1 and statut = 'a_verifier'`,
            [a.actionnaire_id, par.id],
          );
          actionnaireReactive = true;
        }
      }

      await client.query(
        `insert into journal_audit (utilisateur_id, role_utilisateur, action, entite, entite_id, donnees_apres)
         values ($1, $2, 'anomalie.resolution', 'import_anomalies', null, $3::jsonb)`,
        [
          par.id,
          par.role,
          JSON.stringify({ anomalieId: id, resolution, actionnaireReactive }),
        ],
      );

      return { actionnaireReactive };
    });
  }
}
