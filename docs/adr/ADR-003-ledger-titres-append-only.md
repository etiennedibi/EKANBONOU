# ADR-003 — Ledger de titres append-only, en partie double, positions dérivées

| | |
|---|---|
| Statut | **Accepté — révisé le 2026-07-22, r3 le 2026-07-24** (r2 : alignement sur le schéma livré `20260722000001_schema_initial.sql`, positions dérivées, mentions de l'art. 746-1, démembrement / indivision / grèvements — r3 : date d'effet de la contre-passation tranchée, contraintes maker/checker alignées sur le schéma livré, cause réelle des trous de numérotation, index de `positions_asof` corrigé) |
| Date | 2026-07-22 |
| Décideurs | Architecture Ekanbonou SA |
| Lié à | ADR-004, ADR-009, ADR-011 |

> **Révision r2 — ce qui change par rapport à r1.** (a) Les identifiants sont ceux du schéma réellement livré (`registry.*`, anglais, conformément à la convention §6.3 de `01-architecture.md`) et non des noms français inventés. (b) La position n'est **plus** une table incrémentale : elle est **dérivée** du ledger, avec un cache en vue matérialisée — la contradiction entre r1 et le code livré est tranchée en faveur du code. (c) Le ledger porte le numéro d'ordre, la signature de l'inscription, la nature du droit, les grèvements et l'énumération complète des natures de mouvement exigées par l'AUSCGIE. (d) La quantité est **signée** ; il n'y a plus de colonne `sens`.

## Contexte

Les articles **744-1** (l'inscription en compte opère le transfert de propriété) et **746-1** (tenue du registre des titres nominatifs, mentions obligatoires de l'inscription, signature par le représentant légal ou son délégué) de l'AUSCGIE commandent ce modèle. L'article **746-2** — visé séparément, cf. ADR-009 §7 — porte la déclaration des dirigeants attestant de la bonne tenue du registre, annexée au rapport du commissaire aux comptes.

> **HYPOTHÈSE À VALIDER** — Rattachement exact des trois visas ci-dessus (744-1 tenue et effet translatif ; 746-1 mentions et signature ; 746-2 déclaration au commissaire aux comptes). Destinataire : conseil juridique béninois, au titre du point A3 de l'annexe A de `01-architecture.md`. Échéance : avant tout développement du module B. Impact si invalidée : renumérotation des visas dans ADR-003, ADR-009 §7 et `01-architecture.md` §1.1, sans effet sur le modèle.

La question à laquelle le système doit répondre n'est pas « qui détient quoi aujourd'hui » mais « **qui détenait quoi le 12 mars 2027 à 14 h, sous quelle qualité, et par quelle suite d'inscriptions numérotées et signées** ».

Une table `shareholder.share_count` mise à jour en place ne peut pas y répondre : elle perd l'histoire à chaque `UPDATE`, elle ne porte ni motif ni auteur, et une erreur de saisie corrigée devient indétectable.

Volumétrie attendue : 10 000 actionnaires, plusieurs millions de mouvements. Une écriture pèse ~250 octets ; 5 M de lignes représentent ~1,25 Go de heap et ~1 Go d'index. C'est petit pour Postgres.

## Décision

**Modèle événementiel à quatre niveaux : opération (maker/checker) → écriture signée et numérotée → lignes signées en partie double → positions dérivées.**

### 1. `registry.operations` — l'intention, soumise au maker/checker

```sql
id uuid primary key default gen_random_uuid(),
company_id uuid not null references core.companies(id),
operation_type varchar(50) not null,
payload jsonb not null default '{}'::jsonb,
status varchar(20) not null default 'draft'
  check (status in ('draft','submitted','validated','rejected','applied','cancelled')),
amount_xof bigint,
target_type varchar(50), target_id uuid,          -- objet visé, indexé
created_by uuid not null, submitted_by uuid, submitted_at timestamptz,
validated_by uuid, validated_at timestamptz, rejection_reason text,
applied_at timestamptz, applied_movement_id uuid references registry.movements(id),
idempotency_key varchar(120),
constraint operations_submitter
  check (status = 'draft' or submitted_by is not null),
constraint operations_maker_checker
  check (validated_by is null
         or (submitted_by is not null
             and validated_by <> submitted_by
             and validated_by <> created_by)),
constraint operations_validated_by
  check (status not in ('validated','applied')
         or (submitted_by is not null and validated_by is not null)),
constraint operations_applied_stamp
  check (status <> 'applied' or (applied_at is not null and applied_movement_id is not null)),
constraint operations_rejected_why
  check (status <> 'rejected' or rejection_reason is not null),
constraint operations_idempotency unique (company_id, operation_type, idempotency_key)
```

