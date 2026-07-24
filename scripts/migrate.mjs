#!/usr/bin/env node
/**
 * Applique les migrations SQL de infra/supabase/migrations dans l'ordre du nom
 * de fichier, et enregistre celles déjà passées dans la table `_migrations`.
 *
 *   npm run db:migrate            applique les migrations en attente
 *   npm run db:status             liste l'état sans rien appliquer
 *   node scripts/migrate.mjs -f X applique un seul fichier
 *
 * La connexion utilise DATABASE_URL, ou se construit depuis SUPABASE_* du .env.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import 'dotenv/config';

const RACINE = join(dirname(fileURLToPath(import.meta.url)), '..');
const DOSSIER = join(RACINE, 'infra', 'supabase', 'migrations');

function chaineConnexion() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;

  const ref = process.env.SUPABASE_PROJECT_REF;
  const mdp = process.env.SUPABASE_DB_PASSWORD;
  const region = process.env.SUPABASE_REGION || 'eu-west-1';
  if (!ref || !mdp) {
    throw new Error(
      'Connexion impossible : renseignez DATABASE_URL, ou SUPABASE_PROJECT_REF + SUPABASE_DB_PASSWORD dans .env',
    );
  }
  const hote = `aws-0-${region}.pooler.supabase.com`;
  return `postgresql://postgres.${ref}:${encodeURIComponent(mdp)}@${hote}:5432/postgres`;
}

const SQL_TABLE = `
  create table if not exists _migrations (
    version     text primary key,
    applique_at timestamptz not null default now(),
    duree_ms    integer
  );
`;

async function main() {
  const args = process.argv.slice(2);
  const statutSeulement = args.includes('--status');
  const idxFichier = args.indexOf('-f');
  const fichierUnique = idxFichier >= 0 ? args[idxFichier + 1] : null;

  const url = chaineConnexion();

  // Un Postgres local (tests, intégration continue) n'expose pas de TLS :
  // exiger SSL ferait échouer la connexion avant la première migration.
  const local = /@(localhost|127\.0\.0\.1|postgres)[:/]/.test(url);

  const client = new pg.Client({
    connectionString: url,
    ssl: local ? false : { rejectUnauthorized: false },
  });
  await client.connect();

  try {
    await client.query(SQL_TABLE);
    const { rows } = await client.query('select version from _migrations');
    const dejaFaites = new Set(rows.map((r) => r.version));

    const fichiers = readdirSync(DOSSIER)
      .filter((f) => f.endsWith('.sql'))
      .sort();

    if (statutSeulement) {
      console.log('État des migrations :\n');
      for (const f of fichiers) {
        const v = f.replace(/\.sql$/, '');
        console.log(`  ${dejaFaites.has(v) ? '✓ appliquée ' : '· en attente '}  ${f}`);
      }
      return;
    }

    const aFaire = fichierUnique
      ? fichiers.filter((f) => f.includes(fichierUnique))
      : fichiers.filter((f) => !dejaFaites.has(f.replace(/\.sql$/, '')));

    if (aFaire.length === 0) {
      console.log('Aucune migration en attente.');
      return;
    }

    for (const f of aFaire) {
      const version = f.replace(/\.sql$/, '');
      const sql = readFileSync(join(DOSSIER, f), 'utf8');
      const t0 = Date.now();
      process.stdout.write(`  → ${f} `);
      try {
        await client.query(sql);
        const duree = Date.now() - t0;
        await client.query(
          'insert into _migrations (version, duree_ms) values ($1, $2) on conflict (version) do nothing',
          [version, duree],
        );
        console.log(`OK (${duree} ms)`);
      } catch (e) {
        console.log('ÉCHEC');
        console.error(`\n    ${e.message}\n`);
        process.exitCode = 1;
        return;
      }
    }
    console.log(`\n${aFaire.length} migration(s) appliquée(s).`);
  } finally {
    await client.end();
  }
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
