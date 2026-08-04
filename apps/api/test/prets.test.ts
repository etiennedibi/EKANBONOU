/**
 * Prêts aux membres — échéancier, remboursements, pénalités.
 *
 * Ce que ces tests protègent : l'exactitude de l'échéancier (intérêt simple,
 * total sans perte au centime), l'imputation des remboursements par ordre
 * d'ancienneté, le calcul de la pénalité de retard, et l'immuabilité de
 * l'échéancier et des remboursements. Un écart ici, c'est de l'argent mal dû.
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

async function membre(nom: string): Promise<string> {
  const { rows } = await client.query<{ id: string }>(
    `insert into actionnaires (nom, date_entree) values ($1, current_date) returning id`,
    [nom],
  );
  return rows[0]!.id;
}

/** Crée un prêt décaissé avec son échéancier, comme le fait le service. */
async function pretDecaisse(
  actionnaireId: string,
  montant: number,
  taux: number,
  duree: number,
  penalite: number,
  datePremiere: string, // expression SQL, ex: "current_date + interval '1 month'"
): Promise<string> {
  const { rows } = await client.query<{ id: string }>(
    `insert into prets (actionnaire_id, montant_demande_fcfa, statut,
                        montant_accorde_fcfa, duree_mois, taux_interet, taux_penalite,
                        interet_total_fcfa, montant_total_du_fcfa,
                        date_decision, date_decaissement, date_premiere_echeance)
     values ($1, $2::bigint, 'decaisse', $2::bigint, $3, $4::numeric, $5,
             round($2::bigint * $4::numeric)::bigint,
             $2::bigint + round($2::bigint * $4::numeric)::bigint,
             current_date, current_date, (${datePremiere})::date)
     returning id`,
    [actionnaireId, montant, duree, taux, penalite],
  );
  const pretId = rows[0]!.id;
  await client.query(
    `insert into echeances_pret (pret_id, numero_echeance, date_echeance, principal_fcfa, interet_fcfa, montant_fcfa)
     select $1, numero_echeance, date_echeance, principal_fcfa, interet_fcfa, montant_fcfa
       from app.calculer_echeancier($2, $3, $4, (${datePremiere})::date)`,
    [pretId, montant, taux, duree],
  );
  return pretId;
}

async function rembourser(pretId: string, montant: number, date = 'current_date'): Promise<void> {
  const { rows: r } = await client.query<{ id: string; numero_recu: string }>(
    `insert into remboursements_pret (pret_id, montant_fcfa, date_remboursement)
     values ($1, $2, (${date})::date) returning id, numero_recu`,
    [pretId, montant],
  );
  const { rows: op } = await client.query<{ id: string }>(
    `insert into operations_caisse (sens, categorie, montant_fcfa, date_operation, libelle, paiement_cotisation_id)
     values ('entree', 'remboursement_pret', $1, current_date, $2, null) returning id`,
    [montant, `Remboursement ${r[0]!.numero_recu}`],
  );
  await client.query('update remboursements_pret set operation_caisse_id = $2 where id = $1', [
    r[0]!.id,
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
  ]) {
    await client.query(readFileSync(join(MIGRATIONS, f), 'utf8'));
  }
});

after(async () => {
  await client?.end();
});

describe('Échéancier (intérêt simple)', () => {
  it('répartit capital et intérêt à parts égales, total exact', async () => {
    const { rows } = await client.query<{
      numero_echeance: number;
      principal_fcfa: string;
      interet_fcfa: string;
      montant_fcfa: string;
    }>(`select * from app.calculer_echeancier(100000, 0.05, 5, '2026-01-01') order by numero_echeance`);

    assert.equal(rows.length, 5);
    for (const e of rows) {
      assert.equal(Number(e.principal_fcfa), 20_000);
      assert.equal(Number(e.interet_fcfa), 1_000);
      assert.equal(Number(e.montant_fcfa), 21_000);
    }
    const total = rows.reduce((s, e) => s + Number(e.montant_fcfa), 0);
    assert.equal(total, 105_000); // capital 100 000 + intérêt 5 000
  });

  it('verse le reste de division sur la dernière échéance', async () => {
    // 100 000 / 3 = 33 333 ; reste 1 sur la dernière.
    const { rows } = await client.query<{ principal_fcfa: string }>(
      `select principal_fcfa from app.calculer_echeancier(100000, 0, 3, '2026-01-01') order by numero_echeance`,
    );
    const principaux = rows.map((r) => Number(r.principal_fcfa));
    assert.deepEqual(principaux, [33_333, 33_333, 33_334]);
    assert.equal(principaux.reduce((a, b) => a + b, 0), 100_000);
  });

  it('sans intérêt, le total dû égale le capital', async () => {
    const { rows } = await client.query<{ s: string }>(
      `select coalesce(sum(montant_fcfa),0)::text as s from app.calculer_echeancier(50000, 0, 4, '2026-01-01')`,
    );
    assert.equal(Number(rows[0]!.s), 50_000);
  });
});

