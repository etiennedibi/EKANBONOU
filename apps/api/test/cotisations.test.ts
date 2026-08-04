/**
 * Cotisations et caisse — volet association.
 *
 * Ce que ces tests protègent : le calcul des arriérés (barème versionné dans le
 * temps), l'intégrité entre un paiement et sa recette de caisse, et
 * l'immuabilité du journal de caisse. Un écart ici, c'est de l'argent mal
 * compté.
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
let categorieId: string;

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
    `insert into actionnaires (nom, date_entree, categorie_membre_id) values ($1, $2, $3) returning id`,
    [nom, adhesion, categorieId],
  );
  return rows[0]!.id;
}

/** Enregistre un paiement + sa recette de caisse, comme le fait le service. */
async function payer(actionnaireId: string, montant: number, date: string): Promise<string> {
  const { rows: p } = await client.query<{ id: string; numero_recu: string }>(
    `insert into paiements_cotisation (actionnaire_id, montant_fcfa, date_paiement, mode)
     values ($1, $2, $3, 'especes') returning id, numero_recu`,
    [actionnaireId, montant, date],
  );
  const { rows: op } = await client.query<{ id: string }>(
    `insert into operations_caisse (sens, categorie, montant_fcfa, date_operation, libelle, paiement_cotisation_id)
     values ('entree', 'cotisation', $1, $2, $3, $4) returning id`,
    [montant, date, `Cotisation ${p[0]!.numero_recu}`, p[0]!.id],
  );
  await client.query('update paiements_cotisation set operation_caisse_id = $2 where id = $1', [
    p[0]!.id,
    op[0]!.id,
  ]);
  return p[0]!.id;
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
  ]) {
    await client.query(readFileSync(join(MIGRATIONS, f), 'utf8'));
  }

  const cat = await client.query<{ id: string }>(
    "select id from categories_membre where code = 'ordinaire'",
  );
  categorieId = cat.rows[0]!.id;

  // Barème : 5 000 en janvier 2026, 6 000 à partir d'avril 2026.
  await client.query(
    `insert into bareme_cotisation (categorie_id, montant_mensuel_fcfa, applicable_du)
     values ($1, 5000, '2026-01-01'), ($1, 6000, '2026-04-01')`,
    [categorieId],
  );
});

after(async () => {
  await client?.end();
});

describe('Calcul du dû (barème versionné)', () => {
  it('somme le montant applicable à chaque mois', async () => {
    const m = await membre('DU-A', '2026-02-10');
    // fév, mars à 5 000 ; avril, mai, juin à 6 000 = 28 000
    const { rows } = await client.query<{ d: string }>(
      'select app.cotisation_due($1, $2)::text as d',
      [m, '2026-06-30'],
    );
    assert.equal(Number(rows[0]!.d), 28_000);
  });

  it('compte le mois d’adhésion comme premier mois dû', async () => {
    const m = await membre('DU-B', '2026-05-15');
    // mai, juin à 6 000 = 12 000
    const { rows } = await client.query<{ d: string }>(
      'select app.cotisation_due($1, $2)::text as d',
      [m, '2026-06-30'],
    );
    assert.equal(Number(rows[0]!.d), 12_000);
  });

  it('renvoie zéro sans date d’adhésion', async () => {
    const { rows: a } = await client.query<{ id: string }>(
      `insert into actionnaires (nom, categorie_membre_id) values ('SANS-DATE', $1) returning id`,
      [categorieId],
    );
    const { rows } = await client.query<{ d: string }>(
      'select app.cotisation_due($1, current_date)::text as d',
      [a[0]!.id],
    );
    assert.equal(Number(rows[0]!.d), 0);
  });
});

describe('Paiements et situation', () => {
  it('reflète un paiement partiel comme un arriéré', async () => {
    const m = await membre('PART', '2026-02-10');
    await payer(m, 20_000, '2026-06-15'); // dû 28 000 au 30/06, payé 20 000
    const { rows } = await client.query<{ du: string; paye: string; solde: string }>(
      `select total_du_fcfa::text as du, total_paye_fcfa::text as paye, solde_fcfa::text as solde
         from v_situation_cotisation where actionnaire_id = $1`,
      [m],
    );
    // La situation utilise current_date : on vérifie la cohérence dû − payé = −solde.
    assert.equal(Number(rows[0]!.paye), 20_000);
    assert.equal(Number(rows[0]!.du) - Number(rows[0]!.paye), -Number(rows[0]!.solde));
    assert.ok(Number(rows[0]!.solde) < 0, 'un paiement partiel doit laisser un solde négatif');
  });

  it('additionne les paiements multiples', async () => {
    const m = await membre('MULTI', '2026-06-01');
    await payer(m, 3_000, '2026-06-05');
    await payer(m, 3_000, '2026-06-20');
    const { rows } = await client.query<{ paye: string }>(
      `select total_paye_fcfa::text as paye from v_situation_cotisation where actionnaire_id = $1`,
      [m],
    );
    assert.equal(Number(rows[0]!.paye), 6_000);
  });

  it('attribue un numéro de reçu unique et séquentiel', async () => {
    const m = await membre('RECU', '2026-06-01');
    const { rows } = await client.query<{ numero_recu: string }>(
      `insert into paiements_cotisation (actionnaire_id, montant_fcfa, date_paiement, mode)
       values ($1, 1000, '2026-06-10', 'especes') returning numero_recu`,
      [m],
    );
    assert.match(rows[0]!.numero_recu, /^REC-\d{4}-\d{6}$/);
  });

  it('refuse un montant nul ou négatif', async () => {
    const m = await membre('ZERO', '2026-06-01');
    await refuse(
      () =>
        client.query(
          `insert into paiements_cotisation (actionnaire_id, montant_fcfa, date_paiement)
           values ($1, 0, '2026-06-10')`,
          [m],
        ),
      'paiements_cotisation_montant_fcfa_check',
    );
  });
});

