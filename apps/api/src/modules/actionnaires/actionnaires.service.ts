import { Injectable } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { DatabaseService } from '../../database/database.service';
import { ErreurMetier } from '../../common/erreurs';
import type { UtilisateurConnecte } from '../../common/auth';
import {
  COLONNES,
  type Creation,
  type Modification,
} from './actionnaires.dto';

export interface FiltresActionnaires {
  recherche?: string;
  statut?: string;
  page: number;
  taille: number;
}

@Injectable()
export class ActionnairesService {
  constructor(private readonly db: DatabaseService) {}

  async lister(f: FiltresActionnaires) {
    const clauses: string[] = ["a.statut <> 'archive'"];
    const params: unknown[] = [];

    if (f.recherche) {
      params.push(`%${f.recherche}%`);
      clauses.push(
        `(unaccent(coalesce(a.nom,'') || ' ' || coalesce(a.prenoms,'') || ' ' ||
           coalesce(a.raison_sociale,'') || ' ' || a.numero) ilike unaccent($${params.length}))`,
      );
    }
    if (f.statut) {
      params.push(f.statut);
      clauses.push(`a.statut = $${params.length}`);
    }

    const where = `where ${clauses.join(' and ')}`;

    const total = await this.db.queryUn<{ n: string }>(
      `select count(*)::text as n from actionnaires a ${where}`,
      params,
    );

    params.push(f.taille, (f.page - 1) * f.taille);

    const elements = await this.db.query(
      `select a.id, a.numero, a.type_personne, a.nom, a.prenoms, a.raison_sociale,
              a.telephone, a.email, a.ville, a.statut, a.reference_source,
              coalesce(p.quantite, 0) as actions,
              coalesce(p.quantite, 0) * s.valeur_nominale_fcfa as valeur_fcfa,
              round(100.0 * coalesce(p.quantite, 0) / nullif(s.nombre_actions, 0), 4) as pourcentage_capital
         from actionnaires a
         cross join (select nombre_actions, valeur_nominale_fcfa from societe limit 1) s
         left join positions p on p.actionnaire_id = a.id
         ${where}
         order by coalesce(p.quantite, 0) desc, a.nom asc
         limit $${params.length - 1} offset $${params.length}`,
      params,
    );

    return { elements, total: Number(total?.n ?? 0) };
  }

  async parId(id: string, demandeur: UtilisateurConnecte) {
    // Un actionnaire ne consulte que sa propre fiche.
    if (demandeur.role === 'actionnaire' && demandeur.actionnaireId !== id) {
      throw new ErreurMetier('ACCES_REFUSE', 403);
    }

    const a = await this.db.queryUn(
      `select a.*, coalesce(p.quantite, 0) as actions,
              coalesce(p.quantite, 0) * s.valeur_nominale_fcfa as valeur_fcfa,
              round(100.0 * coalesce(p.quantite, 0) / nullif(s.nombre_actions, 0), 4) as pourcentage_capital
         from actionnaires a
         cross join (select nombre_actions, valeur_nominale_fcfa from societe limit 1) s
         left join positions p on p.actionnaire_id = a.id
        where a.id = $1`,
      [id],
    );
    if (!a) throw new ErreurMetier('ACTIONNAIRE_INTROUVABLE', 404);

    const mouvements = await this.db.query(
      `select m.id, m.numero, m.nature, m.sens, m.quantite, m.ancien_solde, m.nouveau_solde,
              m.prix_unitaire_fcfa, m.montant_total_fcfa, m.date_operation, m.date_effet,
              m.observation,
              c.numero as contrepartie_numero, c.nom as contrepartie_nom
         from mouvements_titres m
         left join actionnaires c on c.id = m.contrepartie_id
        where m.actionnaire_id = $1 or m.contrepartie_id = $1
        order by m.date_effet desc, m.numero desc`,
      [id],
    );

    const anomalies = await this.db.query(
      `select id, type_anomalie, gravite, description, valeur_attendue, valeur_trouvee, resolue
         from import_anomalies where actionnaire_id = $1 order by resolue asc, id asc`,
      [id],
    );

    return { ...a, mouvements, anomalies };
  }