Quatre points normatifs, corrigeant autant de trous :

1. **`status not in ('validated','applied')`** et non `status <> 'validated'` : le statut terminal est `applied`. Une opération passant directement de `submitted` à `applied` avec `validated_by IS NULL` satisfaisait l'ancienne contrainte — c'est-à-dire un mouvement de registre appliqué sans validateur, exactement ce que le principe P4 prétend rendre impossible.
2. **La séparation des pouvoirs porte sur `created_by` *et* `submitted_by`** : sinon le saisisseur se fait valider par lui-même en interposant un tiers comme simple soumetteur.
3. **`applied` exige son horodatage et son écriture** : un statut terminal sans effet observable est un état incohérent.
4. **`submitted_by is not null` est exigé *à l'intérieur* de chaque clause** — correction r3, alignement sur le schéma réellement livré et sur l'invariant 11 de `CLAUDE.md`. La formulation r2 (`validated_by is null or (validated_by <> submitted_by and validated_by <> created_by)`) laissait ouvert le trou de sémantique `NULL` que ce corpus déclare fermé : avec `submitted_by` à `NULL`, `validated_by <> submitted_by` s'évalue à `NULL`, la conjonction vaut `NULL`, et une contrainte `CHECK` évaluée à `NULL` est **satisfaite**. Une opération pouvait donc atteindre le statut `applied` **sans aucun soumetteur enregistré**. La migration livrée était correcte sur ce point ; c'est la documentation qui régressait par rapport au code qu'elle prétend documenter.

