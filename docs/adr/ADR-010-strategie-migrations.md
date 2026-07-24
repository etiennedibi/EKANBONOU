# ADR-010 — Stratégie de migration SQL

| | |
|---|---|
| Statut | **Accepté — révisé le 2026-07-22** (révision r2 : table de suivi hors `public`, convention de nommage alignée sur la pratique réelle, garde-fous formulés par exclusion) |
| Date | 2026-07-22 |
| Décideurs | Architecture Ekanbonou SA |
| Lié à | ADR-002, ADR-006, ADR-009, ADR-012 |

## Contexte

Le schéma porte la vérité juridique du registre. Une migration fautive est, statistiquement, la **première cause d'indisponibilité totale** d'un système de cette taille — et sur un plan Supabase sans haute disponibilité multi-AZ, une seule occurrence consomme la moitié du budget d'erreur mensuel.

Le corpus de référence du développeur illustre précisément ce qu'il ne faut pas reproduire : 169 fichiers de migration, **14 numéros en doublon** (007, 008, 009, 010, 035, 036, 049, 050, 055, 058, 060, 115, 119, 120), **6 trous** (153, 156, 159-163), **aucun runner committé**, **aucune table `_migrations`**. L'ordre d'application dépend d'un tri de noms de fichiers ambigu. Un document modèle du même dépôt contient par ailleurs un `CREATE INDEX CONCURRENTLY` placé entre `BEGIN` et `COMMIT`, ce que PostgreSQL interdit.

Le Supabase CLI fournit un mécanisme de migrations, mais il ne vérifie pas les checksums des fichiers déjà appliqués et son comportement de `db push` est peu adapté à un environnement où la production ne doit jamais être modifiée autrement que par un pipeline approuvé.

## Décision

**Runner maison committé (`infra/scripts/migrate.mjs`), fichiers SQL numérotés, idempotents, avec en-tête français, appliqués en expand/contract.**

### 1. Table de suivi — **hors du schéma `public`**

```sql
create schema if not exists ops;

create table if not exists ops._migrations (
  filename        text primary key,
  checksum_sha256 text not null,
  applied_at      timestamptz not null default now(),
  applied_by      text not null,
  duration_ms     integer not null
);

revoke all on schema ops   from public, anon, authenticated;
revoke all on ops._migrations from public, anon, authenticated;
alter table ops._migrations enable row level security;
alter table ops._migrations force row level security;
```

La révision r1 plaçait cette table dans `public`. C'est une contradiction directe et vérifiable avec ADR-002 R2 et `01-architecture.md` §5.1 R2 : « le schéma `public` ne contient **aucune** table : uniquement des vues préfixées `v_` ». `public` est par ailleurs le **seul** schéma exposé à la Data API (`db-schema = public`) : y créer `_migrations` publiait l'historique de migration via PostgREST, et cette table n'était couverte ni par le test pgTAP de couverture RLS — qui, dans sa formulation r1, ne ciblait qu'une énumération de cinq schémas métier — ni par aucune révocation. L'en-tête de la migration livrée confirme d'ailleurs l'intention inverse : « la Data API Supabase n'expose que `public`, laissé volontairement vide ici ».

La table est désormais couverte par la règle de couverture **par exclusion** d'ADR-006 §1, qui ne dépend d'aucune énumération.

Un fichier déjà appliqué dont le checksum a changé fait **échouer** le runner avec `MIGRATION_CHECKSUM_MISMATCH`. Corollaire non négociable : **une migration appliquée n'est jamais modifiée** ; on en écrit une nouvelle.

### 2. Nommage et unicité — convention **horodatée**

`AAAAMMJJHHMMSS_snake_case_description.sql`, préfixe sur 14 chiffres, **strictement croissant**.

C'est la convention **réellement pratiquée** par les deux migrations du dépôt (`20260722000001_schema_initial.sql`, `20260722000002_rls_policies.sql`). La révision r1 imposait `NNNN_` sur 4 chiffres et **rejetait explicitement** la convention horodatée dans ses alternatives écartées : elle était donc déjà violée par les seuls fichiers existants, et le test CI qu'elle annonçait aurait échoué sur l'état du dépôt dès le premier commit. Une convention normative contredite par 100 % des livrables n'est pas une convention, c'est une dette.

Deux tests CI, et le second remplace la règle intenable de r1 :

| Test | Assertion |
|---|---|
| Unicité | aucun préfixe horodaté en double |
| **Monotonie stricte de l'ordre d'application** | l'ordre lexicographique des fichiers = l'ordre chronologique des préfixes = l'ordre consigné dans `ops._migrations.applied_at` |

