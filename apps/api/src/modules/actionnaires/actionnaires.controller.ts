import { Controller, Get, Param, Query } from '@nestjs/common';
import { z } from 'zod';
import { ActionnairesService } from './actionnaires.service';
import { Roles, Utilisateur, type UtilisateurConnecte } from '../../common/auth';
import { reponse, reponsePaginee } from '../../common/reponse';

const listerSchema = z.object({
  recherche: z.string().trim().min(1).optional(),
  statut: z.enum(['actif', 'a_verifier', 'suspendu', 'decede', 'sorti']).optional(),
  page: z.coerce.number().int().positive().default(1),
  taille: z.coerce.number().int().positive().max(200).default(50),
});

@Controller('v1/actionnaires')
export class ActionnairesController {
  constructor(private readonly service: ActionnairesService) {}

  /** La liste complète du registre est réservée aux profils internes. */
  @Roles('admin_systeme', 'pdg', 'direction_financiere', 'secretariat_general', 'commissaire_aux_comptes')
  @Get()
  async lister(@Query() query: unknown) {
    const f = listerSchema.parse(query);
    const { elements, total } = await this.service.lister(f);
    return reponsePaginee('Liste des actionnaires.', elements, {
      page: f.page,
      taille: f.taille,
      total,
    });
  }

  /** Tout profil, mais un actionnaire ne voit que sa propre fiche. */
  @Get(':id')
  async parId(@Param('id') id: string, @Utilisateur() u: UtilisateurConnecte) {
    const a = await this.service.parId(z.string().uuid().parse(id), u);
    return reponse('Fiche actionnaire.', { actionnaire: a });
  }
}
