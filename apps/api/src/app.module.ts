import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { DatabaseModule } from './database/database.module';
import { AuthModule } from './modules/auth/auth.module';
import { ActionnairesController } from './modules/actionnaires/actionnaires.controller';
import { ActionnairesService } from './modules/actionnaires/actionnaires.service';
import { ImportCoordonneesService } from './modules/actionnaires/import-coordonnees.service';
import { AnomaliesController } from './modules/anomalies/anomalies.controller';
import { AnomaliesService } from './modules/anomalies/anomalies.service';
import { TableauBordController } from './modules/tableau-bord/tableau-bord.controller';
import { OperationsController } from './modules/operations/operations.controller';
import { OperationsService } from './modules/operations/operations.service';
import { DocumentsController } from './modules/documents/documents.controller';
import { DocumentsService } from './modules/documents/documents.service';
import { PiecesService } from './modules/documents/pieces.service';
import { StockageService } from './modules/documents/stockage.service';
import { AssembleePdfService } from './modules/documents/assemblee-pdf.service';
import { CarteService } from './modules/documents/carte.service';
import { RecuService } from './modules/documents/recu.service';
import { PretsPdfService } from './modules/documents/prets-pdf.service';
import {
  AssembleesController,
  ResolutionsController,
} from './modules/assemblees/assemblees.controller';
import { AssembleesService } from './modules/assemblees/assemblees.service';
import { DividendesController } from './modules/dividendes/dividendes.controller';
import { DividendesService } from './modules/dividendes/dividendes.service';
import { SanteController } from './modules/sante/sante.controller';
import { PublicController } from './modules/public/public.controller';
import { CotisationsController } from './modules/cotisations/cotisations.controller';
import { CotisationsService } from './modules/cotisations/cotisations.service';
import { PretsController } from './modules/prets/prets.controller';
import { PretsService } from './modules/prets/prets.service';
import { SolidariteController } from './modules/solidarite/solidarite.controller';
import { SolidariteService } from './modules/solidarite/solidarite.service';
import { AssociationController } from './modules/association/association.controller';
import { JwtGuard, RolesGuard } from './common/auth';

@Module({
  imports: [DatabaseModule, AuthModule],
  controllers: [
    SanteController,
    PublicController,
    CotisationsController,
    PretsController,
    SolidariteController,
    AssociationController,
    ActionnairesController,
    AnomaliesController,
    TableauBordController,
    OperationsController,
    DocumentsController,
    AssembleesController,
    ResolutionsController,
    DividendesController,
  ],
  providers: [
    ActionnairesService,
    ImportCoordonneesService,
    AnomaliesService,
    OperationsService,
    DocumentsService,
    PiecesService,
    StockageService,
    AssembleesService,
    AssembleePdfService,
    CarteService,
    RecuService,
    PretsPdfService,
    DividendesService,
    CotisationsService,
    PretsService,
    SolidariteService,
    // Authentification puis autorisation : appliquées à TOUTES les routes.
    // Une route s'ouvre explicitement avec @Public(), jamais par omission.
    { provide: APP_GUARD, useClass: JwtGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})
export class AppModule {}