**La règle « absence de trous » est supprimée.** Elle est intenable en flux de branches : une migration abandonnée dans une PR fermée crée un trou définitif et bloque la CI pour toujours. Avec un préfixe horodaté, la notion de trou n'a pas de sens — ce qui doit être garanti n'est pas la contiguïté, c'est que **staging et production appliquent la même histoire dans le même ordre**, ce que la monotonie et le checksum garantissent conjointement.

L'entrelacement de branches — inconvénient réel de la convention horodatée, et motif de son rejet en r1 — est traité par le contrôle de monotonie : une migration dont le préfixe est antérieur à la dernière migration déjà appliquée est **refusée** par le runner (`MIGRATION_OUT_OF_ORDER`), et doit être renommée avant merge.

### 3. En-tête obligatoire

```sql
-- Migration 20260805143000 : chainage de hachage du journal d'audit
--
-- PROBLEME : sans chainage, une ligne d'audit peut etre inseree a posteriori
--            sans que sa fabrication soit detectable.
-- SOLUTION : trigger BEFORE INSERT posant
--              new.previous_hash := coalesce(<hash du maillon precedent>,
--                                            app.sha256('EKANBONOU-AUDIT-GENESIS'))
--              new.hash := extensions.digest(
--                            new.previous_hash
--                            || convert_to(audit.canonical_json(new), 'UTF8'),
--                            'sha256')
--            serialise par pg_advisory_xact_lock PAR PARTITION mensuelle
--            (jamais globalement : cf. ADR-009 §3b).
-- Idempotente : oui.
-- Ref. : ADR-009, carte #128.
SET lock_timeout = '3s';
```

L'exemple de la révision r1 recopiait `hash = sha256(hash_precedent || canonical_json)` — expression **non exécutable** (`bytea || text` sans opérateur, `NULL` sur le premier maillon, `canonical_json()` non définie). Placé dans un en-tête modèle, ce bloc garantissait sa propre propagation dans toutes les migrations à venir. Il est remplacé par l'expression exécutable d'ADR-009 §3(b).

### 4. Idempotence systématique

`CREATE TABLE IF NOT EXISTS`, `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`, `CREATE OR REPLACE FUNCTION`, `DROP TRIGGER IF EXISTS trg_x ON t; CREATE TRIGGER trg_x ...`, `INSERT ... ON CONFLICT DO NOTHING`. Une migration doit pouvoir être rejouée sans erreur — c'est ce qui rend une reprise après incident sûre.

### 5. `SET lock_timeout = '3s'` en tête de **chaque** migration

Sans lui, un `ALTER TABLE` attend derrière une transaction longue et fait s'empiler **toutes** les requêtes suivantes : panne totale de 15 à 30 minutes. Avec lui, la migration échoue vite, et on la rejoue. C'est la ligne la plus rentable de tout ce document.

### 6. Expand / contract, jamais de changement cassant en un déploiement

Renommer une colonne se fait en quatre déploiements : (1) ajouter la nouvelle colonne, (2) double écriture applicative, (3) migration des données par lots, (4) bascule de la lecture puis suppression de l'ancienne colonne. Une migration ne doit jamais être incompatible avec la version applicative encore en production au moment où elle s'exécute.

### 7. Opérations hors transaction

`CREATE INDEX CONCURRENTLY`, `ALTER TYPE ... ADD VALUE` et `VACUUM` ne peuvent pas s'exécuter dans un bloc transactionnel. Ces fichiers portent le marqueur `-- @no-transaction` en première ligne ; le runner les exécute hors transaction et refuse tout `BEGIN`/`COMMIT` explicite dans ces fichiers.

### 8. Garde-fous de sécurité intégrés au pipeline

Après chaque migration, en CI. **Tous ces contrôles sont formulés par exclusion, jamais sur une énumération de schémas** — une énumération est fausse le jour où elle est écrite et le reste ensuite (cf. ADR-006 §1, qui porte la règle normative) :

- test pgTAP : **toute table de tout schéma**, hors `pg_catalog`, `information_schema`, `extensions`, `pgmq` et hors liste blanche justifiée, a `ENABLE` + `FORCE ROW LEVEL SECURITY` et **au moins une policy** — ce qui couvre `dividend`, `docs`, `notify`, l'urne du scrutin secret, `ops._migrations` et `storage.objects`, tous hors du périmètre de la formulation r1 ;
- test pgTAP : `select * from information_schema.role_table_grants where grantee in ('anon','authenticated') and privilege_type in ('INSERT','UPDATE','DELETE')` renvoie **zéro ligne** ;
- test pgTAP : toute fonction `SECURITY DEFINER` porte `SET search_path = ''`, et **aucune n'appartient à un rôle `rolbypassrls`** ;
- test pgTAP : `select rolbypassrls from pg_roles where rolname in ('app_backend','app_writer')` renvoie `false` ;
- test pgTAP d'écriture réelle : chaque fonction `SECURITY DEFINER` d'écriture exécute un `INSERT` sous FORCE RLS et aboutit ;
- **test de cohérence documentaire** : tout identifiant SQL cité dans `docs/` (schéma, table, colonne, fonction) existe dans `information_schema` / `pg_proc`. La CI échoue sinon. C'est ce test qui empêche la documentation de dériver du schéma ;
- **test de liens** : tout lien relatif dans `docs/` et dans les commentaires de migration pointe vers un fichier existant ;
- régénération de la matrice de permissions et comparaison avec le fichier committé.

