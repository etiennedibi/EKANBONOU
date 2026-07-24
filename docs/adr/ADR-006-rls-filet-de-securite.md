# ADR-006 — RLS comme filet de sécurité, pas comme autorisation principale

| | |
|---|---|
| Statut | **Accepté — révisé le 2026-07-22** (révision r2 : règle de couverture par exclusion, propriétaire des fonctions `SECURITY DEFINER` nommé, policies d'écriture publiées, source d'autorisation tranchée) |
| Date | 2026-07-22 |
| Décideurs | Architecture Ekanbonou SA |
| Lié à | ADR-002, ADR-003, ADR-005, ADR-010 |

## Contexte

Deux modèles s'opposent dans l'écosystème Supabase.

Le premier place **toute** l'autorisation dans les policies RLS : elles expriment la portée des lignes, les seuils métier, les états de workflow. Résultat : des policies de plusieurs dizaines de lignes, impossibles à tester unitairement, impossibles à faire évoluer sans risque, et qui dupliquent des règles déjà écrites en TypeScript.

Le second — celui du corpus de référence du développeur — ne se sert pas de RLS du tout : le backend se connecte en `service_role`, contourne la RLS, et l'autorisation est entièrement applicative (RBAC en base, gardes Fastify). Sur 169 migrations, 4 activent RLS ; aucune fonction helper, aucun schéma dédié. Ce modèle est cohérent tant qu'aucun client n'attaque Postgres directement. **Ici, des clients l'attaquent directement** (lecture PostgREST sous RLS, cf. ADR-002) : le second modèle laisserait la base sans défense.

Le risque à éviter n'est pas d'avoir deux couches, c'est d'avoir **deux implémentations qui divergent** : une faille invisible ou un blocage fonctionnel inexplicable.

## Décision

**RLS est une frontière de sécurité de dernier recours, non négociable, mais elle n'exprime que la portée des lignes. La logique de workflow vit dans NestJS et dans les fonctions `SECURITY DEFINER`. Une seule source de vérité alimente les deux.**

### 1. RLS partout — règle **par exclusion**, jamais par énumération

La révision r1 énumérait littéralement cinq schémas (`registre`, `vote`, `audit`, `authz`, `jobs`). Une énumération est un piège : elle est fausse le jour où elle est écrite et le reste ensuite. Elle laissait déjà hors couverture les schémas de dividendes, de documents, de notifications, l'urne du scrutin secret et `storage` — c'est-à-dire une table de dividendes ou une urne pouvait être livrée sans RLS, ou avec un `GRANT` d'écriture à `authenticated`, **sans que le test pgTAP « anti-érosion » ne voie quoi que ce soit**. Le seul mécanisme de non-régression revendiqué était aveugle sur la moitié du périmètre sensible.

Règle normative, exprimée par exclusion et implémentée telle quelle :

> **Toute table de tout schéma, hors `pg_catalog`, `information_schema`, `extensions`, `pgmq`, et hors une liste blanche explicitement justifiée, porte `ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY` et au moins une policy.**

`FORCE` est essentiel : sans lui, le propriétaire de la table contourne ses propres policies.

Périmètre effectif au Sprint 1 : `app`, `ref`, `authz`, `core`, `registry`, `dividend`, `assembly`, `docs`, `notify`, `audit` — plus tout schéma futur, **sans modification du test**. `public` ne contient aucune table (ADR-002 R2) ; les vues `v_*` y sont en `security_invoker = true` et héritent donc de la RLS des tables sous-jacentes.

**Quatre tests pgTAP bloquants en CI**, tous formulés par exclusion :

| Test | Assertion |
|---|---|
| Couverture RLS | toute table hors liste blanche a `relrowsecurity` **et** `relforcerowsecurity`, et au moins une ligne dans `pg_policies` |
| Révocation d'écriture | `select * from information_schema.role_table_grants where grantee in ('anon','authenticated') and privilege_type in ('INSERT','UPDATE','DELETE')` renvoie **zéro ligne** |
| `search_path` | toute fonction `prosecdef = true` porte `SET search_path = ''` dans `proconfig` |
| Absence de contournement | `select rolbypassrls from pg_roles where rolname in ('app_backend','app_writer')` renvoie **`false`** partout, et aucune fonction `SECURITY DEFINER` n'appartient à un rôle `rolbypassrls` |

