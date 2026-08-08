import 'reflect-metadata';
import { config as chargerDotenv } from 'dotenv';
import { join } from 'node:path';

// Le .env vit à la racine du monorepo, pas dans apps/api.
chargerDotenv({ path: join(__dirname, '..', '..', '..', '.env') });

import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { FiltreExceptions } from './common/filtre-exceptions';
import { chargerConfig } from './config';

async function demarrer(): Promise<void> {
  const config = chargerConfig();
  const app = await NestFactory.create(AppModule, { logger: ['log', 'warn', 'error'] });

  app.use(
    helmet({
      contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
      hsts: { maxAge: 31_536_000, includeSubDomains: true, preload: true },
    }),
  );

  // Origines autorisées, séparées par des virgules. En développement, les ports
  // usuels sont acceptés par défaut : un port occupé par un autre projet ne doit
  // pas bloquer le démarrage.
  const originesParDefaut = ['http://localhost:3000', 'http://localhost:3200'];
  const origines = (config.CORS_ORIGINS ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  app.enableCors({
    origin: origines.length > 0 ? origines : originesParDefaut,
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  });

  app.useGlobalFilters(new FiltreExceptions());
  app.enableShutdownHooks();

  // Les hébergeurs (Render, etc.) imposent le port via PORT ; en local, on
  // retombe sur API_PORT. Écoute sur 0.0.0.0 pour être joignable en conteneur.
  const port = process.env.PORT ? Number(process.env.PORT) : config.API_PORT;
  await app.listen(port, '0.0.0.0');
  new Logger('Ekanbonou').log(`API démarrée sur le port ${port}/v1 (${config.NODE_ENV})`);
}

demarrer().catch((e: unknown) => {
  // eslint-disable-next-line no-console
  console.error('Démarrage impossible :', e instanceof Error ? e.message : e);
  process.exit(1);
});
