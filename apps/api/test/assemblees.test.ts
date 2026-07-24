/**
 * Règles d'assemblée générale, telles que les STATUTS DU 4 JUILLET les posent.
 *
 * Ces tests protègent contre l'erreur la plus coûteuse du module : une
 * délibération prise sans quorum, ou une majorité mal calculée, est annulable.
 * Les valeurs vérifiées ici sont celles des statuts, pas les défauts de
 * l'AUSCGIE — les deux diffèrent sur plusieurs points.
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
let agent: string;
let alice: string;
let bob: string;
let carole: string;

async function refuse(fn: () => Promise<unknown>, motif: string): Promise<void> {
  try {
    await fn();
    assert.fail(`Aurait dû être refusé (motif attendu : ${motif}).`);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    assert.ok(msg.includes(motif), `Refus attendu sur « ${motif} », obtenu : « ${msg} »`);
  }
}

async function creerAssemblee(opts: {
  type: 'ago' | 'age' | 'speciale';
  rang?: number;
  date?: string;
}): Promise<{ id: string; numero: string; quorum: string; arrete: Date }> {
  const { rows } = await client.query(
    `insert into assemblees (type_assemblee, intitule, exercice_concerne, date_assemblee, lieu, rang_convocation)
     values ($1, $2, $3, $4, 'Siege social', $5)
     returning id, numero, quorum_requis_fraction, date_arrete_registre`,
    [
      opts.type,
      `Assemblee ${opts.type}`,
      opts.type === 'ago' ? 2026 : null,
      opts.date ?? '2026-09-15 10:00:00+00',
      opts.rang ?? 1,
    ],
  );
  const r = rows[0]!;
  return {
    id: r.id,
    numero: r.numero,
    quorum: r.quorum_requis_fraction,
    arrete: r.date_arrete_registre,
  };
}

async function figerCorps(assembleeId: string, parts: [string, number][]): Promise<void> {
  for (const [actionnaireId, voix] of parts) {
    await client.query(
      'insert into corps_electoral (assemblee_id, actionnaire_id, actions, voix) values ($1, $2, $3, $3)',
      [assembleeId, actionnaireId, voix],
    );
  }
}

async function ouvrir(assembleeId: string): Promise<void> {
  await client.query("update assemblees set statut = 'ouverte', ouverte_at = now() where id = $1", [
    assembleeId,
  ]);
}

async function presence(assembleeId: string, actionnaireId: string, voix: number, mode = 'present') {
  await client.query(
    'insert into presences (assemblee_id, actionnaire_id, mode, actions, voix) values ($1, $2, $3, $4, $4)',
    [assembleeId, actionnaireId, mode, voix],
  );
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
    '20260724000006_assemblees.sql',
  ]) {
    await client.query(readFileSync(join(MIGRATIONS, f), 'utf8'));
  }

  const u = await client.query<{ id: string }>(
    `insert into utilisateurs (telephone, nom_complet, role)
     values ('+2250700000201', 'Secretaire', 'secretariat_general') returning id`,
  );
  agent = u.rows[0]!.id;

  const a = await client.query<{ id: string }>(
    `insert into actionnaires (nom) values ('ALICE'), ('BOB'), ('CAROLE') returning id`,
  );
  alice = a.rows[0]!.id;
  bob = a.rows[1]!.id;
  carole = a.rows[2]!.id;
});

after(async () => {
  await client?.end();
});

describe('Quorum selon les statuts', () => {
  it('AGO première convocation : le quart des actions (art. 30.1.1)', async () => {
    const ag = await creerAssemblee({ type: 'ago', rang: 1 });
    assert.equal(Number(ag.quorum), 0.25);
  });

  it('AGO deuxième convocation : aucun quorum (art. 30.1.1)', async () => {
    const ag = await creerAssemblee({ type: 'ago', rang: 2 });
    assert.equal(Number(ag.quorum), 0);
  });

  it('AGE première convocation : la moitié (art. 31.1)', async () => {
    const ag = await creerAssemblee({ type: 'age', rang: 1 });
    assert.equal(Number(ag.quorum), 0.5);
  });

  it('AGE deuxième et troisième convocation : le quart (art. 31.1)', async () => {
    assert.equal(Number((await creerAssemblee({ type: 'age', rang: 2 })).quorum), 0.25);
    assert.equal(Number((await creerAssemblee({ type: 'age', rang: 3 })).quorum), 0.25);
  });

  it('Assemblée spéciale : mêmes quorums que l’AGE (art. 32.1)', async () => {
    assert.equal(Number((await creerAssemblee({ type: 'speciale', rang: 1 })).quorum), 0.5);
    assert.equal(Number((await creerAssemblee({ type: 'speciale', rang: 2 })).quorum), 0.25);
  });

  it('refuse une AGO en troisième convocation', async () => {
    // Les statuts ne prévoient de troisième convocation que pour l'AGE et
    // l'assemblée spéciale : sur deuxième, l'AGO délibère sans quorum.
    await refuse(
      () => creerAssemblee({ type: 'ago', rang: 3 }),
      'ag_troisieme_convocation',
    );
  });
});

describe('Date d’arrêté du corps électoral (art. 29.3.1)', () => {
  it('recule de trois jours ouvrés', async () => {
    // Mardi 15 septembre 2026 -> jeudi 10 septembre.
    const ag = await creerAssemblee({ type: 'ago', date: '2026-09-15 10:00:00+00' });
    assert.equal(ag.arrete.toISOString().slice(0, 10), '2026-09-10');
  });

  it('enjambe le week-end', async () => {
    // Mardi 8 septembre 2026 -> jeudi 3 septembre, en sautant samedi et dimanche.
    const ag = await creerAssemblee({ type: 'ago', date: '2026-09-08 10:00:00+00' });
    assert.equal(ag.arrete.toISOString().slice(0, 10), '2026-09-03');
  });

  it('depuis un lundi, recule jusqu’au mercredi précédent', async () => {
    // Lundi 14 septembre 2026 -> mercredi 9 septembre.
    const ag = await creerAssemblee({ type: 'ago', date: '2026-09-14 10:00:00+00' });
    assert.equal(ag.arrete.toISOString().slice(0, 10), '2026-09-09');
  });
});

describe('Corps électoral', () => {
  it('scelle les droits : le corps électoral n’est plus modifiable', async () => {
    const ag = await creerAssemblee({ type: 'ago' });
    await figerCorps(ag.id, [[alice, 100]]);
    await refuse(
      () =>
        client.query('update corps_electoral set voix = 999 where assemblee_id = $1', [ag.id]),
      'append-only',
    );
  });

  it('refuse deux inscriptions du même actionnaire', async () => {
    const ag = await creerAssemblee({ type: 'ago' });
    await figerCorps(ag.id, [[alice, 100]]);
    await refuse(() => figerCorps(ag.id, [[alice, 50]]), 'corps_electoral_assemblee_id_actionnaire_id_key');
  });
});

describe('Bulletins de vote', () => {
  it('refuse un vote hors séance ouverte', async () => {
    const ag = await creerAssemblee({ type: 'ago' });
    await figerCorps(ag.id, [[alice, 100]]);
    const { rows } = await client.query<{ id: string }>(
      `insert into resolutions (assemblee_id, numero_ordre, intitule) values ($1, 1, 'R1') returning id`,
      [ag.id],
    );
    await refuse(
      () =>
        client.query(
          'insert into votes (resolution_id, actionnaire_id, sens, voix, saisi_par) values ($1, $2, $3, $4, $5)',
          [rows[0]!.id, alice, 'pour', 100, agent],
        ),
      "n'est pas ouverte",
    );
  });

  it('refuse un votant absent de la feuille de présence', async () => {
    const ag = await creerAssemblee({ type: 'ago' });
    await figerCorps(ag.id, [[alice, 100]]);
    await ouvrir(ag.id);
    const { rows } = await client.query<{ id: string }>(
      `insert into resolutions (assemblee_id, numero_ordre, intitule) values ($1, 1, 'R1') returning id`,
      [ag.id],
    );
    await refuse(
      () =>
        client.query(
          'insert into votes (resolution_id, actionnaire_id, sens, voix, saisi_par) values ($1, $2, $3, $4, $5)',
          [rows[0]!.id, alice, 'pour', 100, agent],
        ),
      'ni présent, ni représenté',
    );
  });

  it('refuse un votant hors du corps électoral', async () => {
    const ag = await creerAssemblee({ type: 'ago' });
    await figerCorps(ag.id, [[alice, 100]]);
    await ouvrir(ag.id);
    await presence(ag.id, bob, 50);
    const { rows } = await client.query<{ id: string }>(
      `insert into resolutions (assemblee_id, numero_ordre, intitule) values ($1, 1, 'R1') returning id`,
      [ag.id],
    );
    await refuse(
      () =>
        client.query(
          'insert into votes (resolution_id, actionnaire_id, sens, voix, saisi_par) values ($1, $2, $3, $4, $5)',
          [rows[0]!.id, bob, 'pour', 50, agent],
        ),
      'ne figure pas au corps électoral',
    );
  });

  it('refuse plus de voix que l’actionnaire n’en détient', async () => {
    const ag = await creerAssemblee({ type: 'ago' });
    await figerCorps(ag.id, [[alice, 100]]);
    await ouvrir(ag.id);
    await presence(ag.id, alice, 100);
    const { rows } = await client.query<{ id: string }>(
      `insert into resolutions (assemblee_id, numero_ordre, intitule) values ($1, 1, 'R1') returning id`,
      [ag.id],
    );
    await refuse(
      () =>
        client.query(
          'insert into votes (resolution_id, actionnaire_id, sens, voix, saisi_par) values ($1, $2, $3, $4, $5)',
          [rows[0]!.id, alice, 'pour', 101, agent],
        ),
      'supérieures aux voix détenues',
    );
  });

  it('refuse deux bulletins du même actionnaire sur une résolution', async () => {
    const ag = await creerAssemblee({ type: 'ago' });
    await figerCorps(ag.id, [[alice, 100]]);
    await ouvrir(ag.id);
    await presence(ag.id, alice, 100);
    const { rows } = await client.query<{ id: string }>(
      `insert into resolutions (assemblee_id, numero_ordre, intitule) values ($1, 1, 'R1') returning id`,
      [ag.id],
    );
    const r = rows[0]!.id;
    await client.query(
      'insert into votes (resolution_id, actionnaire_id, sens, voix, saisi_par) values ($1, $2, $3, $4, $5)',
      [r, alice, 'pour', 100, agent],
    );
    await refuse(
      () =>
        client.query(
          'insert into votes (resolution_id, actionnaire_id, sens, voix, saisi_par) values ($1, $2, $3, $4, $5)',
          [r, alice, 'contre', 100, agent],
        ),
      'votes_resolution_id_actionnaire_id_key',
    );
  });

  it('refuse un bulletin après clôture du scrutin', async () => {
    const ag = await creerAssemblee({ type: 'ago' });
    await figerCorps(ag.id, [[alice, 100], [bob, 50]]);
    await ouvrir(ag.id);
    await presence(ag.id, alice, 100);
    await presence(ag.id, bob, 50);
    const { rows } = await client.query<{ id: string }>(
      `insert into resolutions (assemblee_id, numero_ordre, intitule) values ($1, 1, 'R1') returning id`,
      [ag.id],
    );
    const r = rows[0]!.id;
    await client.query('update resolutions set cloture_at = now() where id = $1', [r]);
    await refuse(
      () =>
        client.query(
          'insert into votes (resolution_id, actionnaire_id, sens, voix, saisi_par) values ($1, $2, $3, $4, $5)',
          [r, alice, 'pour', 100, agent],
        ),
      'Scrutin clos',
    );
  });
});

describe('Feuille de présence', () => {
  it('refuse une représentation sans mandataire désigné', async () => {
    const ag = await creerAssemblee({ type: 'ago' });
    await refuse(
      () =>
        client.query(
          `insert into presences (assemblee_id, actionnaire_id, mode, actions, voix)
           values ($1, $2, 'represente', 100, 100)`,
          [ag.id, alice],
        ),
      'pres_mandataire_designe',
    );
  });

  it('refuse qu’un actionnaire soit son propre mandataire', async () => {
    const ag = await creerAssemblee({ type: 'ago' });
    await refuse(
      () =>
        client.query(
          `insert into presences (assemblee_id, actionnaire_id, mode, mandataire_id, actions, voix)
           values ($1, $2, 'represente', $2, 100, 100)`,
          [ag.id, alice],
        ),
      'pres_pas_son_propre_mandataire',
    );
  });

  it('accepte qu’un mandataire représente plusieurs actionnaires (art. 29.3.2)', async () => {
    // Les statuts ne posent aucune limite de cumul de procurations.
    const ag = await creerAssemblee({ type: 'ago' });
    await client.query(
      `insert into presences (assemblee_id, actionnaire_id, mode, mandataire_id, actions, voix)
       values ($1, $2, 'represente', $4, 100, 100), ($1, $3, 'represente', $4, 50, 50)`,
      [ag.id, alice, bob, carole],
    );
    const { rows } = await client.query<{ n: string }>(
      'select count(*)::text as n from presences where assemblee_id = $1 and mandataire_id = $2',
      [ag.id, carole],
    );
    assert.equal(rows[0]!.n, '2');
  });
});

describe('Convocations', () => {
  it('exige une preuve d’envoi horodatée', async () => {
    const ag = await creerAssemblee({ type: 'ago' });
    await refuse(
      () =>
        client.query(
          `insert into convocations (assemblee_id, actionnaire_id, canal, statut)
           values ($1, $2, 'courriel', 'envoyee')`,
          [ag.id, alice],
        ),
      'conv_envoyee_horodatee',
    );
  });

  it('exige un motif en cas d’échec', async () => {
    const ag = await creerAssemblee({ type: 'ago' });
    await refuse(
      () =>
        client.query(
          `insert into convocations (assemblee_id, actionnaire_id, canal, statut, envoyee_at)
           values ($1, $2, 'courriel', 'echec', now())`,
          [ag.id, alice],
        ),
      'conv_echec_motive',
    );
  });

  it('refuse deux convocations pour le même actionnaire', async () => {
    const ag = await creerAssemblee({ type: 'ago' });
    await client.query(
      `insert into convocations (assemblee_id, actionnaire_id, canal, statut, envoyee_at)
       values ($1, $2, 'journal_annonces', 'envoyee', now())`,
      [ag.id, alice],
    );
    await refuse(
      () =>
        client.query(
          `insert into convocations (assemblee_id, actionnaire_id, canal, statut, envoyee_at)
           values ($1, $2, 'courriel', 'envoyee', now())`,
          [ag.id, alice],
        ),
      'convocations_assemblee_id_actionnaire_id_key',
    );
  });
});
