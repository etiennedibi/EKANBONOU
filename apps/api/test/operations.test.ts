/**
 * Validation à deux (maker/checker) sur les opérations de registre.
 *
 * L'enjeu : ces règles doivent tenir AU NIVEAU DE LA BASE. Un contrôle
 * uniquement applicatif tombe dès qu'un script, une reprise de données ou une
 * console SQL écrit directement.
 */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';

const URL_TEST =
  process.env.TEST_DATABASE_URL ?? 'postgresql://postgres:test@localhost:55433/postgres';

const MIGRATIONS = join(__dirname, '..', '..', '..', 'infra', 'supabase', 'migrations');

let client: pg.Client;
let agentA: string;
let agentB: string;
let alice: string;
let bob: string;

async function refuse(fn: () => Promise<unknown>, motif: string): Promise<void> {
  try {
    await fn();
    assert.fail(`Aurait dû être refusé (motif attendu : ${motif}).`);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    assert.ok(msg.includes(motif), `Refus attendu sur « ${motif} », obtenu : « ${msg} »`);
  }
}

async function creerOperation(opts: {
  type?: string;
  beneficiaire: string;
  contrepartie?: string | null;
  quantite: number;
  soumisPar: string;
}) {
  const { rows } = await client.query<{ id: string; numero: string }>(
    `insert into operations
       (type_operation, actionnaire_id, contrepartie_id, quantite,
        date_operation, date_effet, soumis_par)
     values ($1, $2, $3, $4, '2026-07-04', '2026-07-04', $5)
     returning id, numero`,
    [
      opts.type ?? 'cession',
      opts.beneficiaire,
      opts.contrepartie ?? null,
      opts.quantite,
      opts.soumisPar,
    ],
  );
  return rows[0]!;
}

before(async () => {
  client = new pg.Client({ connectionString: URL_TEST });
  await client.connect();

  await client.query('drop schema if exists public cascade');
  await client.query('drop schema if exists app cascade');
  await client.query('create schema public');

  for (const f of [
    '20260724000001_socle.sql',
    '20260724000004_auth_credentials.sql',
    '20260724000005_operations.sql',
  ]) {
    await client.query(readFileSync(join(MIGRATIONS, f), 'utf8'));
  }

  const agents = await client.query<{ id: string }>(
    `insert into utilisateurs (telephone, nom_complet, role) values
       ('+2250700000101', 'Agent A', 'secretariat_general'),
       ('+2250700000102', 'Agent B', 'direction_financiere')
     returning id`,
  );
  agentA = agents.rows[0]!.id;
  agentB = agents.rows[1]!.id;

  const acts = await client.query<{ id: string }>(
    `insert into actionnaires (nom, prenoms) values ('ALICE', 'A'), ('BOB', 'B') returning id`,
  );
  alice = acts.rows[0]!.id;
  bob = acts.rows[1]!.id;

  // Alice détient 100 actions.
  await client.query(
    `insert into mouvements_titres
       (nature, actionnaire_id, sens, quantite, ancien_solde, nouveau_solde, date_operation, date_effet)
     values ('souscription', $1, 'entree', 100, 0, 0, '2026-07-04', '2026-07-04')`,
    [alice],
  );
});

after(async () => {
  await client?.end();
});

describe('Séparation des pouvoirs', () => {
  it('refuse qu’un agent valide sa propre saisie', async () => {
    const op = await creerOperation({
      beneficiaire: bob,
      contrepartie: alice,
      quantite: 10,
      soumisPar: agentA,
    });
    await refuse(
      () =>
        client.query(
          `update operations set statut = 'validee', valide_par = $2, valide_at = now(),
             mouvement_id = '00000000-0000-0000-0000-000000000001' where id = $1`,
          [op.id, agentA],
        ),
      'op_validateur_distinct',
    );
  });

  it('refuse une validation sans validateur désigné', async () => {
    const op = await creerOperation({
      beneficiaire: bob,
      contrepartie: alice,
      quantite: 5,
      soumisPar: agentA,
    });
    await refuse(
      () => client.query("update operations set statut = 'validee' where id = $1", [op.id]),
      'op_validee_exige_validateur',
    );
  });

  it('refuse un rejet sans motif', async () => {
    const op = await creerOperation({
      beneficiaire: bob,
      contrepartie: alice,
      quantite: 5,
      soumisPar: agentA,
    });
    await refuse(
      () =>
        client.query("update operations set statut = 'rejetee', valide_par = $2 where id = $1", [
          op.id,
          agentB,
        ]),
      'op_rejetee_exige_motif',
    );
  });

  it('refuse de rouvrir une opération déjà tranchée', async () => {
    const op = await creerOperation({
      beneficiaire: bob,
      contrepartie: alice,
      quantite: 5,
      soumisPar: agentA,
    });
    await client.query(
      `update operations set statut = 'rejetee', valide_par = $2, valide_at = now(),
         motif_rejet = 'pièce justificative absente' where id = $1`,
      [op.id, agentB],
    );
    await refuse(
      () =>
        client.query(
          `update operations set statut = 'validee', valide_par = $2,
             mouvement_id = '00000000-0000-0000-0000-000000000001' where id = $1`,
          [op.id, agentB],
        ),
      'définitif',
    );
  });
});