**`storage.objects` et `storage.buckets`** relèvent de la même règle : aucun bucket public, policies explicites, et le test de couverture les inclut. La liste blanche est un fichier versionné, chaque entrée portant sa justification écrite ; y ajouter une ligne est une décision de revue, pas un contournement silencieux.

Le rôle `app_backend` utilisé par NestJS est créé `NOINHERIT` et `NOBYPASSRLS` : la RLS s'applique aussi au backend (cf. ADR-002, canal 1).

### 2. Les policies n'expriment que la portée, via quatre fonctions

```sql
app.uid()                    returns uuid     -- STABLE ; NULL si session révoquée (ADR-005 §5)
app.current_shareholder_id() returns uuid     -- STABLE, SECURITY DEFINER, SET search_path = ''
app.has_perm(p_code text)    returns boolean  -- STABLE, SECURITY DEFINER, SET search_path = ''
app.is_aal2()                returns boolean  -- STABLE
```

Exemple typique, et volontairement court :

```sql
create policy "actionnaire lit ses mouvements"
  on registry.movement_lines for select
  using (account_id in (select id from registry.securities_accounts
                         where holder_party_id = app.current_shareholder_id()));

create policy "backoffice lit le registre"
  on registry.movements for select
  using (app.has_perm('registry.read') and app.is_aal2());
```

**Aucune policy ne contient de logique métier** : pas de seuil de montant, pas d'état de workflow, pas de calcul de délai. Si une policy dépasse cinq lignes, c'est le signe qu'on y met ce qui devrait être dans une fonction `SECURITY DEFINER`.

### 3. Une seule source de vérité pour les permissions — **la base, jamais le claim**

La matrice `permissions × rôles` est définie dans **une migration SQL** (tables `authz.roles`, `authz.permissions`, `authz.role_permissions`, `authz.user_roles`, `authz.delegations`). Permissions nommées en verbes canoniques : `dividend.submit`, `dividend.validate`, `registry.export`, `audit.read`, `shareholder.pii.read`.

**Règle de préséance, absente de r1 et désormais fermée.** Le Custom Access Token Hook injecte un claim `perms` ; les policies interrogent `app.has_perm()`. Deux sources concurrentes sans arbitrage produisent soit une RLS qui dépend d'un jeton signé — donc cesse d'être la barrière indépendante revendiquée par le principe P6 —, soit un `PermissionGuard` qui diverge de la RLS.

> **`app.has_perm()` interroge `authz.role_permissions` en base et ne lit JAMAIS le claim `perms`.** La base est l'unique source d'autorisation. Le claim `perms` a **deux usages, et deux seulement** : l'affichage conditionnel côté front (masquer un bouton est de l'ergonomie, pas de la sécurité) et le **refus précoce** côté `PermissionGuard`, qui produit un message clair sans aller jusqu'à la base. Un claim `perms` plus permissif que la base ne donne accès à rien.

**Délai de propagation d'une révocation de rôle.** Puisque `has_perm()` lit la base, le retrait d'un rôle est effectif **à la requête suivante**, sans attendre l'expiration du jeton (3 600 s, cf. ADR-005 §5) — et c'est exactement pourquoi la lecture en base n'est pas négociable. Un affichage front décalé pendant au plus une durée de jeton est acceptable ; une autorisation décalée ne l'est pas.

**Révocation immédiate d'une session** : claim `session_version` + `authz.revoked_sessions`, consommés par `app.uid()`, cf. ADR-005 §5. La révocation coupe aussi les lectures PostgREST directes.

Cette matrice est **exportée par codegen** vers `packages/domain/src/authz/matrix.generated.ts`, consommé par :
- NestJS (`PermissionGuard`) pour refuser tôt, avec un message clair ;
- le front, pour l'affichage conditionnel (masquer un bouton n'est pas une sécurité, c'est de l'ergonomie) ;
- le générateur de tests.

Un test CI vérifie que le fichier généré est à jour par rapport à la migration : une matrice modifiée sans régénération fait échouer le pipeline.

### 4. Tests dérivés de la même source