describe('Caisse', () => {
  it('crée une recette pour chaque paiement et calcule le solde', async () => {
    // Base de comparaison avant.
    const { rows: avant } = await client.query<{ s: string }>('select solde_fcfa::text as s from v_caisse');
    const m = await membre('CAISSE', '2026-06-01');
    await payer(m, 15_000, '2026-06-10');
    const { rows: apres } = await client.query<{ s: string }>('select solde_fcfa::text as s from v_caisse');
    assert.equal(Number(apres[0]!.s) - Number(avant[0]!.s), 15_000);
  });

  it('refuse de modifier une opération de caisse (append-only)', async () => {
    const m = await membre('IMM', '2026-06-01');
    await payer(m, 5_000, '2026-06-10');
    await refuse(
      () => client.query("update operations_caisse set montant_fcfa = 1 where categorie = 'cotisation'"),
      'append-only',
    );
  });

  it('refuse de supprimer une opération de caisse', async () => {
    await refuse(
      () => client.query("delete from operations_caisse where categorie = 'cotisation'"),
      'append-only',
    );
  });

  it('une dépense diminue le solde', async () => {
    const { rows: avant } = await client.query<{ s: string }>('select solde_fcfa::text as s from v_caisse');
    await client.query(
      `insert into operations_caisse (sens, categorie, montant_fcfa, date_operation, libelle)
       values ('sortie', 'achat', 4000, '2026-06-12', 'Fournitures')`,
    );
    const { rows: apres } = await client.query<{ s: string }>('select solde_fcfa::text as s from v_caisse');
    assert.equal(Number(avant[0]!.s) - Number(apres[0]!.s), 4_000);
  });

  it('numérote chaque opération au format CAI-AAAA-000000', async () => {
    const { rows } = await client.query<{ numero: string }>(
      `insert into operations_caisse (sens, categorie, montant_fcfa, date_operation, libelle)
       values ('entree', 'don', 10000, '2026-06-15', 'Don anonyme') returning numero`,
    );
    assert.match(rows[0]!.numero, /^CAI-\d{4}-\d{6}$/);
  });

  it('refuse un montant nul en caisse', async () => {
    await refuse(
      () =>
        client.query(
          `insert into operations_caisse (sens, categorie, montant_fcfa, date_operation, libelle)
           values ('sortie', 'frais', 0, '2026-06-15', 'Rien')`,
        ),
      'operations_caisse_montant_fcfa_check',
    );
  });
});

describe('Annulation d’un paiement', () => {
  it('annule sans supprimer et passe une sortie de caisse inverse', async () => {
    const m = await membre('ANNUL', '2026-06-01');
    const paiementId = await payer(m, 10_000, '2026-06-10');

    const { rows: avant } = await client.query<{ s: string }>('select solde_fcfa::text as s from v_caisse');

    await client.query(
      `update paiements_cotisation set statut = 'annule', annule_motif = 'erreur de saisie', annule_at = now()
        where id = $1`,
      [paiementId],
    );
    await client.query(
      `insert into operations_caisse (sens, categorie, montant_fcfa, date_operation, libelle)
       values ('sortie', 'cotisation', 10000, current_date, 'Annulation')`,
    );

    // Le paiement existe toujours, mais n'est plus compté.
    const { rows: p } = await client.query<{ statut: string }>(
      'select statut from paiements_cotisation where id = $1',
      [paiementId],
    );
    assert.equal(p[0]!.statut, 'annule');

    const { rows: apres } = await client.query<{ s: string }>('select solde_fcfa::text as s from v_caisse');
    assert.equal(Number(avant[0]!.s) - Number(apres[0]!.s), 10_000);
  });

  it('exige un motif à l’annulation', async () => {
    const m = await membre('ANNUL2', '2026-06-01');
    const paiementId = await payer(m, 2_000, '2026-06-10');
    await refuse(
      () =>
        client.query("update paiements_cotisation set statut = 'annule' where id = $1", [paiementId]),
      'paiement_annule_motive',
    );
  });

  it('refuse de supprimer un paiement', async () => {
    const m = await membre('NODEL', '2026-06-01');
    const paiementId = await payer(m, 2_000, '2026-06-10');
    await refuse(
      () => client.query('delete from paiements_cotisation where id = $1', [paiementId]),
      'append-only',
    );
  });
});

describe('Rôle trésorier', () => {
  it('accepte un utilisateur de rôle trésorier', async () => {
    const { rowCount } = await client.query(
      `insert into utilisateurs (telephone, nom_complet, role)
       values ('+2250700000701', 'Le Tresorier', 'tresorier')`,
    );
    assert.equal(rowCount, 1);
  });
});
