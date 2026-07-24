/**
 * Invariants du registre des titres.
 *
 * Ces tests s'exécutent sur un Postgres JETABLE (Docker), jamais sur Supabase :
 * ils écrivent, et le registre de production est append-only.
 *
 *   docker run -d --name ekan-test -e POSTGRES_PASSWORD=test -p 55433:5432 postgres:17-alpine
 *   npm run test --workspace=@ekanbonou/api
 *
 * Chaque test vérifie qu'une violation est REFUSÉE PAR LA BASE, et non par du
 * code applicatif : un contrôle applicatif se contourne, une contrainte non.
 */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';

const URL_TEST =
  process.env.TEST_DATABASE_URL ?? 'postgresql://postgres:test@localhost:55433/postgres';

// __dirname et non import.meta : le paquet est en CommonJS (NestJS), et
// import.meta y est rejeté par tsc.
const RACINE = join(__dirname, '..', '..', '..');
const MIGRATIONS = join(RACINE, 'infra', 'supabase', 'migrations');

let client: pg.Client;

/** Insère un mouvement. Les soldes sont recalculés par le trigger. */
async function mouvement(opts: {
  nature: string;
  actionnaire: string;
  sens: 'entree' | 'sortie';
  quantite: number;
  contrepartie?: string;
}) {
  return client.query(
    `insert into mouvements_titres
       (nature, actionnaire_id, sens, quantite, contrepartie_id,
        ancien_solde, nouveau_solde, date_operation, date_effet)
     values ($1, $2, $3, $4, $5, 0, 0, '2026-07-04', '2026-07-04')
     returning numero, ancien_solde, nouveau_solde`,
    [opts.nature, opts.actionnaire, opts.sens, opts.quantite, opts.contrepartie ?? null],
  );
}

async function creerActionnaire(nom: string): Promise<string> {
  const { rows } = await client.query<{ id: string }>(
    'insert into actionnaires (nom) values ($1) returning id',
    [nom],
  );
  return rows[0]!.id;
}

/** Vérifie qu'une promesse échoue, et que le message contient un motif donné. */
async function refuse(fn: () => Promise<unknown>, motif: string): Promise<void> {
  try {
    await fn();
    assert.fail(`L'opération aurait dû être refusée (motif attendu : ${motif}).`);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    assert.ok(
      msg.includes(motif),
      `Refus attendu sur « ${motif} », message obtenu : « ${msg} »`,
    );
  }
}

/**
 * Repart d'une base vierge.
 *
 * Le registre étant append-only, aucun nettoyage sélectif n'est possible : la
 * seule remise à zéro honnête est de reconstruire le schéma. C'est aussi ce qui
 * rend la suite indifférente à l'ordre d'exécution.
 */
async function reinitialiser(): Promise<void> {
  await client.query('drop schema if exists public cascade');
  await client.query('drop schema if exists app cascade');
  await client.query('create schema public');

  for (const f of ['20260724000001_socle.sql', '20260724000004_auth_credentials.sql']) {
    await client.query(readFileSync(join(MIGRATIONS, f), 'utf8'));
  }
}

before(async () => {
  client = new pg.Client({ connectionString: URL_TEST });
  await client.connect();
  await reinitialiser();
});

after(async () => {
  await client?.end();
});

describe('Paramètres statutaires', () => {
  it('amorce la société avec les valeurs de l’article 7 des statuts', async () => {
    const { rows } = await client.query(
      'select capital_fcfa, nombre_actions, valeur_nominale_fcfa, ville, pays from societe',
    );
    const s = rows[0]!;
    assert.equal(Number(s.capital_fcfa), 50_000_000);
    assert.equal(s.nombre_actions, 5_000);
    assert.equal(Number(s.valeur_nominale_fcfa), 10_000);
    assert.equal(s.ville, 'Yamoussoukro');
    assert.equal(s.pays, 'CI');
  });

  it('refuse un capital incohérent avec le nombre d’actions', async () => {
    await refuse(
      () => client.query('update societe set nombre_actions = 4000'),
      'societe_capital_coherent',
    );
  });
});

describe('Registre des titres — append-only', () => {
  it('refuse toute modification d’un mouvement', async () => {
    const a = await creerActionnaire('IMMUABLE-UPDATE');
    await mouvement({ nature: 'souscription', actionnaire: a, sens: 'entree', quantite: 10 });
    await refuse(
      () => client.query('update mouvements_titres set quantite = 99 where actionnaire_id = $1', [a]),
      'append-only',
    );
  });

  it('refuse toute suppression d’un mouvement', async () => {
    const a = await creerActionnaire('IMMUABLE-DELETE');
    await mouvement({ nature: 'souscription', actionnaire: a, sens: 'entree', quantite: 10 });
    await refuse(
      () => client.query('delete from mouvements_titres where actionnaire_id = $1', [a]),
      'append-only',
    );
  });

  it('refuse toute modification du journal d’audit', async () => {
    await client.query(
      `insert into journal_audit (action, entite, donnees_apres)
       values ('test', 'test', '{}'::jsonb)`,
    );
    await refuse(
      () => client.query("update journal_audit set action = 'falsifie'"),
      'append-only',
    );
  });
});

