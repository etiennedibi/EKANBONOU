/**
 * Dividendes — règles de l'article 35 des statuts.
 *
 * L'erreur que ces tests empêchent : un dividende distribué en violation des
 * règles d'affectation est un DIVIDENDE FICTIF, pénalement sanctionné. Un écart
 * d'arrondi d'un seul franc sur 472 lignes fausse la comptabilité.
 */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';

const URL_TEST =
  process.env.TEST_DATABASE_URL ?? 'postgresql://postgres:test@localhost:55433/postgres';
const MIGRATIONS = join(__dirname, '..', '..', '..', 'infra', 'supabase', 'migrations');

const CAPITAL = 50_000_000;
const PLAFOND_RESERVE = CAPITAL / 5; // 10 000 000 (art. 35.2 : le cinquième)

let client: pg.Client;
let agentA: string;
let agentB: string;
/** Résolution d'AGO adoptée : condition de validité de toute distribution. */
let resolutionId: string;

async function refuse(fn: () => Promise<unknown>, motif: string): Promise<void> {
  try {
    await fn();
    assert.fail(`Aurait dû être refusé (motif attendu : ${motif}).`);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    assert.ok(msg.includes(motif), `Refus attendu sur « ${motif} », obtenu : « ${msg} »`);
  }
}

async function reserveLegale(
  beneficeNet: number,
  pertes = 0,
  existante = 0,
): Promise<number> {
  const { rows } = await client.query<{ d: string }>(
    'select app.dotation_reserve_legale($1, $2, $3)::text as d',
    [beneficeNet, pertes, existante],
  );
  return Number(rows[0]!.d);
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
    '20260724000007_dividendes.sql',
  ]) {
    await client.query(readFileSync(join(MIGRATIONS, f), 'utf8'));
  }

  const u = await client.query<{ id: string }>(
    `insert into utilisateurs (telephone, nom_complet, role) values
       ('+2250700000301', 'Direction Financiere', 'direction_financiere'),
       ('+2250700000302', 'Le PDG', 'pdg')
     returning id`,
  );
  agentA = u.rows[0]!.id;
  agentB = u.rows[1]!.id;

  // Une assemblée et une résolution adoptée, pour isoler les autres règles :
  // sans elles, la contrainte dist_validee_exige_resolution masquerait tout.
  const ag = await client.query<{ id: string }>(
    `insert into assemblees (type_assemblee, intitule, exercice_concerne, date_assemblee, lieu)
     values ('ago', 'AGO de reference', 2026, '2027-05-15 10:00:00+00', 'Siege')
     returning id`,
  );
  const res = await client.query<{ id: string }>(
    `insert into resolutions (assemblee_id, numero_ordre, intitule, adoptee, cloture_at)
     values ($1, 1, 'Affectation du resultat', true, now()) returning id`,
    [ag.rows[0]!.id],
  );
  resolutionId = res.rows[0]!.id;
});

after(async () => {
  await client?.end();
});

/**
 * Aucun nettoyage entre les tests : une campagne validée ne peut être ni
 * supprimée ni vidée de ses lignes — c'est précisément ce que ces tests
 * vérifient. Chaque test travaille donc sur son propre exercice.
 */
let prochainExercice = 2050;
const exerciceLibre = (): number => prochainExercice++;

describe('Réserve légale (art. 35.2)', () => {
  it('prélève dix pour cent du bénéfice net', async () => {
    assert.equal(await reserveLegale(10_000_000), 1_000_000);
  });

  it('déduit les pertes antérieures de la base', async () => {
    // (10 000 000 − 4 000 000) × 10 %
    assert.equal(await reserveLegale(10_000_000, 4_000_000), 600_000);
  });

  it('ne prélève rien sur un résultat négatif après pertes', async () => {
    assert.equal(await reserveLegale(1_000_000, 3_000_000), 0);
  });

  it('plafonne au cinquième du capital', async () => {
    // La réserve est à 9 800 000 : il ne manque que 200 000 pour atteindre
    // le plafond de 10 000 000, alors que 10 % feraient 5 000 000.
    assert.equal(await reserveLegale(50_000_000, 0, 9_800_000), 200_000);
  });

  it('ne prélève plus rien une fois le plafond atteint', async () => {
    assert.equal(await reserveLegale(50_000_000, 0, PLAFOND_RESERVE), 0);
  });

  it('reprend son cours si la réserve est redescendue', async () => {
    // Le prélèvement reprend lorsque la réserve passe sous le cinquième.
    assert.equal(await reserveLegale(10_000_000, 0, 8_000_000), 1_000_000);
  });
});

