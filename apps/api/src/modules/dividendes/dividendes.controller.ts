import { Body, Controller, Get, Param, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { DividendesService } from './dividendes.service';
import { Roles, Utilisateur, type UtilisateurConnecte } from '../../common/auth';
import { reponse } from '../../common/reponse';

const uuid = z.string().uuid();
const fcfa = z.number().int().nonnegative();
const dateIso = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date attendue au format AAAA-MM-JJ.');

const CONSULTATION = [
  'admin_systeme',
  'pdg',
  'direction_financiere',
  'secretariat_general',
  'commissaire_aux_comptes',
] as const;

const creationSchema = z.object({
  exercice: z.number().int().min(2000).max(2100),
  dateClotureExercice: dateIso,
  beneficeNetFcfa: z.number().int(),
  pertesAnterieuresFcfa: fcfa.optional(),
  reportBeneficiaireFcfa: fcfa.optional(),
  reserveLegaleExistanteFcfa: fcfa.optional(),
  capitauxPropresFcfa: z.number().int(),
  reservesNonDistribuablesFcfa: fcfa.optional(),
});

const calculSchema = z.object({
  reservesFacultativesFcfa: fcfa.optional(),
  reportANouveauFcfa: fcfa.optional(),
  montantDistribueFcfa: fcfa,
  tauxRetenueSource: z.number().min(0).max(0.9999).optional(),
  dateArreteRegistre: dateIso,
  assembleeId: uuid.nullish(),
  resolutionId: uuid.nullish(),
});

const rejetSchema = z.object({
  motif: z.string().trim().min(10, 'Le motif du rejet doit être explicite.').max(2000),
});

const paiementSchema = z.object({
  reference: z.string().trim().min(1).max(200),
  datePaiement: dateIso.nullish(),
});

@Controller('v1/dividendes')
export class DividendesController {
  constructor(private readonly service: DividendesService) {}

  @Roles(...CONSULTATION)
  @Get()
  async lister() {
    const elements = await this.service.lister();
    return reponse('Campagnes de distribution.', { elements, total: elements.length });
  }

  @Roles(...CONSULTATION)
  @Get(':id')
  async parId(@Param('id') id: string) {
    const d = await this.service.parId(uuid.parse(id));
    return reponse('Campagne de distribution.', { distribution: d });
  }

  /** Export comptable CSV. */
  @Roles('admin_systeme', 'pdg', 'direction_financiere', 'commissaire_aux_comptes')
  @Get(':id/export')
  async exporter(@Param('id') id: string, @Res() res: Response): Promise<void> {
    const { csv, numero } = await this.service.exportComptable(uuid.parse(id));
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="dividendes-${numero}.csv"`,
      'Cache-Control': 'no-store, no-cache, must-revalidate, private',
    });
    res.end(csv);
  }

  // --- Écriture : Direction Financière et administrateur ---------------------

  /** Étape 1 : ouverture de la campagne et éléments comptables. */
  @Roles('admin_systeme', 'direction_financiere')
  @Post()
  async creer(@Body() body: unknown, @Utilisateur() u: UtilisateurConnecte) {
    const d = await this.service.creer(creationSchema.parse(body), u);
    return reponse(
      `Campagne ${d.numero} ouverte. Bénéfice distribuable : ${d.beneficeDistribuableFcfa} FCFA. ` +
        `Dotation légale suggérée : ${d.dotationReserveSuggeree} FCFA.`,
      { distribution: d },
    );
  }

  /** Étape 2 : calcul de la répartition. */
  @Roles('admin_systeme', 'direction_financiere')
  @Post(':id/calculer')
  async calculer(
    @Param('id') id: string,
    @Body() body: unknown,
    @Utilisateur() u: UtilisateurConnecte,
  ) {
    const r = await this.service.calculer(uuid.parse(id), calculSchema.parse(body), u);
    return reponse(r.message, r);
  }

  /**
   * Étape 3 : validation.
   * Le PDG et l'administrateur valident ; la Direction Financière, qui saisit,
   * ne peut pas valider sa propre campagne.
   */
  @Roles('admin_systeme', 'pdg', 'direction_financiere')
  @Post(':id/valider')
  async valider(@Param('id') id: string, @Utilisateur() u: UtilisateurConnecte) {
    const r = await this.service.valider(uuid.parse(id), u);
    return reponse(r.message, r);
  }

  @Roles('admin_systeme', 'pdg', 'direction_financiere')
  @Post(':id/rejeter')
  async rejeter(
    @Param('id') id: string,
    @Body() body: unknown,
    @Utilisateur() u: UtilisateurConnecte,
  ) {
    const { motif } = rejetSchema.parse(body);
    const r = await this.service.rejeter(uuid.parse(id), motif, u);
    return reponse(`Campagne ${r.numero} renvoyée en préparation.`, r);
  }

  /** Étape 4 : pointage d'un paiement. */
  @Roles('admin_systeme', 'direction_financiere')
  @Post('lignes/:ligneId/payer')
  async payer(
    @Param('ligneId') ligneId: string,
    @Body() body: unknown,
    @Utilisateur() u: UtilisateurConnecte,
  ) {
    const r = await this.service.pointerPaiement(uuid.parse(ligneId), paiementSchema.parse(body), u);
    return reponse(
      r.toutesPayees ? 'Paiement enregistré. La campagne est intégralement payée.' : 'Paiement enregistré.',
      r,
    );
  }
}
