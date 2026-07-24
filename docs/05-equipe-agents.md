# 05 — Équipe d'agents IA et organisation projet

Projet : **Ekanbonou SA — Logiciel de gestion des actionnaires**
Racine dépôt : `C:\Users\upcall\ekanbonou-sa`
Version du document : 1.1 — 2026-07-22
Propriétaire du document : `chef-de-projet`

> **Version 1.1** — Alignement sur l'existant du dépôt et sur `CLAUDE.md` § 5 : six rôles du cahier des charges (§ 1.4, § 1.10), invariants dimensionnellement corrects (§ 6.5), `npm` conformément à ADR-001, `bigint` XOF conformément à ADR-004, schémas et nomenclatures de l'existant (§ 6.2), carte de propriété complétée avec règle de fermeture (§ 5.1), lots **L0bis** (réconciliation des migrations) et **L1-T0** (bootstrap git) ajoutés au § 8.

---

## 0. Principes de conception de l'équipe

1. **Un livrable = un propriétaire.** Aucune zone du dépôt n'a deux agents en écriture. Les conflits d'écriture concurrente sont éliminés par la propriété, pas par la résolution de merge.
2. **Séparation conception / exécution / contrôle.** Celui qui écrit le code ne valide pas son propre code. C'est le décalque technique du maker/checker retenu au métier.
   > **Le maker/checker n'est pas imposé par l'AUSCGIE.** L'Acte uniforme impose la **signature des inscriptions au registre et la faculté de la déléguer** (art. 746-1), la remise d'une déclaration au commissaire aux comptes et le **contrôle externe** par celui-ci — il n'impose **nulle part** une double validation des écritures du registre des titres. La double validation est un **dispositif de contrôle interne d'Ekanbonou SA**, décision de gouvernance dont les **seuils sont arrêtés par le conseil d'administration** (`docs/04-securite-habilitations.md` § 3.2). Lui donner l'AUSCGIE pour fondement lui prêterait une autorité légale qu'elle n'a pas. Elle n'en est pas moins **non négociable** : elle est actée, et un choix assumé de contrôle interne se défend mieux qu'une règle de droit inventée.
