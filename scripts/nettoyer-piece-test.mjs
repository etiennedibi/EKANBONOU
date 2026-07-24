/**
 * Retire une pièce de test : l'objet chez l'hébergeur et sa ligne en base.
 * À usage exceptionnel — une pièce justificative réelle ne se supprime pas,
 * elle s'archive (valeur probante). Les traces d'audit, elles, subsistent.
 *
 *   node scripts/nettoyer-piece-test.mjs <nom-du-fichier>
 */
import pg from 'pg';
import { S3Client, DeleteObjectCommand } from '@aws-sdk/client-s3';
import 'dotenv/config';

const nom = process.argv[2];
if (!nom) {
  console.error('Usage : node scripts/nettoyer-piece-test.mjs <nom-du-fichier>');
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
  'select id, nom_fichier, chemin_storage from documents where nom_fichier = $1',
  [nom],
);

if (rows.length === 0) {
  console.log(`Aucune pièce nommée « ${nom} ».`);
} else {
  const s3 = new S3Client({
    region: 'auto',
    endpoint: process.env.STORAGE_ENDPOINT,
    credentials: {
      accessKeyId: process.env.STORAGE_ACCESS_KEY_ID,
      secretAccessKey: process.env.STORAGE_SECRET_ACCESS_KEY,
    },
    forcePathStyle: true,
  });

  for (const d of rows) {
    await s3.send(
      new DeleteObjectCommand({ Bucket: process.env.STORAGE_BUCKET, Key: d.chemin_storage }),
    );
    await db.query('delete from documents where id = $1', [d.id]);
    console.log(`Retiré : ${d.nom_fichier}`);
  }
  console.log('\nLes traces du journal d’audit subsistent : il est append-only.');
}

await db.end();
