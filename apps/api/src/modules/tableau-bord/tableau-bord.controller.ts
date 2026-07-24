import { Controller, Get } from '@nestjs/common';
import { DatabaseService } from '../../database/database.service';
import { Roles } from '../../common/auth';
import { reponse } from '../../common/reponse';

@Controller('v1/tableau-bord')
@Roles('admin_systeme', 'pdg', 'direction_financiere', 'secretariat_general', 'commissaire_aux_comptes')
export class TableauBordController {
  constructor(private readonly db: DatabaseService) {}

  @Get()
  async tableauBord() {
    const societe = await this.db.queryUn(
      `select denomination, forme_juridique, siege_social, ville, pays, rccm,
              capital_fcfa, nombre_actions, valeur_nominale_fcfa, devise
         from societe limit 1`,
    );

    const invariants = await this.db.queryUn('select * from v_controle_invariants');

    const repartition = await this.db.query(
      `select numero, nom, prenoms, raison_sociale, actions, valeur_fcfa, pourcentage_capital
         from v_repartition_capital
        where actions > 0
        order by actions desc
        limit 10`,
    );

    // Concentration : part cumulée des 10 premiers détenteurs.
    const concentration = await this.db.queryUn<{ top10: string }>(
      `select coalesce(sum(actions), 0)::text as top10
         from (select actions from v_repartition_capital order by actions desc limit 10) t`,
    );

    const mouvements = await this.db.query(
      `select nature, count(*)::int as nombre, sum(quantite)::int as actions
         from mouvements_titres group by nature order by nombre desc`,
    );

    const derniers = await this.db.query(
      `select m.numero, m.nature, m.quantite, m.date_effet,
              a.numero as actionnaire_numero, a.nom, a.prenoms
         from mouvements_titres m
         join actionnaires a on a.id = m.actionnaire_id
        order by m.date_enregistrement desc
        limit 10`,
    );

    const nbActions = Number((societe as { nombre_actions?: number })?.nombre_actions ?? 0);
    const top10 = Number(concentration?.top10 ?? 0);

    return reponse('Tableau de bord.', {
      societe,
      invariants,
      concentration: {
        top10Actions: top10,
        top10Pourcentage: nbActions ? Number(((top10 / nbActions) * 100).toFixed(2)) : 0,
      },
      repartition,
      mouvements,
      derniersMouvements: derniers,
    });
  }
}