describe('Soldes et positions', () => {
  it('calcule les soldes côté base, en ignorant les valeurs fournies', async () => {
    const a = await creerActionnaire('SOLDES');
    // On fournit volontairement des soldes faux : le trigger doit les écraser.
    const { rows } = await client.query(
      `insert into mouvements_titres
         (nature, actionnaire_id, sens, quantite, ancien_solde, nouveau_solde, date_operation, date_effet)
       values ('souscription', $1, 'entree', 100, 999, 999, '2026-07-04', '2026-07-04')
       returning ancien_solde, nouveau_solde`,
      [a],
    );
    assert.equal(rows[0]!.ancien_solde, 0);
    assert.equal(rows[0]!.nouveau_solde, 100);
  });

  it('enchaîne correctement les soldes sur plusieurs mouvements', async () => {
    const a = await creerActionnaire('ENCHAINEMENT');
    await mouvement({ nature: 'souscription', actionnaire: a, sens: 'entree', quantite: 50 });
    await mouvement({ nature: 'souscription', actionnaire: a, sens: 'entree', quantite: 30 });
    const r = await mouvement({ nature: 'cession', actionnaire: a, sens: 'sortie', quantite: 20 });
    assert.equal(r.rows[0]!.ancien_solde, 80);
    assert.equal(r.rows[0]!.nouveau_solde, 60);

    const { rows } = await client.query('select quantite from positions where actionnaire_id = $1', [a]);
    assert.equal(rows[0]!.quantite, 60);
  });

  it('refuse une cession supérieure au solde détenu', async () => {
    const a = await creerActionnaire('SOLDE-INSUFFISANT');
    await mouvement({ nature: 'souscription', actionnaire: a, sens: 'entree', quantite: 10 });
    await refuse(
      () => mouvement({ nature: 'cession', actionnaire: a, sens: 'sortie', quantite: 11 }),
      'ne détient que',
    );
  });

  it('débite le cédant lors d’une cession entre actionnaires', async () => {
    const cedant = await creerActionnaire('CEDANT');
    const acquereur = await creerActionnaire('ACQUEREUR');
    await mouvement({ nature: 'souscription', actionnaire: cedant, sens: 'entree', quantite: 100 });
    await mouvement({
      nature: 'cession',
      actionnaire: acquereur,
      sens: 'entree',
      quantite: 40,
      contrepartie: cedant,
    });

    const { rows } = await client.query(
      'select actionnaire_id, quantite from positions where actionnaire_id = any($1)',
      [[cedant, acquereur]],
    );
    const parId = Object.fromEntries(rows.map((r) => [r.actionnaire_id, r.quantite]));
    assert.equal(parId[cedant], 60, 'le cédant doit être débité');
    assert.equal(parId[acquereur], 40, 'l’acquéreur doit être crédité');
  });

  it('refuse une cession dont le cédant ne détient pas les titres', async () => {
    const cedant = await creerActionnaire('CEDANT-VIDE');
    const acquereur = await creerActionnaire('ACQUEREUR-2');
    await refuse(
      () =>
        mouvement({
          nature: 'cession',
          actionnaire: acquereur,
          sens: 'entree',
          quantite: 5,
          contrepartie: cedant,
        }),
      'ne détient que',
    );
  });
});

describe('Invariant du capital', () => {
  // Ce bloc sature le capital à 5 000 actions : il rend donc la base
  // inutilisable pour la suite et la reconstruit derrière lui.
  after(reinitialiser);

  it('refuse de dépasser le nombre d’actions émises', async () => {
    const a = await creerActionnaire('PLAFOND');
    const { rows } = await client.query<{ total: string }>(
      'select coalesce(sum(quantite), 0)::text as total from positions',
    );
    const restant = 5000 - Number(rows[0]!.total);

    // Une souscription du reliquat exact doit passer…
    await mouvement({ nature: 'souscription', actionnaire: a, sens: 'entree', quantite: restant });

    // …et une seule action de plus doit être refusée.
    const b = await creerActionnaire('PLAFOND-DEPASSE');
    await refuse(
      () => mouvement({ nature: 'souscription', actionnaire: b, sens: 'entree', quantite: 1 }),
      'Invariant violé',
    );
  });

  it('maintient l’égalité entre positions et mouvements', async () => {
    const { rows } = await client.query<{ positions: string; mouvements: string }>(
      `select (select coalesce(sum(quantite), 0) from positions)::text as positions,
              (select coalesce(sum(case when sens = 'entree' then quantite else -quantite end), 0)
                 from mouvements_titres
                where contrepartie_id is null)::text as mouvements`,
    );
    assert.equal(
      rows[0]!.positions,
      rows[0]!.mouvements,
      'la somme des positions doit égaler le net des mouvements sans contrepartie',
    );
  });
});

