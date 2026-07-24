# ADR-008 — File de jobs : pgmq dans Postgres

| | |
|---|---|
| Statut | **Accepté — révisé r2 le 2026-07-24** (r2 : clé d'idempotence jamais supprimée et statut `unknown`, fréquence d'ancrage alignée sur ADR-009, file de réconciliation renommée en vérification d'invariants, couverture RLS des files corrigée) |
| Date | 2026-07-22 |
| Décideurs | Architecture Ekanbonou SA |
| Lié à | ADR-003, ADR-006, ADR-007, ADR-009 |

> **Révision r2 — ce qui change.** ADR-008 était le seul ADR du lot resté en r1 : il portait encore trois formulations que les révisions r2 des autres ADR avaient corrigées ailleurs. (a) La suppression de la clé d'idempotence « pour permettre un vrai retry » contredisait frontalement l'invariant 22 de `CLAUDE.md` et rouvrait le double paiement de dividende que cet ADR existe pour rendre impossible. (b) L'ancrage d'audit était déclaré **horaire**, alors qu'ADR-009 §3(c) qualifie précisément l'ancrage horaire de défaut corrigé. (c) La file `reconciliation` désignait un traitement qu'ADR-003 §6.3 déclare supprimé. (d) La conséquence positive « la sécurité des files bénéficie de la RLS » est démentie par ADR-006 §1, qui exclut nommément le schéma `pgmq` du périmètre RLS.

## Contexte

Le système doit exécuter, hors du cycle requête/réponse : génération PDF en masse (10 000 documents), envois SMS et e-mail (convocations à 10 000 actionnaires), exécution des paiements de dividendes, exports approuvés, **vérification nocturne des invariants du registre** (et non « réconciliation ledger/positions » : il n'existe pas deux vérités à comparer, cf. ADR-003 §6.3 et §7), **ancrage du journal d'audit toutes les 5 minutes ou tous les N événements** (ADR-009 §3c), purge et anonymisation.

Le besoin de débit est faible : ~3 messages/s pour générer 10 000 PDF en une heure. Le besoin de **garanties** est fort. Deux exigences dominent :

1. **Pas de double écriture.** Si une ligne de dividende est committée en base et que la mise en file échoue (ou l'inverse), le système est incohérent : soit un paiement n'est jamais exécuté, soit un job orphelin s'exécute sur une donnée inexistante. Sur un batch de 10 000 paiements, chacune de ces incohérences est un incident financier.
2. **Idempotence stricte.** Un job rejoué ne doit jamais produire un second paiement ni un second envoi.

Le corpus de référence utilise BullMQ sur Redis. Ce choix introduit un second système de persistance, non transactionnel avec Postgres, et une contrainte opérationnelle déjà connue chez le développeur (« un seul worker en production, Redis partagé »).

## Décision

**pgmq (Supabase Queues), dans le même Postgres que les données métier. `pg_cron` comme ordonnanceur, jamais comme exécutant.**

### 1. Mise en file transactionnelle

```sql
-- dans la même transaction que l'écriture métier
insert into dividend.dividend_lines (...) values (...);
perform pgmq.send('paiement_dividende', jsonb_build_object('line_id', v_line_id));
```

Si la transaction échoue, le message n'existe pas. S'il existe, la ligne existe. **Le problème de double écriture est éliminé par construction**, sans outbox pattern, sans compensation, sans job de rattrapage. C'est l'argument décisif.

### 2. Files déclarées

| File | Producteur | Fenêtre de visibilité | Concurrence |
|---|---|---|---|
| `document_generation` | API, pg_cron | 300 s | 4 |
| `notification_sms` | API, pg_cron | 60 s | 8 |
| `notification_email` | API, pg_cron | 60 s | 8 |
| `paiement_dividende` | API | 120 s | 4 (plafonné par la limite de débit du PSP) |
| `export_registre` | API (après validation checker) | 600 s | 1 |
| `audit_ancrage` | **pg_cron toutes les 5 min, ou dès que N événements non ancrés sont atteints — premier atteint** (ADR-009 §3c) | **120 s** | 1 |
| `audit_ancrage_synchrone` | **appelé dans la transaction** de l'événement critique (clôture de scrutin, application d'une opération de registre, approbation d'une distribution, usage de `service_role`, bascule en mode maintenance) | sans objet — exécution synchrone | 1 |
| `verification_invariants` | pg_cron nocturne | 900 s | 1 |

Règle : **fenêtre de visibilité > durée du pire cas**, sinon un message est redélivré alors qu'il est encore en cours de traitement.

> **Deux corrections r2 sur ce tableau.** (1) L'ancrage n'est **pas horaire**. ADR-009 §3(c) qualifie l'ancrage horaire de défaut corrigé — il laisse une fenêtre non ancrée de 60 minutes dans laquelle un administrateur peut réécrire l'histoire et recalculer la chaîne, alors que les incidents sont détectés dans les minutes. La valeur unique du corpus est **5 minutes ou N événements, premier atteint**, plus un **ancrage synchrone** des événements critiques — d'où la file dédiée, absente du tableau r1. Le seuil d'alerte associé est celui de `01-architecture.md` §11.5 (**> 15 min au-delà de la période d'ancrage de 5 min**), et lui seul. (2) La file `reconciliation` est renommée `verification_invariants` : elle n'a jamais deux vérités à comparer, elle exécute `registry.assert_registry_invariant()`, `registry.detect_registry_gaps()`, `registry.verify_hash_chain()` et `audit.verify_chain()`.

### 3. Consommation

Worker NestJS **séparé de l'API** (même image Docker, entrypoint `worker.ts`, 2 à 4 réplicas). Un batch PDF ne doit jamais saturer la boucle d'événements qui sert le chemin de vote.

Pour les traitements par lot sur des lignes de base (paiements), boucle `SELECT ... FOR UPDATE SKIP LOCKED LIMIT 100` : reprise après incident garantie par construction, sans état de curseur à perdre.

### 4. Idempotence de chaque handler

Trois niveaux cumulés :

- **Handler idempotent par nature** : vérifier l'existence du fichier dans Storage avant de régénérer un PDF ; vérifier le statut de la ligne avant de payer.
- **Machine à états par ligne** : `A_PAYER → EN_COURS → PAYE | ECHOUE`, transitions gardées en base.
- **Clé d'idempotence transmise au tiers** : `idempotency_key = sha256(distribution_id ‖ party_id)` pour le PSP. **Ne jamais réessayer un paiement sans elle.** Doublée par la table `ops.idempotency_keys (scope, idempotency_key, status, response jsonb, request_hash, provider_reference, resolved_by, resolved_at)` et le protocole *insert-then-run* : insertion de la clé en `in_progress` **avant** l'effet ; collision `23505` → relecture et renvoi de `response` si `completed`, `409 IDEMPOTENCY_IN_PROGRESS` si l'original tourne encore, `422 IDEMPOTENCY_KEY_REUSED` si le `request_hash` diffère. La décision est extraite en fonction pure testable.

  > **Correction r2 — la règle r1 autorisait le double paiement sur le cas de défaillance le plus fréquent.** Elle disposait : « si l'effet lève, la ligne est **supprimée** pour permettre un vrai retry ». Une exception levée sur un appel PSP couvre **deux situations que rien ne distingue à ce niveau** : un échec prouvé sans effet (refus métier explicite du prestataire) et une **issue indéterminée** (timeout, connexion réinitialisée, réponse perdue) — cas où l'ordre de paiement **peut parfaitement avoir été accepté** côté PSP. Supprimer la clé sur cette exception autorise une seconde exécution complète, c'est-à-dire **un second virement**, sur un batch de 10 000 lignes. La règle contredisait frontalement l'invariant 22 de `CLAUDE.md`.

  **Machine à états de la clé — aucun `DELETE`, jamais, sur aucun chemin :**

  | Transition | Condition | Rejeu |
  |---|---|---|
  | `in_progress → completed` | réponse d'acceptation du tiers, `response` et `provider_reference` conservés | sans objet |
  | `in_progress → failed` | **absence d'effet prouvée par une réponse du tiers** : code d'erreur métier explicite, réponse `4xx` reçue **avant** acceptation, refus documenté | **autorisé automatiquement** |
  | `in_progress → unknown` | **tous les autres cas** : timeout, erreur réseau, connexion réinitialisée, absence de réponse, exception non qualifiée | **interdit** |
  | `unknown → reconciled` | **réconciliation explicite auprès du prestataire** (interrogation de l'ordre par sa référence, ou rapprochement du relevé), tracée avec `resolved_by` et `resolved_at`, sous **maker/checker** | statut terminal ; le rejeu n'est rouvert que si la réconciliation prouve l'absence d'ordre |

  `ops.idempotency_keys.status ∈ in_progress | completed | failed | unknown | reconciled`. **Une clé d'idempotence n'est jamais supprimée** : c'est l'invariant 22 de `CLAUDE.md`, et c'est la seule formulation qui rende le double paiement impossible. Une ligne en `unknown` **bloque** la file `paiement_dividende` pour ce couple `(distribution, bénéficiaire)` et remonte en alerte SIEM de sévérité haute.

  **Test de chaos obligatoire** (`tests/integration/psp-idempotency.chaos.test.ts`) : coupure réseau **après émission de l'ordre et avant réception de la réponse** — attendu : la clé passe à `unknown`, aucun rejeu automatique n'est déclenché, la ligne reste en `EN_COURS`, et seule la réconciliation explicite la fait avancer. Un refus `4xx` du PSP avant acceptation — attendu : `failed`, rejeu automatique autorisé, un seul ordre émis au total.

**Portée de la clé : l'unité de transaction, jamais une sous-partie.** Le protocole *insert-then-run* impose d'insérer **une** clé avant **un** effet. Une clé définie plus fin que la transaction rend le protocole inapplicable — « quelle clé insérer avant l'effet ? » n'a alors pas de réponse — et rend un rejeu partiel ininterprétable côté serveur. Conséquence directe sur le scrutin, où l'unité est le **bulletin complet** et non la résolution :

```
idempotency_key (bulletin) = sha256(meeting_id ‖ voter_id ‖ canonical_json(bulletin_complet))
```

Cette clé est celle d'ADR-011 §2 et d'ADR-013 §5 : **une seule définition, trois occurrences, vérifiées identiques par un test CI**. L'unicité par résolution subsiste, mais comme **contrainte de base** (index unique partiel sur la version effective, ADR-011 §3), pas comme clé d'idempotence.

### 5. Reprises et rebut

Backoff exponentiel 1 min, 5, 25, 2 h ; **5 tentatives maximum** puis dépôt en file de rebut (`*_dlq`) pour traitement manuel. La table d'archive pgmq conserve les messages traités : elle fait partie de la piste d'exploitation, pas de l'audit légal.

### 6. Ordonnancement

`pg_cron` **déclenche** la mise en file ; il n'exécute jamais un traitement long. Une génération de 20 minutes dans `pg_cron`/plpgsql tiendrait une connexion, échapperait à l'observabilité applicative et ne serait pas reprenable.

### 7. Observabilité

Métriques exposées : profondeur de file et **âge du plus ancien message**, par file. L'âge en file est le meilleur indicateur unique de la santé des workers ; alerte au-delà de 5 minutes. Table `ops.batch_jobs (total, processed, failed, status)` mise à jour tous les N éléments, sondée toutes les 3 s par l'interface de suivi.

## Conséquences

**Positives**
- **Une seule infrastructure de persistance** à sauvegarder, restaurer, surveiller et sécuriser. Le PITR couvre les files. Cette conséquence n'est vraie que si aucun autre composant n'introduit un second magasin : c'est le motif pour lequel ADR-005 §4 a retiré le Redis du throttler et l'a adossé à Postgres. Toute proposition ultérieure d'introduire Redis, Memcached ou un magasin clé-valeur externe remet en cause l'argument décisif de cet ADR et exige un ADR de remplacement, pas une ligne dans un autre document.
- Atomicité métier ↔ file, gratuite. C'est le gain principal, et il supprime une classe entière de bugs.
- Les files sont interrogeables en SQL : diagnostic, rejeu ciblé, statistiques, sans outil tiers.
- Débit très largement suffisant : pgmq se compte en milliers de messages/s pour un besoin de ~3/s.
- La sécurité des files bénéficie de la RLS et des mêmes rôles que le reste.

**Négatives assumées**
- La charge de la file s'ajoute à celle de la base métier (WAL, autovacuum sur les tables de queue). Négligeable au volume visé ; à surveiller via le taux de génération de WAL.
- Écosystème plus pauvre que BullMQ : pas de tableau de bord prêt à l'emploi, pas de jobs répétables natifs (assurés par `pg_cron`), pas de dépendances entre jobs. Le besoin ne les requiert pas.
- Les workers font du polling. À `~3 msg/s`, un intervalle de 1 s est indolore ; `LISTEN/NOTIFY` n'est de toute façon pas disponible via Supavisor en mode transaction.
- Dépendance accrue à Postgres, déjà SPOF dominant (cf. ADR-012). Une panne base arrête aussi les jobs — mais dans ce scénario, il n'y a plus rien à traiter.

## Alternatives écartées

| Alternative | Motif du rejet |
|---|---|
| **BullMQ + Redis** (habitude du corpus de référence) | Second système à opérer et à sauvegarder ; mise en file **non transactionnelle** avec Postgres, donc réintroduit le problème de double écriture qu'il faudrait couvrir par un outbox. Justifié au-delà de ~10 000 msg/s ou si une limitation de débit par locataire devenait nécessaire : ce n'est pas le cas. |
| **Outbox pattern maison + poller** | Revient à réimplémenter pgmq avec moins de garanties et plus de code. |
| **SQS / Cloud Tasks** | Ajoute un fournisseur, une latence réseau, une facturation, et surtout **casse l'atomicité** avec l'écriture métier. |
| **`pg_cron` seul, sans file** | Pas de reprise, pas de concurrence maîtrisée, pas de visibilité par message, traitements longs tenant une connexion. |
| **Traitement synchrone dans la requête HTTP** | 10 000 PDF ou 10 000 SMS dans une requête : impossible. Retenu uniquement pour le récépissé de vote (20-80 ms). |