> **Écart résiduel documenté, à trancher par migration.** La clause `validated_by <> created_by` figure ci-dessus mais **est absente du schéma livré** (`20260722000001_schema_initial.sql`), qui ne contraint que `validated_by <> submitted_by`. Sans elle, le saisisseur se fait valider par lui-même en interposant un tiers comme simple soumetteur. Décision retenue : **la clause est conservée** et sa mise en base est un **objet à livrer**, inscrit à la liste des objets prescrits non livrés de `01-architecture.md` §5.4 (migration d'ajout de contrainte sur `registry.operations` et `authz.admin_operations`, avec le test pgTAP `deny` correspondant). Tant que la migration n'est pas appliquée, le contrôle de cohérence documentaire reste rouge sur ce point — comportement voulu.

Index unique partiel empêchant deux opérations actives sur le même objet :
`create unique index on registry.operations (company_id, target_type, target_id) where status in ('draft','submitted','validated');`
Ce prédicat est possible parce que la table porte `target_type`/`target_id` — elle ne se réduit pas à un `payload jsonb`.

Au-delà d'un seuil paramétrable (montant, pourcentage du capital), la validation exige **deux validateurs distincts**, matérialisés par `registry.operation_validations (operation_id, validator_id, decision, reason)` avec `unique (operation_id, validator_id)`.

### 2. `registry.movements` — le fait juridique, numéroté, chaîné, **immuable**

```sql
id uuid primary key default gen_random_uuid(),
company_id uuid not null,
registry_no bigint not null,                       -- art. 746-1 : numéro d'ordre continu
movement_ref varchar(20) not null,                 -- MVT-00000123, porté par les documents
nature varchar(30) not null check (nature in (
  'EMISSION_INITIALE','AUGMENTATION_NUMERAIRE','AUGMENTATION_NATURE',
  'AUGMENTATION_INCORPORATION','SOUSCRIPTION','LIBERATION','CESSION','TRANSFERT',
  'DONATION','SUCCESSION','CONVERSION_CATEGORIE','DIVISION_NOMINAL',
  'REGROUPEMENT_NOMINAL','REDUCTION_CAPITAL','ANNULATION','RACHAT_PROPRE',
  'NANTISSEMENT','MAINLEVEE_NANTISSEMENT','SEQUESTRE','MAINLEVEE_SEQUESTRE',
  'DEMEMBREMENT','REUNION_USUFRUIT','CONTREPASSATION')),
operation_date date not null,                      -- date de l'acte (visa à confirmer, cf. note ci-dessous)
effective_date date not null,                      -- date d'inscription = transfert (art. 744-1)
notified_to_company_on date, opposable_company_on date, opposable_third_on date,
recorded_at timestamptz not null default clock_timestamp(), recorded_by uuid not null,
transferor_party_id uuid, transferee_party_id uuid, share_class_id uuid,
quantity bigint, nominal_value_xof bigint, unit_price_xof bigint, total_price_xof bigint,
operation_id uuid not null references registry.operations(id),
deed_reference varchar(160), deed_formality varchar(30),
document_id uuid, document_sha256 bytea, keeps_seniority boolean not null default false,
reverses_movement_id uuid unique references registry.movements(id), reversal_reason text,
previous_hash bytea not null, hash bytea not null,
constraint movements_registry_no_unique unique (company_id, registry_no),
constraint movements_dates_coherent  check (operation_date <= effective_date),
constraint movements_reversal_nature check ((nature = 'CONTREPASSATION') = (reverses_movement_id is not null)),
constraint movements_reversal_reason check (reverses_movement_id is null or reversal_reason is not null)
```

> **Visa de `operation_date` — porté en hypothèse (r3).** La révision r2 rattachait la date de l'acte à l'**art. 763-1** dans un commentaire SQL **normatif**, sans marqueur de validation, alors que le corpus impose ce marqueur aux trois visas 744-1 / 746-1 / 746-2, jugés plus structurants.
>
> **HYPOTHÈSE À VALIDER** — Rattachement de la date de l'acte à l'art. 763-1. Destinataire : conseil juridique béninois, point **A3** de l'annexe A de `01-architecture.md`. Échéance : avant tout développement du module B. Impact si invalidée : renumérotation du visa dans le commentaire SQL, sans effet sur le modèle. **Règle générale posée en r3 : tout article de l'AUSCGIE cité dans un commentaire SQL normatif est soumis au point A3 au même titre qu'un article cité en corps de texte, ou il est retiré du commentaire.**

**Numéro d'ordre sans trou (art. 746-1) — justification corrigée en r3.** `registry_no` est attribué par un **compteur transactionnel en table**, `registry.registry_counters (company_id, last_number)`, mis à jour par `insert ... on conflict do update ... returning` dans la transaction d'écriture. Le verrou de ligne sérialise les écritures d'une société : il garantit à la fois la continuité du numéro et l'ordre du chaînage de hachage.

> **La justification r2 était fausse et rendait le dispositif de contrôle inopérant.** Elle affirmait qu'« un trou ne peut résulter que d'un `ROLLBACK` après consommation du compteur ». C'est l'inverse : avec un compteur **en table** — et non une `SEQUENCE`, qui est non transactionnelle — un `ROLLBACK` annule **aussi** l'incrément. **Aucun trou ne peut résulter d'un rollback : la numérotation est sans trou par construction**, et c'est précisément le comportement recherché sur un numéro d'ordre légalement continu (motif du rejet de `SEQUENCE`, cf. Alternatives écartées).

`registry.detect_registry_gaps(company_id)` est **conservée**, mais rattachée à sa **cause réelle** : une insertion réalisée **hors de `registry.apply_operation()`** — reprise de registre historique, correctif manuel en base, restauration partielle. Elle est donc :

- exécutée **obligatoirement après tout import de registre historique** (cas prévu au §10.5 de `01-architecture.md`), et son résultat conditionne la clôture de la reprise ;
- exécutée après chaque migration de production (ADR-010 §9) et à chaque test de restauration (ADR-012 §4) ;
- un trou constaté n'est **jamais comblé** : il est documenté par une **écriture de constat** portant sa cause et la référence de l'opération d'import ou de l'incident.

**Mentions d'identification de l'inscrit.** Les mentions exigées par l'art. 746-1 (identité, domicile, qualité) ne sont pas dupliquées dans le mouvement : elles sont portées par `core.parties` / `core.natural_persons` / `core.legal_entities` / `core.addresses`, versionnées, et **figées dans l'extrait de registre** au moment de son édition via le gabarit `mentions_ecriture_registre` (cf. ADR-007 §3). La valeur nominale, elle, est figée **sur l'écriture** (`nominal_value_xof`) parce qu'elle change avec le temps.

**Immuabilité.**
- `REVOKE UPDATE, DELETE, TRUNCATE ON registry.movements FROM PUBLIC, anon, authenticated, app_backend, app_writer;`
- Trigger `BEFORE UPDATE OR DELETE` levant `LEDGER_IMMUTABLE` (`app.forbid_mutation()`).
- **Une correction est une contre-passation** : écriture inverse, mêmes comptes, quantités opposées, `reverses_movement_id` et `reversal_reason` obligatoires. Le statut d'un mouvement est **dérivé**, jamais stocké.

> **Date d'effet de la contre-passation — tranchée en r3, parce que la règle r2 rendait toute correction inexécutable.** La révision r2 imposait à la contre-passation la **même date d'effet** que l'écriture annulée, alors que la contrainte `movements_dates_coherent check (operation_date <= effective_date)` figure dans le même bloc DDL. Dans le cas **nominal** — on découvre l'erreur plus tard —, la contre-passation porte `operation_date` = jour de la correction et `effective_date` = date d'effet de l'original, donc `operation_date > effective_date` : l'`INSERT` viole la contrainte et `registry.apply_operation()` échoue. **Le seul mécanisme de correction prévu sur un registre append-only était inexécutable.**
>
> **Règle retenue : `effective_date` de la contre-passation = date de sa propre inscription.** C'est la seule lecture cohérente avec l'art. 744-1 tel que ce document le vise lui-même (« l'inscription en compte **opère** le transfert de propriété ») : l'annulation prend effet à **sa propre** inscription, jamais rétroactivement à celle de l'écriture annulée. Une date d'effet rétroactive ferait varier a posteriori la composition d'un corps électoral déjà scellé ou l'assiette d'une distribution déjà approuvée.
>
> | Élément | Contre-passation |
> |---|---|
> | `operation_date` | date de l'acte de correction |
> | `effective_date` | **date de sa propre inscription** (`>= operation_date`, contrainte respectée) |
> | `reverses_movement_id` | obligatoire — porte **seule** la traçabilité vers l'écriture annulée |
> | Restitution de l'état antérieur | par l'affichage **bitemporel** `registry.positions_asof(value_date, known_at)` : à `known_at` antérieur à la correction, l'état erroné est restitué tel qu'il était connu ; à `known_at` courant, l'état corrigé |
>
> **Test d'intégration obligatoire : « contre-passation d'un mouvement de J-90 ».** Attendu : l'`INSERT` aboutit ; `positions_asof(J-45, known_at = J-45)` restitue l'état **avant** correction ; `positions_asof(J-45, known_at = 'infinity')` restitue l'état **après** correction ; `registry.assert_registry_invariant()` reste `is_consistent = true` aux deux dates.

**Idempotence.** Le rejeu est barré en amont, sur `registry.operations.idempotency_key`, avec `unique (company_id, operation_type, idempotency_key)`. La clé est dérivée déterministement par le service applicatif : `sha256(company_id ‖ operation_type ‖ canonical_json(payload))`. Il n'y a **pas** de colonne `idempotency_key` sur `registry.movements` : le mouvement est produit par l'application d'une opération, et une opération ne s'applique qu'une fois (`status = 'applied'` gardé par la fonction). Test d'intégration obligatoire : double appel de `registry.apply_operation()` sur la même opération ⇒ un seul jeu de mouvements.

### 3. Signature de l'inscription — étape distincte du maker/checker

Le maker/checker prouve que deux agents sont intervenus. Il **ne vaut pas signature** : l'art. 746-1 exige que l'inscription soit signée par le **représentant légal** ou par un **délégué** identifié. Un horodatage système et un checker anonyme ne sont pas une signature.

```sql
create table registry.movement_signatures (
  id uuid primary key default gen_random_uuid(),
  movement_id uuid not null unique references registry.movements(id),
  signer_user_id uuid not null references authz.user_accounts(id),
  signer_party_id uuid references core.parties(id),
  signer_capacity varchar(30) not null check (signer_capacity in ('LEGAL_REPRESENTATIVE','DELEGATE')),
  delegation_id uuid references authz.delegations(id),
  signed_at timestamptz not null default clock_timestamp(),
  signed_payload_sha256 bytea not null,
  signature bytea, signature_algorithm varchar(30),   -- Ed25519
  aal varchar(10), session_id uuid references authz.sessions(id),
  constraint movement_signatures_delegate check (signer_capacity <> 'DELEGATE' or delegation_id is not null)
);
```

Règles normatives :

1. **Machine à états : `validated` → `signed` → `applied`.** `registry.apply_operation()` **refuse** toute opération dont l'écriture n'est pas signée (`SIGNATURE_INSCRIPTION_MANQUANTE`). Une écriture non signée peut exister techniquement, mais elle n'est **pas produite au commissaire aux comptes** et l'extrait de registre la signale.
2. **Qualité du signataire contrôlée en base** : `signer_party_id` doit figurer dans `core.legal_representatives` **actifs à la date d'effet**, ou `delegation_id` doit désigner une délégation `authz.delegations` non révoquée et valide à cette même date, dont le périmètre couvre la `nature` du mouvement. Contrôle porté par la fonction, pas par TypeScript.
3. **Step-up d'authentification au moment de la signature** : `aal = 'aal2'` exigé, `session_id` et `aal` conservés avec la signature (non-répudiation, cf. ADR-005 §5).
4. **La délégation est un objet, pas un rôle** : `authz.delegations (delegate_user_id, role_id, scope, valid_from, valid_until, revoked_at, deed_document_id)`. L'acte de délégation est archivé au coffre et son empreinte référencée.

### 4. `registry.movement_lines` — partie double, quantité **signée**

```sql
id bigint generated always as identity primary key,
movement_id uuid not null references registry.movements(id),
account_id uuid not null references registry.securities_accounts(id),
share_class_id uuid not null references core.share_classes(id),
quantity bigint not null check (quantity <> 0),     -- SIGNÉE : débit négatif, crédit positif
share_numbers int8range, unit_price_xof bigint,
paid_up_delta_xof bigint not null default 0,
lot_id uuid, line_no smallint not null default 1
```

**La quantité est signée et il n'existe aucune colonne `sens`.** La révision r1 portait `sens IN ('CREDIT','DEBIT')` avec `CHECK (quantite > 0)`, et un UPSERT de position qui additionnait inconditionnellement la quantité : un `DEBIT` de cession **créditait** le cédant. Ce défaut disparaît avec la quantité signée : l'agrégation est une simple `sum(quantity)`, sans branche conditionnelle donc sans branche fautive.

**Contrôle de partie double**, par `CONSTRAINT TRIGGER ... DEFERRABLE INITIALLY DEFERRED` en fin de transaction : pour chaque `movement_id` et chaque `share_class_id`, `sum(quantity) = 0`. Une conversion de catégorie se décompose en annulation de l'ancienne catégorie + émission de la nouvelle, chacune équilibrée.

**Comptes techniques.** L'équilibre est obtenu grâce à `registry.securities_accounts.account_type` :

| Type de compte | Solde attendu | Rôle |
|---|---|---|
| `ISSUANCE` | **≤ 0** | contrepartie négative de toute action créée |
| `CANCELLATION` | ≥ 0 | titres annulés après réduction de capital |
| `HOLDING` | ≥ 0 | détention d'un actionnaire |
| `TREASURY` | ≥ 0 | auto-détention (privée du droit de vote et **hors quorum**) |
| `ESCROW` | ≥ 0 | séquestre |
| `TRANSIT` | ≥ 0 | compte de passage d'une opération en cours |

Les comptes `ISSUANCE` et `CANCELLATION` n'ont pas de titulaire (`holder_party_id is null`, contrainte `securities_accounts_holder_rule`). **Il n'existe aucune contrainte globale de positivité sur les positions** : la positivité est une propriété par type de compte, vérifiée par `registry.check_account_running_balance()`. C'est ce qui rend la partie double compatible avec la comptabilisation des émissions — l'incohérence de la révision r1, qui imposait à la fois un compte technique négatif et un `CHECK (quantite >= 0)` global, est levée.

### 5. Nature du droit, indivision, démembrement, grèvements

**La ligne de ledger ne porte pas d'`actionnaire_id`.** Elle porte un `account_id`, et c'est le **compte-titres** qui porte la qualité :

```sql
registry.securities_accounts (
  id, company_id, account_type, share_class_id,
  holder_party_id,                                   -- null pour ISSUANCE / CANCELLATION
  right_nature varchar(3) not null default 'PP'
    check (right_nature in ('PP','NP','US','IND')),  -- pleine propriété, nue-propriété, usufruit, indivision
  dismemberment_id uuid, undivided_id uuid, opened_on, closed_on)
```

- **Démembrement** : `registry.dismemberments (usufructuary_party_id, bare_owner_party_id, ...)` ; **deux comptes distincts** sont ouverts sur la même quotité, l'un `US`, l'autre `NP`. La répartition du droit de vote entre usufruitier (AGO) et nu-propriétaire (AGE) est calculée par `registry.voting_rights_asof()`, jamais déduite d'une position brute.
- **Indivision** (successorale ou non) : `registry.undivided_ownerships (mandatary_party_id, ...)` + `registry.undivided_shares (party_id, numerator, denominator)`. **Sans mandataire unique désigné, les voix sont inexerçables au numérateur mais maintenues au dénominateur du quorum** — règle portée par la fonction de calcul des droits, pas par le ledger.
- **Grèvements** : `registry.encumbrances (account_id, kind ∈ PLEDGE | ESCROW | SEIZURE, creditor_party_id, grantor_party_id, encumbered_quantity, granted_on, released_on, deed_reference)`. Un nantissement est un **grèvement sans transfert de quantité** : il ne produit **aucune ligne de mouvement de quantité**, mais il produit bien une **écriture au registre** (`nature = 'NANTISSEMENT'`, quantité d'en-tête renseignée, aucune ligne de quotité) — c'est ce qui satisfait l'obligation d'inscription tout en respectant `check (quantity <> 0)` sur les lignes. La mainlevée est une écriture symétrique (`MAINLEVEE_NANTISSEMENT`) qui renseigne `released_on`.
- Un `CONSTRAINT TRIGGER` déféré (`registry.check_transferable_quantity()`) interdit qu'une cession fasse descendre le solde d'un compte **sous la quotité grevée**.
- **Libération** : `paid_up_delta_xof` par ligne, `registry.payment_defaults` pour les défauts de libération ; les actions non intégralement libérées en défaut voient leurs droits **suspendus**, ce qui est consommé par le calcul des droits de vote (ADR-011 §1).

### 6. Positions — **dérivées**, jamais stockées comme vérité

C'est le point sur lequel la révision r1 était contredite par le code du même sprint. Décision tranchée :

**La position n'est pas une table incrémentale. Elle est une agrégation du ledger.**

| Objet | Nature | Usage autorisé |
|---|---|---|
| `registry.positions_asof(company_id, value_date, known_at)` | fonction `STABLE`, **bitemporelle** | **seule source autorisée en contexte juridique** : opposabilité, contentieux, contrôle du CAC, calcul des droits |
| `registry.mv_current_positions` | **vue matérialisée**, clé unique sur `account_id` | affichage courant, tableau de bord, listes back-office |
| `registry.position_snapshots (company_id, account_id, as_of, quantity, paid_up_xof, last_registry_no)` | table, **cache reconstructible** | arrêtés scellés (record date d'AG, date d'arrêté d'une distribution) |

Conséquences opérationnelles, à assumer explicitement :

1. **Fenêtre de péremption de la vue matérialisée.** `registry.refresh_positions()` exécute `REFRESH MATERIALIZED VIEW CONCURRENTLY registry.mv_current_positions`. `CONCURRENTLY` exige l'index unique `mv_current_positions_pk (account_id)`, ne bloque pas les lecteurs, mais **coûte un balayage complet** : de l'ordre de 2 à 5 s à 5 M de lignes de mouvement. Rafraîchissement **après chaque lot d'écritures** et par job `pg_cron` de sécurité (5 min).
2. **Lecture-après-écriture : la vue matérialisée est interdite sur le chemin de vote et sur le chemin de confirmation d'un mouvement.** Un actionnaire qui vient de céder doit voir sa position exacte immédiatement : ces deux chemins appellent `registry.positions_asof(..., 'infinity')`, qui agrège le ledger en direct.

   > **Justification de performance corrigée en r3 — l'index-only scan invoqué par r2 était impossible.** La révision r2 déclarait le coût acceptable « grâce à l'index couvrant `(account_id) INCLUDE (quantity, paid_up_delta_xof)` sur `registry.movement_lines` ». Or `positions_asof` est **bitemporelle** : elle filtre sur `effective_date` (date d'effet) et sur `recorded_at` (date de connaissance), **dont aucune ne vit sur `registry.movement_lines`** — toutes deux sont portées par l'en-tête `registry.movements`. Toute agrégation à une date exigeait donc une **jointure vers l'en-tête**, ce qui exclut par construction l'index-only scan invoqué. Aucun index supportant cette jointure filtrée n'était prescrit. L'argument servait pourtant à **interdire** la vue matérialisée sur les deux chemins où la fraîcheur est obligatoire : c'est exactement là qu'il devait tenir.
   >
   > **Décision : dénormalisation des deux dates sur la ligne**, cohérente avec l'immuabilité — une ligne de ledger ne change jamais, ses dates non plus :
   >
   > ```sql
   > alter table registry.movement_lines
   >   add column if not exists effective_date date        not null,   -- figée à l'insertion, copiée de l'en-tête
   >   add column if not exists recorded_at    timestamptz not null;   -- idem
   >
   > -- cohérence garantie par la fonction d'écriture, doublée d'un CONSTRAINT TRIGGER déféré
   > -- registry.check_line_dates_match_header() : toute divergence lève LIGNE_DATES_INCOHERENTES.
   >
   > create index if not exists movement_lines_positions_asof
   >   on registry.movement_lines (account_id, effective_date)
   >   include (quantity, paid_up_delta_xof, recorded_at);
   > ```
   >
   > L'index-only scan redevient alors **effectif** et non plus postulé. **Livrable associé, bloquant pour le module B** : un `EXPLAIN (ANALYZE, BUFFERS)` de `positions_asof` sur le jeu de charge (5 M de lignes, cf. §7.4 de `01-architecture.md`) est **publié dans le dossier de performance** et rejoué en CI ; tant qu'il n'est pas produit, la mention d'index-only scan reste une prescription et non une mesure.

3. **Il n'y a plus de « réconciliation ledger vs positions »** au sens de r1 : il n'existe pas deux vérités à comparer. Le contrôle nocturne devient une **vérification d'invariants** (§7), et il conserve son caractère non optionnel. Le nom de la file de jobs correspondante est `verification_invariants` (ADR-008 §2) — le nom `reconciliation` désignait un traitement supprimé.

### 7. Invariants contrôlés

`registry.assert_registry_invariant(company_id, value_date, known_at)` retourne, **par catégorie de titres** :

```
issued      = -(solde du compte ISSUANCE)
cancelled   =   solde du compte CANCELLATION
outstanding =   issued - cancelled
held        =   Σ soldes des comptes HOLDING, TREASURY, ESCROW, TRANSIT
is_consistent = (outstanding = held)
```

**Formulation correcte de l'invariant, remplaçant `Σ position.quantite = societe.capital_actions`** (faux dans les deux hypothèses de r1 : nul si le compte technique est inclus, ignorant l'auto-détention et les titres annulés s'il est exclu) :

> Σ des positions des comptes **non techniques** (`HOLDING`, `TREASURY`, `ESCROW`, `TRANSIT`) = **nombre d'actions en circulation** = actions émises − actions annulées.

Et, **distinctement** :

> `nombre d'actions émises × valeur nominale` = `core.companies.share_capital_xof`.

`nb_actions_emises` est un **comptage** ; `share_capital_xof` est un **montant**. Les confondre sous un même nom `capital_actions` — comme le faisait ADR-004 r1 — produit un contrôle soit faux, soit inopérant. Voir ADR-004, section « Invariants de base ».

Exécution de ces contrôles : par `CONSTRAINT TRIGGER ... DEFERRABLE INITIALLY DEFERRED` en fin de transaction d'écriture (détection **avant** le commit), **et** par job `pg_cron` nocturne, **et** après chaque migration de production (ADR-010 §9), **et** au test de restauration trimestriel (ADR-012 §4). Tout écart déclenche une alerte SIEM et bascule le système en lecture seule.

`registry.verify_hash_chain(company_id)` vérifie la continuité du chaînage des écritures. `registry.detect_registry_gaps(company_id)` détecte les trous de numérotation.

### 8. Indexation

Sur `registry.movements` :
- `unique (company_id, registry_no)` — numéro d'ordre, également clé d'ordre du chaînage
- `unique (company_id, movement_ref)`
- `(company_id, effective_date desc, id)` — états réglementaires, relevés
- `(operation_id)`, `(reverses_movement_id)`, `(share_class_id)`, `(transferor_party_id)`, `(transferee_party_id)`, `(recorded_by)` — **toutes les clés étrangères sont indexées** ; `reverses_movement_id` est la colonne du chemin de contrôle des contre-passations et son absence d'index était un défaut de r1
- **BRIN** sur `recorded_at` : quelques kilo-octets contre ~200 Mo pour un btree sur 5 M de lignes, performances équivalentes sur les balayages temporels d'une table naturellement ordonnée

Sur `registry.movement_lines` :
- `(movement_id, line_no)`
- **`(account_id, effective_date) INCLUDE (quantity, paid_up_delta_xof, recorded_at)`** — index couvrant de `positions_asof`, rendu possible par la dénormalisation des deux dates sur la ligne (§6.2). L'index `(account_id) INCLUDE (quantity, paid_up_delta_xof)` de r2 ne couvrait **aucun** des deux prédicats temporels de la fonction
- `(share_class_id)`, `(lot_id)`

Sur `registry.operations` : `(company_id, status)`, `(target_type, target_id)`, `(applied_movement_id)`, `unique (company_id, operation_type, idempotency_key)`.

Aucun index partiel `WHERE operation_id IS NOT NULL` : `operation_id` est `NOT NULL`, le prédicat serait toujours vrai et le partiel inutile.

## Conséquences

**Positives**
- Reconstruction exacte de l'état du registre à n'importe quelle date **et telle qu'elle était connue à une date antérieure** (`positions_asof` est bitemporelle), sans dépendre d'une sauvegarde.
- Toute écriture porte son numéro d'ordre, son auteur, son signataire, son motif, son opération d'origine et sa date d'effet : la déclaration de l'art. 746-2 est produite par requête, pas par déclaration sur l'honneur.
- Démembrement, indivision, nantissement, séquestre, succession, conversion, réduction de capital et rachat d'actions propres sont représentables — ce que le modèle r1 rendait structurellement impossible.
- Une seule vérité de position : il n'existe pas de solde incrémental susceptible de diverger silencieusement du ledger.
- L'invariant du registre est une **conséquence mécanique** de l'équilibre de chaque écriture, pas un contrôle a posteriori espérant tomber juste.

**Négatives assumées**
- Volume croissant sans limite. Acceptable : 20 M de lignes restent sous 10 Go.
- UX de correction plus lourde : écran de contre-passation dédié, motif obligatoire, double validation, re-signature.
- **Coût de lecture** : une position est une agrégation, pas un `SELECT` sur une ligne. Mitigation : vue matérialisée pour l'affichage, index couvrant pour le chemin juridique, snapshots pour les arrêtés. **Fenêtre de péremption de la vue matérialisée assumée et documentée** (§6.1), avec interdiction explicite sur deux chemins.
- La partie double impose des comptes techniques, concept à expliquer aux utilisateurs métier.
- La signature obligatoire avant application ajoute une étape humaine sur le chemin d'une cession. C'est l'exigence légale, pas une option d'ergonomie.

## Alternatives écartées

| Alternative | Motif du rejet |
|---|---|
| **Colonne `share_count` mise à jour en place** | Perd l'histoire, ne porte ni auteur ni motif, rend les corrections indétectables. Incompatible avec les art. 744-1 et 746-1. |
| **Table de positions incrémentale, écrite dans la même transaction que le mouvement** (révision r1) | Introduit une seconde vérité qui peut diverger, impose une réconciliation nocturne, et **contredit le schéma livré**. Abandonnée en r2 : la position est dérivée. |
| **Quantité positive + colonne `sens`** (révision r1) | Le signe vit alors dans une colonne texte, et toute agrégation doit porter un `CASE`. Un seul oubli inverse un débit en crédit. La quantité signée supprime la classe de bug. |
| **Event sourcing complet avec projections asynchrones** | Cohérence à terme inacceptable : un actionnaire doit voir sa position immédiatement après une cession. Complexité de reprise disproportionnée. |
| **Partitionnement `RANGE (effective_date)` dès l'origine** | Prématuré. Seuils de déclenchement : ~50-100 Go ou ~100 M de lignes ; nous sommes à 2,5 Go et 5 M. Coût immédiat réel : toute clé unique devrait inclure la clé de partition, ce qui casserait `unique (company_id, registry_no)` — le numéro d'ordre, qui est une exigence légale. Réévaluation au-delà de 30 Go, et seulement par archivage d'exercices clos. |
| **Ledger dans une base séparée** | Perd l'atomicité entre écriture, signature et audit. Aucun bénéfice au volume visé. |
| **`SEQUENCE` Postgres pour `registry_no`** | Une `SEQUENCE` est **non transactionnelle** : un `ROLLBACK` ne restitue pas le numéro consommé, et la numérotation présente donc des trous par construction. Incompatible avec l'exigence de continuité de l'art. 746-1. Le compteur en table, verrouillé et transactionnel, est retenu précisément pour cette propriété. |
| **Contre-passation à la même date d'effet que l'écriture annulée** (révision r2) | Incompatible avec la contrainte `operation_date <= effective_date` du même bloc DDL dès que la correction est postérieure à la date d'effet — c'est-à-dire dans le cas nominal. Rendait le seul mécanisme de correction du registre inexécutable. Et contredit l'art. 744-1 : l'annulation prend effet à sa propre inscription. |