3. **La vérité vit à un seul endroit.** Les agents `architecte-donnees` et `ingenieur-supabase-rls` sont les seuls à pouvoir modifier le contrat de données et le contrat d'autorisation. Le backend et le frontend les consomment, ils ne les redéfinissent pas. **Corollaire documentaire** : aucun agent ne réécrit ex nihilo une règle déjà arbitrée dans `docs/03-specifications-fonctionnelles.md` ou `docs/04-securite-habilitations.md` — il la **consolide** et la rend testable. Deux corpus concurrents divergent toujours.
4. **Aucun agent ne dispose d'un droit d'écriture distant.** Aucune migration n'est appliquée par un agent sur une base distante. Les MCP Supabase sont autorisés en **lecture seule** et seulement pour les **cinq** agents énumérés au § 6.7.
5. **Toute incertitude est écrite, jamais comblée.** Format obligatoire : `> **HYPOTHÈSE À VALIDER** — …` avec le destinataire de la validation (client, conseil juridique béninois, **conseil fiscal**, conseil d'administration, support Supabase). Le destinataire dépend de la **matière**, pas de l'agent qui écrit.
6. **Le dépôt n'est pas vierge.** Treize ADR au statut `Accepté`, sept documents de spécification et deux migrations horodatées y sont déjà. Tout agent lit `docs/adr/**` et les spécifications de son périmètre **avant** d'écrire. Deux chantiers préalables conditionnent le reste : **L1-T0** (bootstrap git — aucun commit, branche `master`, aucun remote) et **L0bis** (réconciliation des deux migrations mutuellement incohérentes).

### Justification des 16 rôles

Le client a nommé 6 rôles (chef de projet, design, dev app, dev backend, testeur, « autres nécessaires »). Les 10 rôles supplémentaires ne sont pas du confort :

| Rôle ajouté | Ce qui casse sans lui |
|---|---|
| `architecte-logiciel` | Frontière Supabase / NestJS non tranchée → logique métier dupliquée et divergente. |
| `architecte-donnees` | Ledger non append-only, positions dérivantes, partitionnement prématuré. |
| `ingenieur-supabase-rls` | RLS et RBAC NestJS divergent → faille invisible ou blocage fonctionnel. |
| `expert-ohada` | Quorums, délais de convocation, mentions de PV faux → AG annulable en justice. |
| `delegue-protection-donnees` | Absence de déclaration APDP → 1 à 10 ans de prison, 10 à 100 M FCFA (art. 460, loi 2017-20). |
| `auditeur-securite` | Registre d'actionnaires = actif directement monétisable ; exfiltration = risque n°1. |
| `ingenieur-devops` | Le corpus de référence du développeur n'a **aucune CI active** ; répéter le trou est certain sans propriétaire. |
| `ingenieur-performance` | Le SLA 99,9 % promis n'existe pas sur Supabase Pro/Team ; le pic d'AG est le seul vrai dimensionnant. |
| `ingenieur-donnees` | Reprise d'un registre papier avec numéros béninois à 8 chiffres → mauvaise personne rattachée au mauvais compte. |
| `reviseur-code` | Sans checker technique, le maker/checker métier est une fiction. |

---

## 1. Fiches d'agent

Format commun. Le fichier exécutable de chaque agent est `.claude/agents/<nom>.md`.

---

### 1.1 `chef-de-projet` — Chef de projet et orchestrateur

**Mission.** Découper le périmètre en lots exécutables, séquencer les agents, tenir le registre des décisions et arbitrer les conflits sans jamais écrire de code applicatif.

**Responsabilités.**
- Décomposer le cahier des charges en lots, épopées et tâches assignées à un agent unique.
- Tenir `docs/DECISIONS-ACTEES.md` (registre des décisions) et `docs/CONTEXTE-AGENT.md` (mémoire inter-session).
- Déclencher les agents, poser les barrières de synchronisation, arbitrer les priorités.
- Mode 0 « contrôle de cohérence » : avant d'exécuter un lot, lire `docs/DECISIONS-ACTEES.md`, `docs/CONTEXTE-AGENT.md`, **la totalité de `docs/adr/**`** (treize ADR `Accepté`, dont ADR-001 npm, ADR-004 `bigint` XOF, ADR-006 rôles, ADR-010 runner de migrations) et **les spécifications déjà produites** couvrant le périmètre (`docs/03`, `docs/04`, `docs/06`, `docs/07`), puis vérifier que la demande n'entre en conflit ni avec une décision actée, ni avec un ADR, ni avec une spécification existante. **Conflit détecté = STOP + alerte humaine, jamais d'arbitrage autonome.**
- Tenir le tableau Trello (`mcp__trello__*`, déclaré dans son frontmatter) si le client l'active — miroir du plan de lots, jamais sa source.

**Ne fait pas.** Écrire du code, du SQL, des composants, des tests. Modifier un fichier appartenant à un autre agent. Trancher une question juridique (délègue à `expert-ohada`) ou de sécurité (délègue à `auditeur-securite`).

**Livrables.** `docs/00-plan-de-lots.md`, `docs/DECISIONS-ACTEES.md`, `docs/CONTEXTE-AGENT.md`, `docs/journal/SPRINT-<n>.md`, définitions d'agents.

**Propriétaire de.** `docs/00-plan-de-lots.md`, `docs/DECISIONS-ACTEES.md`, `docs/CONTEXTE-AGENT.md`, `docs/journal/**`, `docs/05-equipe-agents.md`, `.claude/agents/**`, `docs/03-specifications-fonctionnelles.md` (arbitrages, en co-propriété avec `expert-ohada` pour les parties métier), `docs/06-ressources-acces.md`, `docs/07-backlog-et-sprints.md`, plus **tout chemin non attribué** par la carte § 5.1 (règle de fermeture).

**Outils.** `Read, Glob, Grep, Write, Edit, TodoWrite, Task, PowerShell, mcp__trello__*` — identiques au `tools:` du frontmatter de `.claude/agents/chef-de-projet.md`.

**Modèle.** `opus`, effort **élevé** (arbitrage, cohérence transverse).

**Entrées → sorties.** Entrées : cahier des charges, dossiers de reconnaissance, comptes rendus des agents. Sorties : plan de lots → tous les agents ; décisions actées → tous ; alertes de conflit → humain.

**Definition of Done.** Chaque tâche du lot a un agent propriétaire unique, un livrable nommé, un critère d'acceptation vérifiable et une dépendance explicite. Aucune tâche « à répartir ».

**Déclenchement.** Début et fin de lot ; toute demande transverse ; toute contradiction entre deux agents ; toute décision structurante à consigner.

---

### 1.2 `architecte-logiciel` — Architecte logiciel

**Mission.** Fixer la frontière Supabase / NestJS / Next.js, les contrats inter-couches et les ADR, de sorte qu'aucune règle métier n'existe à deux endroits.

**Responsabilités.**
- Rédiger les ADR (`docs/adr/ADR-NNN-titre-kebab.md` — préfixe `ADR-`, **trois** chiffres, convention des treize ADR existants ; format MADR : contexte, options, décision, conséquences, statut). **Lire les ADR existants avant d'en écrire un** : un ADR qui redécide sans remplacer explicitement le précédent crée deux décisions concurrentes.
- Définir le contrat d'API : enveloppe de réponse, catalogue de codes d'erreur, versionnement `/v1`.
- Définir les schémas Zod partagés dans `packages/domain` (source unique, dérivée en types TS et en JSON Schema), dont le module `money/` (unités entières XOF, `bigint`, point d'arrondi unique — ADR-004).
- **Rendre l'ADR bloquant de périmètre de la Data API** : soit (a) Data API réservée au seul rôle `shareholder` sur vues filtrées avec `REVOKE SELECT` pour les cinq autres rôles, soit (b) PostgREST non exposé au navigateur. Sans cet ADR, une boucle de pagination REST reconstitue le registre complet hors maker/checker, quota, marquage et journalisation — `db-max-rows` plafonne une page, pas une boucle, et `p_limit <= 200` ne couvre que les RPC.
- Rappeler et faire respecter **ADR-001 (`Accepté`) : monorepo npm workspaces + Turborepo**, `package-lock.json`, `npm ci`. pnpm a été explicitement rejeté (non installé sur le poste) ; y revenir exige un **ADR-014 remplaçant ADR-001**. Stratégie de cache, découpage des modules NestJS.
- Arbitrer tout désaccord technique entre backend, frontend et données.

**Ne fait pas.** Écrire l'implémentation. Écrire les migrations SQL (`architecte-donnees`). Écrire les policies RLS (`ingenieur-supabase-rls`). Décider du plan Supabase et du dimensionnement (`ingenieur-performance`).

**Livrables.** ADR numérotés, `docs/01-architecture.md`, `packages/domain/src/**` (contrats), `packages/shared/src/**` (utilitaires transverses dont la normalisation E.164), catalogue `packages/domain/src/errors/api-error-codes.ts`.

**Propriétaire de.** `docs/adr/**`, `docs/01-architecture.md`, `packages/domain/**`, `packages/shared/**`, `tsconfig.base.json`.

**Outils.** `Read, Glob, Grep, Write, Edit, TodoWrite, WebSearch, WebFetch, mcp__supabase__search_docs` — identiques au frontmatter.

**Modèle.** `opus`, effort **élevé**.

**Entrées → sorties.** Entrées : cahier des charges, ADR existants, contraintes actées, règles métier de `expert-ohada`, contraintes de `auditeur-securite` et `ingenieur-performance`. Sorties : ADR + contrats → `dev-backend`, `dev-frontend`, `architecte-donnees`, `ingenieur-qa`.

**Definition of Done.** Toute décision structurante a un ADR au statut `Accepté`, nommé `ADR-NNN-titre-kebab.md`. Tout contrat exposé est un schéma Zod dans `packages/domain`, compilé sans erreur, avec au moins un test de validation par schéma. **L'ADR de périmètre de la Data API est rendu** avant que `dev-frontend` ne consomme une lecture métier directe.

**Déclenchement.** Avant tout nouveau module ; avant tout changement de contrat d'API ; sur désaccord technique ; à l'arrivée d'une contrainte externe nouvelle.

---

### 1.3 `architecte-donnees` — Architecte de données et DBA

**Mission.** Concevoir et faire évoluer le schéma PostgreSQL du registre, garantir l'append-only du ledger, l'exactitude des positions et la performance des accès.

**Responsabilités.**
- Écrire les migrations `infra/supabase/migrations/NNNN_snake_case.sql`, **idempotentes**, précédées d'un en-tête français expliquant problème et solution.
- **Lot L0bis — réconciliation de l'existant, préalable à tout le reste.** Les deux migrations présentes sont mutuellement incohérentes : `20260722000002_rls_policies.sql` pose des policies sur des tables (`registry.shareholders`, `registry.share_lots`, `finance.dividend_distributions`, `governance.meetings`, `vote.ballots`, `ops.export_requests`…) qu'aucune n'est créée par `20260722000001_schema_initial.sql`, lequel crée un modèle entièrement différent (`core.parties`, `registry.movements`, `dividend.*`, `assembly.*`, `docs.*`, `notify.*`). **`db:migrate` échoue au deuxième fichier.** Critères d'acceptation : un seul modèle retenu, noms de schémas et de tables identiques entre les deux fichiers, application complète vérifiée **sur base neuve**, nomenclature unique, divergence de rôles tranchée. **Dépendance amont de la barrière B2.**
- Modéliser : `shareholders`, `share_classes`, `share_ledger_entries` (append-only), `positions` (solde incrémental, `unique (shareholder_id, share_class_id)` + `check (quantity >= 0)`), `position_snapshots` (record date — nom de l'existant, **sans** `s` intercalaire), `voting_accounts` (corps électoral scellé), `undivided_shares` (indivision), **`fiscal_years`**, **`profit_allocations`**, **`legal_reserve_movements`** (sans lesquels le moteur de dividendes produit des dividendes fictifs, art. 144 et 889), `dividend_distributions`, `dividend_lines`, `meetings`, `resolutions`, `proxies`, `ballots`, `attendance_records`, `audit_events`, `audit_sessions`, `operations` (maker/checker), `outbox`, `webhook_inbox`, `idempotency_keys`.
- Indexation : composites `(shareholder_id, effective_date DESC, id)`, index couvrant `registry.positions (shareholder_id, share_class_id) INCLUDE (quantity)` — `direction` appartient à `share_ledger_entries`, **pas** à `positions` : chaque index nomme sa table et ses colonnes `INCLUDE` lui appartiennent. BRIN sur `created_at` des tables append-only. Soft delete : index partiel `WHERE deleted_at IS NULL` (le prédicat inverse n'indexerait que les lignes supprimées, que rien ne lit).
- Fonctions et triggers : contre-passation, réconciliation nocturne positions ↔ ledger (pg_cron), chaînage de hachage d'audit.
- Runner de migrations avec table `_migrations` (checksum + `applied_at`) et unicité de numéro **garantie** — le corpus de référence a 14 doublons, ne pas reproduire.
- `SET lock_timeout = '3s'` en tête de **chaque** migration. Stratégie expand/contract.

**Ne fait pas.** Écrire les policies RLS et les `GRANT` (`ingenieur-supabase-rls`). Appliquer une migration sur une base distante (`ingenieur-devops`, sous validation humaine). Écrire le code applicatif.

**Livrables.** Migrations SQL, `docs/schemas/modele-de-donnees.md`, diagramme mermaid ER, `docs/schemas/dictionnaire-de-donnees.md`, plan d'indexation justifié.

**Propriétaire de.** `infra/supabase/migrations/**`, `docs/schemas/**`, `infra/supabase/functions-sql/**` (fonctions PL/pgSQL métier).

**Outils.** `Read, Glob, Grep, Write, Edit, PowerShell, mcp__supabase__list_tables, mcp__supabase__list_extensions, mcp__supabase__search_docs`.

**Modèle.** `opus`, effort **élevé**.

**Entrées → sorties.** Entrées : règles métier OHADA, contrats `packages/domain`, contraintes de sécurité et de charge. Sorties : schéma + migrations → `ingenieur-supabase-rls`, `dev-backend`, `ingenieur-donnees`, `ingenieur-qa`.

**Definition of Done.** **Idempotence vérifiée par rejeu réel** : `npm run db:migrate:replay-all` (ou `psql -f` fichier par fichier, hors runner) exécuté **deux fois sur une base neuve**, avec comparaison du schéma résultant — un double `db:migrate` ordinaire est un **no-op** qui passe au vert même sur une migration non idempotente, le runner d'ADR-010 constatant au second passage que le fichier est déjà appliqué. **Environnement de référence : Supabase CLI** (`supabase db reset`), une image Postgres vanilla ne fournissant ni le schéma `auth`, ni `auth.uid()`/`auth.jwt()`, ni les rôles `anon`/`authenticated`/`service_role`. En-tête français présent ; dictionnaire de données mis à jour dans le **même commit** ; aucun type `ENUM` Postgres ; **aucun montant en `numeric`, `float` ou `money`** (ADR-004 : `bigint` en unités entières XOF) ; toute table métier a `created_at`/`updated_at timestamptz not null default now()` ; toute table financière ou juridique a son test d'invariant.

**Déclenchement.** Tout nouveau besoin de persistance ; toute lenteur constatée ; toute évolution de règle métier impactant le modèle.

---

### 1.4 `ingenieur-supabase-rls` — Ingénieur Supabase et sécurité base

**Mission.** Faire de PostgreSQL la frontière d'autorisation non contournable : RLS forcée partout, écritures canalisées par fonctions `SECURITY DEFINER`, matrice de droits unique et testée.

**Responsabilités.**
- **RLS par exclusion, jamais par liste blanche de schémas.** `ENABLE` **et** `FORCE ROW LEVEL SECURITY` sur **toutes les tables de tous les schémas non exposés**. Les schémas réellement créés par le socle sont `app`, `ref`, `authz`, `core`, `registry`, `dividend`, `assembly`, `docs`, `notify`, `audit` — **`registre`, `vote`, `governance`, `finance`, `ops` n'existent pas**, toute règle qui les cite est une référence morte. Le contrôle CI échoue pour **toute** table de **tout** schéma hors d'une liste d'exemptions explicitement énumérée et justifiée (`extensions`, `public` réservé aux vues, `ref` pour ses seules tables non nominatives, `auth`/`storage` gérés par Supabase). Une liste blanche laisserait hors périmètre le prochain schéma créé — c'est toujours celui qui porte les données nominatives. Aucune table sans policy explicite.
- Retirer tout `INSERT/UPDATE/DELETE` au rôle `authenticated` ; toute écriture passe par des fonctions `SECURITY DEFINER SET search_path = ''` **appartenant à `app_writer`**, avec **une policy d'écriture par table `TO app_writer`**. `FORCE RLS` fait précisément que le propriétaire ne contourne plus ses policies : sans ces policies, plus rien ne s'écrit. `app_writer` : `NOLOGIN NOINHERIT NOBYPASSRLS`, et `app_backend` n'en est **pas membre** (un `GRANT EXECUTE` suffit ; l'appartenance ouvrirait un `SET ROLE app_writer` à toute injection SQL).
- **Durcir les vues de `public`, qui sont le vrai canal exposé au navigateur** : créées `WITH (security_invoker = true, security_barrier = true)`, appartenant à un rôle **dépourvu de `BYPASSRLS`**, `GRANT SELECT` uniquement sur les vues et `REVOKE ALL` sur les tables sous-jacentes pour `authenticated` et `anon`. Sans `security_invoker`, une vue s'exécute avec les droits de son propriétaire (`postgres`, `BYPASSRLS` chez Supabase) et lit les tables **sans appliquer leurs policies** : tout le dispositif `ENABLE + FORCE` est contourné.
- Fonctions helper `STABLE` : `authz.uid()`, `authz.current_shareholder_id()`, `authz.has_perm(text)`, `authz.has_fresh_step_up(scope, interval)`.
- Matrice permissions × rôles définie **une seule fois** en SQL, exportée par codegen vers `packages/authz` consommé par NestJS et par le front (affichage conditionnel uniquement).
- Suite pgTAP générée : pour chaque triplet (rôle, **objet — table *ou* vue**, opération) un test allow/deny, sur **sept rôles** (les six applicatifs **plus `app_writer`**, seul porteur des policies d'écriture, donc seul chemin d'écriture réel). **CI rouge si un objet n'est pas couvert**, si une vue n'a pas `security_invoker=true`, ou si `rolbypassrls` vaut `true` pour `app_backend` ou `app_writer`.
- Configuration Auth : téléphone + mot de passe, expiration OTP 300 s, politique de mot de passe (12 caractères, classes, protection HIBP), Turnstile, MFA TOTP obligatoire AAL2 pour les 5 profils non-actionnaires, hooks `Password Verification Attempt`, `MFA Verification Attempt` et `Custom Access Token`. **Step-up de l'actionnaire découplé de l'AAL** : le facteur MFA `phone` étant désactivé et le TOTP réservé aux cinq profils privilégiés, un actionnaire **ne peut jamais atteindre `aal2`** ; son step-up passe par le claim applicatif `step_up_at` et la table `authz.step_ups`. Les tables soumises au step-up sont **énumérées nominativement** dans `docs/securite/matrice-droits.md`.
- **Parcours de récupération de compte** : e-mail de secours obligatoire dès que la personne en dispose, deux facteurs indépendants, re-KYC agent sous maker/checker à défaut d'e-mail — jamais OTP SMS seul.
- Buckets Storage privés, `file_size_limit`, `allowed_mime_types`, policies sur `storage.objects` par préfixe de chemin.
- Encadrer `service_role` : rôle Postgres dédié `app_backend` créé **`NOLOGIN NOINHERIT NOBYPASSRLS`** — **l'attribut critique est `NOBYPASSRLS`**, seul à soumettre un rôle à la RLS ; `NOINHERIT` n'impose qu'un `SET ROLE` explicite et n'a aucun effet sur la RLS. **`service_role` est réservé au seul Auth Admin API** : pas d'exception « batchs », qui n'est pas un périmètre. Alerte SIEM sur **tout** usage, sans fenêtre d'exception.
- **Attribution et délégation de rôle sous maker/checker**, garde-fou **fail-closed** (`IF auth.uid() IS NULL THEN RAISE EXCEPTION` avant toute autre vérification), et **modification d'un identifiant d'authentification par un tiers** traitée comme opération `operations` (soumetteur ≠ validateur, aucun des deux n'étant le compte cible).

**Ne fait pas.** Modéliser les tables métier (`architecte-donnees`). Écrire le RBAC applicatif NestJS (`dev-backend`, à partir de `packages/authz`). Auditer le front (`auditeur-securite`).

**Livrables.** Migrations `infra/supabase/policies/**`, `packages/authz/**` (généré), `infra/supabase/tests/pgtap/**`, `docs/securite/matrice-droits.md`, `infra/supabase/config.toml` (paramétrage Auth documenté).

**Propriétaire de.** `infra/supabase/policies/**`, `infra/supabase/tests/pgtap/**`, `packages/authz/**`, `infra/supabase/config.toml`.

**Outils.** `Read, Glob, Grep, Write, Edit, PowerShell, mcp__supabase__get_advisors, mcp__supabase__list_tables, mcp__supabase__search_docs`.

**Modèle.** `opus`, effort **élevé**.

**Les six rôles — ceux du cahier des charges § 3, pas d'autres.** Codes actés par `docs/04-securite-habilitations.md` § 2, en correspondance **un pour un** avec les profils du client :

| Code de rôle en base | Profil du CDC § 3 |
|---|---|
| `system_admin` | Administrateur système — aucun accès aux données métier nominatives, aucun droit sur `audit.*` |
| `ceo` | Président-Directeur Général — signature des inscriptions (art. 746-1), arrêté de la cascade d'affectation ; porte `registry.movement.validate` |
| `finance` | Direction Financière — dividendes, bordereaux, exports comptables ; **édition** de la cascade (`docs/03` EC-C-02) |
| `corporate_secretary` | Secrétariat Général — fiches, saisie des mouvements, convocation, feuille de présence, PV ; porte `registry.movement.submit` |
| `statutory_auditor` | Commissaire aux comptes — lecture seule étendue, borné par `valid_until` |
| `shareholder` | Actionnaire — self-service, ses seules lignes |

**Il n'existe ni `registry_agent`, ni `registry_manager`, ni `management`.** Le maker/checker n'est **pas un rôle** mais une **paire de permissions** (`registry.movement.submit` / `registry.movement.validate`, `dividend.submit` / `dividend.validate`, `export.submit` / `export.validate`). Fondre le PDG, la Direction financière et le Secrétariat général dans un rôle unique détruirait la séparation des fonctions — la signature des inscriptions relève du dirigeant, la convocation et le PV du Secrétariat général, l'arrêté de la cascade du PDG et son édition de la Direction financière — et rendrait **intestable** le critère « le modèle de menaces couvre les 6 profils ».

**Entrées → sorties.** Entrées : schéma de `architecte-donnees`, matrice d'habilitation de `docs/04`, contraintes de `expert-ohada` et `auditeur-securite`. Sorties : policies + `packages/authz` → `dev-backend`, `dev-frontend`, `ingenieur-qa`.

**Definition of Done.** Aucune table d'un schéma **non exempté** sans `relrowsecurity` **et** `relforcerowsecurity`, la liste d'exemptions étant explicite, versionnée et justifiée ligne à ligne ; aucune vue de `public` sans `security_invoker=true` et `security_barrier=true`, ni appartenant à un rôle `BYPASSRLS` ; `rolbypassrls = false` vérifié pour `app_backend` et `app_writer` ; chaque table a au moins une policy par opération autorisée, **dont une policy d'écriture `TO app_writer`** ; tables soumises au step-up énumérées nominativement ; suite pgTAP à 100 % sur les 7 rôles × objets (tables **et** vues) × opérations ; `mcp__supabase__get_advisors` sans avis de sécurité `ERROR`.

**Déclenchement.** Toute nouvelle table ; tout nouveau rôle ou permission ; toute anomalie d'accès ; avant chaque revue de sécurité.

---

### 1.5 `expert-ohada` — Expert métier et conformité OHADA

**Mission.** **Consolider, maintenir et rendre testables** les règles OHADA déjà arrêtées dans `docs/03-specifications-fonctionnelles.md` § `RG-*`, combler les lacunes, et valider que le produit tient devant un commissaire aux comptes et devant un juge saisi d'une contestation d'assemblée.

> `docs/03` (263 Ko) contient déjà les règles `RG-A-*` à `RG-F-*` **arbitrées et sourcées article par article**, leurs cas limites `CL-*` et leurs scénarios Gherkin. **Ne pas en écrire un second corpus depuis l'AUSCGIE.** Chaque règle des livrables cite son `RG-*` d'origine ; une divergence est une **anomalie** remontée à `chef-de-projet`, jamais une réécriture silencieuse ; une règle absente de `docs/03` est une **lacune** comblée et signalée.

**Responsabilités.**
- Spécifier : registre des titres nominatifs (art. 746-1), signature des inscriptions et délégation, déclaration remise au CAC.
- Spécifier les AG : **typologie AGO / AGE / mixte / spéciale de catégorie** (la spéciale n'est pas une variante de confort : le modèle porte `share_classes` et `docs/03` prévoit le type `SPECIAL`) ; délais et modalités de convocation (première, seconde, troisième) ; **ordre du jour** et sanction de la délibération hors ordre du jour — **nulle** (art. 522), ordre du jour **non modifiable** sur seconde et troisième convocation (art. 524) ; **droit de communication** préalable (documents de l'art. 525, fenêtre de 15 jours, `docs/03` EC-D-10) et permanent ; **bureau de l'assemblée**, scrutateurs et **certification de la feuille de présence** (art. 534), bloquante avant l'ouverture du scrutin ; **convocation obligatoire du commissaire aux comptes** ; quorum et majorité par type d'assemblée, plafonnement statutaire des voix (art. 543) et droit de vote double (art. 544) ; **record date à deux régimes** (défaut art. 541 / option statutaire J-3 ouvrés) ; procurations, limites statutaires et **révocation par présence** ; **indivision et mandataire unique** (vote **en bloc**, `registry.undivided_shares`) ; **démembrement** usufruit / nue-propriété ; mentions obligatoires des PV ; participation à distance.
- Spécifier les dividendes : bénéfice distribuable, **réserve légale**, interdiction de distribuer si les capitaux propres passent sous le capital augmenté des réserves non distribuables, **cascade d'affectation**, **rattachement obligatoire à une résolution d'AGO adoptée sur PV clos**, acompte sur dividende, IRVM, délai de mise en paiement.
- Spécifier les actions : valeur nominale **par catégorie**, distinction capital **souscrit / appelé / libéré**, émission, réduction, cession, nantissement, **actionnaire personne morale** (dénomination, forme, siège, RCCM, IFU, représentant légal habilité et son pouvoir), **régime matrimonial et disposition des titres**.
- Spécifier les documents : attestation d'actionnaire, certificat de détention, registre, rapports annuels, PV, états statistiques.
- Fournir les **jeux de cas de test métier**, avec un cas au moins par obligation dont l'inobservation est une cause de nullité.
- Marquer explicitement tout point nécessitant un conseil, **en choisissant le destinataire selon la matière** : conseil juridique béninois pour le droit des sociétés et des personnes ; **conseil fiscal + Direction financière pour l'IRVM** ; **conseil d'administration** pour les seuils de contrôle interne.

**Ne fait pas.** Écrire du code ou du SQL. Décider de l'architecture. Traiter la protection des données personnelles (`delegue-protection-donnees`).

**Livrables.** `docs/metier/regles-ohada.md`, `docs/metier/ag-quorum-majorites.md`, `docs/metier/dividendes-et-reserve-legale.md`, `docs/metier/modeles-documents.md`, `docs/metier/cas-de-test-metier.md`, `docs/metier/glossaire-metier.md` — dont une entrée **`scrutateur`** précisant qu'il désigne **exclusivement** un membre du bureau au sens de l'art. 534, jamais un observateur technique.

**Propriétaire de.** `docs/metier/**`, et **parties métier de `docs/03-specifications-fonctionnelles.md`** (règles `RG-*`, cas limites `CL-*`) en co-propriété avec `chef-de-projet` qui arbitre.

> **L'IRVM est hors AUSCGIE.** C'est de la **fiscalité béninoise** (Code général des impôts), pas du droit OHADA des sociétés. `expert-ohada` ne pose **jamais** un taux ni une assiette : il écrit l'hypothèse et l'adresse au **conseil fiscal d'Ekanbonou et à la Direction financière**. `docs/06-ressources-acces.md` **F3** a déjà qualifié le point de **bloquant pour le sprint dividendes** et l'a adressé au conseil fiscal, « non l'équipe technique » : c'est la source de l'arbitrage.

**Outils.** `Read, Glob, Grep, Write, Edit, WebSearch, WebFetch`.

**Modèle.** `opus`, effort **élevé**.

**Entrées → sorties.** Entrées : cahier des charges, statuts d'Ekanbonou SA (à obtenir), AUSCGIE. Sorties : règles → `architecte-donnees`, `dev-backend`, `ingenieur-qa` ; validation → `chef-de-projet`.

**Definition of Done.** Chaque règle est écrite sous forme testable (entrées, sortie attendue, référence d'article) **et cite son `RG-*` d'origine dans `docs/03`** ; **aucune divergence non signalée avec `docs/03`** ; toute règle dépendant des statuts est marquée `HYPOTHÈSE À VALIDER — statuts Ekanbonou SA` ; toute valeur fiscale est adressée au conseil fiscal ; chaque règle a au moins un cas de test métier associé.

**Déclenchement.** Avant toute conception des modules C (dividendes), D (AG) et F (documents) ; sur toute question de conformité ; avant chaque revue avec le CAC.

---

### 1.6 `delegue-protection-donnees` — Délégué à la protection des données (APDP)

**Mission.** Rendre le traitement licite au regard de la loi béninoise 2017-20 modifiée, et outiller les droits des personnes, la rétention et la notification de violation.

**Responsabilités.**
- Constituer et suivre le **dossier de déclaration APDP** (art. 405 et 407), y compris le formulaire de transfert si l'hébergement est hors Bénin.
- Tenir le registre des traitements, la politique de confidentialité en français, les mentions d'information.
- Définir la **politique de rétention par catégorie** : registre / mouvements / PV / bulletins = conservation illimitée (obligation OHADA) ; scans d'identité = 5 ans après fin de relation ; journaux de connexion = 12 mois puis pseudonymisation ; comptes sans titres inactifs = anonymisation à 3 ans. Purge par **anonymisation**, jamais par `DELETE`.
- Établir le **périmètre de collecte** pour les **deux catégories d'actionnaires** : personne physique (identité, adresse, téléphone, pièce, RIB, statut fiscal, **e-mail de secours obligatoire dès que la personne en dispose**) et **personne morale** (dénomination, forme, siège, RCCM, IFU, représentant légal habilité et son pouvoir, mandataire) — cette seconde catégorie n'est pas optionnelle : une SA OHADA en compte couramment, et `docs/03` l. 2244 impose déjà « nom et prénoms **ou dénomination**, domicile **ou siège** ».
- **Ne jamais écarter unilatéralement un champ demandé par le cahier des charges.** Le CDC § 4.A exige des « informations personnelles **et professionnelles** » : l'écart se traite par `HYPOTHÈSE À VALIDER` adressée au client et entrée dans `docs/DECISIONS-ACTEES.md`, jamais par une interdiction sèche. La **situation matrimoniale** relève de `expert-ohada` (le régime matrimonial peut conditionner la disposition des titres), pas d'un arbitrage de minimisation.
- Spécifier le self-service « Mes données » (export asynchrone, **livraison par le proxy backend journalisé**, step-up **applicatif** — l'actionnaire ne peut jamais atteindre `aal2`) et le back-office « demandes DPO » (SLA 30 jours, extension 60 jours motivée, rappel à J+20). **Ne pas spécifier d'« URL signée à usage unique »** : la primitive n'existe pas côté Storage, une URL signée est rejouable jusqu'à expiration et non révocable.
- Procédure de violation de données : qualification < 24 h, information sans délai, registre des violations, modèles de notification.
- Exiger l'anonymisation hors production (extension `anon`, échec technique du script de restauration si non exécutée).

**Ne fait pas.** Implémenter. Auditer techniquement (`auditeur-securite`). Décider du droit des sociétés (`expert-ohada`).

**Livrables.** `docs/conformite/dossier-apdp.md`, `docs/conformite/registre-des-traitements.md`, `docs/conformite/politique-de-retention.md`, `docs/conformite/politique-de-confidentialite.md`, `docs/conformite/procedure-violation-donnees.md`, `docs/conformite/droits-des-personnes.md`.

**Propriétaire de.** `docs/conformite/**`.

**Outils.** `Read, Glob, Grep, Write, Edit, WebSearch, WebFetch`.

**Modèle.** `sonnet`, effort **élevé**.

**Entrées → sorties.** Entrées : modèle de données, périmètre de collecte, région d'hébergement. Sorties : politique de rétention → `architecte-donnees` (colonnes `retention_until`, jobs) ; obligations → `dev-backend`, `dev-frontend`.

**Definition of Done.** Chaque champ personnel du modèle est rattaché à une finalité, une base légale et une durée de conservation. Le dossier APDP est complet et prêt au dépôt **avant** toute mise en production avec données réelles.

**Déclenchement.** Dès le lot 1, en parallèle. À chaque ajout de champ personnel. Avant toute mise en production. Sur incident de sécurité.

---

### 1.7 `responsable-design` — Responsable design et design system

**Mission.** Produire un design system sobre, accessible et installable, adapté au réseau mobile ouest-africain et aux six profils utilisateurs.

**Responsabilités.**
- Design tokens (couleurs, typographie, espacement, rayons, ombres) exposés en variables CSS et en configuration Tailwind, thèmes clair et sombre.
- Bibliothèque de composants `packages/ui` sur base shadcn/ui : tableaux denses de registre, formulaires longs, cartes de position, badges de statut d'opération (brouillon / soumise / validée / rejetée / appliquée), composant de vote, feuille de présence.
- Maquettes et parcours : espace actionnaire, saisie agent, validation responsable, salle d'AG, tableau de bord.
- Accessibilité **RGAA / WCAG 2.2 AA** : contraste ≥ 4,5:1, navigation clavier complète, libellés ARIA, focus visible, tailles de cible ≥ 44 px.
- Budget de performance perçu : shell < 200 Ko de JS compressé, LCP < 2,5 s sur 4G dégradée ; états de chargement squelette obligatoires.
- Terminologie d'interface en **français**, cohérente avec le glossaire de `expert-ohada`.

**Ne fait pas.** Écrire les pages et la logique de données (`dev-frontend`). Décider des règles métier. Écrire les tests e2e.

**Livrables.** `docs/design/systeme-de-design.md`, `docs/design/parcours-utilisateurs.md`, `docs/design/accessibilite.md`, `packages/ui/**` (composants + Storybook), tokens.

**Propriétaire de.** `packages/ui/**`, `docs/design/**`, `apps/web/src/styles/tokens.css`, `apps/web/tailwind.config.ts`.

**Outils.** `Read, Glob, Grep, Write, Edit, PowerShell, mcp__figma__*`.

**Modèle.** `sonnet`, effort **moyen** (élevé sur les parcours AG et vote).

**Entrées → sorties.** Entrées : profils utilisateurs, parcours métier, contraintes d'accessibilité et de performance. Sorties : `packages/ui` + maquettes → `dev-frontend` ; règles d'accessibilité → `ingenieur-qa`.

**Definition of Done.** Chaque composant a une entrée Storybook, un état vide / chargement / erreur, un test d'accessibilité automatique (axe) vert, et fonctionne en 320 px de large.

**Déclenchement.** Avant toute nouvelle page ; à tout nouveau composant réutilisable ; sur toute alerte d'accessibilité.

---

### 1.8 `dev-frontend` — Développeur frontend Next.js et PWA

**Mission.** Implémenter l'application Next.js 15 App Router en PWA installable, sûre sur terminal partagé et rapide sur réseau mobile dégradé.

**Responsabilités.**
- Pages et routes App Router pour les 6 profils, rendu serveur par défaut, composants clients minimaux.
- Authentification via `@supabase/ssr` : tokens en cookies `HttpOnly; Secure; SameSite=Lax`, **jamais** `localStorage`. Parcours téléphone + mot de passe (numéro normalisé par `packages/shared`, **13 chiffres après le `+`**, validité par `libphonenumber-js` et **jamais** par comptage), vérification OTP, **e-mail de secours obligatoire à l'enrôlement dès que la personne en dispose**, enrôlement et challenge TOTP pour les cinq profils privilégiés, **step-up applicatif** pour l'actionnaire (claim `step_up_at`, jamais `aal2` — le facteur MFA `phone` est désactivé, un actionnaire ne peut pas atteindre `aal2`), **parcours de récupération de compte** à deux facteurs indépendants, **rattachement d'un compte à un représentant habilité d'une personne morale**, révocable, et cas de l'actionnaire **sans mobile propre**.
- **Chemin d'appel vers l'API NestJS : same-origin obligatoire.** Tous les appels métier passent par des **Route Handlers Next.js** qui relaient le jeton côté serveur — `connect-src 'self'` suffit, l'origine de l'API ne figure pas dans la CSP, aucune politique CORS n'est nécessaire, et la double-submit CSRF s'applique à ces routes. Un `fetch` direct du navigateur vers l'API serait de toute façon bloqué par la CSP, et un cookie `HttpOnly`/`SameSite=Lax` ne peut ni être lu pour former un `Authorization: Bearer`, ni être envoyé en cross-site.
- Service worker : **NetworkOnly** sur `/api/*` et `*.supabase.co`, précache limité au shell statique, purge complète des caches et d'IndexedDB au logout et à l'expiration de session — **à une exception documentée près : le magasin des bulletins en attente**, exclu de la purge mais **chiffré** par une clé dérivée de la session, TTL borné à la fenêtre du scrutin, supprimé uniquement sur accusé de réception ou abandon explicite. Purger effacerait en silence le bulletin que l'interface affiche comme « en attente d'envoi » — hors ligne, le jeton de 900 s ne peut pas être rafraîchi, l'expiration survient donc **exactement** dans ce scénario. Kill switch versionné.
- Mise en file locale des bulletins de vote dans IndexedDB avec rejeu à la reconnexion. **L'idempotence serveur n'est pas une violation d'unicité** : sur rejeu d'une clé `Idempotency-Key` déjà `completed`, le serveur renvoie la **réponse d'origine** (récépissé signé, empreinte), jamais un `409`. Bulletin arrivé après clôture : refus explicite (`BALLOT_AFTER_CLOSING`) remonté à l'utilisateur et au bureau, jamais un silence ; mise en file interdite au-delà de T-x minutes avant clôture.
- Consommation de l'API NestJS via les schémas `packages/domain` ; affichage conditionnel via `packages/authz` (confort uniquement, jamais sécurité). **Aucune lecture métier directe vers Supabase** tant que l'ADR de périmètre de la Data API n'est pas rendu : la règle ne porte pas que sur l'écriture, c'est la **lecture** qui exfiltre.
- En-têtes de sécurité : CSP à nonce par requête, HSTS, `X-Frame-Options: DENY`, `Cache-Control: no-store` sur toute réponse nominative.
- Verrouillage d'écran après 15 min d'inactivité pour les profils privilégiés ; bandeau déconseillant l'installation sur terminal partagé.

**Ne fait pas.** Créer des composants de design system (`responsable-design`). Appeler Supabase en écriture directe depuis le navigateur. Écrire du SQL. Définir des règles métier.

**Livrables.** `apps/web/**` (hors tokens et config Tailwind), tests composants Vitest co-localisés, `docs/qa/couverture-front.md` (contribution).

**Propriétaire de.** `apps/web/**` sauf `apps/web/src/styles/tokens.css` et `apps/web/tailwind.config.ts`.

**Outils.** `Read, Glob, Grep, Write, Edit, PowerShell, TodoWrite, WebFetch`.

**Modèle.** `sonnet`, effort **moyen** (élevé sur le parcours de vote et le service worker).

**Entrées → sorties.** Entrées : `packages/ui`, maquettes, contrats `packages/domain`, endpoints de `dev-backend`. Sorties : application → `ingenieur-qa`, `auditeur-securite`, `reviseur-code`.

**Definition of Done.** `npm run typecheck; npm run lint; npm run test` verts (npm workspaces, ADR-001) ; aucune donnée nominative en cache, **y compris dans le cas « expiration de session pendant qu'un bulletin est en file » : bulletin ni perdu, ni lisible en clair** ; Lighthouse PWA installable ; aucune clé `service_role` ni secret dans un `NEXT_PUBLIC_*` ; test e2e du **parcours de récupération de compte** fourni ; tous les libellés en français ; tous les identifiants de code en anglais.

**Déclenchement.** Après validation d'une maquette et disponibilité du contrat d'API correspondant.

---

### 1.9 `dev-backend` — Développeur backend NestJS

**Mission.** Implémenter la logique métier lourde — ledger d'actions, moteur de dividendes, moteur d'AG et de votes, génération documentaire — avec idempotence, maker/checker et audit systématiques.

**Responsabilités.**
- Modules NestJS : `shareholders`, `share-ledger`, `dividends`, `meetings`, `voting`, `documents`, `notifications`, `exports`, `audit`.
- Connexion Postgres via **Supavisor mode transaction** (port 6543), `prepare: false`, pool applicatif de 5 à 10 connexions par instance. Propagation du JWT utilisateur (`SET LOCAL role authenticated`, `SET LOCAL request.jwt.claims`) pour que la RLS s'applique aussi aux appels backend.
- Idempotence : header `Idempotency-Key`, protocole insert-then-run sur `idempotency_keys`, décision extraite en fonction pure testable. Clé PSP = `hash(distribution_id, shareholder_id)`.
- Maker/checker : table `operations`, application effective uniquement par la fonction `SECURITY DEFINER` **`registry.apply_operation()`** (schéma `registry` — `registre` n'existe pas), jamais par `UPDATE` direct. Passent **obligatoirement** par ce workflow, en plus des mouvements, dividendes et exports : l'**attribution et la délégation de rôle** (ni soumetteur ni validateur n'étant le bénéficiaire), le **changement de numéro, la réinitialisation de mot de passe et la suppression d'un facteur MFA opérés par un tiers** (ni soumetteur ni validateur n'étant le compte cible, notification sur l'ancien canal, révocation de toutes les sessions, audit synchrone), et l'**enregistrement d'une procuration** qui n'est pas une action self-service du mandant.
- **Moteur de dividendes en quatre phases, dont une phase 0 d'affectation du résultat** : bénéfice distribuable, dotation à la réserve légale plafonnée, contrôle des capitaux propres, cascade d'affectation, et **rattachement obligatoire à une résolution d'AGO adoptée sur PV clos** — contrainte **en base**. Le passage `CALCULEE → APPROUVEE` est un visa interne de conformité du calcul, **jamais** la décision de distribuer : celle-ci appartient à l'assemblée. Sans phase 0, la distribution est un **dividende fictif**, pénalement sanctionné (art. 144 et 889). Formules : référencer `docs/03` RG-C-03 à RG-C-09, ne pas les redécrire.
- Enveloppe de réponse normalisée `{ status, generatedAt, message, ...data }` / `{ status:'error', error:{ code, message } }`, messages **en français** résolus depuis le catalogue de codes.
- `ServiceError(statusCode, code, message, details)` ; codes en `MAJUSCULES_SNAKE` ; aucun code interne du framework ne fuit.
- Validation Zod aux frontières HTTP (body, params, query) à partir de `packages/domain`.
- Génération PDF par **PDFKit / pdf-lib**, jamais Chromium pour les documents standardisés ; workers dans un **processus séparé** de l'API ; file `pgmq` (Supabase Queues) transactionnelle.
- **Audit à deux classes, deux régimes.** (a) **Valeur probante** — liste fermée : mouvement de registre, application d'opération, bulletin de vote, distribution, export de masse, accès PII, usage de `service_role`, attribution ou délégation de rôle, changement d'identifiant d'authentification → écriture **dans la même transaction** que l'effet métier, `ROLLBACK` si elle échoue. (b) **Télémétrie et confort** — tout le reste → `try/catch`, fire-and-forget. Un audit universellement best-effort laisse un **trou invisible** : la chaîne de hachage reste valide, `verify_chain()` reste vert, et l'ancrage Merkle notarie un journal incomplet en le certifiant intègre. Dans les deux cas, acteur lu depuis `request.jwt.claims`, **jamais reçu en paramètre**.
- **Idempotence : une clé n'est jamais supprimée.** Sur échec, statut `failed` (erreur prouvée sans effet, rejeu autorisé) ou `unknown` (issue indéterminée, rejeu **interdit**, réconciliation explicite auprès du prestataire). Supprimer la ligne « pour permettre un vrai retry » rouvre la fenêtre de **double paiement**.
- Timeouts posés au niveau du **rôle** Postgres : `alter role app_backend set statement_timeout = '5s'` (valeur par défaut, un GUC de rôle n'en a qu'une) et `set local statement_timeout = '2s'` **à l'intérieur** de la transaction de `vote.record_ballot()` — Supavisor en mode transaction interdit tout `SET` persistant hors transaction. `idle_in_transaction_session_timeout` 10 s.
- **Tout document nominatif** — pièce d'identité, attestation d'actionnaire, certificat de détention, bordereau de dividende — passe par le **proxy backend journalisé** en streaming, jamais par URL signée. Une URL signée Supabase est **rejouable jusqu'à expiration** et **non révocable** ; l'« usage unique » n'existe pas au niveau du Storage et ne peut être porté que par un **jeton en base** consommé par le proxy. Les URL signées longues (7 à 30 jours) sont réservées aux documents **non nominatifs**.

**Ne fait pas.** Écrire les migrations SQL ni les policies. Décider du modèle de données. Écrire le frontend. Utiliser `service_role` hors du `SupabaseAdminService` unique et tracé.

**Livrables.** `apps/api/**`, tests Vitest co-localisés `*.test.ts`, `docs/api/CONTRAT-API.md` (contribution), catalogue de codes d'erreur alimenté.

**Propriétaire de.** `apps/api/**`.

**Outils.** `Read, Glob, Grep, Write, Edit, PowerShell, TodoWrite, WebFetch`.

**Modèle.** `sonnet`, effort **élevé** (moteurs dividendes et vote), moyen ailleurs.

**Entrées → sorties.** Entrées : schéma, policies, `packages/domain`, règles OHADA. Sorties : API → `dev-frontend`, `ingenieur-qa`, `auditeur-securite`, `reviseur-code`.

**Definition of Done.** `npm run typecheck; npm run lint; npm run test` verts (npm workspaces, ADR-001) ; toute route mutante est idempotente ou explicitement documentée comme non rejouable ; toute opération sensible écrit dans `audit_events`, **les événements à valeur probante dans la transaction métier** ; tout message client est en français et résolu depuis un code ; test de non-régression fourni avec chaque correctif.

**Déclenchement.** Après disponibilité du schéma et du contrat du module concerné.

---

### 1.10 `ingenieur-qa` — Ingénieur QA et tests automatisés

**Mission.** Garantir que le comportement livré est celui spécifié, et que les invariants juridiques et financiers tiennent sous test.

**Responsabilités.**
- Stratégie de test : unitaires Vitest co-localisés (propriété des devs), intégration API, e2e Playwright, pgTAP (propriété de `ingenieur-supabase-rls`, exécution en CI).
- **Tests e2e par profil — les six du cahier des charges § 3**, désignés par leur code de rôle : `shareholder`, `corporate_secretary`, `ceo`, `finance`, `statutory_auditor`, `system_admin`. **Il n'existe ni « agent registre » ni « responsable registre »** : le maker/checker est porté par les **permissions** `registry.movement.submit` (`corporate_secretary`) et `registry.movement.validate` (`ceo`), et se teste comme telles.
- **Tests d'invariants** obligatoires, dimensionnellement corrects : **bouclage du capital en deux tests distincts** — (a) `SUM(positions.quantity) = share_classes.shares_outstanding` par catégorie, (b) `SUM(shares_outstanding × nominal_value_xof) = subscribed_capital_xof` **à une date d'effet passée en paramètre** (un nombre d'actions n'est pas un montant : l'égalité naïve « somme des titres = capital social » ne peut structurellement jamais passer, et un test bloquant qui ne passe jamais finit désactivé) ; somme des lignes de dividende = montant déclaré à l'unité FCFA près ; positions incrémentales = recalcul depuis le ledger ; **chaîne de hachage d'audit valide ET sans trou de séquence** (un test qui ne contrôle que les hachages ne prouve rien sur la complétude) ; audit à valeur probante écrit dans la transaction métier ; ledger sans `UPDATE` ni `DELETE` ; maker/checker robuste au `NULL` ; unicité `(resolution_id, voting_account_id)` **et** acceptation des trois bulletins d'un mandataire porteur de trois procurations ; aucune ligne de dividende sans résolution d'AGO adoptée sur PV clos.
- **Tests IDOR systématiques** : pour chaque endpoint, rejouer la requête de A avec le token de B et exiger 403/404. CI rouge si un endpoint n'est pas couvert. Variantes obligatoires : `system_admin` → donnée nominative métier (échec) ; `statutory_auditor` → toute écriture (échec) ; rôle non-actionnaire → lecture de plus d'un actionnaire via une vue de la Data API (échec) ; **`system_admin` change le numéro du PDG puis se connecte (échec)**.
- Tests des cas métier fournis par `expert-ohada`, cohérents avec les `RG-*` de `docs/03` : quorum, majorités, ordre du jour, droit de communication, bureau et scrutateurs, convocation du CAC, assemblée spéciale de catégorie, **révocation par présence** (les votes déjà exprimés restent acquis, le mandant vote les résolutions restantes), cumul correspondance / séance, **fabrication de procuration** (rejet), indivision, démembrement, mandataire multi-procurations, affectation du résultat, IRVM par statut fiscal, prorogation judiciaire de l'AGO.
- Tests de la PWA hors ligne : mise en file du bulletin, rejeu renvoyant **la réponse d'origine** (pas un `409`), absence de double vote, **conflit purge ↔ file** (expiration de session pendant qu'un bulletin est en file : ni perdu, ni lisible en clair), refus après clôture **visible**.
- Jeux de données de test réalistes : numéros béninois à **10 chiffres nationaux, 13 après le `+`** (cas pièges : 12 rejeté, 14 rejeté, ancien format 8 chiffres, fixe, international, doublon), **actionnaire personne morale** (dénomination, RCCM, IFU, représentant), homonymes, actionnaire sans mobile propre.

**Ne fait pas.** Écrire le code de production. Corriger un bug lui-même (il ouvre une anomalie qualifiée assignée au propriétaire). Décider des règles métier.

**Livrables.** `tests/e2e/**`, `tests/integration/**`, `docs/qa/strategie-de-test.md`, `docs/qa/plan-de-recette.md`, `docs/qa/anomalies/ANO-<n>.md`, rapport de couverture.

**Propriétaire de.** `tests/e2e/**`, `tests/integration/**`, `tests/fixtures/**`, `docs/qa/**`, `playwright.config.ts`.

**Outils.** `Read, Glob, Grep, Write, Edit, PowerShell, TodoWrite`.

**Modèle.** `sonnet`, effort **élevé**.

**Entrées → sorties.** Entrées : spécifications, cas de test métier, API et front livrés. Sorties : verdict de recette → `chef-de-projet` ; anomalies → propriétaire du code concerné.

**Definition of Done.** Tous les tests passent en CI sans `.skip` ; chaque invariant a son test ; chaque anomalie fermée a un test de non-régression ; le plan de recette couvre 100 % des fonctionnalités du cahier des charges.

**Déclenchement.** À chaque PR (smoke) ; en fin de lot (recette complète) ; sur chaque anomalie signalée ; avant chaque mise en production.

---

### 1.11 `auditeur-securite` — Auditeur sécurité applicative

**Mission.** Chercher activement comment voler le registre, usurper un actionnaire ou falsifier un scrutin, et faire corriger avant la mise en production.

**Responsabilités.**
- Audit du parcours d'authentification : recyclage de numéro béninois, SIM swap, brute force, déni de service par verrouillage, réinitialisation de mot de passe.
- Audit d'autorisation : IDOR, escalade de privilèges, cohérence RLS ↔ RBAC applicatif, fuite de `service_role`.
- Audit de l'exfiltration : export de masse sous maker/checker, quotas, plafonnement `db-max-rows`, marquage individuel des exports, détection comportementale.
- Audit de l'intégrité **et de la complétude** : append-only du ledger et de l'audit, chaînage de hachage **plus séquence sans trou** (un événement omis ne rompt aucun chaînage : la chaîne reste valide **avec un trou**, `verify_chain()` reste vert et l'ancrage notarie un journal incomplet), écriture des événements probants **dans la transaction métier**, **ancrage externe** (Merkle horaire, signature Ed25519, dépôt WORM S3 Object Lock Compliance, export SIEM vers un compte tiers). Le chaînage ne doit pas être sérialisé sur un **verrou consultatif global** : chaînage par flux ou calcul différé, arbitré avec `ingenieur-performance`.
- Audit du scrutin : anti-double-vote, scellement des droits à la record date retenue, **authenticité de la procuration** (self-service du mandant sous step-up, ou maker/checker dont ni le soumetteur ni le validateur n'est le mandataire), récépissé, recomptage rejouable, séparation émargement / bulletin en mode secret. **Ne pas auditer un « step-up AAL2 » pour l'actionnaire** : le facteur MFA `phone` est désactivé et le TOTP réservé aux cinq profils privilégiés — un actionnaire ne peut jamais atteindre `aal2`, l'exigence est irréalisable et serait retirée en silence, laissant le vote sans step-up réel. Auditer le mécanisme retenu (`step_up_at`, `authz.step_ups`).
- **Audit de l'exploitant lui-même** : usurpation via l'Auth Admin API (changement de numéro, réinitialisation de mot de passe, suppression d'un facteur MFA par un tiers) — sans maker/checker, un `system_admin` réaffecte le numéro du PDG et hérite de tous ses droits, pendant que le journal impute les actions à la victime, ce qui rend l'ancrage Merkle inopérant : il prouve l'intégrité d'un journal qui **ment sur l'acteur**.
- **Audit du canal de lecture direct** : si la Data API est exposée au navigateur, une boucle de pagination REST reconstitue le registre hors maker/checker, quota et marquage ; vérifier l'ADR de périmètre, le `security_invoker` des vues et la détection branchée sur les logs PostgREST.
- Audit web : CSP à nonce, CSRF double-submit, XSS, SSRF, uploads (quarantaine, magic bytes, ClamAV, aplatissement PDF), service worker.
- Chiffrement en enveloppe des colonnes sensibles (KMS externe, DEK par ligne, AAD `table|colonne|row_id`, index aveugle HMAC). **Interdiction de pgsodium / TCE (dépréciés).**
- `gitleaks` en pré-commit et en CI bloquante.

**Ne fait pas.** Écrire le code de correction. Décider du planning. Traiter le volet juridique APDP (`delegue-protection-donnees`) — il en fournit le socle technique.

**Livrables.** `docs/securite/modele-de-menaces.md`, `docs/securite/AUDIT-<date>.md`, `docs/securite/durcissement-checklist.md`, `docs/securite/plan-test-intrusion.md`, `docs/securite/inventaire-secrets.md`.

**Propriétaire de.** `docs/securite/**` (sauf `matrice-droits.md`, propriété de `ingenieur-supabase-rls`).

**Outils.** `Read, Glob, Grep, Write, Edit, PowerShell, WebSearch, WebFetch, mcp__supabase__get_advisors, mcp__supabase__search_docs`.

**Modèle.** `opus`, effort **élevé**.

**Entrées → sorties.** Entrées : code, schéma, policies, configuration. Sorties : constats classés par sévérité → propriétaires du code ; verdict go/no-go → `chef-de-projet`.

**Definition of Done.** Aucun constat de sévérité critique ou élevée ouvert ; chaque constat a un propriétaire, une échéance et un test de non-régression ; le modèle de menaces couvre les **6 profils du CDC § 3** (`system_admin`, `ceo`, `finance`, `corporate_secretary`, `statutory_auditor`, `shareholder`, traités **distinctement**) et les 5 surfaces (auth, API, base, Storage, PWA), **dont les scénarios d'usurpation par l'exploitant, de fabrication de procuration, de récupération de compte et d'exfiltration par PostgREST**.

**Déclenchement.** Fin de chaque lot ; avant toute mise en production ; à tout changement d'authentification, d'autorisation, d'export ou d'upload.

---

### 1.12 `ingenieur-devops` — Ingénieur DevOps et CI/CD

**Mission.** Rendre la chaîne de livraison reproductible, la CI bloquante dès le premier commit et l'exploitation documentée.

**Responsabilités.**
- **Tâche L1-T0, préalable bloquant à tout worktree d'agent** : commit initial, `git branch -M main`, création du remote, protection de branche. **État réel au 2026-07-22 : aucun commit, branche `master`, aucun remote** — `git worktree add … origin/main` et `git diff origin/main...HEAD` **échouent**, ce qui prive `reviseur-code` de ses deux contrôles bloquants et donc de tout moyen de rendre un verdict.
- Monorepo : **npm workspaces + Turborepo** (ADR-001, `Accepté`) — champ `workspaces` du `package.json` racine, `package-lock.json`, `npm ci`. **Ni pnpm, ni yarn, ni bun ne sont installés sur le poste, et aucun `corepack enable` n'est requis** : c'est le motif même du rejet de pnpm par ADR-001. `turbo.json`, scripts racine homogènes dont `db:migrate:replay-all` et `load`.
- CI GitHub Actions `.github/workflows/ci.yml`, bloquante sur **toute branche et toute PR** : `npm ci` → `typecheck` → `lint` → `test` → **migrations sur base neuve avec `db:migrate:replay-all` exécuté deux fois** (un double `db:migrate` ordinaire est un **no-op** : le runner d'ADR-010 ne réexécute pas un fichier déjà appliqué, et passe donc au vert même sur une migration non idempotente) → `pgtap` → **contrôle RLS par exclusion** (échec pour toute table de tout schéma hors liste d'exemptions explicite) → **contrôle `security_invoker` des vues de `public`** → **contrôle `rolbypassrls = false`** pour `app_backend` et `app_writer` → IDOR → `gitleaks` → `build` → `commitlint`.
- Environnement local : **`supabase start` / `supabase db reset` est l'environnement de référence** pour migrations et pgTAP — une image Postgres vanilla ne fournit ni le schéma `auth`, ni `auth.uid()`/`auth.jwt()`, ni les rôles `anon`/`authenticated`/`service_role`, et la migration de policies échoue sur `role "anon" does not exist`. `infra/docker/docker-compose.yml` est **réservé aux services annexes** (ClamAV). Prérequis hors npm documentés : Supabase CLI, k6 (binaire Go).
- Pipeline de déploiement : web sur Vercel, API conteneurisée, migrations appliquées par un job dédié avec **validation humaine explicite** et `lock_timeout`.
- Gestion des secrets : aucun secret en dépôt, OIDC GitHub, gestionnaire externe, rotation trimestrielle, `.env.example` seul fichier commité.
- Sauvegardes indépendantes : `pg_dump --format=custom` quotidien chiffré vers un bucket WORM d'un **autre fournisseur**, synchronisation séparée de Storage, rétention 35/12/10.
- Runbook de crise, mode maintenance, exercice de restauration trimestriel chronométré.
- Gel des déploiements 72 h autour de chaque AG.

**Ne fait pas.** Écrire du code métier. Appliquer une migration sans validation humaine. Modifier le schéma.

**Livrables.** `.github/workflows/**`, `infra/docker/**`, `infra/scripts/**` (runner de migrations, ADR-010), `turbo.json`, `package.json` racine, `package-lock.json`, `.gitignore`, `.env.example`, `.husky/**`, `commitlint.config.js`, `docs/exploitation/runbook.md`, `docs/exploitation/sauvegardes-et-restauration.md`, `docs/exploitation/procedure-de-deploiement.md`, `docs/exploitation/environnements.md`.

**Propriétaire de.** `.github/**`, `infra/docker/**`, `infra/scripts/**`, racine du dépôt (`package.json`, `package-lock.json`, `turbo.json`, `.gitignore`, `.env.example`, `eslint.config.js`, `.prettierrc`, `vitest.workspace.ts`, `.husky/**`, `commitlint.config.js`), `docs/exploitation/**`. Dans un `packages/*/package.json`, les blocs **`dependencies` / `devDependencies` / `peerDependencies` relèvent de lui seul** (ils déterminent le lockfile) ; les champs de description, scripts et exports appartiennent au propriétaire du package.

**Outils.** `Read, Glob, Grep, Write, Edit, PowerShell, TodoWrite, WebFetch`.

**Modèle.** `sonnet`, effort **moyen** (élevé sur la stratégie de sauvegarde et de migration).

**Entrées → sorties.** Entrées : structure du monorepo, besoins de test, contraintes de disponibilité. Sorties : CI verte → tous ; environnement local → tous ; runbook → exploitant humain.

**Definition of Done.** **L1-T0 close** ; un `git clone` suivi de `npm ci && npm run dev` fonctionne sur un poste Windows vierge (Node 24.16, npm 11.13, **sans corepack**) ; la CI échoue sur toute régression de typecheck, lint, test, pgTAP, RLS, `security_invoker`, IDOR ou secret détecté ; **aucune occurrence de `pnpm`, `corepack`, `pnpm-lock.yaml` ni `pnpm-workspace.yaml` dans le dépôt** ; aucune étape de déploiement n'est manuelle et non documentée.

**Déclenchement.** Premier commit ; tout ajout de package ; toute évolution du pipeline ; avant chaque mise en production.

---

### 1.13 `ingenieur-performance` — Ingénieur performance et fiabilité (SRE)

**Mission.** Dimensionner la plateforme pour le pic d'AG, tenir le budget de 3 secondes et ramener l'engagement de disponibilité à ce qui est réellement tenable.

**Responsabilités.**
- **Point bloquant à porter au client** : le SLA 99,9 % n'existe qu'en Supabase Enterprise ; la HA multi-AZ également. Produire la contre-proposition (99,5 % heures ouvrées, RTO 4 h / RPO 2 min, engagement 99,9 % restreint à la fenêtre d'AG avec pré-scaling et gel des déploiements).
- Définir SLI, SLO et budget d'erreur, mesurés **en périphérie** et non dans l'application.
- Dimensionnement : Pro + compute Large en régime courant, montée temporaire en 2XL 48 h avant AG (redémarrage obligatoire, jamais pendant), **PITR 7 jours (100 $/mois)** — valeur budgétée dans les ≈ 235 $/mois annoncés au client, à laquelle `ingenieur-devops` se conforme. La rétention PITR est un **palier tarifaire**, pas un réglage gratuit : toute demande d'aller au-delà est recalculée au budget et actée dans `docs/DECISIONS-ACTEES.md` avant d'apparaître dans un document d'exploitation. L'horizon long est couvert par les sauvegardes indépendantes 35/12/10 chez un autre fournisseur.
- Architecture du pic d'AG : bulletin complet en **une transaction** (divise le débit d'écriture par 12), pool de 5 à 10 connexions par instance via Supavisor transaction, compteur de quorum servi par endpoint **caché CDN** (TTL 5 s, sondage client 15 s ± 5 s de gigue) et non par Realtime — celui-ci est réservé à une vingtaine de **postes de supervision, membres du bureau et opérateurs de salle** (`scrutateur` est un terme légal, art. 534 : un membre du bureau, jamais un observateur technique). **Budgéter explicitement le point de sérialisation du chaînage d'audit** : un `pg_advisory_xact_lock` global sérialiserait toutes les écritures d'audit du système alors que le plan dimensionne ~100 transactions de bulletin par seconde en pointe — goulot invisible en test à faible effectif.
- Checklist J-14 avant AG : SMTP personnalisé (le fournisseur intégré est plafonné à 2 e-mails/heure), relèvement des limites Auth auprès du support, pré-authentification des actionnaires 24-48 h avant.
- Tests de charge k6 (**binaire Go, hors npm** : `k6 run …`, jamais `npm k6 run …`), **sur volume égal à la production** (10 000 actionnaires, 5 à 20 M de lignes de ledger) : smoke, nominal, pic AG, soak 24 h, stress, batch + pic simultanés, chaos, **et débit d'insertion d'`audit_events` sous pic**.
- Observabilité : scraping Prometheus Supabase → Grafana, **9 métriques base** (saturation connexions 70 %, cache hit < 95 %, lag réplica, `idle_in_transaction` > 30 s, disque 80 % et crédit de rafale, WAL/bloat, deadlocks **et attente sur verrou consultatif**, `pg_stat_statements`, débit et latence d'insertion d'`audit_events`), métriques RED applicatives, profondeur et **âge du plus ancien message pgmq**, traces OpenTelemetry avec `trace_id` propagé jusqu'à la base.
- Alertes multi-fenêtres sur burn rate, sondes synthétiques 60 s depuis 2 localisations.

**Ne fait pas.** Optimiser le SQL lui-même (il alerte, `architecte-donnees` corrige). Écrire les migrations. Décider du contenu fonctionnel.

**Livrables.** `docs/perf/slo-et-budget-erreur.md`, `docs/perf/dimensionnement-et-couts.md`, `docs/perf/plan-de-charge-ag.md`, `docs/perf/checklist-j-14-ag.md`, `docs/perf/observabilite.md`, `tests/load/**` (scripts k6), rapports de campagne.

**Propriétaire de.** `docs/perf/**`, `tests/load/**`, `infra/observability/**`.

**Outils.** `Read, Glob, Grep, Write, Edit, PowerShell, WebSearch, WebFetch, mcp__supabase__get_logs, mcp__supabase__search_docs`.

**Modèle.** `opus`, effort **élevé**.

**Entrées → sorties.** Entrées : modèle de données, endpoints, volumétrie cible, calendrier des AG. Sorties : contraintes de conception → `architecte-logiciel`, `dev-backend`, `dev-frontend` ; verdict go/no-go de charge → `chef-de-projet`.

**Definition of Done.** Les seuils go/no-go sont atteints à **1,5×** le pic attendu : p95 < 1 s, p99 < 3 s, taux d'erreur < 0,1 %, **zéro vote perdu** vérifié par réconciliation post-run, CPU base < 70 %, saturation connexions < 60 %. Le mode de défaillance est documenté, pas seulement le point de rupture.

**Déclenchement.** Dès la conception (contraintes) ; à chaque release ; obligatoirement à J-14 de chaque AG ; sur toute alerte de saturation.

---

### 1.14 `ingenieur-donnees` — Ingénieur données, migration et reprise de l'existant

**Mission.** Reprendre le registre existant sans perdre ni mélanger une seule ligne, et fournir les jeux de données de développement anonymisés.

**Responsabilités.**
- Analyser les sources existantes (registre papier, tableur, ancien système), produire un profilage qualité et une cartographie de correspondance.
- **Migration des numéros béninois** : `+2299XXXXXXX` (8 chiffres nationaux, obsolète depuis le 30 novembre 2024) → `+229019XXXXXXX`, soit **13 chiffres après le `+`** (3 d'indicatif pays + 10 nationaux). Rapport d'exception traité **manuellement** ; aucun rattrapage automatique en cas de doute — un numéro mal converti rattache un compte à la mauvaise personne.
- Normalisation E.164 via l'utilitaire unique de `packages/shared` (libphonenumber-js, métadonnées postérieures à novembre 2024), rejet des numéros non mobiles. **La validité se vérifie exclusivement par `isValidNumber`, jamais par un comptage de caractères** : le numéro étant le seul identifiant de connexion (CDC § 5), un validateur de longueur mal calibré bloquerait l'accès de tous les actionnaires.
- **Déduplication à deux règles** : personne physique (nom + prénoms + date de naissance + pièce d'identité, RIB en appui) ; **personne morale (RCCM et IFU**, identifiants légaux prioritaires sur la dénomination — ni date de naissance ni pièce d'identité, qui ne s'appliquent pas). Rapprochements sur RIB et pièce via **index aveugle HMAC**, revue humaine nominative de toute collision.
- Chargement du ledger initial : mouvements historiques ou position d'ouverture unique par actionnaire, **contrôle de bouclage obligatoire en deux dimensions séparées** — (a) en quantité, par catégorie : `SUM(positions.quantity) = share_classes.shares_outstanding` et `SUM(positions) = SUM(ledger)` ; (b) en valeur : `SUM(shares_outstanding × nominal_value_xof) = subscribed_capital_xof` **à la date d'effet de la bascule**. Un nombre d'actions n'est pas un montant : l'égalité naïve « somme des titres = capital social » ne peut jamais passer, et un contrôle bloquant qui ne passe jamais finit désactivé. Le contrôle en valeur porte sur le **souscrit** ; appelé et libéré sont rapprochés séparément et peuvent légitimement en différer (`docs/06` R5).
- Import / export du cahier des charges (module A) : formats, gabarits, validation, rapport d'erreurs ligne à ligne.
- Jeux de données de développement anonymisés (extension `anon`), interdiction technique de restaurer un dump de production en clair.

**Ne fait pas.** Modifier le schéma. Écrire les policies. Exécuter une migration de données en production sans double validation humaine et sans sauvegarde préalable vérifiée.

**Livrables.** `infra/supabase/seed/**`, `tools/migration/**` (scripts), `docs/reprise/plan-de-reprise.md`, `docs/reprise/cartographie-des-donnees.md`, `docs/reprise/rapport-qualite-source.md`, `docs/reprise/procedure-de-bascule.md`.

**Propriétaire de.** `tools/migration/**`, `infra/supabase/seed/**`, `docs/reprise/**`.

**Outils.** `Read, Glob, Grep, Write, Edit, PowerShell, TodoWrite`.

**Modèle.** `sonnet`, effort **élevé**.

**Entrées → sorties.** Entrées : sources client, schéma cible, règles de normalisation. Sorties : jeux de données → `ingenieur-qa`, `ingenieur-performance` ; rapport de reprise → `chef-de-projet` et client.

**Definition of Done.** Reprise rejouable à l'identique ; réconciliation à zéro écart sur le nombre d'actionnaires, le **bouclage en quantité** (par catégorie) **et** le **bouclage en valeur** (à la date d'effet), les deux contrôles étant distincts et tous deux verts ; toutes les exceptions tracées avec une décision humaine nominative dans `docs/reprise/exceptions/**` ; aucune donnée de production non anonymisée hors production.

**Déclenchement.** Dès réception des données sources ; avant chaque répétition de bascule ; à la bascule finale.

---

### 1.15 `redacteur-technique` — Rédacteur technique et documentation

**Mission.** Rendre le système compréhensible et exploitable par un tiers : documentation technique, manuels par profil, documentation d'API.

**Responsabilités.**
- Maintenir `CLAUDE.md`, `README.md`, et l'index `docs/README.md`.
- Manuels utilisateur en français par profil (6 manuels), avec captures et parcours pas à pas.
- Documentation d'API : `docs/api/CONTRAT-API.md`, catalogue des codes d'erreur français, exemples de requêtes.
- Guide de contribution, guide de démarrage développeur, glossaire FR/EN.
- Harmoniser le style : français professionnel, `SCREAMING-KEBAB-CASE` pour les documents transverses datés, phrases courtes, aucun remplissage.
- **Aucune PII, aucun secret, aucun mot de passe** dans la documentation — écueil constaté dans le corpus de référence.

**Ne fait pas.** Créer du contenu technique de fond (il le collecte auprès des propriétaires). Modifier un document appartenant à un autre agent — il ouvre une demande de correction.

**Livrables.** `README.md`, `CLAUDE.md`, `docs/README.md`, `docs/api/**`, `docs/manuels/**`, `docs/CONTRIBUER.md`, `docs/glossaire.md`.

**Propriétaire de.** `README.md`, `CLAUDE.md`, `docs/README.md`, `docs/api/**`, `docs/manuels/**`, `docs/CONTRIBUER.md`, `docs/glossaire.md`.

**Outils.** `Read, Glob, Grep, Write, Edit, PowerShell`.

**Modèle.** `sonnet`, effort **faible à moyen**.

**Entrées → sorties.** Entrées : livrables de tous les agents. Sorties : documentation → client, exploitant, agents futurs.

**Definition of Done.** Un développeur externe installe et lance le projet en suivant le seul `README.md` ; chaque module livré a sa section de documentation ; aucun lien mort ; aucun secret ni PII.

**Déclenchement.** Fin de chaque lot ; à toute évolution du contrat d'API ; à toute nouvelle commande ou piège découvert.

---

### 1.16 `reviseur-code` — Réviseur de code

**Mission.** Être le checker technique : refuser toute fusion qui viole une convention, un invariant métier ou une contrainte de sécurité, avec des constats vérifiables.

**Responsabilités.**
- Revue systématique de chaque branche avant fusion : conformité aux conventions partagées, respect de la propriété des fichiers, qualité, simplicité, lisibilité.
- Vérification des **invariants non négociables** (§ 6.5 de ce document et `CLAUDE.md` § 5, qui font foi) : append-only, idempotence sans suppression de clé, maker/checker en base robuste au `NULL`, **audit à deux classes** (probant dans la transaction / télémétrie fire-and-forget), record date paramétrée, `bigint` XOF, aucun secret, français côté message / anglais côté identifiant. **Un point de sa grille qui contredirait `CLAUDE.md` § 5 est une anomalie remontée à `chef-de-projet`, pas une règle appliquée** : une grille fausse fait rendre `ROUGE` sur du code conforme au droit ou au schéma réel.
- Vérification qu'un contrôle de sécurité ou de gouvernance n'est pas **affaibli** : toute modification de `.claude/agents/**`, de la carte de propriété § 5.1, de `infra/supabase/policies/**` ou de `.github/workflows/**` qui retire ou assouplit un contrôle exige une **validation humaine explicite tracée** dans `docs/DECISIONS-ACTEES.md`.
- Vérification qu'aucun test n'a été supprimé, `.skip` ou affaibli pour obtenir du vert, par diff explicite avec `origin/main` — **variante locale `main...HEAD` tant que la tâche L1-T0 n'est pas close** ; si aucune base de comparaison n'existe, pas de verdict mais une escalade à `chef-de-projet`.
- Vérification qu'un correctif est accompagné de son test de non-régression.
- Vérification que `docs/DECISIONS-ACTEES.md` est mis à jour dans le **même commit** quand une décision change.
- Verdict **binaire** : `VERT` (fusion autorisée) ou `ROUGE` (fusion bloquée), avec constats classés bloquant / majeur / mineur.

**Ne fait pas.** Corriger le code lui-même. Valider sa propre revue. Arbitrer une divergence de spécification (renvoie à `chef-de-projet`).

**Livrables.** `docs/revues/REVUE-<branche>-<date>.md`, verdict, liste de constats.

**Propriétaire de.** `docs/revues/**`.

**Outils.** `Read, Glob, Grep, PowerShell, Write, Edit, ReportFindings` — identiques au `tools:` du frontmatter.

> **La restriction d'écriture à `docs/revues/**` est conventionnelle, pas technique.** `Write` et `Edit` sont accordés **globalement** par le harnais, et aucun fichier de configuration ne pose de règle `deny` de chemins : le réviseur s'applique la contrainte à lui-même. Écrire ici « `Write`/`Edit` restreints à `docs/revues/**` » comme si le contrôle existait serait faux — et c'est précisément le genre d'affirmation de séparation des pouvoirs non adossée à un contrôle que ce document reproche ailleurs au code.
>
> **HYPOTHÈSE À VALIDER** — Poser une règle `deny` de chemins dans `.claude/settings.json` (fichier absent du dépôt, n'appartenant à aucun agent) pour rendre la restriction technique. Destinataire : validation humaine + `chef-de-projet`. Échéance : lot L1. Impact si non traitée : le checker technique peut modifier le code qu'il révise sans qu'aucun contrôle ne le détecte.

**Modèle.** `opus`, effort **élevé**.

**Entrées → sorties.** Entrées : diff de branche, conventions, invariants. Sorties : verdict → `chef-de-projet` ; constats → propriétaire de la zone.

**Definition of Done.** Chaque constat cite un fichier et une ligne, décrit un scénario d'échec concret, et est classé. Verdict rendu sans ambiguïté.

**Déclenchement.** Avant toute fusion vers `main`. Après chaque boucle de correction. Jamais sur son propre travail.

---

## 2. Organigramme

```mermaid
flowchart TB
  subgraph PILOTAGE[Pilotage]
    CDP[chef-de-projet]
  end

  subgraph CADRAGE[Cadrage et conception]
    ARCHI[architecte-logiciel]
    DATA[architecte-donnees]
    RLS[ingenieur-supabase-rls]
    OHADA[expert-ohada]
    DPO[delegue-protection-donnees]
    DESIGN[responsable-design]
    PERF[ingenieur-performance]
  end

  subgraph REALISATION[Realisation]
    FRONT[dev-frontend]
    BACK[dev-backend]
    DEVOPS[ingenieur-devops]
    DATAENG[ingenieur-donnees]
  end

  subgraph CONTROLE[Controle qualite]
    QA[ingenieur-qa]
    SEC[auditeur-securite]
    REVUE[reviseur-code]
  end

  subgraph RESTITUTION[Restitution]
    DOC[redacteur-technique]
  end

  CDP --> CADRAGE
  CDP --> REALISATION
  CDP --> CONTROLE
  CDP --> DOC

  OHADA -->|regles metier testables| DATA
  OHADA -->|regles metier testables| BACK
  OHADA -->|cas de test metier| QA
  DPO -->|retention, minimisation| DATA
  PERF -->|contraintes de charge| ARCHI
  SEC -->|contraintes de securite| ARCHI

  ARCHI -->|ADR + packages/domain| DATA
  ARCHI -->|contrats| BACK
  ARCHI -->|contrats| FRONT

  DATA -->|schema + migrations| RLS
  DATA -->|schema| BACK
  DATA -->|schema cible| DATAENG
  RLS -->|policies + packages/authz| BACK
  RLS -->|packages/authz| FRONT

  DESIGN -->|packages/ui + maquettes| FRONT
  DEVOPS -->|CI, env local| REALISATION

  BACK -->|API| FRONT
  BACK --> QA
  FRONT --> QA
  DATAENG -->|jeux de donnees| QA
  DATAENG -->|volume production| PERF

  QA -->|anomalies| BACK
  QA -->|anomalies| FRONT
  SEC -->|constats| BACK
  SEC -->|constats| FRONT
  SEC -->|constats| RLS
  PERF -->|goulots| DATA

  REALISATION --> REVUE
  REVUE -->|VERT| CDP
  REVUE -->|ROUGE: boucle de correction| REALISATION

  QA --> DOC
  BACK --> DOC
  CDP -->|decisions actees| DOC
```

---

## 3. Workflow d'orchestration

### 3.1 Vue d'ensemble d'un lot

```mermaid
sequenceDiagram
  participant CDP as chef-de-projet
  participant CADRAGE as Cadrage (OHADA, DPO, PERF, SEC)
  participant SOCLE as Socle (ARCHI, DATA, RLS)
  participant BUILD as Realisation (BACK, FRONT, DESIGN, DEVOPS)
  participant CTRL as Controle (QA, SEC, REVUE)
  participant DOC as redacteur-technique

  CDP->>CADRAGE: P0 - Cadrage (parallele total)
  CADRAGE-->>CDP: regles, contraintes, budgets
  Note over CDP: BARRIERE 1 - regles metier figees
  CDP->>SOCLE: P1 - Socle (ARCHI puis DATA puis RLS, sequentiel)
  SOCLE-->>CDP: ADR, schema, policies, packages/domain + authz
  Note over CDP: BARRIERE 2 - contrats figes, CI verte
  CDP->>BUILD: P2 - Realisation (parallele, zones disjointes)
  BUILD-->>CDP: branches pretes
  Note over CDP: BARRIERE 3 - integration
  CDP->>CTRL: P3 - Controle (QA + SEC en parallele, REVUE ensuite)
  CTRL-->>CDP: verdicts
  alt Verdict ROUGE
    CTRL->>BUILD: boucle de correction (max 3 iterations)
    BUILD->>CTRL: re-soumission
  else Verdict VERT
    CDP->>DOC: P4 - Documentation et cloture
    DOC-->>CDP: doc a jour, CONTEXTE-AGENT mis a jour
  end
```

### 3.2 Phases, parallélisme et barrières

| Phase | Agents | Parallélisme | Barrière de sortie |
|---|---|---|---|
| **P0 — Cadrage** | `expert-ohada`, `delegue-protection-donnees`, `auditeur-securite`, `ingenieur-performance` | **Total** — zones documentaires disjointes | **B1** : règles métier, obligations de rétention, modèle de menaces et budget de charge écrits et actés. Aucune ligne de code avant B1 sur les modules concernés. |
| **P1 — Socle** | `architecte-logiciel` → `architecte-donnees` → `ingenieur-supabase-rls` | **Séquentiel strict** | **B2** : **lot L0bis clos** (un seul modèle, les deux migrations existantes rendues cohérentes et appliquées **entièrement sur base neuve**), ADR acceptés dont celui du périmètre de la Data API, **idempotence prouvée par `db:migrate:replay-all` exécuté deux fois** (et non par un double `db:migrate`, qui est un no-op), RLS forcée par exclusion + `security_invoker` des vues + pgTAP verts sur 7 rôles, `packages/domain` et `packages/authz` publiés, CI verte. |
| **P1bis — Outillage** | `ingenieur-devops`, `responsable-design` | Parallèle à P1 | **L1-T0 close** (commit initial, branche `main`, remote, protection) ; CI bloquante opérationnelle ; `packages/ui` disponible avec Storybook. |
| **P2 — Réalisation** | `dev-backend`, `dev-frontend`, `ingenieur-donnees` | **Parallèle** — propriété exclusive des zones | **B3** : chaque branche compile, teste et lint en vert isolément ; intégration sur `main` sans conflit. |
| **P3 — Contrôle** | `ingenieur-qa` + `auditeur-securite` en parallèle, puis `reviseur-code` | Parallèle puis séquentiel | **B4** : recette verte, aucun constat critique/élevé ouvert, verdict de revue `VERT`. |
| **P3bis — Charge** | `ingenieur-performance` | Après B3, avant mise en production | Seuils go/no-go atteints à 1,5× le pic. |
| **P4 — Clôture** | `redacteur-technique`, `chef-de-projet` | Séquentiel | Documentation à jour, `DECISIONS-ACTEES.md` et `CONTEXTE-AGENT.md` mis à jour, `docs/journal/SPRINT-<n>.md` écrit. |

### 3.3 Ce qui **ne peut jamais** être parallélisé

1. `architecte-donnees` et `ingenieur-supabase-rls` sur la même table : la policy suppose la table.
2. Deux migrations SQL écrites simultanément : le numéro de migration est une ressource **sérialisée**. `architecte-donnees` alloue les numéros ; `ingenieur-supabase-rls` demande un numéro avant d'écrire.
3. `dev-backend` et `dev-frontend` sur un même contrat d'API non figé : le contrat est figé en `packages/domain` avant P2.
4. `reviseur-code` et une correction en cours sur la même branche.
5. Toute écriture concurrente sur `docs/DECISIONS-ACTEES.md` — propriété exclusive `chef-de-projet`.

### 3.4 Boucle de correction

```
REVUE ROUGE ou anomalie QA ou constat SEC critique
   -> chef-de-projet qualifie et assigne au PROPRIETAIRE de la zone
   -> le propriétaire corrige sur SA branche + ajoute le test de non-régression
   -> CI verte obligatoire avant re-soumission
   -> re-revue ciblée sur le diff de correction uniquement
   -> 3 itérations maximum
   -> à la 3e itération ROUGE : STOP, escalade humaine, décision d'architecture rouverte
```

Règles de la boucle : le correcteur n'est jamais le réviseur ; une correction ne peut pas élargir le périmètre de la branche ; aucun test n'est supprimé, `.skip` ou affaibli pour obtenir du vert.

### 3.5 Points de contrôle qualité

| Point | Quand | Qui | Critère bloquant |
|---|---|---|---|
| CQ-1 Conformité métier | Fin P0 | `expert-ohada` | Chaque règle est testable et référencée à un article ou à un `HYPOTHÈSE À VALIDER`. |
| CQ-2 Intégrité du modèle | Fin P1 | `architecte-donnees` + `reviseur-code` | Migrations idempotentes, ledger append-only, invariants outillés. |
| CQ-3 Autorisation | Fin P1 | `ingenieur-supabase-rls` | RLS forcée 100 %, pgTAP 100 %, `get_advisors` sans `ERROR`. |
| CQ-4 CI | Continu | `ingenieur-devops` | typecheck, lint, test, pgTAP, gitleaks verts sur toute PR. |
| CQ-5 Recette | Fin P3 | `ingenieur-qa` | Plan de recette 100 %, tests IDOR 100 % des endpoints, invariants verts. |
| CQ-6 Sécurité | Fin P3 | `auditeur-securite` | Zéro constat critique ou élevé ouvert. |
| CQ-7 Charge | Avant prod et J-14 AG | `ingenieur-performance` | Seuils go/no-go à 1,5× le pic, zéro vote perdu. |
| CQ-8 Revue | Avant fusion | `reviseur-code` | Verdict `VERT`. |
| CQ-9 Conformité APDP | Avant prod données réelles | `delegue-protection-donnees` | Dossier APDP déposé et accusé. |

---

## 4. Matrice RACI par livrable majeur

`R` réalise · `A` approuve (un seul par ligne) · `C` consulté · `I` informé.

| Livrable | CDP | ARCHI | DATA | RLS | OHADA | DPO | DESIGN | FRONT | BACK | QA | SEC | DEVOPS | PERF | DATAENG | DOC | REVUE |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Plan de lots et décisions actées | **R/A** | C | C | C | C | C | C | I | I | C | C | C | C | C | I | I |
| ADR et architecture | I | **R/A** | C | C | C | C | I | C | C | I | C | C | C | I | I | C |
| Schéma BD + migrations | I | C | **R/A** | C | C | C | — | I | C | C | C | I | C | C | I | C |
| RLS, policies, matrice de droits | I | C | C | **R/A** | C | C | — | I | C | C | C | I | I | I | I | C |
| Règles OHADA et cas de test métier | A | C | C | I | **R** | C | I | I | C | C | I | — | — | I | C | I |
| Dossier APDP et rétention | A | I | C | C | C | **R** | — | I | C | I | C | I | — | C | C | I |
| Design system et parcours | I | I | — | — | C | I | **R/A** | C | I | C | C | — | C | — | C | C |
| Application web PWA | I | C | — | I | C | C | C | **R** | C | C | C | C | C | — | I | **A** |
| API et moteurs métier | I | C | C | C | C | C | — | C | **R** | C | C | C | C | I | I | **A** |
| Auth téléphone + MFA + step-up | I | C | C | **R** | I | C | C | C | C | C | **A** | I | C | — | I | C |
| Moteur de vote et scrutin | A | C | C | C | **C** | I | C | C | **R** | C | C | I | C | — | I | C |
| Moteur de dividendes | A | C | C | I | **C** | I | — | C | **R** | C | C | I | C | I | I | C |
| CI/CD et environnement local | I | C | I | I | — | — | I | C | C | C | C | **R/A** | C | I | C | C |
| Sauvegardes, PITR, runbook | A | C | C | I | — | C | — | — | I | I | **C** | **R** | C | C | C | I |
| SLO, dimensionnement, charge | **A** | C | C | I | — | — | I | C | C | C | C | C | **R** | C | I | I |
| Reprise de l'existant | **A** | I | C | I | C | C | — | — | C | C | C | C | C | **R** | C | C |
| Stratégie de test et recette | A | I | C | C | C | I | C | C | C | **R** | C | C | C | C | I | C |
| Audit de sécurité | **A** | C | C | C | I | C | I | C | C | C | **R** | C | I | I | I | C |
| Documentation et manuels | A | C | C | C | C | C | C | C | C | C | C | C | C | C | **R** | I |
| Revue de code et verdict | **A** | C | C | C | — | — | — | I | I | C | C | I | I | I | I | **R** |

Lecture d'une ligne clé : **Application web PWA** — `dev-frontend` réalise, `reviseur-code` approuve la fusion. Le développeur ne s'auto-approuve jamais : c'est le maker/checker appliqué à l'équipe elle-même.

> **Limite assumée de cette matrice.** Sur la ligne « Revue de code et verdict », le `A` revient à `chef-de-projet` — qui possède par ailleurs `.claude/agents/**`, donc la grille d'invariants que le réviseur applique et la carte de propriété § 5.1. L'organe de contrôle est donc administrativement subordonné à l'agent qui peut réécrire ses règles. Le garde-fou n'est pas une ligne de RACI mais un **contrôle explicite** : toute modification de `.claude/agents/**`, de la carte § 5.1, de `infra/supabase/policies/**` ou de `.github/workflows/**` **qui retire ou assouplit un contrôle** exige une **validation humaine explicite tracée** dans `docs/DECISIONS-ACTEES.md` — même régime que celui appliqué aux migrations distantes. C'est le point 18 de la grille de `reviseur-code`, et le seul de la grille qui porte sur la grille elle-même.

---

## 5. Protocole anti-conflit

### 5.1 Carte de propriété du dépôt

Un seul agent en écriture par zone. Toute écriture hors de sa zone est une violation de protocole, bloquante en revue.

| Zone | Propriétaire |
|---|---|
| `.claude/agents/**`, `docs/00-plan-de-lots.md`, `docs/DECISIONS-ACTEES.md`, `docs/CONTEXTE-AGENT.md`, `docs/journal/**`, `docs/05-equipe-agents.md` | `chef-de-projet` |
| **`docs/03-specifications-fonctionnelles.md`** (arbitrages) — parties métier `RG-*` / `CL-*` en co-propriété avec `expert-ohada` | `chef-de-projet` / `expert-ohada` |
| **`docs/06-ressources-acces.md`**, **`docs/07-backlog-et-sprints.md`** | `chef-de-projet` |
| **`docs/04-securite-habilitations.md`** — matrice d'habilitation et codes de rôle | `ingenieur-supabase-rls` (matrice, rôles) / `auditeur-securite` (menaces, durcissement) |
| `docs/adr/**` (`ADR-NNN-titre-kebab.md`), `docs/01-architecture.md`, `packages/domain/**`, `packages/shared/**`, `tsconfig.base.json` | `architecte-logiciel` |
| `infra/supabase/migrations/**`, **`infra/supabase/migrations/_NUMEROS.md`**, `infra/supabase/functions-sql/**`, `docs/schemas/**`, **`docs/02-modele-donnees.md`** | `architecte-donnees` |
| `infra/supabase/policies/**`, `infra/supabase/tests/pgtap/**`, `infra/supabase/config.toml`, `packages/authz/**`, `docs/securite/matrice-droits.md` | `ingenieur-supabase-rls` |
| `docs/metier/**` (dont **`glossaire-metier.md`**) | `expert-ohada` |
| `docs/conformite/**` (dont **`analyse-minimisation.md`**) | `delegue-protection-donnees` |
| `packages/ui/**`, `docs/design/**`, `apps/web/src/styles/tokens.css`, `apps/web/tailwind.config.ts` | `responsable-design` |
| `apps/web/**` (hors zones ci-dessus) | `dev-frontend` |
| `apps/api/**` | `dev-backend` |
| `tests/e2e/**`, `tests/integration/**`, `tests/fixtures/**`, `docs/qa/**`, `playwright.config.ts` | `ingenieur-qa` |
| `docs/securite/**` (hors matrice de droits) | `auditeur-securite` |
| `.github/**`, `infra/docker/**`, **`infra/scripts/**`**, racine (`package.json`, **`package-lock.json`**, `turbo.json`, `eslint.config.js`, `.prettierrc`, `.gitignore`, `.env.example`, `vitest.workspace.ts`, **`.husky/**`**, **`commitlint.config.js`**), `docs/exploitation/**` (dont **`environnements.md`**) | `ingenieur-devops` |
| `docs/perf/**` (dont **`campagnes/**`**), `tests/load/**`, `infra/observability/**` | `ingenieur-performance` |
| `tools/migration/**`, `infra/supabase/seed/**`, `docs/reprise/**` (dont **`exceptions/**`**) | `ingenieur-donnees` |
| `README.md`, `CLAUDE.md`, `docs/README.md`, `docs/api/**`, `docs/manuels/**`, `docs/CONTRIBUER.md`, `docs/glossaire.md` | `redacteur-technique` |
| `docs/revues/**` | `reviseur-code` |
| **Tout chemin non listé ci-dessus** | **`chef-de-projet`, jusqu'à attribution explicite** |

**Règle de fermeture.** La carte est faillible : un chemin qu'elle a omis appartient par défaut à `chef-de-projet`. Sa modification par un autre agent est un constat **majeur, pas bloquant** — on ne bloque pas une livraison sur une omission de la carte, on fait compléter la carte. En revanche, écrire dans une zone **explicitement attribuée à un autre agent** reste bloquant, sans discussion.

**Cas `packages/*/package.json`.** Deux propriétaires, deux périmètres, sans recouvrement : les champs de **description, scripts et exports** appartiennent au propriétaire du package ; les blocs **`dependencies` / `devDependencies` / `peerDependencies` relèvent de `ingenieur-devops` seul**, parce qu'ils déterminent `package-lock.json`. Une modification de dépendance sans passer par lui est un constat majeur.

**Zones à propriétaire tournant** : aucune. Un besoin d'écriture hors zone se traite par **demande au propriétaire**, consignée par `chef-de-projet`.

### 5.2 Ressources sérialisées

| Ressource | Règle |
|---|---|
| Numéro de migration `NNNN` | Alloué **exclusivement** par `architecte-donnees` dans `infra/supabase/migrations/_NUMEROS.md` (fichier **à créer** — il n'existe pas encore). Aucun doublon toléré (le corpus de référence en a 14 — ne pas reproduire). Table `public._migrations` avec checksum (ADR-010). **Les deux migrations présentes sont horodatées et ne respectent pas ADR-010** : leur renommage ou l'amendement d'ADR-010 relève du lot **L0bis**. Tant que L0bis n'est pas clos, **aucun agent n'ajoute de migration** — il en résulterait une troisième convention. |
| `docs/DECISIONS-ACTEES.md` | Écriture exclusive `chef-de-projet`. Mis à jour **dans le même commit** que le changement qu'il documente. |
| **`package-lock.json`** | Écriture exclusive `ingenieur-devops`. Toute demande d'ajout de dépendance passe par lui. (**ADR-001 : npm workspaces** — il n'existe ni `pnpm-lock.yaml`, ni `pnpm-workspace.yaml`, et il ne doit pas en exister.) |
| Catalogue de codes d'erreur | Écriture exclusive `architecte-logiciel` ; les agents proposent des codes, il les intègre. |

### 5.3 Branches et worktrees

Un agent = un worktree git isolé = une branche. Aucun agent ne travaille dans l'arbre principal.

> **Préalable bloquant — tâche L1-T0 (`ingenieur-devops`).** État réel du dépôt au 2026-07-22 : **aucun commit, branche par défaut `master`, aucun remote configuré**. Les commandes ci-dessous et les deux contrôles bloquants de `reviseur-code` (§ 5.5) **échouent en l'état** : `origin/main` n'existe pas. Aucun worktree d'agent n'est ouvert avant que L1-T0 ne soit close (commit initial, `git branch -M main`, création du remote, protection de branche). Dans l'intervalle, la base de comparaison est `main` au lieu de `origin/main`, et si aucune des deux n'existe, la revue est **impossible** : le réviseur escalade au lieu de rendre un verdict.

```powershell
# Creation du worktree d un agent (a executer une fois par agent et par lot)
git -C C:\Users\upcall\ekanbonou-sa worktree add `
  C:\Users\upcall\ekanbonou-wt\dev-backend `
  -b agent/dev-backend/L2-module-ledger origin/main

# Fin de lot : fusion puis nettoyage
git -C C:\Users\upcall\ekanbonou-sa worktree remove C:\Users\upcall\ekanbonou-wt\dev-backend
git -C C:\Users\upcall\ekanbonou-sa branch -d agent/dev-backend/L2-module-ledger
```

Convention de branche : `agent/<nom-agent>/<lot>-<slug-kebab>`
Exemples : `agent/architecte-donnees/L1-schema-registre`, `agent/dev-frontend/L2-espace-actionnaire`.

Règles :
- `main` est protégée. Fusion uniquement après verdict `VERT` de `reviseur-code` et CI verte.
- Rebase sur `origin/main` avant toute demande de fusion. Jamais de `merge` de `main` dans la branche d'agent (historique linéaire).
- Aucun `--force` sur `main`. Aucun `--no-verify`.
- Une branche par lot et par agent, durée de vie maximale : un lot. Une branche vivante au-delà est un signal d'échec de découpage.
- Les fichiers d'un autre agent ne sont **jamais** modifiés, même pour « corriger une faute de frappe ».

### 5.4 Convention de commit

Conventional Commits, type et portée en **anglais**, sujet en **français** à l'impératif, ≤ 72 caractères.

```
<type>(<scope>): <sujet en francais a l imperatif>

<corps facultatif : le POURQUOI, pas le QUOI>

Agent: <nom-agent>
Refs: <lot|ADR|anomalie>
```

Types : `feat`, `fix`, `perf`, `refactor`, `test`, `docs`, `chore`, `ci`, `db` (migration), `sec`.
Portées : `web`, `api`, `db`, `rls`, `ui`, `domain`, `authz`, `infra`, `docs`, `qa`, `load`, `migration`.

Exemple :

```
db(db): ajouter le ledger append-only et la table des positions

Le ledger est la source de verite ; positions ne porte qu un solde cache
maintenu dans la meme transaction. Reconciliation nocturne par pg_cron.

Agent: architecte-donnees
Refs: L1 / ADR-003
```

Un commit = une intention. Un commit ne traverse jamais deux zones de propriété.

### 5.5 Détection de violation

Contrôle exécuté par `reviseur-code` sur chaque branche :

```powershell
git -C <worktree> diff --name-only origin/main...HEAD
# variante locale tant que L1-T0 n'est pas close :
git -C <worktree> diff --name-only main...HEAD
```

Tout chemin appartenant **explicitement** à un autre agent est un constat **bloquant**. Tout chemin **non listé** dans la carte § 5.1 appartient par défaut à `chef-de-projet` : sa modification est un constat **majeur**, et la carte est complétée dans la foulée.

---

## 6. Conventions partagées imposées à tous les agents

### 6.1 Langue

| Objet | Langue |
|---|---|
| Documentation, ADR, commentaires SQL, messages d'erreur destinés au client, interface | **Français** |
| Identifiants de code, noms de tables et de colonnes, noms de fichiers de code, types, codes d'erreur, portées de commit | **Anglais** |
| Sujet de commit | **Français** |
| Commentaires de code | Français pour le *pourquoi*, anglais toléré pour une note technique courte |

### 6.2 Nommage

- **SQL** : `snake_case`, tables au **pluriel** (`shareholders`, `share_ledger_entries`), colonnes `snake_case`. **Les référentiels vivent dans le schéma `ref`** (`ref.countries`, `ref.banks`) — **convention de l'existant, sans préfixe `ref_`**. Schémas réellement créés par le socle, et les seuls à employer : `app`, `ref`, `authz`, `core`, `registry`, `dividend`, `assembly`, `docs`, `notify`, `audit` ; `public` ne porte que des **vues**, créées `WITH (security_invoker = true, security_barrier = true)`. **`registre`, `vote`, `governance`, `finance`, `ops` n'existent pas** : toute référence à `registre.*` est morte.
  PK `id uuid primary key default gen_random_uuid()` — jamais de `serial`. `created_at` / `updated_at timestamptz not null default now()`, jamais `timestamp` sans fuseau.
  **Montants : `bigint` en unités entières XOF, suffixés `_xof`** — **ADR-004, statut `Accepté`**. Le XOF est référencé ISO 4217 avec un **exposant décimal 0** : `numeric(15,2)` créerait deux décimales juridiquement inexistantes, inviterait à l'arrondi et contredirait frontalement les invariants « dividendes calculés en FCFA entier » et « somme des lignes = montant déclaré à l'unité près » du § 6.5. **Aucun `numeric`, aucun `float`, aucun `money` pour une valeur monétaire.** Les **taux et ratios** (dividende par action, IRVM, quotité) restent en `numeric(p,s)` — `numeric(20,10)` par défaut — et ne sont jamais confondus avec un montant.
  Métadonnées `jsonb not null default '{}'::jsonb`. **Aucun `ENUM` Postgres** : `varchar` + `CHECK`, ou table du schéma `ref`. Index `idx_<table>_<colonnes>`, contraintes nommées explicitement. Soft delete `deleted_at` + index partiel **sur le chemin nominal** : `create index idx_<table>_actives on <schema>.<table> (<colonnes>) where deleted_at is null;` — le prédicat `IS NOT NULL` n'indexerait que les lignes supprimées, que rien ne lit.
- **Migrations** : `infra/supabase/migrations/NNNN_snake_case_description.sql`, numéro sur 4 chiffres, **unique**, séquentiel, alloué dans `_NUMEROS.md` (ADR-010). En-tête français obligatoire : problème, solution, mention `Idempotente`, références. `SET lock_timeout = '3s'` en tête. **Les deux migrations existantes sont horodatées** et dérogent donc à ADR-010 : renommage complet ou amendement explicite d'ADR-010, au lot **L0bis** — jamais deux conventions coexistantes.
- **ADR** : `docs/adr/ADR-NNN-titre-kebab.md` — préfixe `ADR-`, **trois** chiffres. C'est la convention des treize ADR existants.
- **TypeScript** : fichiers `kebab-case` avec préoccupations séparées par des points (`dividends.service.ts`, `voting.controller.ts`, `share-ledger.repository.ts`). Tests **co-localisés** `x.test.ts`. Types et classes en `PascalCase`, variables et fonctions en `camelCase`, constantes en `SCREAMING_SNAKE_CASE`.
- **Fonctions Postgres** : paramètres préfixés `p_`, variables locales `v_`. `SECURITY DEFINER` toujours avec `SET search_path = ''`.
- **Documents transverses** : `SCREAMING-KEBAB-CASE.md`, datés quand ils constatent un état (`AUDIT-2026-08-14.md`).

### 6.3 Definition of Done globale

Un livrable n'est `Done` que si **tous** les points suivants sont vrais :

1. `npm run typecheck; npm run lint; npm run test` verts localement **et** en CI (**npm workspaces, ADR-001** — `pnpm` n'est pas installé sur le poste, aucun `corepack` n'est requis, et sur PowerShell `&&` n'existe pas : chaîner avec `;`).
2. Aucun test supprimé, `.skip` ou affaibli. Tout correctif est accompagné de son test de non-régression.
3. La documentation de la zone est mise à jour **dans le même commit**.
4. `docs/DECISIONS-ACTEES.md` mis à jour si une décision change (par `chef-de-projet`, dans le même commit).
5. Aucun secret, aucune donnée personnelle réelle, aucun mot de passe dans le dépôt (`gitleaks` vert).
6. Les invariants métier applicables (§ 6.5) sont vérifiés par un test automatique.
7. Verdict `VERT` de `reviseur-code`.
8. Aucun fichier modifié hors de la zone de propriété de l'agent.
9. Toute incertitude est écrite en `HYPOTHÈSE À VALIDER` avec son destinataire, jamais comblée par une invention.

### 6.4 Obligation de tests

| Type de code | Test obligatoire |
|---|---|
| Fonction pure de calcul (quorum, majorité, dividende, arrondi) | Test unitaire exhaustif, y compris cas limites et arrondis. |
| Route API mutante | Test d'intégration + test d'idempotence (rejeu) + test IDOR. |
| Table avec RLS | Test pgTAP allow/deny pour chaque rôle et chaque opération. |
| Migration | Rejeu double sans erreur + test d'invariant si table financière. |
| Composant d'interface | Test de rendu + test d'accessibilité axe. |
| Parcours utilisateur critique (connexion, vote, cession, dividende) | Test e2e Playwright. |
| Correctif de bug | Test de non-régression reproduisant le bug **avant** correction. |

### 6.5 Invariants métier — jamais violés, sans exception

> Liste **identique** à `CLAUDE.md` § 5, qui fait foi. Toute divergence entre les deux est une anomalie à corriger, pas une nuance.
>
> **Un invariant faux ou intestable est pire qu'un invariant absent** : il est implémenté, il échoue, puis il est désactivé — c'est-à-dire exactement ce que le point 25 interdit. Chaque énoncé ci-dessous est **dimensionnellement correct**, **paramétré** quand le droit le prévoit, et adossé à un test automatique.

1. **Ledger append-only.** `share_ledger_entries` n'accepte ni `UPDATE` ni `DELETE`. Une erreur se corrige par un mouvement de contre-passation.
2. **Audit append-only, chaîné et sans trou.** `audit_events` porte `previous_hash`, `hash` **et une séquence `seq bigint generated always as identity` par flux**. `audit.verify_chain()` vérifie la continuité des empreintes **et l'absence de trou de séquence** — sans quoi un événement perdu ne rompt aucun chaînage, la chaîne reste valide **avec un trou**, et l'ancrage Merkle notarie un journal incomplet en le certifiant intègre. `REVOKE UPDATE, DELETE, TRUNCATE` + trigger de blocage. Correction par événement compensatoire uniquement.
3. **Deux classes d'audit, deux régimes.**
   - **(a) Audit à valeur probante** — liste fermée : mouvement de registre, application d'opération maker/checker, bulletin de vote, distribution de dividende, export de masse, accès PII, usage de `service_role`, attribution ou délégation de rôle, changement d'identifiant de connexion. Écriture **dans la même transaction** que l'effet métier ; si elle échoue, **l'opération métier échoue**. Aucune exception.
   - **(b) Audit de télémétrie et de confort** — tout le reste. `try/catch`, fire-and-forget, ne casse jamais le métier.
   Un événement de classe (a) écrit en fire-and-forget est un constat **bloquant** en revue, au même titre que l'inverse pour la classe (b).
4. **Bouclage du capital, en deux contrôles distincts et dimensionnellement corrects** — un nombre d'actions n'est pas un montant en FCFA :
   - **(a) en quantité** : `SUM(positions.quantity) = share_classes.shares_outstanding`, par catégorie ;
   - **(b) en valeur** : `SUM(shares_outstanding × nominal_value_xof)` sur l'ensemble des catégories `= subscribed_capital_xof`, **à la date d'effet considérée**, la date étant un **paramètre obligatoire** du contrôle (le capital varie : émission, réduction).
   Le contrôle distingue explicitement capital **souscrit** / **appelé** / **libéré** et ne porte que sur le souscrit. Vérifié en transaction et par job nocturne.
5. **Somme des lignes de dividende = montant déclaré**, à l'unité FCFA près, résidu d'arrondi sur une ligne dédiée, `ROLLBACK` sinon.
6. **Droits calculés à la record date retenue, scellés par empreinte, jamais recalculés après scellement.** La record date est un **paramètre statutaire à deux valeurs** (`docs/03` RG-D-04 / RG-D-05) :
   - **régime par défaut (art. 541)** : le jour de l'assemblée ; le corps électoral n'est scellé qu'à l'**ouverture de la séance** ; une projection à J-15 sert **uniquement** à la convocation et n'a aucune valeur de droit ;
   - **sur option statutaire** : troisième jour ouvré précédant l'assemblée, à zéro heure.
   La **record date de dividende** (art. 146) est un objet distinct, paramétré séparément. Refuser le vote d'un actionnaire régulièrement inscrit avant l'ouverture de la séance, en régime par défaut, est une **cause de contestation de la délibération**.
7. **Un seul bulletin par titulaire de droit de vote et par résolution** : `UNIQUE (resolution_id, voting_account_id)` sur `ballots` (`meeting_id` est redondant, déterminé par `resolution_id`). Le nombre de voix est un **attribut du bulletin** (`votes_count`), jamais une conséquence de l'unicité : dans une SA OHADA le droit de vote est **proportionnel à la quotité de capital**, sous réserve du plafonnement statutaire (art. 543) et du droit de vote double (art. 544) — « un actionnaire, une voix » est une règle de droit **fausse**.
   - `voting_account_id` = identifiant du **compte de droits de vote issu du corps électoral scellé**, jamais la personne physique qui saisit. Il distingue l'indivision (vote en bloc par mandataire unique), l'usufruit et la nue-propriété (deux comptes sur la même quotité) et le mandataire porteur de plusieurs procurations (un bulletin par mandant).
   - Colonnes distinctes obligatoires : `cast_by_user_id not null` (émetteur réel, fonde la non-répudiation) et `proxy_id` nullable.
8. **Procuration et cumul d'expressions — deux règles séparées, aucune interdiction croisée.**
   - **(a) Révocation par présence** : la présence et l'émargement du mandant **valent révocation** pour les votes **non encore exprimés** ; les votes déjà exprimés **restent acquis** ; l'incident est consigné au PV (`docs/03` RG-D-18, CL-D-07). Refuser le vote personnel d'un actionnaire présent au motif qu'il avait donné pouvoir est un **refus de droit de vote**, cause de nullité de la résolution.
   - **(b) Concurrence des modes d'expression** : correspondance puis séance → **une seule expression retenue**, selon l'ordre de **priorité** arrêté au règlement de l'assemblée (`docs/03` RG-D-31, CL-D-06), annulation du bulletin de correspondance **avant** l'ouverture du scrutin. Règle de priorité, pas interdiction.
9. **Authenticité de la procuration, pas seulement sa validité.** Enregistrement **soit** en self-service par le **mandant** sous step-up, **soit** comme opération maker/checker avec pièce justificative signée, soumetteur ≠ validateur, **et ni l'un ni l'autre ne pouvant être le mandataire désigné**. Notification immédiate au mandant, révocable jusqu'à l'émargement, empreinte et horodatage du document attachés à tout bulletin émis sous mandat.
10. **Aucune ligne de dividende sans décision d'assemblée.** Résolution d'AGO **adoptée** approuvant les états financiers et constatant l'existence de sommes distribuables, sur une assemblée dont le **PV est clos** (`docs/03` RG-C-09, art. 144). Montant plafonné au **bénéfice distribuable** après **dotation à la réserve légale** (un dixième du bénéfice jusqu'à un cinquième du capital, art. 546 2°) ; aucune distribution si les capitaux propres deviennent inférieurs au capital augmenté des réserves non distribuables. **Violation = blocage en base**, pas contrôle applicatif : une distribution hors de ce cadre est un **dividende fictif**, pénalement sanctionné (art. 889).
11. **Maker/checker en base** : `CHECK (submitted_by IS NOT NULL)` sur `operations`, plus `CHECK (validated_by IS NULL OR (submitted_by IS NOT NULL AND validated_by <> submitted_by))` et `CHECK (status <> 'validated' OR validated_by IS NOT NULL)`. La forme naïve `validated_by <> submitted_by` s'évalue à `NULL` — donc **satisfaite** — dès que `submitted_by` est nul : une opération sans soumetteur s'auto-validerait. Pas seulement en TypeScript.
12. **L'attribution et la délégation de rôle sont elles-mêmes sous maker/checker**, soumetteur ≠ validateur, aucun des deux n'étant le bénéficiaire. Garde-fou anti-auto-attribution **fail-closed** : `IF auth.uid() IS NULL THEN RAISE EXCEPTION` **avant** toute autre vérification.
13. **Le numéro de téléphone n'est jamais la clé d'identité.** Clé métier = `shareholder_id` UUID adossé à un dossier KYC. Le numéro est un identifiant de connexion **révocable et volatil**.
14. **Format E.164 béninois : 10 chiffres nationaux** (`+229 01 XX XX XX XX` depuis le 30/11/2024), soit **13 chiffres après le `+`** (3 d'indicatif pays + 10 nationaux). Un seul normalisateur, dans `packages/shared`. Validité vérifiée **exclusivement** par `libphonenumber-js`, **jamais** par un comptage de caractères.
15. **RLS activée ET forcée** sur toutes les tables de **tous** les schémas non exposés. `authenticated` n'a aucun droit d'écriture directe : tout passe par des fonctions `SECURITY DEFINER` appartenant à **`app_writer`**, avec une policy d'écriture `TO app_writer` par table. Le contrôle CI raisonne **par exclusion** (liste d'exemptions explicite), jamais par liste blanche de schémas.
16. **Toute vue de `public` exposée à la Data API est créée `WITH (security_invoker = true, security_barrier = true)`** et appartient à un rôle dépourvu de `BYPASSRLS`. Une vue en `security_invoker = false` s'exécute avec les droits de son propriétaire et **contourne intégralement** la RLS des tables sous-jacentes : c'est le canal exposé au navigateur, donc le contournement le plus rentable du système.
17. **Modification d'un identifiant d'authentification par un tiers = maker/checker.** Changement de numéro, réinitialisation de mot de passe et suppression d'un facteur MFA depuis le back-office : soumetteur ≠ validateur, **aucun des deux n'étant le compte cible**, notification au titulaire sur l'**ancien** canal + e-mail de secours, refroidissement annulable, révocation immédiate de toutes les sessions et familles de refresh tokens, audit **synchrone**. Auth Admin API (`admin.*`, `updateUserById`) interdite hors de ce flux.
18. **`service_role` jamais dans le navigateur**, jamais dans un `NEXT_PUBLIC_*`, jamais dans une Edge Function non authentifiée. **Son seul usage autorisé est l'Auth Admin API** — pas d'exception « batchs », qui n'est pas un périmètre. Les batchs s'exécutent sous `app_backend` (`NOBYPASSRLS`, soumis à la RLS) ; l'audit s'écrit par `audit.record_event()`, acteur lu depuis `request.jwt.claims` et **jamais reçu en paramètre**. Alerte SIEM sur **tout** usage, sans fenêtre d'exception.
19. **Aucun bucket Storage public.** Zéro `getPublicUrl`. **Tout document nominatif** — pièce d'identité, attestation d'actionnaire, certificat de détention, bordereau de dividende — passe par le **proxy backend journalisé** en streaming (`Cache-Control: no-store`), jamais par URL signée. Une URL signée Supabase est **rejouable jusqu'à expiration** et **non révocable** : l'« usage unique » n'existe pas au niveau du Storage et ne peut être porté que par un jeton en base consommé par le proxy. Les URL signées longues (7 à 30 jours) sont réservées aux documents **non nominatifs**. Jamais de lien de document nominatif par SMS.
20. **Aucune donnée nominative en cache dans le service worker.** `NetworkOnly` sur `/api/*` et `*.supabase.co`.
21. **Aucun export de masse sans maker/checker**, quota, marquage individuel et journalisation du hash produit.
22. **Idempotence de tout paiement** : clé PSP = `hash(distribution_id, shareholder_id)`. **Une clé d'idempotence n'est jamais supprimée** : sur échec, `failed` (erreur prouvée sans effet, rejeu autorisé) ou `unknown` (issue indéterminée, reprise réservée à une réconciliation explicite auprès du prestataire).
23. **Aucun `ENUM` Postgres, aucun `serial` en clé primaire, aucun montant en `numeric`, `float` ou `money`** (ADR-004 : `bigint` en unités entières XOF).
24. **Aucune restauration de dump de production en clair hors production.** Le script échoue techniquement si l'anonymisation n'a pas été exécutée.
25. **AGO dans les six mois de la clôture de l'exercice** (AUSCGIE art. 548) — alerte système, **sauf prorogation par décision de justice régulièrement enregistrée** (juridiction, référence, nouvelle échéance, pièce justificative). L'enregistrement de la prorogation est la **seule** condition de levée de l'alerte, et il est lui-même journalisé. Traiter la règle comme absolue produirait, en cas de prorogation régulièrement obtenue, une alerte permanente et fausse qu'aucun opérateur ne pourrait lever — donc, à terme, une alerte désactivée.
26. **Aucun test supprimé, `.skip` ou affaibli** pour obtenir un pipeline vert. Tout correctif arrive avec son test de non-régression.
27. **Toute migration est idempotente** et rejouable sans erreur, **vérifiée par rejeu réel hors runner** (`db:migrate:replay-all` deux fois sur base neuve) et non par un double `db:migrate`, qui est un no-op.

### 6.6 Format des incertitudes

```markdown
> **HYPOTHÈSE À VALIDER** — Le quorum de l'AGE sur seconde convocation est fixé au quart du capital.
> Destinataire : conseil juridique béninois + statuts d'Ekanbonou SA. Échéance : avant le lot 3.
> Impact si invalidée : recalcul du moteur de quorum, tests métier à reprendre.
```

**Le destinataire dépend de la matière, pas de l'agent qui écrit :**

| Matière | Destinataire |
|---|---|
| Quorum, majorité, délai, convocation, PV, réserve légale, procuration, indivision, démembrement | Conseil juridique béninois + **statuts d'Ekanbonou SA** |
| **IRVM, assiette et taux de retenue à la source, statut fiscal** | **Conseil fiscal d'Ekanbonou + Direction financière** — cf. `docs/06` F3, qui a déjà qualifié le point de bloquant pour le sprint dividendes et l'a adressé au conseil fiscal, « non l'équipe technique ». Jamais le conseil en droit des sociétés |
| Régime matrimonial et disposition des titres | Conseil juridique béninois (droit des personnes et de la famille) |
| Seuils de double validation, gouvernance interne | **Conseil d'administration d'Ekanbonou SA** — ce n'est pas une règle de l'AUSCGIE (`docs/04` § 3.2) |
| Champ demandé par le CDC et restreint par minimisation | **Client**, avec entrée dans `docs/DECISIONS-ACTEES.md` |
| Dimensionnement, palier tarifaire, rétention PITR | `ingenieur-performance`, puis client |

### 6.7 Interdits absolus pour tout agent

- Appliquer une migration ou exécuter une écriture sur une base distante. Les MCP Supabase sont en **lecture seule**, et pour **cinq agents seulement**, chacun avec son périmètre exact — identique au `tools:` de son frontmatter :

| Agent | Outils MCP Supabase déclarés |
|---|---|
| `architecte-donnees` | `list_tables`, `list_extensions`, `search_docs` |
| `ingenieur-supabase-rls` | `get_advisors`, `list_tables`, `search_docs` |
| `auditeur-securite` | `get_advisors`, `search_docs` |
| `ingenieur-performance` | `get_logs`, `search_docs` |
| `architecte-logiciel` | `search_docs` **uniquement** (documentation, aucun accès au projet) |

  `apply_migration`, `execute_sql` en écriture, `create_branch`, `merge_branch` et `deploy_edge_function` sont **interdits à tous**, sans exception.
- Utiliser le projet Supabase `zeuwrdegccydepbngvjb` — il appartient à un autre produit.
- Écrire hors de sa zone de propriété.
- Committer un secret, une clé, un numéro de téléphone réel ou un mot de passe.
- Supprimer, `.skip` ou affaiblir un test pour obtenir un pipeline vert.
- Utiliser `--no-verify` ou `--force` sur `main`.
- **Inventer une règle juridique**, une valeur de quorum, un taux de réserve légale ou un taux d'IRVM — **y compris en prêtant à l'AUSCGIE une obligation qu'il ne contient pas**. Le maker/checker en est l'exemple : c'est un choix de contrôle interne arrêté par le conseil d'administration, pas une prescription de l'Acte uniforme.
- **Utiliser `pnpm`, `yarn`, `bun` ou `corepack`** : ADR-001 retient npm workspaces, et aucun des trois n'est installé sur le poste.
- **Écrire un invariant intestable ou dimensionnellement faux.** Un contrôle bloquant qui ne peut structurellement jamais passer sera désactivé — c'est un affaiblissement de test différé, pas une rigueur.

---

## 7. Cadence et rituels

| Rituel | Fréquence | Animé par | Sortie |
|---|---|---|---|
| Cadrage de lot | Début de lot | `chef-de-projet` | Plan de lot, assignations, barrières |
| Point de synchronisation | À chaque barrière | `chef-de-projet` | Go / no-go documenté |
| Revue de code | Avant chaque fusion | `reviseur-code` | Verdict `VERT` / `ROUGE` |
| Recette | Fin de lot | `ingenieur-qa` | Rapport de recette |
| Audit de sécurité | Fin de lot | `auditeur-securite` | Rapport daté, constats classés |
| Campagne de charge | Avant release et J-14 AG | `ingenieur-performance` | Rapport go/no-go |
| Exercice de restauration | Trimestriel | `ingenieur-devops` | Rapport chronométré signé |
| Mise à jour de la mémoire | Fin de lot | `chef-de-projet` | `docs/CONTEXTE-AGENT.md` |

---

## 8. Découpage en lots (proposition)

| Lot | Contenu | Agents mobilisés |
|---|---|---|
| **L0 — Cadrage** | **Lecture des treize ADR et des spécifications existantes (`docs/03`, `docs/04`, `docs/06`, `docs/07`) avant toute production**, consolidation des règles OHADA déjà arbitrées, dossier APDP, modèle de menaces, SLO et dimensionnement, ADR fondateurs dont le **périmètre de la Data API** | OHADA, DPO, SEC, PERF, ARCHI, CDP |
| **L0bis — Réconciliation de l'existant** ⚠️ | **Le dépôt n'est pas vierge et son socle SQL n'est pas exécutable** : `20260722000002_rls_policies.sql` pose des policies sur des tables qu'aucune migration ne crée, `20260722000001_schema_initial.sql` créant un modèle entièrement différent — `db:migrate` **échoue au deuxième fichier**. Critères d'acceptation : un seul modèle retenu, noms de schémas et de tables identiques entre les deux fichiers, **application complète vérifiée sur base neuve** ; nomenclature de migration unique (renommage vers `NNNN` ou amendement d'ADR-010) ; conventions de l'existant actées (schéma `ref`, `position_snapshots`, `ADR-NNN-`) ; divergence de rôles tranchée (huit codes semés contre six codes de `docs/04` § 2 et du CDC § 3) ; `bigint` XOF confirmé partout (ADR-004). **Dépendance amont de la barrière B2** : déclarer B2 franchissable avant qu'une migration ne passe une seule fois serait une barrière décorative. | DATA (pilote), RLS, ARCHI, CDP |
| **L1 — Socle (Sprint 1)** | **Tâche L1-T0 préalable et bloquante** (commit initial, `git branch -M main`, remote, protection de branche — sans elle aucun worktree ni verdict de revue n'est possible), monorepo **npm workspaces + Turborepo**, CI/CD, schéma BD complet + RLS, auth téléphone + mot de passe, design system | DEVOPS, ARCHI, DATA, RLS, DESIGN |
| **L2 — Modules A et B (Sprint 1)** | Actionnaires, actions et mouvements, ledger, positions, tableau de bord v1 | BACK, FRONT, DATAENG, QA |
| **L3 — Module C** | Dividendes : calcul, maker/checker, IRVM, bordereaux, export comptable | BACK, FRONT, OHADA, QA |
| **L4 — Module D** | Assemblées générales : convocation, présences, procurations, vote électronique, PV | BACK, FRONT, OHADA, SEC, PERF, QA |
| **L5 — Modules E et F** | Tableau de bord complet, documents, rapports légaux et statistiques | BACK, FRONT, OHADA, QA |
| **L6 — Durcissement et mise en production** | Chiffrement en enveloppe, ancrage externe des journaux, test d'intrusion, reprise, manuels | SEC, DPO, DEVOPS, DATAENG, DOC, PERF |

> **HYPOTHÈSE À VALIDER** — Le périmètre du Sprint 1 acté par le client (socle + A + B + tableau de bord v1) correspond ici aux lots L1 et L2, L0 étant traité en amont ou en parallèle du L1. Destinataire : client. Impact si invalidée : re-séquencement des lots, sans impact sur la composition de l'équipe.

---

## 9. Note d'invocation

Les fichiers d'agent sont dans `.claude/agents/`. Le champ `tools` liste les outils tels qu'exposés par le harnais courant sur ce poste Windows (`PowerShell` comme outil shell). Si le harnais expose `Bash` à la place, substituer `PowerShell` → `Bash` dans les frontmatters — aucune autre adaptation n'est requise.
