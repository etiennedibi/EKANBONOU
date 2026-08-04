import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { z } from 'zod';
import { ActionnairesService } from './actionnaires.service';
import { ImportCoordonneesService } from './import-coordonnees.service';
import {
  changementStatutSchema,
  creationSchema,
  modificationSchema,
} from './actionnaires.dto';
import { Roles, Utilisateur, type UtilisateurConnecte } from '../../common/auth';
import { ErreurMetier } from '../../common/erreurs';
import { reponse, reponsePaginee } from '../../common/reponse';

const listerSchema = z.object({
  recherche: z.string().trim().min(1).optional(),
  statut: z.enum(['actif', 'a_verifier', 'suspendu', 'decede', 'sorti']).optional(),
  page: z.coerce.number().int().positive().default(1),
  taille: z.coerce.number().int().positive().max(200).default(50),
});

const INTERNES = [
  'admin_systeme',
  'pdg',
  'direction_financiere',
  'secretariat_general',
  'commissaire_aux_comptes',
  // Le trésorier gère les cotisations des mêmes personnes : il consulte le
  // registre des membres (sans droit d'écriture sur les actions).
  'tresorier',
] as const;

@Controller('v1/actionnaires')
export class ActionnairesController {
  constructor(
    private readonly service: ActionnairesService,
    private readonly importService: ImportCoordonneesService,
  ) {}

  /** La liste complète du registre est réservée aux profils internes. */
  @Roles(...INTERNES)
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

  // --- Complétude et import en masse -----------------------------------------
  // Déclarés AVANT la route :id pour ne pas être capturés par elle.

  /** Taux de complétude des coordonnées, global et par antenne. */
  @Roles(...INTERNES)
  @Get('completude')
  async completude() {
    const c = await this.importService.completude();
    return reponse('Complétude des coordonnées.', c);
  }

  /** Modèle CSV pré-rempli avec le numéro et l'identité de chaque actionnaire. */
  @Roles('admin_systeme', 'secretariat_general')
  @Get('modele-import')
  async modeleImport(@Res() res: Response): Promise<void> {
    const csv = await this.importService.modele();
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="modele-coordonnees-actionnaires.csv"',
      'Cache-Control': 'no-store',
    });
    res.end(csv);
  }

  /**
   * Import en masse des coordonnées.
   * `?simulation=true` (défaut) n'écrit rien et montre ce qui se passerait ;
   * `?simulation=false` applique réellement.
   */
  @Roles('admin_systeme', 'secretariat_general')
  @Post('import-coordonnees')
  @UseInterceptors(FileInterceptor('fichier', { limits: { fileSize: 5 * 1024 * 1024 } }))
  async importCoordonnees(
    @UploadedFile() fichier: Express.Multer.File | undefined,
    @Query('simulation') simulation: string | undefined,
    @Utilisateur() u: UtilisateurConnecte,
  ) {
    if (!fichier) throw new ErreurMetier('FICHIER_ABSENT', 400);
    const estSimulation = simulation !== 'false';
    const rapport = await this.importService.analyser(fichier.buffer, estSimulation, u);
    return reponse(
      estSimulation
        ? `Simulation : ${rapport.misAJour} fiche(s) seraient mises à jour, ${rapport.enErreur} en erreur.`
        : `${rapport.misAJour} fiche(s) mises à jour.`,
      { rapport },
    );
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
