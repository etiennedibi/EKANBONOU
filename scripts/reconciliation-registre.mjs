/**
 * Réconciliation du registre initial — décisions tranchées par le client.
 *
 * À usage unique. Applique en une transaction :
 *   1. Souscription des actions manquantes (liste de réclamation) : BROU 3,
 *      N'GUESSAN 3, KOUAME 2, YAO 2 = 10 actions → 5 000 / 50 000 000 FCFA.
 *   2. Correction des 4 montants erronés par CONTRE-PASSATION (le registre est
 *      append-only) : les actions font foi, le montant devient actions × 10 000.
 *   3. Résolution des 21 anomalies avec motif documenté ; les actionnaires
 *      repassent en « actif ».
 *
 * KOUADIO Isaac reste à sa position réelle (588 = 638 souscrites − 50 cédées) ;
 * la demi-action n'a jamais été inscrite, il n'y a donc rien à contre-passer :
 * l'anomalie est seulement résolue.
 */
import pg from 'pg';
import 'dotenv/config';

const url =
  `postgresql://postgres.${process.env.SUPABASE_PROJECT_REF}:` +
  `${encodeURIComponent(process.env.SUPABASE_DB_PASSWORD)}@` +
  `aws-0-${process.env.SUPABASE_REGION ?? 'eu-west-1'}.pooler.supabase.com:5432/postgres`;

const c = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
await c.connect();

const NOMINAL = 10000;
const DATE = '2026-07-04'; // date de constitution

async function idParRef(ref) {
  const { rows } = await c.query('select id from actionnaires where reference_source = $1', [ref]);
  if (!rows[0]) throw new Error(`Actionnaire ${ref} introuvable`);
  return rows[0].id;
}

