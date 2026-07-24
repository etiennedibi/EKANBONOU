# CLAUDE.md — Ekanbonou SA

Document chargé automatiquement par tout agent travaillant sur ce dépôt. Court et exact par construction : il renvoie vers les documents détaillés au lieu de les dupliquer.

Dernière mise à jour : 2026-07-22 · Propriétaire : `redacteur-technique`

---

## 1. Contexte

**Ekanbonou SA** est une société anonyme de droit **OHADA** (Bénin, Afrique de l'Ouest). Ce dépôt contient son **logiciel de gestion des actionnaires** : registre des titres nominatifs, participations, mouvements d'actions, dividendes, assemblées générales, vote électronique, documents et rapports légaux.

Six profils utilisateurs : administrateur système, président-directeur général (direction), direction financière, secrétariat général, commissaire aux comptes (consultation seule), actionnaires (espace personnel).

Cible : **10 000 actionnaires**, plusieurs millions de mouvements, temps de réponse < 3 s, PWA installable sur ordinateur, tablette et smartphone.

Cadre juridique : **AUSCGIE** (Acte uniforme OHADA relatif au droit des sociétés commerciales et du GIE) pour le métier ; **loi béninoise 2017-20 modifiée** et autorité **APDP** pour les données personnelles.

---

## 2. Stack (décisions actées par le client — non négociables)

| Couche | Choix |
|---|---|
| Plateforme | **Supabase** — projet **neuf et dédié** : Postgres 17 managé, Auth, Storage, Realtime, Edge Functions |
| Métier lourd | **NestJS** séparé — ledger d'actions, moteur de dividendes, moteur d'AG et de votes, génération PDF/PV |
| Frontend | **Next.js 15 App Router** + TypeScript + Tailwind + shadcn/ui, en **PWA installable** |
| Monorepo | **npm workspaces + Turborepo** (ADR-001, `Accepté`) — `apps/api`, `apps/web`, `packages/{domain,shared,ui,authz}` |
| Base | PostgreSQL 17, migrations SQL versionnées dans `infra/supabase/migrations` |

> **Le projet Supabase `zeuwrdegccydepbngvjb` appartient à un AUTRE produit fintech. Il ne doit JAMAIS être utilisé.**

Poste de développement : Windows 11, PowerShell, Node 24.16, npm 11.13, Git 2.54, Docker 29.5, Python 3.15. **Ni pnpm, ni yarn, ni bun préinstallés** — c'est précisément le motif du rejet de pnpm par ADR-001. Le gestionnaire de paquets est **npm 11**, natif : aucun `corepack enable` n'est requis. Lockfile : `package-lock.json`, installation reproductible par `npm ci`. Toute commande `pnpm …` rencontrée dans un document est une erreur à corriger, pas une variante tolérée.

---

## 3. Arborescence et propriété

Un seul agent écrit par zone. Carte complète : `docs/05-equipe-agents.md` § 5.1.

```
apps/api/                 dev-backend
apps/web/                 dev-frontend  (sauf styles/tokens.css et tailwind.config.ts -> responsable-design)
packages/domain/          architecte-logiciel     contrats Zod, types, catalogue de codes d'erreur
packages/shared/          architecte-logiciel     utilitaires transverses (normalisation E.164)
packages/ui/              responsable-design      design system + Storybook
packages/authz/           ingenieur-supabase-rls  matrice de droits GÉNÉRÉE depuis le SQL
infra/supabase/migrations/  architecte-donnees
infra/supabase/policies/    ingenieur-supabase-rls
infra/supabase/tests/pgtap/ ingenieur-supabase-rls
infra/supabase/seed/        ingenieur-donnees
infra/docker/               ingenieur-devops
infra/scripts/              ingenieur-devops        runner de migrations (ADR-010)
tests/e2e|integration/      ingenieur-qa
tests/load/                 ingenieur-performance
tools/migration/            ingenieur-donnees
.github/                    ingenieur-devops
docs/                       voir docs/05-equipe-agents.md § 5.1
```

**Écrire hors de sa zone est un constat bloquant en revue.** Un besoin d'écriture ailleurs se traite par demande au propriétaire.

**Règle de fermeture** : tout chemin non listé dans la carte § 5.1 appartient par défaut à `chef-de-projet` jusqu'à attribution explicite ; sa modification par un autre agent est un constat **majeur**, pas bloquant — on ne bloque pas une livraison sur une omission de la carte, on complète la carte. Dans un `packages/*/package.json`, les blocs `dependencies` / `devDependencies` / `peerDependencies` relèvent de `ingenieur-devops` seul (ils déterminent `package-lock.json`) ; le reste du fichier appartient au propriétaire du package.

**Affaiblissement d'un contrôle** : toute modification de `.claude/agents/**`, de la carte § 5.1, de `infra/supabase/policies/**` ou de `.github/workflows/**` qui **retire ou assouplit** un contrôle exige une **validation humaine explicite tracée** dans `docs/DECISIONS-ACTEES.md`.

---

## 4. Conventions

### Langue
Français : documentation, ADR, commentaires SQL, messages d'erreur destinés au client, interface, sujets de commit.
Anglais : identifiants de code, noms de tables et de colonnes, types, codes d'erreur, portées de commit.

### SQL
`snake_case`, tables au **pluriel**. Les référentiels vivent dans le **schéma `ref`** (`ref.countries`, `ref.banks`) — convention de l'existant, pas de préfixe `ref_`.
Schémas réellement créés par le socle : `app`, `ref`, `authz`, `core`, `registry`, `dividend`, `assembly`, `docs`, `notify`, `audit`. `public` ne porte que des **vues** exposées à la Data API.
`id uuid primary key default gen_random_uuid()` — jamais de `serial`.
`created_at` / `updated_at timestamptz not null default now()` — jamais `timestamp` sans fuseau.
**Montants : `bigint` en unités entières XOF, suffixés `_xof`** (ADR-004, `Accepté` — le XOF a un exposant décimal 0). **Aucun `numeric`, aucun `float`, aucun `money` pour une valeur monétaire.** Les **taux et ratios** (dividende par action, IRVM, quotité) restent en `numeric(p,s)` — `numeric(20,10)` par défaut — et ne sont jamais confondus avec un montant. Dividendes calculés en **FCFA entier**, résidu d'arrondi sur une ligne dédiée.
`metadata jsonb not null default '{}'::jsonb`.
**Aucun `ENUM` Postgres** : `varchar` + `CHECK`, ou table du schéma `ref`.
Fonctions : paramètres `p_`, variables `v_`. `SECURITY DEFINER` toujours avec `SET search_path = ''`.
Soft delete : `deleted_at timestamptz` + index partiel sur le **chemin nominal** : `create index idx_<table>_actives on <schema>.<table> (<colonnes>) where deleted_at is null;` — le prédicat `IS NOT NULL` n'indexerait que les lignes supprimées, que rien ne lit.

### Migrations
`infra/supabase/migrations/<AAAAMMJJhhmmss>_snake_case_description.sql` — **préfixe horodaté**, conformément à **ADR-010, statut `Accepté — révisé r2`** (§ 2 « Nommage et unicité — convention **horodatée** »). Garanties exigées par l'ADR : **unicité du préfixe**, **monotonie stricte** de l'ordre d'application contrôlée par le runner (`MIGRATION_OUT_OF_ORDER` sur un préfixe antérieur à la dernière migration appliquée), checksum et `applied_at` consignés dans **`ops._migrations`**.

> **Il n'y a ni numérotation `NNNN_` à 4 chiffres, ni allocateur `_NUMEROS.md`, ni règle « absence de trous ».** ADR-010 r2 § 155 rejette nommément la numérotation séquentielle à 4 chiffres — déjà violée par les deux seules migrations du dépôt — et son § 60 supprime la règle d'absence de trous, intenable en flux de branches. Toute consigne réintroduisant `NNNN_` ou `_NUMEROS.md` **contredit un ADR accepté** : c'est un cas de STOP + alerte humaine au sens du Mode 0 de `chef-de-projet`, pas une convention à appliquer. Les deux migrations présentes (`20260722000001_schema_initial.sql`, `20260722000002_rls_policies.sql`) sont donc **conformes** et ne sont pas à renommer.
En-tête français obligatoire : PROBLÈME, SOLUTION, mention `Idempotente`, références.
`SET lock_timeout = '3s'` en tête de **chaque** migration.
**Idempotence obligatoire** : rejouable deux fois sans erreur.
Jamais de `CREATE INDEX CONCURRENTLY` dans un bloc transactionnel.

### TypeScript
Fichiers `kebab-case` avec préoccupations séparées par des points : `dividends.service.ts`, `share-ledger.repository.ts`.
Tests **co-localisés** : `idempotency.ts` / `idempotency.test.ts`.
TypeScript strict, `noUncheckedIndexedAccess`. Aucune dépendance en `latest`.

### Commits
```
<type>(<scope>): <sujet en francais a l imperatif>

<pourquoi, pas quoi>

Agent: <nom-agent>
Refs: <lot|ADR|anomalie>
```
Types : `feat`, `fix`, `perf`, `refactor`, `test`, `docs`, `chore`, `ci`, `db`, `sec`.
Portées : `web`, `api`, `db`, `rls`, `ui`, `domain`, `authz`, `infra`, `docs`, `qa`, `load`, `migration`.
Un commit ne traverse jamais deux zones de propriété.

### Branches et worktrees
`agent/<nom-agent>/<lot>-<slug-kebab>` — un agent = un worktree isolé.
```powershell
git -C C:\Users\upcall\ekanbonou-sa worktree add C:\Users\upcall\ekanbonou-wt\<agent> -b agent/<agent>/<lot>-<slug> origin/main
```
`main` protégée. Rebase, jamais de merge de `main` dans une branche d'agent. Jamais de `--force`, jamais de `--no-verify`.

> **État réel du dépôt au 2026-07-22 : aucun commit, branche par défaut `master`, aucun remote configuré.** Les commandes ci-dessus et les contrôles de `reviseur-code` (`git diff origin/main...HEAD`) **échouent en l'état**. Tâche préalable **L1-T0**, assignée à `ingenieur-devops` et bloquante pour tout worktree d'agent : commit initial, `git branch -M main`, création du remote, protection de branche. Tant qu'elle n'est pas faite, la variante locale s'applique : base de comparaison `main` au lieu de `origin/main`.

### API
Routes préfixées `/v1`, `Authorization: Bearer` requis.
Succès : `{ status, generatedAt, message, ...data }`. Erreur : `{ status:'error', generatedAt, message, error:{ code, message, details? } }`.
`message` **toujours en français**, résolu depuis le **code** (`MAJUSCULES_SNAKE`). Le message technique du `throw` ne sort jamais.
Validation **Zod** sur body, params et query depuis `packages/domain`.

---

## 5. Invariants métier — jamais violés, sans exception

> Un invariant faux ou intestable est pire qu'un invariant absent : il est implémenté, il échoue, puis il est désactivé. Chaque énoncé ci-dessous est **dimensionnellement correct**, **paramétré** quand le droit le prévoit, et adossé à un test automatique.

1. **`share_ledger_entries` est append-only.** Ni `UPDATE` ni `DELETE`. Une correction est un mouvement de **contre-passation**.
2. **`audit_events` est append-only, chaîné et sans trou** (`previous_hash` / `hash`, plus une séquence `seq bigint generated always as identity` **par flux**). `audit.verify_chain()` vérifie la continuité des empreintes **et** l'absence de trou de séquence. Correction par événement compensatoire uniquement.
3. **Deux classes d'audit, deux régimes.**
   - **(a) Audit à valeur probante** — liste fermée : mouvement de registre, application d'opération maker/checker, bulletin de vote, distribution de dividende, export de masse, accès PII, usage de `service_role`, attribution ou délégation de rôle, changement d'identifiant de connexion. L'écriture se fait **dans la même transaction** que l'effet métier (outbox transactionnelle) : si elle échoue, **l'opération métier échoue**. Aucune exception.
   - **(b) Audit de télémétrie et de confort** — tout le reste. `try/catch`, fire-and-forget, ne casse jamais le métier.
   Un événement de classe (a) écrit en fire-and-forget est un constat **bloquant** en revue, au même titre que l'inverse pour la classe (b).
4. **Bouclage du capital, en deux contrôles distincts et dimensionnellement corrects** — un nombre d'actions n'est pas un montant :
   - **(a) en quantité** : `SUM(positions.quantity) = share_classes.shares_outstanding`, par catégorie ;
   - **(b) en valeur** : `SUM(shares_outstanding × nominal_value_xof)` sur l'ensemble des catégories `= subscribed_capital_xof` **à la date d'effet considérée**, la date étant un **paramètre obligatoire** du contrôle (le capital varie : émission, réduction).
   Le contrôle distingue explicitement capital **souscrit** / **appelé** / **libéré** et ne porte que sur le souscrit. Vérifié en transaction et par job nocturne.
5. **Somme des lignes de dividende = montant déclaré**, à l'unité FCFA près, résidu d'arrondi sur une ligne dédiée, `ROLLBACK` sinon.
6. **Droits calculés à la record date retenue, scellés par empreinte, jamais recalculés après scellement.** La record date est un **paramètre statutaire à deux valeurs** (`docs/03` RG-D-04 / RG-D-05) :
   - **régime par défaut (art. 541)** : le jour de l'assemblée. Le corps électoral n'est définitivement scellé qu'**à l'ouverture de la séance** ; une projection à J-15 sert **uniquement** à la convocation et n'a aucune valeur de droit ;
   - **sur option statutaire** : troisième jour ouvré précédant l'assemblée, à zéro heure.
   La **record date de dividende** (art. 146) est un objet distinct de la record date d'assemblée et se paramètre séparément. Refuser le vote d'un actionnaire régulièrement inscrit avant l'ouverture de la séance, en régime par défaut, est une cause de contestation de la délibération.
7. **Un seul bulletin par titulaire de droit de vote et par résolution** : `UNIQUE (resolution_id, voting_account_id)` sur `ballots` (`meeting_id` est redondant, déterminé par `resolution_id`). Le nombre de voix exercées est un **attribut du bulletin** (`votes_count`), jamais une conséquence de l'unicité : dans une SA OHADA le droit de vote est **proportionnel à la quotité de capital**, sous réserve du plafonnement statutaire (art. 543) et du droit de vote double (art. 544).
   - `voting_account_id` = identifiant du **compte de droits de vote issu du corps électoral scellé**, jamais la personne physique qui saisit. Il distingue l'indivision (vote en bloc par mandataire unique), l'usufruit et la nue-propriété (deux comptes distincts sur la même quotité) et le mandataire porteur de plusieurs procurations (un bulletin par mandant).
   - Colonnes distinctes obligatoires : `cast_by_user_id not null` (émetteur réel, fonde la non-répudiation) et `proxy_id` nullable (mandat sous lequel le bulletin est émis).
8. **Procuration et cumul d'expressions — deux règles séparées, aucune interdiction croisée.**
   - **(a) Révocation par présence** : la présence et l'émargement du mandant **valent révocation** de la procuration pour les votes **non encore exprimés** ; les votes déjà exprimés par le mandataire avant l'émargement **restent acquis** ; l'incident est consigné au procès-verbal (`docs/03` RG-D-18, CL-D-07). Refuser le vote personnel d'un actionnaire présent au motif qu'il avait donné pouvoir est un **refus de droit de vote**, cause de nullité de la résolution.
   - **(b) Concurrence des modes d'expression** : en cas de vote par correspondance suivi d'un vote en séance, **une seule expression est retenue**, selon l'ordre de priorité arrêté au règlement de l'assemblée (`docs/03` RG-D-31, CL-D-06) ; l'annulation du bulletin de correspondance intervient **avant** l'ouverture du scrutin. C'est une règle de priorité, pas une interdiction.
9. **Authenticité de la procuration, pas seulement sa validité.** Une procuration est enregistrée soit en **self-service par le mandant** sous step-up, soit comme **opération maker/checker** avec pièce justificative signée téléversée, soumetteur ≠ validateur, **et ni l'un ni l'autre ne pouvant être le mandataire désigné**. Notification immédiate au mandant sur son canal, révocable jusqu'à l'émargement. L'empreinte du document et son horodatage sont attachés à tout bulletin émis sous mandat.
10. **Aucune ligne de dividende sans décision d'assemblée.** Une distribution exige une résolution d'AGO **adoptée** approuvant les états financiers et constatant l'existence de sommes distribuables, sur une assemblée dont le **PV est clos** (`docs/03` RG-C-09, art. 144). Le montant distribué ne peut excéder le **bénéfice distribuable** après **dotation à la réserve légale** (un dixième du bénéfice jusqu'à un cinquième du capital, art. 546 2°), et aucune distribution n'est possible si les capitaux propres deviennent inférieurs au capital augmenté des réserves non distribuables. **Violation = blocage en base**, pas contrôle applicatif : une distribution produite hors de ce cadre est un **dividende fictif**, pénalement sanctionné (art. 889).
11. **Maker/checker en base** : `CHECK (submitted_by IS NOT NULL)` sur `operations`, plus `CHECK (validated_by IS NULL OR (submitted_by IS NOT NULL AND validated_by <> submitted_by))` et `CHECK (status <> 'validated' OR validated_by IS NOT NULL)`. La formulation naïve `validated_by <> submitted_by` s'évalue à `NULL` — donc **satisfaite** — dès que `submitted_by` est nul : une opération sans soumetteur s'auto-validerait. Pas seulement en TypeScript.
12. **L'attribution et la délégation de rôle sont elles-mêmes sous maker/checker**, soumetteur ≠ validateur, aucun des deux n'étant le bénéficiaire. Le garde-fou anti-auto-attribution est **fail-closed** : `IF auth.uid() IS NULL THEN RAISE EXCEPTION` **avant** toute autre vérification.
13. **Le numéro de téléphone n'est jamais la clé d'identité.** Clé métier = `shareholder_id` UUID adossé à un dossier KYC. Le numéro est un identifiant de connexion **révocable et volatil**.
14. **Format E.164 béninois : 10 chiffres nationaux** (`+229 01 XX XX XX XX` depuis le 30/11/2024), soit **13 chiffres après le `+`** (3 d'indicatif pays + 10 nationaux). Un seul normalisateur, dans `packages/shared`. La validité se vérifie **exclusivement** par `libphonenumber-js` (`isValidNumber`, métadonnées postérieures à novembre 2024), **jamais** par un comptage de caractères.
15. **RLS activée ET forcée** sur toutes les tables de **tous** les schémas non exposés. `authenticated` n'a aucun droit d'écriture directe : tout passe par des fonctions `SECURITY DEFINER` appartenant à `app_writer`. Le contrôle CI raisonne **par exclusion** (liste d'exemptions explicite), jamais par liste blanche de schémas.
16. **Toute vue de `public` exposée à la Data API est créée `WITH (security_invoker = true, security_barrier = true)`** et appartient à un rôle dépourvu de `BYPASSRLS`. Une vue en `security_invoker = false` s'exécute avec les droits de son propriétaire et **contourne intégralement** la RLS des tables sous-jacentes : c'est le canal exposé au navigateur, donc le contournement le plus rentable du système.
17. **Modification d'un identifiant d'authentification par un tiers = maker/checker.** Changement de numéro, réinitialisation de mot de passe et suppression d'un facteur MFA opérés depuis le back-office sont des opérations `operations` : soumetteur ≠ validateur, **aucun des deux n'étant le compte cible**, notification obligatoire au titulaire sur l'**ancien** canal + e-mail de secours, délai de refroidissement annulable, révocation immédiate de toutes les sessions et familles de refresh tokens, écriture d'audit **synchrone**. L'Auth Admin API (`admin.*`, `updateUserById`) est interdite hors de ce flux.
18. **`service_role` jamais dans le navigateur**, jamais dans un `NEXT_PUBLIC_*`, jamais dans une Edge Function non authentifiée. **Son seul usage autorisé est l'Auth Admin API.** Les batchs s'exécutent sous `app_backend` (`NOBYPASSRLS`, soumis à la RLS) ; l'audit s'écrit par `audit.record_event()` `SECURITY DEFINER`, acteur lu depuis `request.jwt.claims` et **jamais reçu en paramètre**. Alerte SIEM sur **tout** usage de `service_role`, sans exception de fenêtre de batch.
19. **Aucun bucket Storage public.** Zéro `getPublicUrl`. **Tout document nominatif** — pièce d'identité, attestation d'actionnaire, certificat de détention, bordereau de dividende — passe par le **proxy backend journalisé** en streaming (`Cache-Control: no-store`), jamais par URL signée. Une URL signée Supabase est **rejouable jusqu'à expiration** et **non révocable** : l'« usage unique » n'existe pas au niveau du Storage et ne peut être porté que par un jeton en base consommé par le proxy. Les URL signées longues (7 à 30 jours) sont réservées aux documents **non nominatifs** (PV publiés, rapports agrégés). Jamais de lien de document nominatif par SMS.
20. **Aucune donnée nominative en cache dans le service worker.** `NetworkOnly` sur `/api/*` et `*.supabase.co`.
21. **Aucun export de masse sans maker/checker**, quota, marquage individuel et journalisation du hash produit.
22. **Idempotence de tout paiement** : clé PSP = `hash(distribution_id, shareholder_id)`. Jamais de reprise sans elle. **Une clé d'idempotence n'est jamais supprimée** : sur échec, elle passe à `failed` (erreur prouvée sans effet, rejeu autorisé) ou à `unknown` (issue indéterminée, reprise réservée à une réconciliation explicite auprès du prestataire).
23. **Aucune restauration de dump de production en clair hors production.** Le script échoue si l'anonymisation n'a pas tourné.
24. **AGO dans les six mois de la clôture** (AUSCGIE art. 548) — alerte système, **sauf prorogation par décision de justice régulièrement enregistrée** (juridiction, référence, nouvelle échéance, pièce justificative). L'enregistrement de la prorogation est la **seule** condition de levée de l'alerte, et il est lui-même journalisé.
25. **Aucun test supprimé, `.skip` ou affaibli** pour obtenir un pipeline vert. Tout correctif arrive avec son test de non-régression.
26. **Toute migration est idempotente.**

---

## 6. Commandes utiles

> Les commandes ci-dessous seront opérationnelles une fois le socle posé par `ingenieur-devops` (lot L1). Sur PowerShell, `&&` n'existe pas : chaîner avec `;` ou `if ($?) { }`.

```powershell
# Installation (npm workspaces, ADR-001 - aucun corepack, aucun pnpm)
npm ci

# Développement
npm run dev                              # web + api (turbo)
npm run dev --workspace @ekanbonou/web
npm run dev --workspace @ekanbonou/api

# Qualité (ce que la CI exécute)
npm run typecheck; npm run lint; npm run test

# Base locale — environnement de référence : Supabase CLI
# (fournit le schéma `auth` et les rôles anon/authenticated/service_role,
#  sans lesquels 20260722000002_rls_policies.sql échoue)
supabase start
supabase db reset                        # applique toutes les migrations sur base neuve
npm run db:migrate                       # runner ADR-010, applique les migrations manquantes
npm run db:migrate:replay-all            # RE-JOUE chaque fichier hors runner : vrai test d'idempotence
npm run pgtap                            # tests RLS et autorisation
npm run seed                             # jeux de données anonymisés
npm run db:up                            # docker compose : services annexes uniquement (ClamAV)

# Tests
npm run test:e2e                         # Playwright
npm run test --workspace @ekanbonou/api -- --watch

# Charge — k6 est un binaire Go, hors npm
k6 run tests/load/ag-peak.js
# ou, sans installation locale :
npm run load                             # docker run --rm -i grafana/k6 run - < tests/load/ag-peak.js

# Worktree d'agent (après la tâche L1-T0 de bootstrap git)
git worktree add C:\Users\upcall\ekanbonou-wt\<agent> -b agent/<agent>/<lot>-<slug> origin/main
git worktree remove C:\Users\upcall\ekanbonou-wt\<agent>
```

> **Pourquoi `db:migrate` deux fois ne prouve rien.** Le runner d'ADR-010 tient `public._migrations(filename, checksum_sha256, applied_at)` : au second passage il constate que le fichier est déjà appliqué et **ne l'exécute pas**. Un double `db:migrate` est donc un no-op qui passe au vert même sur une migration non idempotente. Le seul contrôle valable est `db:migrate --replay-all` (ou `psql -f` fichier par fichier, hors runner) exécuté **deux fois sur une base neuve**, avec comparaison du schéma résultant.

> **Prérequis à installer sur le poste** : Supabase CLI (`scoop install supabase` ou binaire GitHub) et, pour la charge, k6 (`winget install k6 --source winget`, `choco install k6`, ou l'image Docker `grafana/k6`). Ni l'un ni l'autre n'est un paquet npm.

---

## 7. Pièges connus

### Plateforme et fournisseur
- **Le SLA 99,9 % n'existe qu'en Supabase Enterprise.** Ni Pro ni Team ne comportent d'engagement de disponibilité, et la HA multi-AZ non plus : instance unique, zone unique, redémarrage subi à chaque maintenance. La disponibilité composée en série plafonne vers **99,63 %** (~160 min/mois). Voir `docs/perf/slo-et-budget-erreur.md`.
- **Aucune région Supabase en Afrique.** 90 à 130 ms de RTT incompressibles vers Paris, à soustraire du budget de 3 s **avant** toute discussion sur l'applicatif.
- **Le PITR ne couvre PAS Supabase Storage.** Synchronisation indépendante obligatoire.
- **Realtime : 2 500 messages/s maximum.** Une diffusion vers 10 000 clients = 10 000 messages = 4× le plafond. Le quorum est servi par endpoint **caché CDN**, sondé toutes les 15 s ± 5 s.
- **SMTP intégré Supabase : 2 e-mails par heure** à l'échelle du projet. Sans SMTP personnalisé, l'authentification de 10 000 actionnaires le jour de l'AG est impossible. C'est le mode de défaillance le plus fréquent du jour J.
- **1 800 rafraîchissements de token par heure et par IP** : une salle d'AG derrière un NAT unique déclenche la limitation.
- **Supavisor mode transaction** interdit les requêtes préparées (`prepare: false` obligatoire), `LISTEN`/`NOTIFY`, les verrous consultatifs de session et les tables temporaires.
- **Le disque ne peut qu'augmenter**, modifiable 4 fois par 24 h glissantes. Un index temporaire volumineux fixe un coût permanent.
- **`pgsodium` et le Transparent Column Encryption sont dépréciés.** Chiffrement en enveloppe applicatif avec KMS externe uniquement.

### Métier et données
- **Numérotation béninoise : passage de 8 à 10 chiffres le 30 novembre 2024** (préfixe `01`). Tout numéro importé au format 8 chiffres est obsolète. Une conversion automatique hasardeuse rattache un compte à **quelqu'un d'autre** : rapport d'exception traité manuellement, jamais de rattrapage automatique en cas de doute.
- **`libphonenumber-js` doit avoir des métadonnées postérieures à novembre 2024**, sinon les numéros béninois valides sont rejetés.
- **Recyclage de numéro** : les opérateurs réattribuent les numéros dormants. Défenses cumulatives obligatoires (re-preuve à 90 jours, gel après 180 jours de dormance, historique des numéros, liaison au dispositif, campagne de vie trimestrielle).
- **Le SMS est un authentificateur restreint** (NIST SP 800-63B-4). TOTP obligatoire pour les cinq profils non-actionnaires ; step-up obligatoire sur toute action patrimoniale de l'actionnaire.
- **Réinitialisation de mot de passe par OTP SMS seul = interdit** : c'est exactement le vecteur du recyclage de numéro. **Un interdit sans alternative spécifiée est une non-décision** : le parcours autorisé est écrit dans `dev-frontend.md` § « Parcours de récupération de compte » — deux facteurs indépendants (OTP SMS + lien e-mail de secours, ou OTP SMS + dispositif reconnu `device_id`) ; à défaut d'e-mail, **re-KYC agent sous maker/checker**, jamais OTP seul ; dans tous les cas révocation de toutes les sessions, notification sur les deux canaux et refroidissement avant qu'une action patrimoniale redevienne possible.
- **L'e-mail de secours est obligatoire à l'enrôlement dès que la personne en dispose.** Sans lui, il n'existe qu'un seul canal, et tout le dispositif anti-recyclage repose sur ce canal unique.
- **L'actionnaire personne morale existe.** Une SA OHADA en compte couramment. Dénomination, forme, siège, RCCM, IFU, représentant légal habilité et son pouvoir, mandataire éventuel : le modèle, la déduplication (RCCM/IFU, jamais nom + date de naissance) et le rattachement d'un compte utilisateur à un représentant **révocable** doivent le prévoir. `docs/03` l. 2244 impose déjà « nom et prénoms **ou dénomination**, domicile **ou siège** ».
- **Dérive silencieuse des positions** : si un chemin de code insère un mouvement sans mettre à jour le solde dans la même transaction, les droits de vote et les dividendes deviennent faux. Le job de réconciliation nocturne n'est pas optionnel.
- **Conflit de rétention** : appliquer mécaniquement une limite de 24 mois détruirait des données dont l'OHADA impose la conservation. Politique par catégorie, validée par un conseil béninois.
- **Déclaration APDP avant toute mise en production avec données réelles.** Sanction pénale : 1 à 10 ans et 10 à 100 M FCFA (art. 460).
- **Ne pas implémenter de biométrie ni de reconnaissance faciale** pour le KYC : le traitement basculerait du régime de déclaration à celui d'autorisation.

### Ingénierie
- **Migration bloquante auto-infligée** : un `ALTER TABLE` sans `lock_timeout` attend derrière une transaction longue et fait s'empiler toutes les requêtes suivantes. Panne totale de 15 à 30 min, cause statistiquement n°1 d'indisponibilité sur un système de cette taille.
- **Tester sur base vide n'apprend rien.** Toute campagne de charge se fait sur volume et compute égaux à la production.
- **Chromium headless pour 10 000 PDF = 83 minutes** et 50-150 Mo de RAM par document. PDFKit / pdf-lib : 2-3 minutes avec 4 workers. Les workers tournent dans un **processus séparé** de l'API.
- **Un appel HTTP par résolution multiplie par 12 le débit d'écriture** au pic d'AG. Le bulletin complet est soumis en une transaction.
- **Un pool naïf de 20 connexions × 10 instances = 200 connexions** > limite de 160 d'un compute Large : échec dur, pas dégradation. Pool de 5 à 10 par instance.
- **Les réplicas de lecture sont asynchrones** : jamais sur le chemin de vote (lecture-après-écriture). Et ils ne sont pas couverts par le plafond de dépense.

### Corpus de référence du développeur
Le projet de référence pour les conventions est `C:\Users\upcall\Documents\upjunoo-backend` (et **non** `provenbank-site`, qui est un site statique aspiré depuis WordPress).

> **HYPOTHÈSE À VALIDER** — L'usage d'`upjunoo-backend` comme référence normative de conventions doit être confirmé par le développeur. Destinataire : Fabrice Ndja. Impact si invalidée : conventions SQL et TypeScript à reprendre.

Défauts identifiés dans ce corpus, **à ne pas reproduire** : aucune CI GitHub active (`.github/` gitignoré, seul filet un hook husky contournable) ; 14 numéros de migration en doublon et 6 trous, sans runner ni table `_migrations` ; ~30 dépendances épinglées à `latest` ; validation Zod limitée à l'environnement, corps de requête non validés ; RLS sur 4 tables seulement, sécurité assurée par la `service_key` ; deux journaux d'audit à réconcilier en mémoire ; PII de production et mots de passe sandbox dans la documentation ; `CREATE UNIQUE INDEX CONCURRENTLY` placé entre `BEGIN` et `COMMIT` dans un fichier modèle (PostgreSQL l'interdit).

Bons patterns à reprendre : `idempotency_keys` + protocole insert-then-run avec décision extraite en fonction pure ; triptyque d'audit `audit_events` / `audit_sessions` / émetteur fire-and-forget ; modèle ledger-first avec soldes cachés et route de réconciliation en dry-run ; `ServiceError` + enveloppe normalisée + catalogue de codes français ; double instanciation du client Supabase (`supabaseAdmin` / `supabaseAuth`) ; philosophie des kill-switches dont le défaut est le comportement sûr.

---

## 8. Où trouver quoi

> **Quatre spécifications sont déjà produites et font autorité.** Aucun agent ne réécrit ex nihilo ce qu'elles contiennent : il le **consolide** et le rend testable.

| Question | Document | Propriétaire |
|---|---|---|
| **Règles métier arbitrées et sourcées** (`RG-A-*` à `RG-F-*`, cas limites `CL-*`, scénarios Gherkin, articles AUSCGIE) | **`docs/03-specifications-fonctionnelles.md`** | `expert-ohada` (parties métier) / `chef-de-projet` (arbitrages) |
| **Matrice d'habilitation et codes de rôle** | **`docs/04-securite-habilitations.md`** | `ingenieur-supabase-rls` (matrice, rôles) / `auditeur-securite` (menaces, durcissement) |
| **Ressources, accès et points bloquants client** (dont F3 fiscalité, R5 capital libéré) | **`docs/06-ressources-acces.md`** | `chef-de-projet` |
| **Backlog et sprints** | **`docs/07-backlog-et-sprints.md`** | `chef-de-projet` |
| Modèle de données de référence | `docs/02-modele-donnees.md` | `architecte-donnees` |
| Vue d'ensemble d'architecture | `docs/01-architecture.md` | `architecte-logiciel` |

| Question | Document |
|---|---|
| Qui fait quoi, qui possède quel fichier | `docs/05-equipe-agents.md` |
| Décisions actées | `docs/DECISIONS-ACTEES.md` |
| État de la session précédente, fils ouverts | `docs/CONTEXTE-AGENT.md` |
| Décisions d'architecture | `docs/adr/` |
| Modèle de données, dictionnaire | `docs/schemas/` |
| Règles OHADA, quorums, dividendes | `docs/metier/` |
| APDP, rétention, droits des personnes | `docs/conformite/` |
| Modèle de menaces, audits, durcissement | `docs/securite/` |
| Matrice de droits | `docs/securite/matrice-droits.md` |
| SLO, dimensionnement, plan d'AG | `docs/perf/` |
| Stratégie de test, recette, anomalies | `docs/qa/` |
| Runbook, sauvegardes, déploiement | `docs/exploitation/` |
| Reprise de l'existant | `docs/reprise/` |
| Contrat d'API, codes d'erreur | `docs/api/` |
| Manuels utilisateur | `docs/manuels/` |

---

## 9. Règles de conduite pour tout agent

1. **N'écris que dans ta zone de propriété.** En cas de besoin ailleurs : demande au propriétaire.
2. **N'applique jamais de migration ni d'écriture sur une base distante.** Les MCP Supabase sont en **lecture seule**, et seulement pour `architecte-donnees`, `ingenieur-supabase-rls`, `auditeur-securite` et `ingenieur-performance`.
3. **N'invente rien.** Toute incertitude s'écrit :
   `> **HYPOTHÈSE À VALIDER** — <énoncé>. Destinataire : <qui>. Échéance : <quand>. Impact si invalidée : <quoi>.`
4. **Ne supprime, ne `.skip` et n'affaiblis aucun test** pour obtenir du vert.
5. **Livre tout correctif avec son test de non-régression.**
6. **Ne committe aucun secret, aucune PII, aucun numéro de téléphone réel.**
7. **Vérifie la consommation réelle côté front avant tout changement de contrat d'API.**
8. **Mets à jour la documentation de ta zone dans le même commit** que le changement.
9. **Écris dense.** Aucune phrase de remplissage. Le lecteur est un ingénieur pressé.
