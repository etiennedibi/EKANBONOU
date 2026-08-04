import { Controller, Get } from '@nestjs/common';
import { CotisationsService } from '../cotisations/cotisations.service';
import { PretsService } from '../prets/prets.service';
import { SolidariteService } from '../solidarite/solidarite.service';
import { Roles } from '../../common/auth';
import { reponse } from '../../common/reponse';

/**
 * Synthèse de l'association : agrège cotisations, caisse, prêts et fonds de
 * solidarité en un seul tableau, avec les alertes (§13 du cahier des charges).
 * Réutilise les tableaux de bord de chaque module — une seule source de vérité.
 */
@Controller('v1/association')
@Roles('admin_systeme', 'pdg', 'tresorier', 'secretariat_general', 'commissaire_aux_comptes')
export class AssociationController {
  constructor(
    private readonly cotisations: CotisationsService,
    private readonly prets: PretsService,
    private readonly solidarite: SolidariteService,
  ) {}

  @Get('synthese')
  async synthese() {
    const [cot, pr, sol] = await Promise.all([
      this.cotisations.tableauBord(),
      this.prets.tableauBord(),
      this.solidarite.tableauBord(),
    ]);

    const c = cot as {
      membres: { total_membres: number; membres_en_retard: number; membres_a_jour: number };
      cotisations: { total_encaisse_fcfa: string; total_impaye_fcfa: string };
      caisse: { solde_fcfa: string };
    };
    const p = pr as {
      prets_en_cours: number; prets_en_retard: number; demandes: number;
      total_accorde_fcfa: string; total_a_recouvrer_fcfa: string; echeances_a_venir_30j: number;
    } | null;
    const s = sol as {
      solde_fonds_fcfa: string; total_aides_fcfa: string;
      membres_en_retard: number; aides_en_attente: number; beneficiaires: number;
    } | null;

    // Alertes : uniquement celles qui appellent une action.
    const alertes: { niveau: 'rouge' | 'ambre'; libelle: string; nombre: number }[] = [];
    if (c.membres.membres_en_retard > 0)
      alertes.push({ niveau: 'rouge', libelle: 'membre(s) en retard de cotisation', nombre: c.membres.membres_en_retard });
    if ((p?.prets_en_retard ?? 0) > 0)
      alertes.push({ niveau: 'rouge', libelle: 'prêt(s) en retard de remboursement', nombre: p!.prets_en_retard });
    if ((s?.membres_en_retard ?? 0) > 0)
      alertes.push({ niveau: 'ambre', libelle: 'membre(s) en retard de contribution au fonds', nombre: s!.membres_en_retard });
    if ((p?.echeances_a_venir_30j ?? 0) > 0)
      alertes.push({ niveau: 'ambre', libelle: 'échéance(s) de prêt dans les 30 jours', nombre: p!.echeances_a_venir_30j });
    if ((p?.demandes ?? 0) > 0)
      alertes.push({ niveau: 'ambre', libelle: 'demande(s) de prêt à instruire', nombre: p!.demandes });
    if ((s?.aides_en_attente ?? 0) > 0)
      alertes.push({ niveau: 'ambre', libelle: 'demande(s) d’aide à instruire', nombre: s!.aides_en_attente });

    return reponse('Synthèse de l’association.', {
      membres: c.membres,
      cotisations: c.cotisations,
      caisse: c.caisse,
      prets: p,
      solidarite: s,
      alertes,
    });
  }
}