### 9. Pipeline

| Environnement | Déclencheur | Contrôle |
|---|---|---|
| Local | `npm run db:migrate` | libre |
| Staging | merge vers `develop` | automatique, workflow `migrate-staging.yml` |
| Production | manuel sur `main`, workflow `migrate-production.yml` | **approbation requise**, hors heures ouvrées, jamais dans une fenêtre de 72 h autour d'une AG |

Chaque exécution en production est précédée d'un `pg_dump --format=custom` déposé au coffre WORM, et suivie d'une vérification des invariants métier : `registry.assert_registry_invariant()` (`is_consistent = true` par catégorie de titres, cf. ADR-003 §7 et ADR-004 « Invariants de base »), `registry.detect_registry_gaps()` vide, `registry.verify_hash_chain()` et `audit.verify_chain()` intactes.

### 10. Connexion

Les migrations utilisent la **connexion directe (port 5432) ou Supavisor en mode session**, jamais le mode transaction : le DDL, les verrous consultatifs et les `SET` de session en dépendent.

### 11. Pas de rollback automatique

Un `down.sql` sur un registre append-only est une illusion : on ne « défait » pas une insertion de mouvement. La stratégie de retour arrière est (a) la migration corrective en avant, (b) le PITR pour la corruption logique massive. Documenté et assumé.

## Conséquences

**Positives**
- Ordre d'application déterministe et vérifiable ; dérive de contenu détectée par checksum.
- Une classe entière de pannes auto-infligées (verrou de migration) est éliminée par une ligne.
- Les invariants de sécurité (RLS, `search_path`, révocations) sont vérifiés à chaque migration, et non lors d'un audit annuel.
- La reprise après incident est sûre puisque toute migration est rejouable.

**Négatives assumées**
- Runner maison à écrire (~150 lignes) et à maintenir. Coût faible, contrôle total, pas de dépendance à un outil dont le comportement évoluerait.
- Expand/contract multiplie par 3 ou 4 le nombre de déploiements pour un renommage. C'est le prix de l'absence d'interruption.
- Interdiction de modifier une migration appliquée : contre-intuitif pour un développeur qui vient de committer une coquille. À expliciter dans `CLAUDE.md`.
- Divergence avec le flux `supabase db push` du CLI, qui reste utilisé en local pour la commodité mais **jamais** contre staging ni production.

## Alternatives écartées

| Alternative | Motif du rejet |
|---|---|
| **Supabase CLI seul (`db push`)** | Pas de vérification de checksum, pas de garde-fou `lock_timeout`, pas de tests pgTAP intégrés au flux, et `db push` compare des schémas plutôt que d'appliquer une histoire — inacceptable sur une base à valeur juridique. Conservé en local uniquement. |
| **Prisma Migrate / TypeORM / Drizzle** | Imposent leur ORM et leur modélisation ; supportent mal les policies RLS, les fonctions `SECURITY DEFINER`, les triggers et les contraintes différées, qui portent ici l'essentiel de la sémantique. |
| **Flyway / Liquibase** | Robustes, mais imposent la JVM dans la chaîne d'outillage d'une équipe Node, pour un besoin que 150 lignes couvrent. |
| **Numérotation séquentielle `NNNN_` sur 4 chiffres avec test « absence de trous »** (révision r1) | Déjà violée par les deux seules migrations du dépôt, qui utilisent le format horodaté. Et la règle « absence de trous » est intenable en flux de branches : une migration abandonnée dans une PR fermée crée un trou définitif qui bloque la CI pour toujours. Remplacée par un préfixe horodaté + unicité + monotonie stricte. |
| **Table de suivi dans `public`** (révision r1) | Contredit ADR-002 R2 (« `public` ne contient aucune table ») et expose l'historique de migration via la Data API. Déplacée dans `ops`, révoquée, sous RLS forcée. |
| **`down.sql` systématique** | Illusion de sécurité sur un modèle append-only. Le retour arrière réel est le PITR. |
