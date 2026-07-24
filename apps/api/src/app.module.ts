import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { DatabaseModule } from './database/database.module';
import { AuthModule } from './modules/auth/auth.module';
import { ActionnairesController } from './modules/actionnaires/actionnaires.controller';
import { ActionnairesService } from './modules/actionnaires/actionnaires.service';
import { AnomaliesController } from './modules/anomalies/anomalies.controller';
import { AnomaliesService } from './modules/anomalies/anomalies.service';
import { TableauBordController } from './modules/tableau-bord/tableau-bord.controller';
import { SanteController } from './modules/sante/sante.controller';
import { JwtGuard, RolesGuard } from './common/auth';

@Module({
  imports: [DatabaseModule, AuthModule],
  controllers: [
    SanteController,
    ActionnairesController,
    AnomaliesController,
    TableauBordController,
  ],
  providers: [
    ActionnairesService,
    AnomaliesService,
    // Authentification puis autorisation : appliquées à TOUTES les routes.
    // Une route s'ouvre explicitement avec @Public(), jamais par omission.
    { provide: APP_GUARD, useClass: JwtGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})
export class AppModule {}