describe('Remboursements et solde', () => {
  it('impute un remboursement partiel aux plus anciennes échéances', async () => {
    const m = await membre('EMP-A');
    // Échéances futures : pas de pénalité.
    const p = await pretDecaisse(m, 100_000, 0.05, 5, 0.02, "current_date + interval '1 month'");
    await rembourser(p, 25_000); // couvre la 1re échéance (21 000) + 4 000 sur la 2e

    const { rows } = await client.query<{
      numero_echeance: number;
      paye_fcfa: string;
      restant_fcfa: string;
      statut: string;
    }>(`select * from app.echeancier_pret($1) order by numero_echeance`, [p]);

    assert.equal(rows[0]!.statut, 'paye');
    assert.equal(Number(rows[0]!.restant_fcfa), 0);
    assert.equal(rows[1]!.statut, 'partiel');
    assert.equal(Number(rows[1]!.paye_fcfa), 4_000);
    assert.equal(Number(rows[1]!.restant_fcfa), 17_000);
    assert.equal(rows[2]!.statut, 'a_venir');
  });

  it('reflète le solde et l’état dans v_pret_situation', async () => {
    const m = await membre('EMP-B');
    const p = await pretDecaisse(m, 100_000, 0.05, 5, 0.02, "current_date + interval '1 month'");
    await rembourser(p, 25_000);

    const { rows } = await client.query<{
      total_rembourse_fcfa: string;
      solde_fcfa: string;
      penalite_fcfa: string;
      etat: string;
    }>('select * from v_pret_situation where pret_id = $1', [p]);

    assert.equal(Number(rows[0]!.total_rembourse_fcfa), 25_000);
    assert.equal(Number(rows[0]!.penalite_fcfa), 0);
    assert.equal(Number(rows[0]!.solde_fcfa), 80_000); // 105 000 − 25 000
    assert.equal(rows[0]!.etat, 'en_cours');
  });

  it('passe à l’état soldé quand tout est remboursé (sans retard)', async () => {
    const m = await membre('EMP-C');
    const p = await pretDecaisse(m, 100_000, 0.05, 5, 0.02, "current_date + interval '1 month'");
    await rembourser(p, 105_000);

    const { rows } = await client.query<{ solde_fcfa: string; etat: string }>(
      'select solde_fcfa, etat from v_pret_situation where pret_id = $1',
      [p],
    );
    assert.equal(Number(rows[0]!.solde_fcfa), 0);
    assert.equal(rows[0]!.etat, 'solde');
  });
});

describe('Pénalités de retard', () => {
  it('ajoute une pénalité sur les échéances échues impayées', async () => {
    const m = await membre('EMP-RETARD');
    // Première échéance il y a 3 mois : les 3 premières sont échues.
    const p = await pretDecaisse(m, 100_000, 0, 5, 0.02, "current_date - interval '3 month'");

    const { rows } = await client.query<{
      penalite_fcfa: string;
      echeances_en_retard: number;
      solde_fcfa: string;
    }>('select penalite_fcfa, echeances_en_retard, solde_fcfa from v_pret_situation where pret_id = $1', [p]);

    assert.ok(Number(rows[0]!.penalite_fcfa) > 0, 'une échéance échue impayée doit générer une pénalité');
    assert.equal(Number(rows[0]!.echeances_en_retard), 3);
    // solde = capital (100 000, taux 0) + pénalité
    assert.equal(Number(rows[0]!.solde_fcfa), 100_000 + Number(rows[0]!.penalite_fcfa));
  });

  it('un paiement éteint la pénalité de l’échéance couverte', async () => {
    const m = await membre('EMP-RATTRAPE');
    const p = await pretDecaisse(m, 100_000, 0, 5, 0.02, "current_date - interval '2 month'");
    // 100 000 / 5 = 20 000 par échéance. Deux échues (mois 1 et 2).
    const avant = await client.query<{ penalite_fcfa: string }>(
      'select penalite_fcfa from v_pret_situation where pret_id = $1',
      [p],
    );
    await rembourser(p, 40_000); // couvre les 2 échéances échues
    const apres = await client.query<{ penalite_fcfa: string; echeances_en_retard: number }>(
      'select penalite_fcfa, echeances_en_retard from v_pret_situation where pret_id = $1',
      [p],
    );
    assert.ok(Number(apres.rows[0]!.penalite_fcfa) < Number(avant.rows[0]!.penalite_fcfa));
    assert.equal(Number(apres.rows[0]!.echeances_en_retard), 0);
  });
});

describe('Immuabilité', () => {
  it('refuse de modifier une échéance', async () => {
    const m = await membre('IMM-ECH');
    const p = await pretDecaisse(m, 60_000, 0, 3, 0, "current_date + interval '1 month'");
    await refuse(
      () => client.query('update echeances_pret set montant_fcfa = 1 where pret_id = $1', [p]),
      'append-only',
    );
  });

  it('refuse de supprimer un remboursement', async () => {
    const m = await membre('IMM-REM');
    const p = await pretDecaisse(m, 60_000, 0, 3, 0, "current_date + interval '1 month'");
    await rembourser(p, 10_000);
    await refuse(
      () => client.query('delete from remboursements_pret where pret_id = $1', [p]),
      'append-only',
    );
  });

  it('exige un motif à l’annulation d’un remboursement', async () => {
    const m = await membre('ANNUL-REM');
    const p = await pretDecaisse(m, 60_000, 0, 3, 0, "current_date + interval '1 month'");
    await rembourser(p, 10_000);
    await refuse(
      () => client.query("update remboursements_pret set statut = 'annule' where pret_id = $1", [p]),
      'remboursement_annule_motive',
    );
  });

  it('refuse un prêt décaissé sans conditions', async () => {
    const m = await membre('INCOMPLET');
    await refuse(
      () =>
        client.query(
          `insert into prets (actionnaire_id, montant_demande_fcfa, statut) values ($1, 50000, 'decaisse')`,
          [m],
        ),
      'pret_accord_complet',
    );
  });
});
