import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { ActionnairesService } from './actionnaires.service';
import {
  changementStatutSchema,
  creationSchema,
  modificationSchema,
} from './actionnaires.dto';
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

  /**
   * Historique des modifications, exigé par le cahier des charges.
   * Reconstitué depuis le journal d'audit, qui est append-only : cet
   * historique ne peut donc pas être maquillé après coup.
   */
  @Roles('admin_systeme', 'pdg', 'secretariat_general', 'commissaire_aux_comptes')
  @Get(':id/historique')
  async historique(@Param('id') id: string) {
    const elements = await this.service.historique(z.string().uuid().parse(id));
    return reponse('Historique des modifications.', { elements, total: elements.length });
  }

  // --- Écriture --------------------------------------------------------------

  /** Création d'une fiche. Elle naît sans aucune action détenue. */
  @Roles('admin_systeme', 'secretariat_general')
  @Post()
  async creer(@Body() body: unknown, @Utilisateur() u: UtilisateurConnecte) {
    const a = await this.service.creer(creationSchema.parse(body), u);
    return reponse(
      `Actionnaire ${a.numero} créé. Son entrée au capital reste à enregistrer par un mouvement de titres.`,
      { actionnaire: a },
    );
  }

  @Roles('admin_systeme', 'secretariat_general')
  @Patch(':id')
  async modifier(
    @Param('id') id: string,
    @Body() body: unknown,
    @Utilisateur() u: UtilisateurConnecte,
  ) {
    const a = await this.service.modifier(
      z.string().uuid().parse(id),
      modificationSchema.parse(body),
      u,
    );
    return reponse(
      `Fiche ${a.numero} mise à jour (${a.champsModifies.length} champ(s)).`,
      { actionnaire: a },
    );
  }

  @Roles('admin_systeme', 'secretariat_general')
  @Post(':id/statut')
  async changerStatut(
    @Param('id') id: string,
    @Body() body: unknown,
    @Utilisateur() u: UtilisateurConnecte,
  ) {
    const { statut, motif, dateSortie } = changementStatutSchema.parse(body);
    const r = await this.service.changerStatut(
      z.string().uuid().parse(id),
      statut,
      motif,
      dateSortie ?? null,
      u,
    );
    return reponse(`Statut de ${r.numero} porté à « ${r.statut} ».`, r);
  }
}