  // --- Écriture --------------------------------------------------------------

  /**
   * Création d'une fiche.
   *
   * Une fiche naît sans aucune action : l'entrée au capital est un mouvement
   * de registre distinct, soumis à validation à deux. Créer un actionnaire ne
   * crée donc jamais de titres.
   */
  async creer(saisie: Creation, par: UtilisateurConnecte) {
    return this.db.transaction(async (client) => {
      await this.verifierUnicite(client, saisie, null);

      const colonnes: string[] = ['type_personne', 'date_entree', 'created_by', 'updated_by'];
      const valeurs: unknown[] = [saisie.typePersonne, new Date(), par.id, par.id];

      for (const [champ, colonne] of Object.entries(COLONNES)) {
        const v = (saisie as Record<string, unknown>)[champ];
        if (v !== undefined) {
          colonnes.push(colonne);
          valeurs.push(v ?? null);
        }
      }

      const jetons = valeurs.map((_, i) => `$${i + 1}`).join(', ');
      const { rows } = await client.query(
        `insert into actionnaires (${colonnes.join(', ')}) values (${jetons})
         returning id, numero, nom, prenoms, raison_sociale, statut`,
        valeurs,
      );

      const a = rows[0]!;
      await this.journaliser(client, par, 'actionnaire.creation', a.id, null, {
        numero: a.numero,
        nom: a.nom ?? a.raison_sociale,
        type: saisie.typePersonne,
      });

      return a;
    });
  }

  /**
   * Modification d'une fiche.
   *
   * L'état avant et après est consigné au journal d'audit : le cahier des
   * charges exige l'historique des modifications, et il doit être infalsifiable.
   */
  async modifier(id: string, saisie: Modification, par: UtilisateurConnecte) {
    return this.db.transaction(async (client) => {
      const { rows: avant } = await client.query(
        'select * from actionnaires where id = $1 for update',
        [id],
      );
      const ancien = avant[0];
      if (!ancien) throw new ErreurMetier('ACTIONNAIRE_INTROUVABLE', 404);

      const { motif, ...champs } = saisie;

      // Ne retenir que les champs réellement modifiés : un journal saturé de
      // valeurs inchangées ne se relit pas.
      const modifications: Record<string, { avant: unknown; apres: unknown }> = {};
      const affectations: string[] = [];
      const valeurs: unknown[] = [id];

      for (const [champ, colonne] of Object.entries(COLONNES)) {
        const v = (champs as Record<string, unknown>)[champ];
        if (v === undefined) continue;

        const actuel = ancien[colonne];
        const nouveau = v ?? null;
        const identique =
          actuel instanceof Date
            ? actuel.toISOString().slice(0, 10) === nouveau
            : String(actuel ?? '') === String(nouveau ?? '');
        if (identique) continue;

        valeurs.push(nouveau);
        affectations.push(`${colonne} = $${valeurs.length}`);
        modifications[colonne] = { avant: actuel, apres: nouveau };
      }

      if (affectations.length === 0) {
        throw new ErreurMetier('AUCUNE_MODIFICATION', 422);
      }

      await this.verifierUnicite(client, champs, id);

      valeurs.push(par.id);
      affectations.push(`updated_by = $${valeurs.length}`);

      const { rows } = await client.query(
        `update actionnaires set ${affectations.join(', ')} where id = $1
         returning id, numero, nom, prenoms, raison_sociale, statut`,
        valeurs,
      );

      await this.journaliser(
        client,
        par,
        'actionnaire.modification',
        id,
        Object.fromEntries(Object.entries(modifications).map(([k, v]) => [k, v.avant])),
        {
          motif,
          ...Object.fromEntries(Object.entries(modifications).map(([k, v]) => [k, v.apres])),
        },
      );

      return { ...rows[0], champsModifies: Object.keys(modifications) };
    });
  }