describe('Bouclage de la répartition', () => {
  async function campagne(opts: {
    montant: number;
    actions: number;
    statut?: string;
    beneficeNet?: number;
    capitauxPropres?: number;
  }) {
    const dpa = Math.floor(opts.montant / opts.actions);
    const reparti = dpa * opts.actions;
    const { rows } = await client.query<{ id: string }>(
      `insert into distributions
         (exercice, date_cloture_exercice, benefice_net_fcfa, capitaux_propres_fcfa,
          benefice_distribuable_fcfa, montant_distribue_fcfa, date_arrete_registre,
          actions_reparties, dividende_par_action_fcfa, montant_reparti_fcfa, reliquat_fcfa,
          statut, soumis_par)
       values ($10, '2026-12-31', $1, $2, $3, $3, '2027-04-01', $4, $5, $6, $7, $8, $9)
       returning id`,
      [
        opts.beneficeNet ?? opts.montant * 2,
        opts.capitauxPropres ?? CAPITAL + opts.montant + 10_000_000,
        opts.montant,
        opts.actions,
        dpa,
        reparti,
        opts.montant - reparti,
        opts.statut ?? 'calculee',
        agentA,
        exerciceLibre(),
      ],
    );
    return { id: rows[0]!.id, dpa, reparti, reliquat: opts.montant - reparti };
  }

  let compteur = 0;
  async function actionnaire(nom: string): Promise<string> {
    const { rows } = await client.query<{ id: string }>(
      'insert into actionnaires (nom) values ($1) returning id',
      [`${nom}-${++compteur}`],
    );
    return rows[0]!.id;
  }

  it('calcule un dividende par action entier et reporte le reliquat', async () => {
    // 10 000 000 FCFA sur 4 990 actions : 2 004 par action, reste 40 FCFA.
    const c = await campagne({ montant: 10_000_000, actions: 4990 });
    assert.equal(c.dpa, 2004);
    assert.equal(c.reparti, 9_999_960);
    assert.equal(c.reliquat, 40);
    assert.equal(c.reparti + c.reliquat, 10_000_000);
  });

  it('refuse une campagne dont la répartition ne boucle pas', async () => {
    await refuse(
      () =>
        client.query(
          `insert into distributions
             (exercice, date_cloture_exercice, benefice_net_fcfa, capitaux_propres_fcfa,
              benefice_distribuable_fcfa, montant_distribue_fcfa, date_arrete_registre,
              actions_reparties, montant_reparti_fcfa, reliquat_fcfa, soumis_par)
           values (2030, '2030-12-31', 20000000, 90000000, 10000000, 10000000, '2031-04-01',
                   4990, 9999960, 999, $1)`,
          [agentA],
        ),
      'dist_repartition_bouclee',
    );
  });

  it('refuse un reliquat supérieur au nombre d’actions', async () => {
    // Un reliquat au moins égal au nombre d'actions signifie que le dividende
    // par action a été sous-évalué d'au moins un franc.
    await refuse(
      () =>
        client.query(
          `insert into distributions
             (exercice, date_cloture_exercice, benefice_net_fcfa, capitaux_propres_fcfa,
              benefice_distribuable_fcfa, montant_distribue_fcfa, date_arrete_registre,
              actions_reparties, montant_reparti_fcfa, reliquat_fcfa, soumis_par)
           values (2031, '2031-12-31', 20000000, 90000000, 10000000, 10000000, '2032-04-01',
                   100, 9990000, 10000, $1)`,
          [agentA],
        ),
      'dist_reliquat_borne',
    );
  });

  it('refuse la validation si la somme des lignes ne correspond pas', async () => {
    const c = await campagne({ montant: 1_000_000, actions: 1000 }); // 1 000 FCFA/action
    const a1 = await actionnaire('ALPHA');
    await client.query(
      `insert into dividendes (distribution_id, actionnaire_id, actions, montant_brut_fcfa, montant_net_fcfa)
       values ($1, $2, 400, 400000, 400000)`,
      [c.id, a1],
    );
    // 400 000 FCFA de lignes pour 1 000 000 répartis : l'écart doit bloquer.
    await refuse(
      () =>
        client.query(
          "update distributions set statut = 'validee', valide_par = $2, resolution_id = $3 where id = $1",
          [c.id, agentB, resolutionId],
        ),
      'Bouclage rompu',
    );
  });

  it('accepte la validation quand la somme des lignes boucle exactement', async () => {
    const c = await campagne({ montant: 1_000_000, actions: 1000 });
    const a1 = await actionnaire('DELTA');
    const a2 = await actionnaire('EPSILON');
    // 600 + 400 actions à 1 000 FCFA : 1 000 000 exactement.
    await client.query(
      `insert into dividendes (distribution_id, actionnaire_id, actions, montant_brut_fcfa, montant_net_fcfa)
       values ($1, $2, 600, 600000, 600000), ($1, $3, 400, 400000, 400000)`,
      [c.id, a1, a2],
    );
    const { rowCount } = await client.query(
      "update distributions set statut = 'validee', valide_par = $2, resolution_id = $3 where id = $1",
      [c.id, agentB, resolutionId],
    );
    assert.equal(rowCount, 1);
  });

  it('refuse une distribution qui ferait tomber les capitaux propres sous le capital', async () => {
    // Capitaux propres 55 M, distribution 8 M : il resterait 47 M, sous le
    // capital de 50 M. C'est un dividende fictif (art. 35.3).
    const c = await campagne({
      montant: 8_000_000,
      actions: 1000,
      beneficeNet: 20_000_000,
      capitauxPropres: 55_000_000,
    });
    const a1 = await actionnaire('ZETA');
    await client.query(
      `insert into dividendes (distribution_id, actionnaire_id, actions, montant_brut_fcfa, montant_net_fcfa)
       values ($1, $2, 1000, 8000000, 8000000)`,
      [c.id, a1],
    );
    await refuse(
      () =>
        client.query(
          "update distributions set statut = 'validee', valide_par = $2, resolution_id = $3 where id = $1",
          [c.id, agentB, resolutionId],
        ),
      'Distribution interdite',
    );
  });

  it('fige les lignes d’une campagne validée', async () => {
    const c = await campagne({ montant: 500_000, actions: 500 });
    const a1 = await actionnaire('ETA');
    await client.query(
      `insert into dividendes (distribution_id, actionnaire_id, actions, montant_brut_fcfa, montant_net_fcfa)
       values ($1, $2, 500, 500000, 500000)`,
      [c.id, a1],
    );
    await client.query(
      "update distributions set statut = 'validee', valide_par = $2, resolution_id = $3 where id = $1",
      [c.id, agentB, resolutionId],
    );
    await refuse(
      () =>
        client.query('update dividendes set montant_brut_fcfa = 999999 where distribution_id = $1', [
          c.id,
        ]),
      'les montants ne peuvent plus être modifiés',
    );
  });

  it('refuse de distribuer plus que le bénéfice distribuable', async () => {
    await refuse(
      () =>
        client.query(
          `insert into distributions
             (exercice, date_cloture_exercice, benefice_net_fcfa, capitaux_propres_fcfa,
              benefice_distribuable_fcfa, montant_distribue_fcfa, date_arrete_registre, soumis_par)
           values (2032, '2032-12-31', 20000000, 90000000, 5000000, 8000000, '2033-04-01', $1)`,
          [agentA],
        ),
      'dist_montant_borne',
    );
  });
});

