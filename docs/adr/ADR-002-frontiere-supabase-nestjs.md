# ADR-002 — Frontière Supabase ↔ NestJS

| | |
|---|---|
| Statut | **Accepté — révisé le 2026-07-22** (révision r2 : périmètre par exclusion, propriétaire des fonctions d'écriture nommé, maker/checker sur `service_role`, URL signées supprimées pour le nominatif) |
| Date | 2026-07-22 |
| Décideurs | Architecture Ekanbonou SA |
| Lié à | ADR-003, ADR-005, ADR-006, ADR-011, ADR-013 |

## Contexte

Le client a acté une architecture double : Supabase comme plateforme (Postgres 17 managé, Auth, Storage, Realtime) **et** un backend NestJS séparé pour la logique métier lourde. Cette combinaison offre deux chemins d'écriture concurrents vers la même base : PostgREST depuis le navigateur, et NestJS.

Sans règle fermée, cette ambiguïté se résout toujours de la même façon : un développeur pressé écrit une ligne de registre directement en PostgREST parce que « c'est juste un champ », l'audit ne se déclenche pas, le maker/checker est contourné, et six mois plus tard le registre contient des lignes dont personne ne peut expliquer l'origine. Sur un document à valeur légale, c'est disqualifiant.

Le corpus de référence du développeur illustre le risque inverse : sécurité entièrement applicative, backend connecté avec la `service_role`, RLS activée sur 4 tables sur 169 migrations. Ce modèle n'est pas transposable dès lors que des clients accèdent directement à Supabase.

## Décision

**Cinq règles fermées, sans exception implicite.**

**R1 — Toute écriture métier passe par NestJS.** Les rôles `authenticated` et `anon` n'ont **aucun** `INSERT`/`UPDATE`/`DELETE` sur **aucun** schéma métier. La règle est formulée **par exclusion** et non par énumération (cf. ADR-006 §1) : le périmètre effectif au Sprint 1 est `app`, `ref`, `authz`, `core`, `registry`, `dividend`, `assembly`, `docs`, `notify`, `audit`, `ops`, plus `storage` — et tout schéma futur, sans modification du test. L'énumération de cinq schémas de la révision r1 laissait hors couverture les dividendes, les documents, les notifications et l'urne du scrutin secret.

Vérification : test pgTAP bloquant en CI sur `information_schema.role_table_grants`, exigeant **zéro ligne** pour `anon`/`authenticated` en `INSERT`/`UPDATE`/`DELETE`. Si un `GRANT` réapparaît, la CI échoue.

**R2 — Le navigateur ne lit que des vues du schéma `public`, sous RLS.** Seul `public` est exposé à la Data API (`db-schema = public`). `public` ne contient **aucune table** : uniquement des vues `v_*` en `security_invoker = true` qui projettent un sous-ensemble de colonnes et masquent les données sensibles. `db-max-rows = 1000`.

**R3 — L'authentification passe en direct par GoTrue.** `signInWithPassword`, `verifyOtp`, `mfa.*`, `signOut`, refresh : appels `@supabase/ssr` navigateur → `/auth/v1`. NestJS ne proxifie pas l'authentification. **`signInWithOtp` est fermé en configuration** (parcours OTP-seul, cf. ADR-005 §4 bis). Jetons en cookies `HttpOnly; Secure; SameSite=Lax` posés sur le **domaine parent enregistrable commun** au front et à l'API, jamais en `localStorage` ; anti-CSRF par double-submit et vérification d'`Origin`/`Sec-Fetch-Site` (cf. ADR-013 §2 et `01-architecture.md` §5.3).

**R4 — Storage : aucun accès direct.** Aucun bucket public, aucun `getPublicUrl`. Téléversement via NestJS (quarantaine → validation magic bytes → antivirus → désinfection → promotion). Téléchargement via proxy NestJS en streaming, avec **déchiffrement applicatif**, revérification d'autorisation et journalisation. **Aucune URL signée pour un document nominatif, quel qu'il soit** — pièce d'identité comme attestation d'actionnaire ; les URL signées sont réservées aux objets non personnels, plafond 300 s (cf. ADR-007 §7 et `01-architecture.md` §5.1 R4).

**R5 — Realtime réservé au bureau de l'assemblée** (~20 comptes). Les actionnaires suivent le quorum par sondage d'un endpoint mis en cache CDN (TTL 5 s, intervalle client 15 s ± 5 s de gigue).

**Règle de tranchage en cas de doute** : si l'opération modifie l'état du registre, produit un document opposable, franchit un seuil d'autorisation, ou lit plus de 20 dossiers nominatifs — NestJS. Sinon, PostgREST sous RLS. En cas d'hésitation persistante, NestJS.

### Authentification de NestJS auprès de Supabase — trois canaux distincts

1. **Postgres direct via Supavisor mode transaction (port 6543)**, rôle dédié `app_backend`, `NOINHERIT`, **`NOBYPASSRLS`**. À chaque transaction : `SET LOCAL ROLE authenticated` + `select set_config('request.jwt.claims', $1, true)`. La RLS s'applique donc **aussi** aux requêtes du backend, et `SET LOCAL` est borné à la transaction — aucune fuite d'identité entre requêtes partageant une connexion du pooler.

   **Conséquence sur les privilèges, à ne pas se cacher** : puisque toute transaction bascule immédiatement sur `authenticated`, les `GRANT` posés sur `app_backend` **ne sont pas exercés** sur ce chemin ; les droits effectifs de 99 % du trafic backend sont ceux d'`authenticated`, à qui R1 révoque toute écriture. La matrice de privilèges complète — rôle de connexion, rôle assumé par transaction, `GRANT`/`REVOKE` par schéma et par rôle, et les cas où `runAsUser()` **ne bascule pas** (worker, batch, réconciliation, qui restent sur `app_backend` ou endossent `app_writer`) — est publiée dans `01-architecture.md` §5.3, qui fait foi.

2. **Fonctions `SECURITY DEFINER`** avec `SET search_path = ''` pour toutes les écritures sensibles : `registry.apply_operation`, `assembly.record_ballot`, `dividend.compute_distribution`, `audit.write_event`. Seul endroit où le maker/checker, la signature de l'inscription, les `FOR UPDATE` et les fenêtres temporelles sont appliqués.

   **Ces fonctions appartiennent au rôle `app_writer`**, `NOLOGIN`, `NOINHERIT`, **`NOBYPASSRLS`**, seul rôle porteur de policies `INSERT`/`UPDATE` (cf. ADR-006 §5). Sans cette désignation, la chaîne d'écriture est soit inexécutable sous `FORCE ROW LEVEL SECURITY`, soit intégralement hors RLS — dans les deux cas la propriété centrale de l'architecture tombe.

3. **`service_role`** : réservé à l'Auth Admin API, trois cas seulement (création de compte assistée, réinitialisation TOTP par un tiers, révocation de sessions). Encapsulé dans `SupabaseAdminService`, motif et `correlation_id` obligatoires, audit systématique, import interdit ailleurs par règle ESLint bloquante. **Chaque appel est soumis à un contrôle à deux personnes matérialisé en base** (cf. `01-architecture.md` §5.3, canal 3) : la traçabilité seule ne compense pas l'absence de séparation des pouvoirs sur le canal le plus puissant du système.

Le JWT est vérifié contre le JWKS du projet (clés asymétriques, rotation supportée) ; un Custom Access Token Hook injecte `shareholder_id`, `perms` et `session_version`. **Le claim `perms` ne sert qu'à l'affichage et au refus précoce : l'autorisation est lue en base par `app.has_perm()`** (ADR-006 §3). Le claim `aal` natif n'est jamais falsifié.

## Conséquences

**Positives**
- Une seule vérité d'autorisation : la RLS, appliquée identiquement au navigateur et au backend. Pas de double implémentation divergente à maintenir.
- Toute écriture est auditée par construction, puisqu'elle traverse un service applicatif unique.
- Une fuite de clé publiable ne donne accès qu'à des vues de lecture masquées, jamais à une écriture.
- La contrainte du mode transaction Supavisor (pas de requêtes préparées, pas de `LISTEN/NOTIFY`, pas de table temporaire) est intégrée dès le premier jour, et non découverte sous charge.

**Négatives assumées**
- Chaque écriture coûte un endpoint, un DTO Zod, un test — pas de « quick win » PostgREST. Coût de développement réel et accepté.
- Le proxy de téléchargement met NestJS sur le chemin de **toute** la bande passante documentaire nominative, sans exception. Mitigation : streaming sans bufferisation. Les URL signées ne sont autorisées que pour les objets **non personnels** (gabarits publics, statuts, ordre du jour), plafond 300 s.
- L'interdiction du Realtime généralisé impose un endpoint de quorum caché et une gestion de gigue côté client.
- `prepare: false` obligatoire sur le pilote `pg`. Perte marginale de performance, sans impact au volume visé.

## Alternatives écartées

| Alternative | Motif du rejet |
|---|---|
| **Tout PostgREST, pas de NestJS** | Contraire aux décisions actées. Rend impossible le maker/checker transactionnel, le chiffrement enveloppe, la génération PDF et l'orchestration du scrutin. |
| **Tout NestJS, Supabase réduit à un Postgres managé** | Perd Auth (TOTP, OTP, rotation de refresh tokens) qu'il faudrait réécrire, et Storage. Coût élevé, risque de sécurité supérieur. |
| **NestJS connecté en `service_role`** (modèle du corpus de référence) | Contourne la RLS. Une seule fuite de clé ou un seul bug d'autorisation applicative expose l'intégralité du registre. Inacceptable sur un registre nominatif. |
| **Écritures autorisées en PostgREST avec policies `WITH CHECK` élaborées** | Techniquement possible, mais impose d'exprimer le maker/checker, l'idempotence et l'audit en SQL déclaratif. Ingérable et intestable au niveau de complexité requis. |
| **Frontière « au cas par cas », arbitrée en revue de code** | C'est l'absence de décision. Érosion garantie. |