Pour chaque triplet `(rôle, table, opération)` de la matrice, une suite **pgTAP** génère automatiquement un test `allow` et un test `deny`. La CI échoue si une table du périmètre n'est pas couverte. Les mêmes cas sont rejoués en e2e côté NestJS à partir du même fichier source. C'est ce mécanisme — et lui seul — qui empêche la divergence.

Test IDOR obligatoire et générique : pour chaque endpoint, rejouer la requête de l'utilisateur A avec le jeton de l'utilisateur B et exiger `403` ou `404`, jamais un `200` partiel. Même test sur les chemins Storage.

**Test négatif d'écriture** : appeler chaque fonction `SECURITY DEFINER` avec les claims d'un autre actionnaire et prouver que l'échec vient **de la RLS**, et non seulement du contrôle applicatif — sans quoi la propriété « la RLS tient sur les écritures » reste une affirmation.

### 5. Écritures : `app_writer` est le seul rôle porteur de policies d'écriture

Conformément à ADR-002 R1, `authenticated` et `anon` n'ont **aucune** policy `INSERT`/`UPDATE`/`DELETE`, et les droits correspondants leur sont révoqués. Les écritures passent par des fonctions `SECURITY DEFINER` avec `SET search_path = ''`.

**Le propriétaire de ces fonctions est nommé, et il n'est pas `BYPASSRLS`.** La révision r1 ne le désignait pas — omission qui rendait la chaîne d'écriture soit inexécutable, soit dépourvue de tout filet. Les deux cas non traités :

- si les fonctions appartiennent au propriétaire des tables et que `FORCE ROW LEVEL SECURITY` est actif comme exigé au §1, alors **en l'absence de toute policy d'écriture, les écritures sont purement et simplement impossibles** ;
- si, pour les rendre possibles, les fonctions appartiennent à un rôle `BYPASSRLS` (typiquement `postgres` chez Supabase), alors **aucune écriture du système n'est couverte par la RLS**, et l'affirmation centrale de cet ADR — « une fuite de clé, un bug de `PermissionGuard` ou un endpoint oublié n'exposent rien : la RLS tient » — n'est vraie **qu'en lecture**. La défense en profondeur revendiquée par P6 se réduirait alors à une seule barrière applicative sur tout le périmètre d'écriture.

Décision :

| Rôle | Attributs | Droits |
|---|---|---|
| `app_backend` | `NOLOGIN` en migration (mot de passe posé hors dépôt par le runbook), `NOINHERIT`, **`NOBYPASSRLS`** | identité de connexion NestJS ; peut endosser `authenticated` et `app_writer` |
| `app_writer` | `NOLOGIN`, `NOINHERIT`, **`NOBYPASSRLS`** | **propriétaire de toutes les fonctions `SECURITY DEFINER` d'écriture** ; seul rôle portant des policies `INSERT`/`UPDATE` |
| `authenticated` | — | `SELECT` filtré par RLS uniquement |
| `anon` | — | rien, sur aucun schéma métier |

Gabarit de policy d'écriture, à reproduire pour chaque table du périmètre :

```sql
create policy "<table>_write" on <schema>.<table>
  for insert to app_writer
  with check (<portée des lignes que ce rôle peut créer>);

create policy "<table>_update" on <schema>.<table>
  for update to app_writer
  using (<portée>) with check (<portée>);
```

Sur les tables append-only (`registry.movements`, `registry.movement_lines`, `assembly.ballots`, `audit.events`), **aucune policy `UPDATE` ni `DELETE` n'est écrite pour personne** — l'absence de policy vaut refus, doublée par le `REVOKE` et par le trigger `BEFORE UPDATE OR DELETE`. L'unique exception documentée est `assembly.ballots.replaced_by_id`, mutée exclusivement par `assembly.record_ballot()` (ADR-011 §3).

**Test pgTAP obligatoire, non substituable par une lecture de code** : pour **chaque** fonction `SECURITY DEFINER` d'écriture, exécuter un `INSERT` réel sous `FORCE ROW LEVEL SECURITY` et vérifier qu'il aboutit. Un test qui se contente de vérifier l'existence de la fonction ne prouve rien : c'est précisément l'exécution sous FORCE RLS qui était non démontrée.

