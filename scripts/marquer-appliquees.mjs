/**
 * Enregistre comme « appliquées » les migrations qui l'ont été manuellement
 * (psql) avant la mise en place du runner. À usage unique.
 */
import pg from 'pg';
import 'dotenv/config';

const VERSIONS = [
  '20260724000001_socle',
  '20260724000002_rls_deny_by_default',
  '20260724000003_import_registre_initial',
];

const url =
  process.env.DATABASE_URL ??
  `postgresql://postgres.${process.env.SUPABASE_PROJECT_REF}:` +
    `${encodeURIComponent(process.env.SUPABASE_DB_PASSWORD)}@` +
    `aws-0-${process.env.SUPABASE_REGION ?? 'eu-west-1'}.pooler.supabase.com:5432/postgres`;

const client = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
await client.connect();

await client.query(`
  create table if not exists _migrations (
    version     text primary key,
    applique_at timestamptz not null default now(),
    duree_ms    integer
  );
`);

for (const v of VERSIONS) {
  await client.query(
    'insert into _migrations (version) values ($1) on conflict (version) do nothing',
    [v],
  );
  console.log(`  ✓ ${v}`);
}

await client.end();
console.log('\nMigrations existantes enregistrées.');