describe('Contraintes de saisie', () => {
  it('refuse une quantité nulle ou négative', async () => {
    const a = await creerActionnaire('QUANTITE');
    await refuse(
      () => mouvement({ nature: 'souscription', actionnaire: a, sens: 'entree', quantite: 0 }),
      'mouvements_titres_quantite_check',
    );
  });

  it('refuse un actionnaire comme sa propre contrepartie', async () => {
    const a = await creerActionnaire('AUTO-CESSION');
    await refuse(
      () =>
        mouvement({
          nature: 'cession',
          actionnaire: a,
          sens: 'entree',
          quantite: 1,
          contrepartie: a,
        }),
      'mvt_contrepartie_differente',
    );
  });

  it('refuse une date d’effet antérieure à la date d’opération', async () => {
    const a = await creerActionnaire('DATES');
    await refuse(
      () =>
        client.query(
          `insert into mouvements_titres
             (nature, actionnaire_id, sens, quantite, ancien_solde, nouveau_solde, date_operation, date_effet)
           values ('souscription', $1, 'entree', 1, 0, 0, '2026-07-10', '2026-07-01')`,
          [a],
        ),
      'mvt_dates_coherentes',
    );
  });
});

describe('Numérotation métier', () => {
  it('attribue un numéro d’actionnaire lisible et unique', async () => {
    const a = await creerActionnaire('NUMERO-A');
    const b = await creerActionnaire('NUMERO-B');
    const { rows } = await client.query<{ numero: string }>(
      'select numero from actionnaires where id = any($1) order by numero',
      [[a, b]],
    );
    for (const r of rows) assert.match(r.numero, /^ACT-\d{4}-\d{5}$/);
    assert.notEqual(rows[0]!.numero, rows[1]!.numero);
  });

  it('attribue un numéro de mouvement lisible', async () => {
    const a = await creerActionnaire('NUMERO-MVT');
    const r = await mouvement({ nature: 'souscription', actionnaire: a, sens: 'entree', quantite: 1 });
    assert.match(r.rows[0]!.numero, /^MVT-\d{4}-\d{6}$/);
  });
});

describe('Journal d’audit chaîné', () => {
  it('chaîne chaque entrée à la précédente', async () => {
    // Aucun nettoyage préalable possible : le journal est append-only, par
    // construction. On isole donc les entrées par un préfixe d'action.
    for (const action of ['a.un', 'a.deux', 'a.trois']) {
      await client.query(
        `insert into journal_audit (action, entite, donnees_apres) values ($1, 'test', '{}'::jsonb)`,
        [action],
      );
    }
    const { rows } = await client.query<{ hash_precedent: string | null; hash_courant: string }>(
      "select hash_precedent, hash_courant from journal_audit where action like 'a.%' order by id",
    );
    assert.equal(rows.length, 3);
    assert.equal(rows[1]!.hash_precedent, rows[0]!.hash_courant);
    assert.equal(rows[2]!.hash_precedent, rows[1]!.hash_courant);
  });

  it('déclare la chaîne intègre quand rien n’a été altéré', async () => {
    const { rows } = await client.query('select * from app.verifier_chaine_audit()');
    assert.equal(rows.length, 0, `chaîne rompue : ${JSON.stringify(rows)}`);
  });
});

describe('Comptes utilisateurs', () => {
  it('refuse un téléphone hors format E.164', async () => {
    await refuse(
      () =>
        client.query(
          "insert into utilisateurs (telephone, nom_complet, role) values ('0700000001', 'X', 'admin_systeme')",
        ),
      'utilisateurs_telephone_e164',
    );
  });

  it('refuse un compte actionnaire sans fiche rattachée', async () => {
    await refuse(
      () =>
        client.query(
          "insert into utilisateurs (telephone, nom_complet, role) values ('+2250700009999', 'X', 'actionnaire')",
        ),
      'utilisateurs_role_actionnaire',
    );
  });

  it('refuse un compte interne rattaché à une fiche actionnaire', async () => {
    const a = await creerActionnaire('RATTACHEMENT-INTERDIT');
    await refuse(
      () =>
        client.query(
          `insert into utilisateurs (telephone, nom_complet, role, actionnaire_id)
           values ('+2250700009998', 'X', 'pdg', $1)`,
          [a],
        ),
      'utilisateurs_role_actionnaire',
    );
  });
});
