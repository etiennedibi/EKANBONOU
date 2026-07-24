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

  app.enableCors({
    origin: process.env.NEXT_PUBLIC_APP_URL?.split(',') ?? ['http://localhost:3000'],
    credentials: true,
  });

  app.useGlobalFilters(new FiltreExceptions());
  app.enableShutdownHooks();

  await app.listen(config.API_PORT);
  new Logger('Ekanbonou').log(
    `API démarrée sur http://localhost:${config.API_PORT}/v1 (${config.NODE_ENV})`,
  );
}

demarrer().catch((e: unknown) => {
  // eslint-disable-next-line no-console
  console.error('Démarrage impossible :', e instanceof Error ? e.message : e);
  process.exit(1);
});