describe('Séparation des pouvoirs', () => {
  it('refuse que le soumetteur valide sa propre distribution', async () => {
    const { rows } = await client.query<{ id: string }>(
      `insert into distributions
         (exercice, date_cloture_exercice, benefice_net_fcfa, capitaux_propres_fcfa,
          benefice_distribuable_fcfa, montant_distribue_fcfa, date_arrete_registre, soumis_par)
       values (2033, '2033-12-31', 20000000, 90000000, 10000000, 0, '2034-04-01', $1)
       returning id`,
      [agentA],
    );
    await refuse(
      () =>
        client.query('update distributions set valide_par = $2 where id = $1', [
          rows[0]!.id,
          agentA,
        ]),
      'dist_validateur_distinct',
    );
  });

  it('refuse une validation sans validateur désigné', async () => {
    // La résolution est fournie, pour que seule la règle du validateur puisse
    // faire échouer l'opération.
    const { rows } = await client.query<{ id: string }>(
      `insert into distributions
         (exercice, date_cloture_exercice, benefice_net_fcfa, capitaux_propres_fcfa,
          benefice_distribuable_fcfa, montant_distribue_fcfa, date_arrete_registre,
          resolution_id, soumis_par)
       values (2034, '2034-12-31', 20000000, 90000000, 10000000, 0, '2035-04-01', $2, $1)
       returning id`,
      [agentA, resolutionId],
    );
    await refuse(
      () => client.query("update distributions set statut = 'validee' where id = $1", [rows[0]!.id]),
      'dist_validee_exige_validateur',
    );
  });

  it('refuse une distribution non adossée à une résolution d’assemblée', async () => {
    // Sans résolution d'AGO adoptée, la distribution est un dividende fictif.
    const { rows } = await client.query<{ id: string }>(
      `insert into distributions
         (exercice, date_cloture_exercice, benefice_net_fcfa, capitaux_propres_fcfa,
          benefice_distribuable_fcfa, montant_distribue_fcfa, date_arrete_registre, soumis_par)
       values (2040, '2040-12-31', 20000000, 90000000, 10000000, 0, '2041-04-01', $1)
       returning id`,
      [agentA],
    );
    await refuse(
      () =>
        client.query("update distributions set statut = 'validee', valide_par = $2 where id = $1", [
          rows[0]!.id,
          agentB,
        ]),
      'dist_validee_exige_resolution',
    );
  });
});