  /**
   * Changement de statut.
   *
   * Un actionnaire détenant encore des actions ne peut pas être déclaré sorti :
   * il faut d'abord que ses titres soient cédés par un mouvement de registre.
   */
  async changerStatut(
    id: string,
    statut: string,
    motif: string,
    dateSortie: string | null,
    par: UtilisateurConnecte,
  ) {
    return this.db.transaction(async (client) => {
      const { rows } = await client.query<{
        numero: string;
        statut: string;
        quantite: number | null;
      }>(
        `select a.numero, a.statut, p.quantite
           from actionnaires a
           left join positions p on p.actionnaire_id = a.id
          where a.id = $1 for update of a`,
        [id],
      );
      const a = rows[0];
      if (!a) throw new ErreurMetier('ACTIONNAIRE_INTROUVABLE', 404);

      if ((statut === 'sorti' || statut === 'archive') && (a.quantite ?? 0) > 0) {
        throw new ErreurMetier(
          'ACTIONNAIRE_DETIENT_ENCORE',
          409,
          `Cet actionnaire détient encore ${a.quantite} action(s). Ses titres doivent d'abord être cédés.`,
        );
      }

      await client.query(
        `update actionnaires
            set statut = $2, motif_statut = $3, date_sortie = $4, updated_by = $5
          where id = $1`,
        [id, statut, motif, dateSortie ?? null, par.id],
      );

      await this.journaliser(
        client,
        par,
        'actionnaire.changement_statut',
        id,
        { statut: a.statut },
        { statut, motif, numero: a.numero },
      );

      return { numero: a.numero, statut };
    });
  }

  /** Historique des modifications, reconstitué depuis le journal d'audit. */
  async historique(id: string) {
    return this.db.query(
      `select j.id, j.action, j.donnees_avant, j.donnees_apres, j.created_at,
              j.role_utilisateur, u.nom_complet as auteur
         from journal_audit j
         left join utilisateurs u on u.id = j.utilisateur_id
        where j.entite = 'actionnaires' and j.entite_id = $1
        order by j.id desc`,
      [id],
    );
  }

  // --- Interne ---------------------------------------------------------------

  /**
   * Un numéro de téléphone identifie une personne : deux fiches ne peuvent pas
   * le partager, sous peine de rattacher un compte d'accès au mauvais dossier.
   */
  private async verifierUnicite(
    client: PoolClient,
    saisie: Record<string, unknown>,
    exclureId: string | null,
  ): Promise<void> {
    const tel = saisie.telephone as string | null | undefined;
    if (!tel) return;

    const { rows } = await client.query<{ numero: string; nom: string | null }>(
      `select numero, nom from actionnaires
        where telephone = $1 and statut <> 'archive' and ($2::uuid is null or id <> $2)`,
      [tel, exclureId],
    );
    if (rows[0]) {
      throw new ErreurMetier(
        'TELEPHONE_DEJA_UTILISE',
        409,
        `Ce numéro est déjà rattaché à ${rows[0].numero} (${rows[0].nom ?? 'sans nom'}).`,
      );
    }
  }

  private async journaliser(
    client: PoolClient,
    par: UtilisateurConnecte,
    action: string,
    entiteId: string,
    avant: Record<string, unknown> | null,
    apres: Record<string, unknown>,
  ): Promise<void> {
    await client.query(
      `insert into journal_audit
         (utilisateur_id, role_utilisateur, action, entite, entite_id, donnees_avant, donnees_apres)
       values ($1, $2, $3, 'actionnaires', $4, $5::jsonb, $6::jsonb)`,
      [
        par.id,
        par.role,
        action,
        entiteId,
        avant ? JSON.stringify(avant) : null,
        JSON.stringify(apres),
      ],
    );
  }
}
