import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { AnomaliesService } from './anomalies.service';
import { Roles, Utilisateur, type UtilisateurConnecte } from '../../common/auth';
import { reponse } from '../../common/reponse';

const listerSchema = z.object({
  resolue: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  gravite: z.enum(['bloquant', 'avertissement', 'information']).optional(),
  type: z.string().optional(),
});

const resoudreSchema = z.object({
  resolution: z
    .string()
    .trim()
    .min(10, 'La justification doit être explicite (10 caractères minimum).')
    .max(2000),
});

@Controller('v1/anomalies')
@Roles('admin_systeme', 'secretariat_general', 'pdg', 'commissaire_aux_comptes')
export class AnomaliesController {
  constructor(private readonly service: AnomaliesService) {}

  @Get()
  async lister(@Query() query: unknown) {
    const f = listerSchema.parse(query);
    const elements = await this.service.lister(f);
    return reponse('Anomalies du registre.', { elements, total: elements.length });
  }

  @Get('synthese')
  async synthese() {
    return reponse('Synthèse des anomalies.', await this.service.synthese());
  }

  /** La résolution est réservée au Secrétariat Général et à l'administrateur. */
  @Roles('admin_systeme', 'secretariat_general')
  @Post(':id/resoudre')
  async resoudre(
    @Param('id') id: string,
    @Body() body: unknown,
    @Utilisateur() u: UtilisateurConnecte,
  ) {
    const { resolution } = resoudreSchema.parse(body);
    const r = await this.service.resoudre(z.coerce.number().int().parse(id), resolution, u);
    return reponse(
      r.actionnaireReactive
        ? 'Anomalie résolue. L’actionnaire repasse en statut actif.'
        : 'Anomalie résolue.',
      r,
    );
  }
}