Ces fonctions portent :
- le maker/checker (`validated_by <> submitted_by` et `<> created_by`, contraint en base) ;
- la **signature de l'inscription** avant application (ADR-003 §3) ;
- les verrous `SELECT ... FOR UPDATE` ;
- les fenêtres temporelles (scrutin ouvert, période comptable non verrouillée) ;
- le drapeau de mode maintenance (`app.is_maintenance_mode()`).

### 6. Répartition explicite des responsabilités

| Question | Répond |
|---|---|
| « Cette ligne est-elle visible par cet utilisateur ? » | **RLS** |
| « Cet utilisateur a-t-il la permission `dividend.validate` ? » | matrice **en base**, lue par `app.has_perm()` (RLS) **et** par `PermissionGuard` (refus précoce). Jamais le claim `perms`. |
| « Le validateur est-il différent du saisisseur ? » | **contrainte `CHECK` en base** + fonction `SECURITY DEFINER` |
| « Ce montant dépasse-t-il le seuil de double validation ? » | fonction `SECURITY DEFINER` + service NestJS |
| « Le scrutin est-il ouvert ? » | fonction `SECURITY DEFINER` |
| « Ce formulaire est-il valide ? » | Zod, côté NestJS |
| « Faut-il afficher ce bouton ? » | front, à partir de la matrice — **jamais une sécurité** |

## Conséquences

**Positives**
- Une fuite de clé publiable, un bug de `PermissionGuard` ou un endpoint oublié n'exposent rien : la RLS tient.
- Les policies restent lisibles, courtes, testables et stables ; leur évolution est rare.
- Aucune divergence possible entre les deux couches : elles dérivent de la même matrice et sont testées par le même générateur.
- Le titre de cet ADR est à prendre au pied de la lettre : la RLS n'est **pas** l'endroit où l'on écrit l'autorisation métier, mais elle est **non contournable**.

**Négatives assumées**
- Coût d'écriture initial élevé : trois fonctions helper, une matrice, un codegen, un générateur pgTAP. Environ une semaine de Sprint 1, non compressible.
- `SECURITY DEFINER` est une arme : une fonction mal écrite (sans `SET search_path = ''`) est une escalade de privilèges. Mitigation : revue obligatoire à deux, gabarit imposé, test dédié.
- La RLS ajoute un coût d'exécution sur chaque requête. Négligeable ici : les fonctions helper sont `STABLE` (mises en cache par requête) et les prédicats portent sur des colonnes indexées.
- Toute nouvelle table impose d'écrire ses policies dans la même migration, sinon la CI bloque. C'est l'effet recherché.

## Alternatives écartées

| Alternative | Motif du rejet |
|---|---|
| **Tout dans la RLS** | Policies illisibles et intestables ; duplication du métier en SQL ; évolution risquée. |
| **Pas de RLS, `service_role` côté backend** (modèle du corpus de référence) | Non transposable : des clients accèdent directement à Postgres. Une seule fuite de clé exposerait le registre entier. |
| **RLS activée mais sans `FORCE`** | Le propriétaire de la table contourne ses propres policies. Faux sentiment de sécurité. |
| **Énumération littérale des schémas couverts** (révision r1) | Fausse dès l'écriture et périmée ensuite : dividendes, documents, notifications, urne du scrutin secret et `storage` échappaient au seul test anti-érosion revendiqué. Remplacée par une règle par exclusion. |
| **Fonctions `SECURITY DEFINER` appartenant à un rôle `BYPASSRLS`** | Rendrait les écritures possibles au prix de la propriété centrale de l'ADR : aucune écriture ne serait couverte par la RLS, qui ne tiendrait plus qu'en lecture. `app_writer` est `NOBYPASSRLS`, avec des policies d'écriture explicites. |
| **`app.has_perm()` lisant le claim `perms` du JWT** | La RLS dépendrait d'un jeton signé et cesserait d'être une barrière indépendante ; une révocation de rôle resterait sans effet jusqu'à expiration du jeton. |
| **Matrice définie en TypeScript, projetée vers le SQL** | Inverse la source de vérité : la base deviendrait dérivée de l'application, alors qu'elle doit rester autoritaire même si l'application est compromise ou contournée. |
| **Autorisation uniquement dans NestJS, RLS purement décorative** | Une seule barrière. Contraire au principe P6 de défense en profondeur. |