describe('Contraintes statutaires', () => {
  it('refuse une mise en paiement au-delà de neuf mois après la clôture', async () => {
    // Clôture au 31 décembre 2026, paiement au 15 octobre 2027 : dépassement.
    await refuse(
      () =>
        client.query(
          `insert into distributions
             (exercice, date_cloture_exercice, benefice_net_fcfa, capitaux_propres_fcfa,
              benefice_distribuable_fcfa, montant_distribue_fcfa, date_arrete_registre,
              date_paiement, soumis_par)
           values (2035, '2026-12-31', 20000000, 90000000, 10000000, 0, '2027-04-01',
                   '2027-10-15', $1)`,
          [agentA],
        ),
      'dist_delai_paiement',
    );
  });

  it('accepte une mise en paiement dans les neuf mois', async () => {
    const { rowCount } = await client.query(
      `insert into distributions
         (exercice, date_cloture_exercice, benefice_net_fcfa, capitaux_propres_fcfa,
          benefice_distribuable_fcfa, montant_distribue_fcfa, date_arrete_registre,
          date_paiement, soumis_par)
       values (2036, '2026-12-31', 20000000, 90000000, 10000000, 0, '2027-04-01',
               '2027-09-30', $1)`,
      [agentA],
    );
    assert.equal(rowCount, 1);
  });

  it('refuse une seconde campagne sur le même exercice', async () => {
    await client.query(
      `insert into distributions
         (exercice, date_cloture_exercice, benefice_net_fcfa, capitaux_propres_fcfa,
          benefice_distribuable_fcfa, montant_distribue_fcfa, date_arrete_registre, soumis_par)
       values (2037, '2037-12-31', 20000000, 90000000, 10000000, 0, '2038-04-01', $1)`,
      [agentA],
    );
    await refuse(
      () =>
        client.query(
          `insert into distributions
             (exercice, date_cloture_exercice, benefice_net_fcfa, capitaux_propres_fcfa,
              benefice_distribuable_fcfa, montant_distribue_fcfa, date_arrete_registre, soumis_par)
           values (2037, '2037-12-31', 20000000, 90000000, 10000000, 0, '2038-04-01', $1)`,
          [agentA],
        ),
      'distributions_exercice_key',
    );
  });
});

describe('Lignes de dividende', () => {
  it('impose la cohérence entre brut, retenue et net', async () => {
    const { rows: d } = await client.query<{ id: string }>(
      `insert into distributions
         (exercice, date_cloture_exercice, benefice_net_fcfa, capitaux_propres_fcfa,
          benefice_distribuable_fcfa, montant_distribue_fcfa, date_arrete_registre, soumis_par)
       values (2038, '2038-12-31', 20000000, 90000000, 10000000, 0, '2039-04-01', $1)
       returning id`,
      [agentA],
    );
    const { rows: a } = await client.query<{ id: string }>(
      "insert into actionnaires (nom) values ('BETA') returning id",
    );
    await refuse(
      () =>
        client.query(
          `insert into dividendes
             (distribution_id, actionnaire_id, actions, montant_brut_fcfa, retenue_source_fcfa, montant_net_fcfa)
           values ($1, $2, 100, 100000, 15000, 90000)`,
          [d[0]!.id, a[0]!.id],
        ),
      'div_net_coherent',
    );
  });

  it('exige une référence pour une ligne déclarée payée', async () => {
    const { rows: d } = await client.query<{ id: string }>(
      `insert into distributions
         (exercice, date_cloture_exercice, benefice_net_fcfa, capitaux_propres_fcfa,
          benefice_distribuable_fcfa, montant_distribue_fcfa, date_arrete_registre, soumis_par)
       values (2039, '2039-12-31', 20000000, 90000000, 10000000, 0, '2040-04-01', $1)
       returning id`,
      [agentA],
    );
    const { rows: a } = await client.query<{ id: string }>(
      "insert into actionnaires (nom) values ('GAMMA') returning id",
    );
    await refuse(
      () =>
        client.query(
          `insert into dividendes
             (distribution_id, actionnaire_id, actions, montant_brut_fcfa, montant_net_fcfa, statut)
           values ($1, $2, 100, 100000, 100000, 'paye')`,
          [d[0]!.id, a[0]!.id],
        ),
      'div_paye_reference',
    );
  });
});
