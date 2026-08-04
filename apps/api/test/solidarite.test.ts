/**
 * Fonds de solidarité — contributions, aides, solde du fonds.
 *
 * Protège : le calcul des contributions dues (barème versionné), la tenue du
 * solde du fonds distinct de la caisse, le cycle des aides et l'immuabilité du
 * journal du fonds.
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

async function refuse(fn: () => Promise<unknown>, motif: string): Promise<void> {
  try {
    await fn();
    assert.fail(`Aurait dû être refusé (motif attendu : ${motif}).`);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    assert.ok(msg.includes(motif), `Refus attendu sur « ${motif} », obtenu : « ${msg} »`);
  }
}

async function membre(nom: string, adhesion: string): Promise<string> {
  const { rows } = await client.query<{ id: string }>(
    `insert into actionnaires (nom, date_entree) values ($1, $2) returning id`,
    [nom, adhesion],
  );
  return rows[0]!.id;
}

/** Contribution + entrée de fonds, comme le service. */
async function contribuer(actionnaireId: string, montant: number, date: string): Promise<void> {
  const { rows: c } = await client.query<{ id: string; numero_recu: string }>(
    `insert into contributions_solidarite (actionnaire_id, montant_fcfa, date_contribution)
     values ($1, $2, $3) returning id, numero_recu`,
    [actionnaireId, montant, date],
  );
  const { rows: op } = await client.query<{ id: string }>(
    `insert into operations_fonds (sens, categorie, montant_fcfa, date_operation, libelle, contribution_id)
     values ('entree', 'contribution', $1, $2, $3, $4) returning id`,
    [montant, date, `Contribution ${c[0]!.numero_recu}`, c[0]!.id],
  );
  await client.query('update contributions_solidarite set operation_fonds_id = $2 where id = $1', [
    c[0]!.id,
    op[0]!.id,
  ]);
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
    '20260725000001_matricule.sql',
    '20260725000002_date_entree.sql',
    '20260725000003_cotisations.sql',
    '20260804000001_prets.sql',
    '20260804000002_solidarite.sql',
  ]) {
    await client.query(readFileSync(join(MIGRATIONS, f), 'utf8'));
  }
  // Barème : 1 000 en janvier, 1 500 à partir d'avril 2026.
  await client.query(
    `insert into bareme_solidarite (montant_mensuel_fcfa, applicable_du)
     values (1000, '2026-01-01'), (1500, '2026-04-01')`,
  );
});

after(async () => {
  await client?.end();
});

describe('Contribution due (barème versionné)', () => {
  it('somme le montant applicable à chaque mois', async () => {
    const m = await membre('SOL-A', '2026-02-10');
    // fév, mars à 1 000 ; avril, mai, juin à 1 500 = 6 500
    const { rows } = await client.query<{ d: string }>(
      'select app.solidarite_due($1, $2)::text as d',
      [m, '2026-06-30'],
    );
    assert.equal(Number(rows[0]!.d), 6_500);
  });
});

describe('Contributions et solde du fonds', () => {
  it('une contribution alimente le fonds', async () => {
    const { rows: avant } = await client.query<{ s: string }>('select solde_fcfa::text as s from v_fonds');
    const m = await membre('SOL-B', '2026-01-01');
    await contribuer(m, 5_000, '2026-06-10');
    const { rows: apres } = await client.query<{ s: string }>('select solde_fcfa::text as s from v_fonds');
    assert.equal(Number(apres[0]!.s) - Number(avant[0]!.s), 5_000);
  });

  it('reflète l’arriéré dans la situation du membre', async () => {
    const m = await membre('SOL-C', '2026-01-01');
    await contribuer(m, 2_000, '2026-06-10');
    const { rows } = await client.query<{ du: string; verse: string; solde: string }>(
      `select total_du_fcfa::text as du, total_verse_fcfa::text as verse, solde_fcfa::text as solde
         from v_situation_solidarite where actionnaire_id = $1`,
      [m],
    );
    assert.equal(Number(rows[0]!.verse), 2_000);
    assert.equal(Number(rows[0]!.du) - Number(rows[0]!.verse), -Number(rows[0]!.solde));
  });

  it('refuse de modifier une opération du fonds (append-only)', async () => {
    const m = await membre('SOL-IMM', '2026-01-01');
    await contribuer(m, 1_000, '2026-06-10');
    await refuse(
      () => client.query("update operations_fonds set montant_fcfa = 1 where categorie = 'contribution'"),
      'append-only',
    );
  });
});

describe('Aides du fonds', () => {
  it('déroule le cycle demande → approuve → versé et ponctionne le fonds', async () => {
    // Alimenter le fonds.
    const donateur = await membre('SOL-DON', '2026-01-01');
    await contribuer(donateur, 100_000, '2026-06-01');
    const { rows: avant } = await client.query<{ s: string }>('select solde_fcfa::text as s from v_fonds');

    const benef = await membre('SOL-BENEF', '2026-01-01');
    const { rows: a } = await client.query<{ id: string; numero: string }>(
      `insert into aides_solidarite (actionnaire_id, type_evenement, montant_demande_fcfa, motif)
       values ($1, 'deces', 50000, 'Décès d''un proche') returning id, numero`,
      [benef],
    );
    assert.match(a[0]!.numero, /^AID-\d{4}-\d{6}$/);

    await client.query(
      `update aides_solidarite set statut = 'approuve', montant_accorde_fcfa = 40000,
              date_decision = current_date where id = $1`,
      [a[0]!.id],
    );
    // Versement : sortie de fonds.
    const { rows: op } = await client.query<{ id: string }>(
      `insert into operations_fonds (sens, categorie, montant_fcfa, date_operation, libelle, aide_id)
       values ('sortie', 'aide', 40000, current_date, $1, $2) returning id`,
      [`Aide ${a[0]!.numero}`, a[0]!.id],
    );
    await client.query(
      `update aides_solidarite set statut = 'verse', date_versement = current_date,
              operation_fonds_id = $2 where id = $1`,
      [a[0]!.id, op[0]!.id],
    );

    const { rows: apres } = await client.query<{ s: string }>('select solde_fcfa::text as s from v_fonds');
    assert.equal(Number(avant[0]!.s) - Number(apres[0]!.s), 40_000);
  });

  it('exige un motif au rejet d’une aide', async () => {
    const m = await membre('SOL-REJ', '2026-01-01');
    const { rows: a } = await client.query<{ id: string }>(
      `insert into aides_solidarite (actionnaire_id, type_evenement, montant_demande_fcfa)
       values ($1, 'maladie', 30000) returning id`,
      [m],
    );
    await refuse(
      () => client.query("update aides_solidarite set statut = 'rejete' where id = $1", [a[0]!.id]),
      'aide_rejet_motive',
    );
  });

  it('refuse un type d’événement inconnu', async () => {
    const m = await membre('SOL-TYPE', '2026-01-01');
    await refuse(
      () =>
        client.query(
          `insert into aides_solidarite (actionnaire_id, type_evenement) values ($1, 'vacances')`,
          [m],
        ),
      'aides_solidarite_type_evenement_check',
    );
  });
});
