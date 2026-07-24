/**
 * Retire les assemblées de test.
 * À usage exceptionnel : une assemblée réelle ne se supprime pas, ses
 * délibérations engagent la société. Le journal d'audit conserve les traces.
 *
 *   node scripts/nettoyer-assemblees-test.mjs <motif-du-numero-ou-intitule>
 */
import pg from 'pg';
import 'dotenv/config';

const motif = process.argv[2];
if (!motif) {
  console.error('Usage : node scripts/nettoyer-assemblees-test.mjs <motif>');
  process.exit(1);
}

const url =
  process.env.DATABASE_URL ??
  `postgresql://postgres.${process.env.SUPABASE_PROJECT_REF}:` +
    `${encodeURIComponent(process.env.SUPABASE_DB_PASSWORD)}@` +
    `aws-0-${process.env.SUPABASE_REGION ?? 'eu-west-1'}.pooler.supabase.com:5432/postgres`;

const db = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
await db.connect();

const { rows } = await db.query(
  'select id, numero, intitule, statut from assemblees where numero ilike $1 or intitule ilike $1',
  [`%${motif}%`],
);

if (rows.length === 0) {
  console.log(`Aucune assemblée correspondant à « ${motif} ».`);
} else {
  for (const a of rows) {
    // Les tables liées sont en cascade sur assemblees, sauf corps_electoral
    // qui est append-only : la cascade suffit, la protection ne vise que les
    // modifications ligne à ligne.
    await db.query('delete from assemblees where id = $1', [a.id]);
    console.log(`Retirée : ${a.numero} — ${a.intitule} (${a.statut})`);
  }
  console.log('\nLes traces du journal d’audit subsistent : il est append-only.');
}

await db.end();
