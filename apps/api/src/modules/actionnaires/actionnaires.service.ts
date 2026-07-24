import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../../database/database.service';
import { ErreurMetier } from '../../common/erreurs';
import type { UtilisateurConnecte } from '../../common/auth';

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
}