try {
  await c.query('begin');

  // Agent de la réconciliation : l'administrateur système.
  const { rows: admin } = await c.query(
    "select id from utilisateurs where role = 'admin_systeme' limit 1",
  );
  const agent = admin[0].id;

  // --- 1. Souscriptions manquantes (10 actions) ------------------------------
  const manquants = [
    ['#378', 'BROU Kouakou', 3],
    ['#380', "N'GUESSAN Victorien", 3],
    ['#404', 'KOUAME Kouakou', 2],
    ['#405', 'YAO Kakou', 2],
  ];
  for (const [ref, nom, qte] of manquants) {
    const id = await idParRef(ref);
    const { rows: pos } = await c.query(
      'select coalesce(quantite,0) as q from positions where actionnaire_id = $1',
      [id],
    );
    if (Number(pos[0]?.q ?? 0) > 0) {
      console.log(`  · ${nom} a déjà des actions, ignoré (idempotence).`);
      continue;
    }
    await c.query(
      `insert into mouvements_titres
         (nature, actionnaire_id, sens, quantite, ancien_solde, nouveau_solde,
          prix_unitaire_fcfa, montant_total_fcfa, date_operation, date_effet,
          observation, created_by)
       values ('souscription', $1, 'entree', $2, 0, 0, $3, $4, $5, $5,
               'Reprise — actions renseignées (liste de réclamation, décision client)', $6)`,
      [id, qte, NOMINAL, qte * NOMINAL, DATE, agent],
    );
    console.log(`  ✓ ${nom} : +${qte} actions (${qte * NOMINAL} FCFA)`);
  }

  // --- 2. Correction des montants par contre-passation -----------------------
  const montants = [
    ['#9', 'ALLANGBA Abonouan Elise', 45, 450000],
    ['#238', 'YOBOUET Marie France', 2, 20000],
    ['#323', 'KOUAKOU Konan', 5, 50000],
    ['#435', 'KOUAKOU Kouamé Saint Evariste', 2, 20000],
  ];
  for (const [ref, nom, qte, montantCorrect] of montants) {
    const id = await idParRef(ref);
    const { rows: src } = await c.query(
      `select id, montant_total_fcfa from mouvements_titres
        where actionnaire_id = $1 and nature = 'souscription' order by date_enregistrement limit 1`,
      [id],
    );
    const source = src[0];
    if (Number(source.montant_total_fcfa) === montantCorrect) {
      console.log(`  · ${nom} montant déjà correct, ignoré.`);
      continue;
    }
    // Contre-passation de la souscription erronée…
    await c.query(
      `insert into mouvements_titres
         (nature, actionnaire_id, sens, quantite, ancien_solde, nouveau_solde,
          date_operation, date_effet, contre_passation_de,
          observation, created_by)
       values ('contre_passation', $1, 'sortie', $2, 0, 0, $3, $3, $4,
               'Contre-passation : montant erroné à corriger (décision client)', $5)`,
      [id, qte, DATE, source.id, agent],
    );
    // …puis réinscription avec le montant correct.
    await c.query(
      `insert into mouvements_titres
         (nature, actionnaire_id, sens, quantite, ancien_solde, nouveau_solde,
          prix_unitaire_fcfa, montant_total_fcfa, date_operation, date_effet,
          observation, created_by)
       values ('souscription', $1, 'entree', $2, 0, 0, $3, $4, $5, $5,
               'Réinscription — montant corrigé, actions font foi (décision client)', $6)`,
      [id, qte, NOMINAL, montantCorrect, DATE, agent],
    );
    console.log(`  ✓ ${nom} : montant ${source.montant_total_fcfa} → ${montantCorrect} FCFA (${qte} actions inchangées)`);
  }

  // --- 3. Résolution des 21 anomalies ----------------------------------------
  const motifs = {
    doublon_identite: 'Confirmé : même personne, lignes fusionnées (décision client).',
    montant_incoherent: 'Montant corrigé par contre-passation ; les actions font foi (décision client).',
    actions_manquantes: 'Nombre d’actions renseigné et souscrit (liste de réclamation, décision client).',
    donnee_manquante: 'Identité confirmée (décision client).',
    format_invalide: 'Maintenu à 638 actions, pas de demi-action (statuts art. 7, décision client).',
  };
  for (const [type, motif] of Object.entries(motifs)) {
    const { rowCount } = await c.query(
      `update import_anomalies
          set resolue = true, resolution = $2, resolue_at = now(), resolue_par = $3
        where type_anomalie = $1 and not resolue`,
      [type, motif, agent],
    );
    if (rowCount > 0) console.log(`  ✓ ${rowCount} anomalie(s) « ${type} » résolue(s)`);
  }

  // Les actionnaires sans anomalie ouverte repassent en « actif ».
  await c.query(
    `update actionnaires set statut = 'actif', updated_by = $1
      where statut = 'a_verifier'
        and not exists (
          select 1 from import_anomalies an
           where an.actionnaire_id = actionnaires.id and not an.resolue
        )`,
    [agent],
  );

  // Trace d'audit globale.
  await c.query(
    `insert into journal_audit (utilisateur_id, role_utilisateur, action, entite, donnees_apres)
     values ($1, 'admin_systeme', 'registre.reconciliation', 'actionnaires', $2::jsonb)`,
    [
      agent,
      JSON.stringify({
        actionsAjoutees: 10,
        montantsCorriges: 4,
        anomaliesResolues: 21,
        cible: '5000 actions / 50 000 000 FCFA',
      }),
    ],
  );

  await c.query('commit');
  console.log('\n=== État final ===');
  const inv = (await c.query('select * from v_controle_invariants')).rows[0];
  console.log(inv);
  const ok =
    Number(inv.actions_detenues) === 5000 &&
    Number(inv.ecart) === 0 &&
    Number(inv.anomalies_ouvertes) === 0 &&
    Number(inv.actionnaires_a_verifier) === 0;
  console.log(ok ? '\n✓ Registre bouclé : 5 000 actions, 50 000 000 FCFA, 0 anomalie.' : '\n⚠ Vérifier les écarts ci-dessus.');
} catch (e) {
  await c.query('rollback');
  console.error('Réconciliation annulée (rollback) :', e.message);
  process.exitCode = 1;
} finally {
  await c.end();
}
