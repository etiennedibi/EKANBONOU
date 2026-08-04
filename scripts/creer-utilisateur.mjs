/**
 * Crée un compte utilisateur interne.
 *
 *   node scripts/creer-utilisateur.mjs --tel +2250700000000 --nom "Nom Prénom" --role admin_systeme
 *
 * Le mot de passe est généré aléatoirement et affiché UNE SEULE FOIS.
 * Le compte est créé avec l'obligation de le changer à la première connexion.
 */
import pg from 'pg';
import argon2 from 'argon2';
import { randomBytes } from 'node:crypto';
import parsePhoneNumber from 'libphonenumber-js';
import 'dotenv/config';

const ROLES = [
  'admin_systeme',
  'pdg',
  'direction_financiere',
  'secretariat_general',
  'commissaire_aux_comptes',
  'tresorier',
  'actionnaire',
];

function arg(nom) {
  const i = process.argv.indexOf(`--${nom}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const telSaisi = arg('tel');
const nom = arg('nom');
const role = arg('role');

if (!telSaisi || !nom || !role) {
  console.error(
    'Usage : node scripts/creer-utilisateur.mjs --tel +225… --nom "Nom Prénom" --role <role>\n' +
      `Rôles : ${ROLES.join(', ')}`,
  );
  process.exit(1);
}
if (!ROLES.includes(role)) {
  console.error(`Rôle inconnu « ${role} ». Valeurs acceptées : ${ROLES.join(', ')}`);
  process.exit(1);
}

const numero = parsePhoneNumber(telSaisi, 'CI');
if (!numero?.isValid()) {
  console.error(`Numéro invalide : ${telSaisi}`);
  process.exit(1);
}

// 20 caractères, 4 familles — respecte la politique de l'API.
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%&*';
const motDePasse = Array.from(randomBytes(20))
  .map((b) => alphabet[b % alphabet.length])
  .join('');

const url =
  process.env.DATABASE_URL ??
  `postgresql://postgres.${process.env.SUPABASE_PROJECT_REF}:` +
    `${encodeURIComponent(process.env.SUPABASE_DB_PASSWORD)}@` +
    `aws-0-${process.env.SUPABASE_REGION ?? 'eu-west-1'}.pooler.supabase.com:5432/postgres`;

const client = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
await client.connect();

try {
  // Un compte actionnaire doit être rattaché à une fiche du registre.
  let actionnaireId = null;
  if (role === 'actionnaire') {
    const numero = arg('actionnaire');
    if (!numero) {
      console.error(
        'Le rôle « actionnaire » exige --actionnaire <numéro>, par exemple --actionnaire ACT-2026-00096',
      );
      process.exit(1);
    }
    const { rows } = await client.query(
      'select id, numero, nom, prenoms from actionnaires where numero = $1',
      [numero],
    );
    if (!rows[0]) {
      console.error(`Aucun actionnaire au numéro ${numero}.`);
      process.exit(1);
    }
    actionnaireId = rows[0].id;
    console.log(`Rattaché à ${rows[0].numero} — ${rows[0].nom} ${rows[0].prenoms ?? ''}`.trim());
  }

  const hash = await argon2.hash(motDePasse, {
    type: argon2.argon2id,
    memoryCost: 19456,
    timeCost: 2,
    parallelism: 1,
  });

  const { rows } = await client.query(
    `insert into utilisateurs (telephone, nom_complet, role, actionnaire_id, mot_de_passe_hash,
                               mot_de_passe_maj_at, doit_changer_mdp, telephone_verifie)
     values ($1, $2, $3, $4, $5, now(), true, false)
     on conflict (telephone) do update
        set nom_complet = excluded.nom_complet,
            role = excluded.role,
            actionnaire_id = excluded.actionnaire_id,
            mot_de_passe_hash = excluded.mot_de_passe_hash,
            mot_de_passe_maj_at = now(),
            doit_changer_mdp = true,
            statut = 'actif',
            tentatives_echouees = 0,
            verrouille_jusqu_a = null
     returning id, telephone, nom_complet, role`,
    [numero.number, nom, role, actionnaireId, hash],
  );

  const u = rows[0];
  console.log('\nCompte créé.\n');
  console.log(`  Identifiant   : ${u.telephone}`);
  console.log(`  Nom           : ${u.nom_complet}`);
  console.log(`  Rôle          : ${u.role}`);
  console.log(`  Mot de passe  : ${motDePasse}`);
  console.log('\n  ⚠ Ce mot de passe ne sera plus jamais affiché.');
  console.log('    Changement imposé à la première connexion.\n');
} finally {
  await client.end();
}