describe('Cohérence de l’opération', () => {
  it('refuse une cession sans cédant', async () => {
    await refuse(
      () => creerOperation({ type: 'cession', beneficiaire: bob, quantite: 5, soumisPar: agentA }),
      'op_contrepartie_requise',
    );
  });

  it('refuse une souscription avec cédant', async () => {
    await refuse(
      () =>
        creerOperation({
          type: 'souscription',
          beneficiaire: bob,
          contrepartie: alice,
          quantite: 5,
          soumisPar: agentA,
        }),
      'op_contrepartie_requise',
    );
  });

  it('refuse un actionnaire comme son propre cédant', async () => {
    await refuse(
      () =>
        creerOperation({
          beneficiaire: alice,
          contrepartie: alice,
          quantite: 5,
          soumisPar: agentA,
        }),
      'op_contrepartie_distincte',
    );
  });

  it('refuse une contre-passation sans mouvement d’origine', async () => {
    await refuse(
      () =>
        creerOperation({
          type: 'contre_passation',
          beneficiaire: alice,
          quantite: 5,
          soumisPar: agentA,
        }),
      'op_contre_passation_source',
    );
  });

  it('refuse une quantité nulle', async () => {
    await refuse(
      () =>
        creerOperation({ beneficiaire: bob, contrepartie: alice, quantite: 0, soumisPar: agentA }),
      'operations_quantite_check',
    );
  });
});

describe('Application au registre', () => {
  it('n’écrit rien au registre tant que l’opération n’est pas validée', async () => {
    await creerOperation({
      beneficiaire: bob,
      contrepartie: alice,
      quantite: 30,
      soumisPar: agentA,
    });
    const { rows } = await client.query<{ quantite: number }>(
      'select quantite from positions where actionnaire_id = $1',
      [alice],
    );
    assert.equal(rows[0]!.quantite, 100, 'la position ne doit pas bouger avant validation');
  });

  it('transfère les titres à la validation', async () => {
    const op = await creerOperation({
      beneficiaire: bob,
      contrepartie: alice,
      quantite: 40,
      soumisPar: agentA,
    });

    const { rows: mvt } = await client.query<{ id: string }>(
      `insert into mouvements_titres
         (nature, actionnaire_id, sens, quantite, contrepartie_id,
          ancien_solde, nouveau_solde, date_operation, date_effet)
       values ('cession', $1, 'entree', 40, $2, 0, 0, '2026-07-04', '2026-07-04')
       returning id`,
      [bob, alice],
    );
    await client.query(
      `update operations set statut = 'validee', valide_par = $2, valide_at = now(), mouvement_id = $3
        where id = $1`,
      [op.id, agentB, mvt[0]!.id],
    );

    const { rows } = await client.query<{ actionnaire_id: string; quantite: number }>(
      'select actionnaire_id, quantite from positions where actionnaire_id = any($1)',
      [[alice, bob]],
    );
    const parId = Object.fromEntries(rows.map((r) => [r.actionnaire_id, r.quantite]));
    assert.equal(parId[alice], 60);
    assert.equal(parId[bob], 40);
  });

  it('expose l’opération validée avec son mouvement dans la vue de suivi', async () => {
    const { rows } = await client.query<{ statut: string; mouvement_numero: string }>(
      "select statut, mouvement_numero from v_operations where statut = 'validee' limit 1",
    );
    assert.equal(rows[0]!.statut, 'validee');
    assert.match(rows[0]!.mouvement_numero, /^MVT-\d{4}-\d{6}$/);
  });
});
