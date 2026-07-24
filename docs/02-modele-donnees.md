# 02 — Modèle de données et DDL

**Projet** : Logiciel de gestion des actionnaires — Ekanbonou SA (SA de droit OHADA, Bénin)
**Cible** : PostgreSQL 17 managé (Supabase), backend NestJS en connexion directe
**Migration** : `infra/supabase/migrations/20260722000001_schema_initial.sql`
**Date** : 2026-07-22

---

## 1. Décisions structurantes

| # | Décision | Justification | Alternative écartée |
|---|---|---|---|
| D1 | **Ledger append-only en partie double** sur comptes-titres, positions dérivées | `SUM(quantité)=0` par écriture rend l'invariant « somme des positions = actions émises » *émergent* et non vérifiable a posteriori. Isomorphe à l'art. 744-1 AUSCGIE (inscription en compte, virement de compte à compte). | Colonne mutable `shareholder.nb_shares` : deux sources de vérité qui divergent. |
| D2 | **Bitemporalité stricte** : `operation_date` ≤ `effective_date`, `recorded_at` | L'art. 744-1 fait naître le transfert de propriété à l'inscription en compte, pas à la signature de l'acte. Restituer « la position au 31/12/2024 telle que connue au 15/01/2025 » devient un double filtre. | Une seule date : fausse la liste des actionnaires, la feuille de présence, le quorum et le dividende. |
| D3 | **Corrections par contre-passation**, jamais par UPDATE/DELETE | Art. 135 (interdiction d'addition, suppression, interversion) + numéro d'ordre continu de l'art. 746-1. Une écriture inverse (mêmes comptes, quantités opposées, **même date d'effet**) s'annule naturellement à l'agrégation. | Flag `cancelled=true` filtré dans les requêtes : reconstruction bitemporelle fragile. |
| D4 | **Montants en `bigint` XOF entier**, suffixe `_xof` | Le franc CFA BCEAO a un exposant décimal 0. L'art. 387/750 impose un nominal « exprimé en nombre entier ». `numeric(20,2)` introduirait deux décimales juridiquement inexistantes. **Divergence assumée** avec la convention `numeric(15,2)` du corpus UPJUNOO. | `numeric` ou pire `double precision`. |
| D5 | **`varchar` + `CHECK`, aucun type ENUM Postgres** | Un ENUM ne se réordonne pas, ne perd pas de valeur, et `ALTER TYPE … ADD VALUE` ne peut pas être suivi d'un usage de la nouvelle valeur dans la même transaction — ce qui casse une migration atomique. Le `CHECK` s'altère en une seule instruction, se lit dans `information_schema`, et se génère en type TypeScript aussi facilement. Les domaines réellement extensibles (pays, banques, types de document, barèmes) sont des tables `ref.*`. | ENUM natifs (proposés par la reconnaissance domaine). |
| D6 | **Schémas dédiés** (`app`, `ref`, `authz`, `core`, `registry`, `dividend`, `assembly`, `docs`, `notify`, `audit`), `public` laissé vide | La Data API Supabase n'expose que `public` : les schémas métier sont donc inaccessibles depuis le navigateur par construction, avant même toute policy. **Divergence assumée** avec le « tout en `public` » du corpus UPJUNOO, justifiée par un accès client direct à Supabase. | Tout dans `public` + RLS seule. |
| D7 | **RLS activée et FORCÉE partout, aucune policy dans cette migration** | Le résultat est un DENY total, y compris pour le propriétaire : le schéma est sûr dès sa création. Les policies sont posées par la migration RLS, générée depuis `authz.role_permissions` et couverte par pgTAP. | Policies dispersées dans la migration de schéma. |
| D8 | **Numéro d'ordre du registre par compteur transactionnel verrouillé** (`registry.registry_counters`) | Verrou de ligne par société ⇒ sérialise les écritures ⇒ garantit *simultanément* la continuité du numéro (art. 746-1 6°) et l'ordre du chaînage de hachage, sans niveau `SERIALIZABLE`. | `GENERATED ALWAYS AS IDENTITY` : trous à chaque ROLLBACK, pas de sérialisation de la chaîne. |
| D9 | **Deux chaînes de hachage** (registre, audit) + table d'ancrage externe | Le chaînage interne ne protège pas d'un superutilisateur qui recalcule toute la chaîne. `audit.chain_anchors` stocke la racine de Merkle signée Ed25519 (clé en KMS externe) déposée en WORM. | Chaînage seul, présenté comme « inviolable ». |
| D10 | **Maker/checker en contrainte de base** (`validated_by <> submitted_by`) | Un contrôle en TypeScript se contourne par un appel direct. La contrainte est vérifiée par le moteur. | Garde applicative NestJS uniquement. |

---

## 2. Cartographie des schémas

| Schéma | Rôle | Exposé Data API |
|---|---|---|
| `app` | Fonctions helper (`current_user_id`, `has_permission`, `forbid_mutation`, `sha256`, `searchable`) | non |
| `ref` | Référentiels : pays, devises, types de pièce, banques, types de document, barème IRCM | non |
| `authz` | Comptes applicatifs, rôles, permissions, délégations, sessions, codes de secours MFA | non |
| `core` | Société, paramètres statutaires versionnés, exercices, catégories d'actions, capital, **actionnaires** | non |
| `registry` | **Registre des titres nominatifs** : comptes-titres, mouvements, lignes, signatures, lots, démembrements, grèvements, agréments, maker/checker | non |
| `dividend` | Affectation du résultat, distributions, tranches, lignes, paiements, bordereaux, exports | non |
| `assembly` | Assemblées, ordre du jour, résolutions, convocations, présence, procurations, urne, résultats, PV | non |
| `docs` | Documents générés et téléversés, journal d'accès, demandes d'export | non |
| `notify` | Gabarits, préférences, envois, événements de livraison | non |
| `audit` | `events` (métier), `login_events` (connexion), `chain_anchors` (ancrage externe) | non |

---

## 3. Diagrammes entité-relation

### 3.1 Identité, accès et référentiels

```mermaid
erDiagram
    ROLES ||--o{ ROLE_PERMISSIONS : accorde
    PERMISSIONS ||--o{ ROLE_PERMISSIONS : figure_dans
    USER_ACCOUNTS ||--o{ USER_ROLES : porte
    ROLES ||--o{ USER_ROLES : attribue
    USER_ACCOUNTS ||--o{ SESSIONS : ouvre
    USER_ACCOUNTS ||--o{ MFA_BACKUP_CODES : detient
    USER_ACCOUNTS ||--o{ DELEGATIONS : delegue
    PARTIES ||--o| USER_ACCOUNTS : identifie

    USER_ACCOUNTS {
        uuid id PK
        uuid auth_user_id UK "auth.users"
        uuid party_id FK "cle d identite reelle"
        varchar phone_e164 "identifiant de connexion revocable"
        timestamptz phone_verified_at
        varchar status "pending|active|self_service_frozen|phone_stale|suspended|closed"
        timestamptz mfa_totp_enrolled_at
    }
    USER_ROLES {
        uuid id PK
        uuid user_id FK
        varchar role_code FK
        timestamptz valid_from
        timestamptz valid_until "mandat du CAC"
        uuid granted_by
        uuid approved_by "<> granted_by"
    }
    DELEGATIONS {
        uuid id PK
        varchar purpose "REGISTRY_SIGNATURE|MEETING_CHAIR|APPROVAL|READ_ONLY"
        timestamptz valid_from
        timestamptz valid_until
    }
```

### 3.2 Actionnaires (héritage table de base / tables spécialisées)

```mermaid
erDiagram
    PARTIES ||--o| NATURAL_PERSONS : specialise
    PARTIES ||--o| LEGAL_ENTITIES : specialise
    PARTIES ||--o{ ADDRESSES : domicilie
    PARTIES ||--o{ CONTACT_POINTS : joint
    PARTIES ||--o{ PHONE_HISTORY : historise
    PARTIES ||--o{ IDENTITY_DOCUMENTS : justifie
    PARTIES ||--o{ TAX_PROFILES : impose
    PARTIES ||--o{ BANK_ACCOUNTS : encaisse
    PARTIES ||--o{ RELATED_PARTIES : ayant_droit
    PARTIES ||--o{ LEGAL_REPRESENTATIVES : represente

    PARTIES {
        uuid id PK
        uuid company_id FK
        varchar party_ref UK "ACT-2026-00042"
        varchar party_type "PP|PM"
        varchar display_name
        text search_name "genere, unaccent+lower, index trigram"
        varchar status
        varchar kyc_status
        boolean is_company_itself "porte l auto-detention"
        boolean legal_hold "bloque toute purge"
    }
    NATURAL_PERSONS {
        uuid party_id PK
        varchar last_name
        varchar first_names
        date birth_date
        varchar marital_regime "art. 765"
        date deceased_on "ouvre la succession"
    }
    LEGAL_ENTITIES {
        uuid party_id PK
        varchar legal_name
        varchar rccm_number
        timestamptz ubo_declared_at
    }
    IDENTITY_DOCUMENTS {
        uuid id PK
        bytea number_ciphertext "AES-256-GCM, DEK KMS externe"
        bytea number_bidx "HMAC, index aveugle unique"
        smallint key_version
    }
    CONTACT_POINTS {
        uuid id PK
        varchar channel "PHONE|EMAIL|FAX|POSTAL"
        varchar value
        timestamptz econvocation_consent_at "art. 518, revocable"
        timestamptz consent_revoked_at
    }
```

### 3.3 Société, capital et catégories d'actions

```mermaid
erDiagram
    COMPANIES ||--o{ STATUTORY_PARAMETERS : versionne
    COMPANIES ||--o{ FISCAL_YEARS : exerce
    COMPANIES ||--o{ SHARE_CLASSES : emet
    SHARE_CLASSES ||--o{ SHARE_CLASS_VERSIONS : versionne
    COMPANIES ||--o{ CAPITAL_OPERATIONS : decide
    CAPITAL_OPERATIONS ||--o{ CAPITAL_HISTORY : materialise

    COMPANIES {
        uuid id PK
        varchar legal_name
        varchar rccm_number UK
        smallint fiscal_year_end_month
        boolean is_public_offering "capital min 100 000 000 si vrai"
    }
    STATUTORY_PARAMETERS {
        uuid id PK
        daterange validity "EXCLUDE gist, sans chevauchement"
        boolean allows_postal_vote "art. 133-1"
        boolean allows_remote_participation "art. 133-2, vote ORAL"
        boolean uses_record_date_j3 "art. 541"
        boolean has_approval_clause "art. 765-3"
        boolean double_voting_rights_enabled "art. 544"
        bigint vote_cap_per_shareholder "art. 543, inopposable en AGE"
        numeric first_dividend_rate "art. 145, sur montant LIBERE"
    }
    SHARE_CLASS_VERSIONS {
        uuid id PK
        daterange validity
        bigint nominal_value_xof "entier, art. 387/750"
        numeric votes_per_share "0 = sans droit de vote"
        boolean double_vote_eligible
        smallint dividend_rank
    }
    FISCAL_YEARS {
        uuid id PK
        date closes_on
        date ago_statutory_deadline "genere: cloture + 6 mois"
        date dividend_payment_deadline "genere: cloture + 9 mois"
        date judicial_extension_until
        bigint equity_xof "alerte si < capital/2"
    }
```

### 3.4 Registre des titres — le cœur du modèle

```mermaid
erDiagram
    SECURITIES_ACCOUNTS ||--o{ MOVEMENT_LINES : mouvemente
    MOVEMENTS ||--o{ MOVEMENT_LINES : equilibre
    MOVEMENTS ||--o| MOVEMENT_SEALS : scelle
    MOVEMENTS ||--o| MOVEMENT_SIGNATURES : signe
    MOVEMENTS ||--o| MOVEMENTS : contre_passe
    SECURITIES_ACCOUNTS ||--o{ LOTS : compose
    SECURITIES_ACCOUNTS ||--o{ ENCUMBRANCES : greve
    SECURITIES_ACCOUNTS ||--o{ NUMBERED_HOLDINGS : numerote
    SECURITIES_ACCOUNTS ||--o{ PAYMENT_DEFAULTS : defaille
    DISMEMBERMENTS ||--o{ SECURITIES_ACCOUNTS : demembre
    UNDIVIDED_OWNERSHIPS ||--o{ SECURITIES_ACCOUNTS : indivise
    UNDIVIDED_OWNERSHIPS ||--o{ UNDIVIDED_SHARES : repartit
    OPERATIONS ||--o| MOVEMENTS : produit
    OPERATIONS ||--o{ OPERATION_VALIDATIONS : valide
    TRANSFER_APPROVALS ||--o| MOVEMENTS : aboutit

    SECURITIES_ACCOUNTS {
        uuid id PK
        varchar account_type "ISSUANCE|HOLDING|TREASURY|CANCELLATION|ESCROW|TRANSIT"
        uuid share_class_id FK
        uuid holder_party_id FK "NULL si ISSUANCE/CANCELLATION"
        varchar right_nature "PP|NP|US|IND"
    }
    MOVEMENTS {
        uuid id PK
        bigint registry_no UK "numero d ordre continu, art. 746-1 6"
        varchar movement_ref "MVT-00000123"
        varchar nature
        date operation_date "acte, art. 763-1"
        date effective_date "inscription = transfert, art. 744-1"
        date notified_to_company_on
        date opposable_company_on
        date opposable_third_on
        timestamptz recorded_at "temps de transaction"
        uuid reverses_movement_id UK
        text reversal_reason "obligatoire si contre-passation"
        bytea previous_hash
        bytea hash
    }
    MOVEMENT_LINES {
        bigint id PK
        uuid movement_id FK
        uuid account_id FK
        uuid share_class_id FK
        bigint quantity "signe, SUM=0 par categorie"
        int8range share_numbers
        bigint paid_up_delta_xof
        uuid lot_id FK
    }
    MOVEMENT_SIGNATURES {
        uuid movement_id UK "une signature par ecriture"
        uuid signer_user_id FK
        varchar signer_capacity "LEGAL_REPRESENTATIVE|DELEGATE"
        uuid delegation_id FK
    }
    LOTS {
        uuid id PK
        bigint initial_quantity
        date registered_since "depart du delai de 2 ans, art. 544"
        date dividend_entitlement_date "jouissance"
        bigint paid_up_xof "base du premier dividende"
    }
    ENCUMBRANCES {
        uuid id PK
        varchar encumbrance_type "PLEDGE|ESCROW|SEIZURE"
        bigint encumbered_quantity
        date deemed_consent_on "silence 3 mois, art. 773"
        varchar vote_exercised_by "GRANTOR par defaut, art. 540"
    }
    TRANSFER_APPROVALS {
        uuid id PK
        date decision_deadline "genere: demande + 3 mois, art. 768"
        date buyback_deadline "refus + 3 mois, art. 769"
        date valuation_extension_until "+3 mois max, art. 771"
        varchar exempt_reason "art. 765, court-circuite le workflow"
        varchar clause_source "STATUTORY|SHAREHOLDERS_AGREEMENT"
    }
```

### 3.5 Dividendes

```mermaid
erDiagram
    FISCAL_YEARS ||--o| PROFIT_ALLOCATIONS : affecte
    PROFIT_ALLOCATIONS ||--o{ DISTRIBUTIONS : finance
    DISTRIBUTIONS ||--o{ DISTRIBUTION_TRANCHES : ordonne
    DISTRIBUTION_TRANCHES ||--o{ DIVIDEND_LINES : sert
    DIVIDEND_LINES ||--o{ PAYMENTS : regle
    DISTRIBUTIONS ||--o{ PAYMENT_SLIPS : edite
    DISTRIBUTIONS ||--o{ ACCOUNTING_EXPORTS : exporte
    PARTIES ||--o{ DIVIDEND_LINES : beneficie

    PROFIT_ALLOCATIONS {
        uuid id PK
        bigint net_result_xof
        bigint prior_losses_xof
        bigint legal_reserve_charge_xof "10% de (resultat - pertes), plafond 1/5 capital"
        bigint distributable_profit_xof "art. 143"
        bigint equity_after_xof "butee art. 143 dernier alinea"
        uuid submitted_by
        uuid validated_by "<> submitted_by"
    }
    DISTRIBUTIONS {
        uuid id PK
        varchar mode "DPA|ENVELOPE"
        bigint envelope_xof
        date record_date
        date payment_date "<= cloture + 9 mois, art. 146"
        bigint remainder_to_retained_xof "reliquat explicite"
        bytea computation_hash
    }
    DIVIDEND_LINES {
        bigint id PK
        uuid beneficiary_party_id FK
        varchar capacity "FULL_OWNER|USUFRUCTUARY|BARE_OWNER|PLEDGE_CREDITOR|UNDIVIDED_MANDATARY"
        bigint shares
        numeric exact_share "38,18 avant arrondi"
        bigint gross_xof
        numeric withholding_rate "7|10|15 pourcent"
        bigint withholding_xof "arrondi LIGNE PAR LIGNE"
        bigint net_xof "= gross - withholding"
        integer remainder_rank "plus forts restes"
    }
```

### 3.6 Assemblées générales

```mermaid
erDiagram
    MEETINGS ||--o{ AGENDA_ITEMS : inscrit
    MEETINGS ||--o{ RESOLUTIONS : soumet
    MEETINGS ||--o{ CONVOCATIONS : convoque
    MEETINGS ||--o{ ATTENDANCE_ENTRIES : emarge
    MEETINGS ||--o{ ATTENDANCE_CERTIFICATIONS : certifie
    MEETINGS ||--o{ QUORUM_COMPUTATIONS : calcule
    MEETINGS ||--o{ TECHNICAL_INCIDENTS : journalise
    MEETINGS ||--o{ MINUTES : redige
    MINUTES ||--o{ MINUTES_SIGNATURES : signe
    RESOLUTIONS ||--o{ VOTE_EXCLUSIONS : exclut
    RESOLUTIONS ||--o{ BALLOTS : recoit
    RESOLUTIONS ||--o| RESOLUTION_RESULTS : depouille
    PROXIES ||--o{ ATTENDANCE_ENTRIES : represente
    BALLOTS ||--o| BALLOT_IDENTITIES : relie_si_non_secret
    ATTENDANCE_ENTRIES ||--o| BALLOT_IDENTITIES : anti_double_vote

    MEETINGS {
        uuid id PK
        varchar meeting_type "AGO|AGE|MIXED|SPECIAL"
        smallint convocation_rank "1|2|3"
        date record_date
        varchar record_date_rule "MEETING_DAY|T_MINUS_3_BUSINESS_DAYS"
        date auditor_convened_on "art. 721, a peine de nullite"
        bytea electorate_hash "corps electoral scelle avant ouverture"
    }
    RESOLUTIONS {
        uuid id PK
        varchar resolution_kind "ORDINARY|EXTRAORDINARY|SPECIAL|UNANIMOUS"
        varchar quorum_basis "VOTING_SHARES (AGO) | ALL_SHARES (AGE)"
        varchar majority_rule "SIMPLE|TWO_THIRDS|UNANIMITY"
        boolean secret_ballot
    }
    CONVOCATIONS {
        uuid id PK
        varchar channel "JAL|REGISTERED_MAIL|ACKNOWLEDGED_RECEIPT|EMAIL|FAX|HAND_DELIVERY"
        uuid consent_contact_id FK "obligatoire si EMAIL/FAX"
        timestamptz received_at "le delai se compte a la RECEPTION"
    }
    ATTENDANCE_ENTRIES {
        uuid id PK
        varchar participation_mode "PRESENT|REPRESENTED|POSTAL|REMOTE"
        bigint shares
        bigint votes "distinct des actions, art. 532"
        timestamptz signed_at "emargement a l entree en seance"
    }
    BALLOTS {
        uuid id PK
        bytea voter_token "AUCUNE FK vers l emargement"
        varchar choice "FOR|AGAINST|ABSTAIN|BLANK"
        bytea encrypted_choice
        bigint weight_votes
        varchar channel "IN_SESSION|POSTAL|REMOTE_ORAL|PROXY"
        bytea hash
    }
    RESOLUTION_RESULTS {
        uuid resolution_id UK
        bigint votes_expressed "hors blancs"
        boolean adopted
        integer ballots_count "= attendance_count"
        bytea merkle_root "recomptage independant"
    }
```

### 3.7 Documents, notifications, audit

```mermaid
erDiagram
    DOCUMENT_TYPES ||--o{ DOCUMENTS : type
    DOCUMENTS ||--o{ DOCUMENT_ACCESSES : trace
    DOCUMENTS ||--o| DOCUMENTS : remplace
    EXPORT_REQUESTS ||--o| DOCUMENTS : produit
    TEMPLATES ||--o{ MESSAGES : instancie
    MESSAGES ||--o{ DELIVERY_EVENTS : livre
    PARTIES ||--o{ PREFERENCES : parametre
    EVENTS ||--o{ CHAIN_ANCHORS : ancre

    DOCUMENTS {
        uuid id PK
        varchar origin "GENERATED|UPLOADED"
        smallint version
        varchar storage_bucket
        varchar storage_path "UUID, aucune PII"
        bytea sha256
        boolean is_encrypted
        varchar scan_status "quarantine|clean|infected|rejected"
        date retention_until "NULL = illimitee"
        boolean legal_hold
    }
    EXPORT_REQUESTS {
        uuid id PK
        text justification
        uuid requested_by
        uuid approved_by "<> requested_by"
        varchar watermark "marquage individuel"
        timestamptz url_expires_at
    }
    EVENTS {
        bigint seq PK
        varchar action "domaine.ressource.verbe"
        varchar outcome "success|failure|denied"
        bigint amount_xof "journal financier fusionne"
        jsonb before_state
        jsonb after_state
        text canonical_payload "RFC 8785"
        bytea previous_hash
        bytea hash
    }
    CHAIN_ANCHORS {
        uuid id PK
        varchar chain_name "audit_events|registry_movements|ballots"
        bytea merkle_root
        bytea signature "Ed25519, cle en KMS externe"
        bytea timestamp_token "RFC 3161"
        text external_uri "S3 Object Lock Compliance"
    }
```

---

## 4. Dictionnaire de données (tables principales)

Les commentaires `COMMENT ON` du fichier SQL font foi ; ce tableau est un index de lecture.

### 4.1 `registry.movements` — en-tête du registre

| Colonne | Type | Contrainte | Rôle |
|---|---|---|---|
| `id` | uuid | PK | Identifiant technique |
| `registry_no` | bigint | UK (company, no) | Numéro d'ordre continu, art. 746-1 6° |
| `movement_ref` | varchar(20) | UK | `MVT-00000123`, porté par les documents |
| `nature` | varchar(30) | CHECK 23 valeurs | Transfert, conversion, nantissement, séquestre, opérations sur capital |
| `operation_date` | date | ≤ `effective_date` | Date de l'acte |
| `effective_date` | date | — | **Date d'effet** = inscription en compte (art. 744-1) |
| `notified_to_company_on` | date | — | Notification de l'accord des parties à la société |
| `opposable_company_on` / `opposable_third_on` | date | — | Formalités de l'art. 763-1 |
| `recorded_at` | timestamptz | `clock_timestamp()` | Temps de transaction (bitemporalité) |
| `keeps_seniority` | boolean | — | Conservation de l'ancienneté pour le vote double (art. 545) |
| `reverses_movement_id` | uuid | UK, FK auto | Contre-passation ; impose `reversal_reason` |
| `previous_hash` / `hash` | bytea | NOT NULL | Chaînage SHA-256 |

### 4.2 `registry.movement_lines` — postings

| Colonne | Type | Rôle |
|---|---|---|
| `quantity` | bigint ≠ 0 | Quantité signée. Débit cédant négatif, crédit cessionnaire positif |
| `share_numbers` | int8range | Plage de numéros ; unicité via `numbered_holdings` (EXCLUDE GiST) |
| `paid_up_delta_xof` | bigint | Variation de la fraction libérée |
| `lot_id` | uuid | Rattachement au lot (ancienneté, jouissance, libération) |

### 4.3 Tables append-only (UPDATE/DELETE bloqués par trigger + REVOKE)

`registry.movements`, `registry.movement_lines`, `registry.movement_seals`, `registry.movement_signatures`, `dividend.dividend_lines`, `assembly.ballots`, `audit.events`, `audit.login_events`, `audit.chain_anchors`, `docs.document_accesses`, `notify.delivery_events`.

### 4.4 Colonnes chiffrées (enveloppe applicative, KMS externe)

| Table | Colonne claire | Colonne chiffrée | Index aveugle |
|---|---|---|---|
| `core.identity_documents` | `number_last4` | `number_ciphertext` | `number_bidx` (UNIQUE partiel) |
| `core.bank_accounts` | `account_last4` | `account_ciphertext` | `account_bidx` |

**Jamais chiffrés** : clés primaires/étrangères, `party_ref`, nom/prénoms (recherche trigram et obligation de tenue lisible du registre), quantités, montants, dates, colonnes d'audit. Protection = RLS + masquage par vue + anonymisation hors production.

---

## 5. Invariants et leur implémentation

| # | Invariant | Implémentation | Fichier SQL |
|---|---|---|---|
| I1 | Toute écriture est équilibrée **par catégorie** : `SUM(quantity)=0` | `CONSTRAINT TRIGGER … DEFERRABLE INITIALLY DEFERRED` sur `movement_lines` → `registry.check_movement_balance()` | §7.2 |
| I2 | Aucun compte de détention n'a de solde négatif **à aucune date de valeur** | Trigger contrainte différé → fonction fenêtre `SUM() OVER (ORDER BY effective_date, registry_no, id)`, `MIN(cum) ≥ 0`. Les comptes `ISSUANCE` sont contrôlés en sens inverse (`MAX(cum) ≤ 0`) | §7.2 |
| I3 | `SUM(détentions) = émises − annulées` par catégorie | `registry.assert_registry_invariant(company, date, known_at)` — job quotidien, alerte bloquante | §9.1 |
| I4 | Numéro d'ordre continu | Compteur verrouillé + `registry.detect_registry_gaps()` (un trou ne peut naître que d'un ROLLBACK) | §7.1 / §9.1 |
| I5 | Chaîne de hachage du registre intacte | `registry.verify_hash_chain(company)` | §9.1 |
| I6 | Chaîne d'audit intacte | `audit.verify_chain(from, to)` + verrou consultatif transactionnel à l'insertion | §14 |
| I7 | Un même numéro de titre n'appartient jamais à deux comptes à la même date | `EXCLUDE USING gist (company_id =, share_class_id =, share_numbers &&, period &&)` sur `numbered_holdings` | §8 |
| I8 | Une cession ne porte que sur la quotité non grevée | Trigger contrainte différé `registry.check_transferable_quantity()` | §8 |
| I9 | Réserve légale ≥ 10 % de (résultat − pertes antérieures), plafond 1/5 du capital | Trigger `dividend.check_profit_allocation()` — bloquant (art. 546 2° : délibération NULLE) | §10 |
| I10 | Aucune distribution si capitaux propres < capital + réserves non distribuables | Même trigger (art. 143) | §10 |
| I11 | Mise en paiement ≤ clôture + 9 mois | Trigger `dividend.check_payment_deadline()`, prorogation judiciaire enregistrée en donnée | §10 |
| I12 | `SUM(gross_xof) + reliquat = enveloppe` | Trigger contrainte différé `dividend.check_distribution_total()` | §10 |
| I13 | `net = gross − withholding` | CHECK ligne | §10 |
| I14 | Convocation reçue ≥ 15 j (1ʳᵉ) / 6 j (suivantes) avant l'assemblée, canal électronique consenti | Trigger `assembly.check_convocation_notice()` | §11 |
| I15 | Quorum et majorité non paramétrables | Trigger `assembly.enforce_resolution_rules()` : écrase toute valeur fournie | §11 |
| I16 | Un votant, un bulletin par résolution | `UNIQUE(resolution_id, attendance_id)` sur `ballot_identities` (mode nominatif) + `UNIQUE(resolution_id, voter_token)` sur `ballots` | §11 |
| I17 | Cardinaux urne = émargements | CHECK `ballots_count = attendance_count` sur `resolution_results` | §11 |
| I18 | Capital souscrit ≥ 10 000 000 (100 000 000 si APE) | Trigger `core.check_minimum_capital()` | §5 |
| I19 | Maker ≠ checker | CHECK sur `registry.operations`, `dividend.profit_allocations`, `dividend.distributions`, `docs.export_requests`, `dividend.accounting_exports`, `authz.user_roles` | transverse |
| I20 | Pas d'auto-attribution de rôle | Trigger `authz.forbid_self_role_grant()` | §4 |
| I21 | Versions statutaires et versions de catégorie sans chevauchement | `EXCLUDE USING gist (… =, validity &&)` | §5 |

---

## 6. Concurrence

Trois points de contention identifiés, traités par le moteur et non par l'applicatif.

**1. Deux cessions simultanées sur la même ligne de titres.**
`registry.seal_movement()` exécute `INSERT … ON CONFLICT (company_id) DO UPDATE SET last_number = last_number + 1 RETURNING last_number` sur `registry.registry_counters`. Cette instruction prend un **verrou de ligne exclusif** sur le compteur de la société ; la seconde transaction attend le COMMIT de la première. Conséquences : (a) les numéros d'ordre sont attribués dans l'ordre de commit, (b) le `previous_hash` lu par la seconde transaction est nécessairement le `hash` définitif de la première — **aucune fourche de chaîne possible**, (c) le contrôle de solde différé de la seconde transaction voit la première écriture. Le débit volumétrique d'un registre non coté rend cette sérialisation sans effet pratique.

**2. Contrôles d'invariant et ordre d'insertion.**
Les triggers d'équilibre, de solde et de grèvement sont des `CONSTRAINT TRIGGER … DEFERRABLE INITIALLY DEFERRED` : ils s'exécutent **au COMMIT**, après toutes les lignes de l'écriture. On peut donc insérer l'en-tête puis les lignes une à une, et l'écriture n'est jamais jugée déséquilibrée en cours de transaction. Aucun besoin de `SET TRANSACTION ISOLATION LEVEL SERIALIZABLE`.

**3. Numéros de titres.**
`EXCLUDE USING gist` sur `numbered_holdings` est appliqué par l'index : deux transactions concurrentes tentant d'attribuer une plage chevauchante à la même date sont arbitrées par le moteur, l'une échoue. Un trigger applicatif équivalent serait sujet à une fenêtre de course.

**4. Chaîne d'audit.**
`audit.seal_event()` prend `pg_advisory_xact_lock(hashtext('ekanbonou.audit_chain'))` avant de lire le dernier hash : la chaîne globale est sérialisée, y compris entre transactions portant sur des sociétés différentes.

**Recommandation d'exploitation** : une écriture de registre = une transaction courte, idéalement une seule instruction applicative (`registry.post_movement()` à écrire côté NestJS/PLpgSQL), afin de minimiser la durée de détention du verrou de compteur et le risque de trou par ROLLBACK.

---

## 7. Règles de gestion (extrait normatif)

### 7.1 Registre

- **RG-01** Le transfert de propriété se produit à `effective_date` (inscription en compte). La date de signature de l'acte (`operation_date`) ne produit aucun effet translatif.
- **RG-02** Toute écriture doit être signée (`registry.movement_signatures`) par le représentant légal ou un délégué porteur d'une `authz.delegations` de type `REGISTRY_SIGNATURE`. Une écriture non signée est visible dans `registry.v_legal_register` avec `ecriture_signee = false` : le CAC ne peut pas conclure à une tenue conforme (art. 746-2).
- **RG-03** Une erreur se corrige par une écriture `CONTREPASSATION` portant `reverses_movement_id`, `reversal_reason` obligatoire et **la même `effective_date`** que l'écriture corrigée, puis par une nouvelle écriture correcte. Aucune suppression, aucune réécriture.
- **RG-04** Le nantissement et le séquestre s'inscrivent au registre (`registry.encumbrances` + un `movements` de nature `NANTISSEMENT`/`SEQUESTRE` sans ligne de quantité). Un nantissement **ne déplace jamais** de titres.
- **RG-05** Les clauses d'agrément, de préemption et d'inaliénabilité sont désactivées lorsque `transfer_approvals.exempt_reason` est renseigné (succession, liquidation de communauté, conjoint, ascendant, descendant — art. 765).
- **RG-06** Un agrément non notifié dans les 3 mois est réputé donné ; un rachat non organisé dans les 3 mois du refus vaut agrément. Les deux échéances sont des colonnes générées, exploitées par un job de bascule automatique en `deemed_granted`.

### 7.2 Droits de vote

- **RG-10** Base de quorum : **AGO = actions ayant droit de vote** (art. 549) ; **AGE et assemblée spéciale = les actions** (art. 553, 556). Deux dénominateurs distincts, imposés par `resolutions.quorum_basis`.
- **RG-11** Sont exclues du numérateur *et* du dénominateur des voix : les actions auto-détenues (`account_type = 'TREASURY'`, art. 542/640) et les actions en défaut de libération plus d'un mois après mise en demeure (`payment_defaults.rights_suspended_from ≤ date`, art. 775).
- **RG-12** Les exclusions de vote se calculent **résolution par résolution** (`assembly.vote_exclusions`), jamais au niveau de l'assemblée.
- **RG-13** Le vote double exige : catégorie éligible, statuts l'activant, lot entièrement libéré, `registered_since ≤ date − 2 ans`. Imputation FIFO en sortie, figée dans le code.
- **RG-14** Le vote par correspondance et la participation à distance sont refusés si `statutory_parameters.allows_postal_vote` / `allows_remote_participation` est faux à la date de l'assemblée.
- **RG-15** En participation à distance, le vote est **oral** : `ballots.channel = 'REMOTE_ORAL'` enregistre la voix constatée par le bureau. Aucun bouton de vote électronique en séance.

### 7.3 Dividendes

- **RG-20** Séquence d'affectation : bénéfice distribuable (art. 143) → réserve légale (art. 546 2°) → réserves statutaires → réserves facultatives → dividende → report à nouveau (art. 144). Chaque étape est une colonne de `dividend.profit_allocations`, contrôlée par trigger.
- **RG-21** Mode `DPA` (recommandé) : `gross_i = dps_xof × shares_i`, exact, aucun reliquat par bénéficiaire ; le solde va en report à nouveau. Mode `ENVELOPE` : plus forts restes, tri `(reste DESC, shares DESC, beneficiary_party_id ASC)`, `remainder_rank` tracé.
- **RG-22** La retenue à la source est calculée et arrondie **ligne par ligne**. `SUM(withholding_xof)` = montant déclaré.
- **RG-23** Aucun acompte sur dividende n'est implémenté : le terme n'existe pas dans l'AUSCGIE et la doctrine majoritaire le juge impossible (risque de dividende fictif, art. 889).
- **RG-24** Le bénéficiaire n'est pas toujours le titulaire : usufruitier pour le bénéfice courant, nu-propriétaire pour les réserves, créancier nanti si les fruits sont dans l'assiette, mandataire pour l'indivision (`dividend_lines.capacity`).

### 7.4 Sécurité et conformité

- **RG-30** Le numéro de téléphone est un identifiant de connexion révocable, jamais la clé d'identité. Toute réapparition d'un numéro historisé pour un autre `party_id` bloque le compte.
- **RG-31** Aucune écriture métier par le rôle `authenticated` : toutes les écritures passent par des fonctions `SECURITY DEFINER` avec `SET search_path = ''`.
- **RG-32** Tout export de masse est une opération maker/checker, marquée individuellement (`watermark`), livrée par URL signée courte, journalisée.
- **RG-33** La purge ne s'applique jamais au registre, aux mouvements, aux PV et aux bulletins (`legal_hold`). Elle procède par **anonymisation** des données accessoires, jamais par DELETE.

---

## 8. Vues et fonctions livrées

| Objet | Type | Usage |
|---|---|---|
| `registry.positions_asof(company, value_date, known_at)` | fonction STABLE | Restitution bitemporelle. `known_at = 'infinity'` = vérité courante |
| `registry.mv_current_positions` | vue matérialisée | Cache des positions du jour ; index unique pour `REFRESH … CONCURRENTLY` |
| `registry.refresh_positions()` | fonction | Rafraîchissement concurrent |
| `registry.assert_registry_invariant(...)` | fonction | Contrôle I3 par catégorie |
| `registry.detect_registry_gaps(company)` | fonction | Contrôle I4 |
| `registry.verify_hash_chain(company)` | fonction | Contrôle I5 |
| `registry.voting_rights_asof(company, record_date)` | fonction | Voix exerçables **et** théoriques par actionnaire |
| `registry.v_legal_register` | vue | Registre au format légal, six mentions de l'art. 746-1 + état de signature |
| `registry.v_capital_distribution` | vue | Répartition du capital, pourcentage non arrondi |
| `core.v_dashboard_capital` | vue | Tableau de bord : actionnaires, capital, auto-détention, dividendes |
| `core.v_capital_evolution` | vue | Série d'évolution du capital |
| `core.v_legal_alerts` | vue | Échéances AGO / dividende / capitaux propres < capital/2 |
| `audit.verify_chain(from, to)` | fonction | Contrôle I6, rejouable par le CAC |
| `app.current_user_id()`, `app.current_account_id()`, `app.current_shareholder_id()`, `app.current_user_roles()`, `app.current_user_role()`, `app.has_role()`, `app.has_permission()`, `app.is_aal2()`, `app.is_maintenance_mode()` | fonctions SECURITY DEFINER `search_path = ''` | Helpers RLS |

---

## 9. Index

- **Toutes les clés étrangères sont indexées** (obligatoire : Postgres n'indexe pas automatiquement les FK, et un `ON DELETE RESTRICT` non indexé provoque un seq scan à chaque suppression du parent).
- Recherche du registre : `idx_movements_company_effective (company_id, effective_date, registry_no)`, `idx_movement_lines_account (account_id, id)`, `idx_movements_recorded (company_id, recorded_at)`.
- Recherche textuelle : `idx_parties_search_trgm` — index GIN trigram sur la colonne générée `parties.search_name` (`lower(unaccent(display_name))`, espaces compactés). Permet `ILIKE '%dupon%'` et la recherche floue sur des noms mal orthographiés.
- Index partiels : positions par société sur grèvements non levés, défauts non régularisés, convocations non reçues, documents en quarantaine, messages en échec, événements d'audit `critical`, échecs de connexion, `identity_documents.deleted_at IS NOT NULL`.
- Index uniques partiels : compte ISSUANCE/CANCELLATION unique par catégorie, compte de détention unique par (titulaire, nature de droit, démembrement, indivision), adresse primaire unique, RIB par défaut unique, rôle actif unique.

---

## 10. Points ouverts

| Réf | Question | Statut |
|---|---|---|
| **HYPOTHÈSE À VALIDER 1** | Validité de la **signature électronique** des écritures du registre au regard de l'art. 746-1 et du droit numérique béninois (loi 2017-20). Le schéma stocke `signature`, `signature_algorithm` et l'empreinte du payload signé, mais ne préjuge pas de leur valeur probante. | Conseil béninois avant mise en production |
| **HYPOTHÈSE À VALIDER 2** | **Délai de prescription des dividendes non réclamés** : relève du droit national, non de l'AUSCGIE. Le statut `prescribed` existe sur `dividend.payments` mais aucun délai n'est codé. | Conseil béninois |
| **HYPOTHÈSE À VALIDER 3** | **Obligation béninoise de déclaration des bénéficiaires effectifs** (LBC/FT UEMOA), non couverte par l'AUSCGIE. `legal_entities.ubo_declared_at` est un emplacement, pas un modèle complet. | Greffe / conseil |
| **HYPOTHÈSE À VALIDER 4** | Le barème IRCM (7 / 10 / 15 %) est amorcé avec une validité `[2020-01-01,)`. Les dates de début réelles et l'articulation avec les conventions fiscales n'ont pas été vérifiées. | Direction financière |
| **HYPOTHÈSE À VALIDER 5** | Une **limite générale de conservation de 24 mois** est rapportée dans les commentaires du Livre V du code du numérique béninois. Elle ne peut primer sur les obligations OHADA de conservation ; `legal_hold` matérialise cette primauté. | Conseil béninois |
| Ouvert | Le calcul du **vote double** dans `registry.voting_rights_asof()` retient les lots entièrement libérés dont `registered_since` dépasse la durée statutaire. Il ne gère pas encore les exceptions de l'art. 545 (transmission conservant l'ancienneté), portées par `movements.keeps_seniority` : à câbler dans le moteur NestJS. | Sprint 2 |
| Ouvert | `numbered_holdings` est facultatif dans cette version : le registre fonctionne sans numérotation individuelle des titres. Si Ekanbonou numérote ses actions, le peuplement de cette table devient obligatoire. | À trancher |
| Ouvert | Migration des numéros de téléphone à 10 chiffres (Bénin, 30/11/2024). `core.phone_history.reason = 'NUMBERING_MIGRATION'` est prévu ; le script de conversion `+2299XXXXXXX → +229019XXXXXXX` avec rapport d'exception reste à écrire. | Sprint 1, module A |

---

## 11. Ordre d'exécution et vérifications

Le fichier s'exécute d'un bout à l'autre sur une base Supabase vierge, dans l'ordre : extensions → schémas → helpers de base → `ref` → `authz` → `core` (société puis actionnaires) → `registry` (comptes, ledger, triggers, puis lots/grèvements/workflows, puis positions et invariants) → `dividend` → `assembly` → `docs` (qui referme les FK documentaires posées plus haut) → `notify` → `audit` → helpers RLS → vues du tableau de bord → **amorçage des référentiels** → **activation de FORCE RLS**.

L'amorçage précède volontairement l'activation de `FORCE ROW LEVEL SECURITY` : sous FORCE RLS, le propriétaire lui-même est soumis aux policies, et aucune policy n'existe à ce stade.

Vérifications post-migration :

```sql
select * from registry.assert_registry_invariant('<company_id>');   -- is_consistent = true partout
select * from registry.detect_registry_gaps('<company_id>');        -- aucune ligne
select count(*) from audit.verify_chain() where not valid;          -- 0
select n.nspname, c.relname
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where c.relkind = 'r'
   and n.nspname in ('core','registry','dividend','assembly','docs','notify','audit','authz','ref')
   and not (c.relrowsecurity and c.relforcerowsecurity);            -- aucune ligne

-- Couverture d'index des clés étrangères à colonne unique
select count(*) from pg_constraint con
  join pg_class t on t.oid = con.conrelid
  join pg_namespace n on n.oid = t.relnamespace
 where con.contype = 'f' and array_length(con.conkey, 1) = 1
   and n.nspname in ('core','registry','dividend','assembly','docs','notify','audit','authz','ref')
   and not exists (select 1 from pg_index i
                    where i.indrelid = con.conrelid and i.indkey[0] = con.conkey[1]);  -- 0
```

---

## 12. Validation exécutée

Le fichier a été appliqué sur un **PostgreSQL 17 vierge** (conteneur `postgres:17-alpine`), avec pour seul prérequis les schémas `extensions` et `auth` (présents nativement sur Supabase).

| Contrôle | Résultat |
|---|---|
| Exécution de bout en bout | **0 erreur** |
| Rejeu du fichier (idempotence) | **0 erreur** |
| Tables créées | 83 |
| Tables sans RLS activée **et** forcée | 0 |
| Clés étrangères à colonne unique sans index de tête | 0 |
| Trous du numéro d'ordre après jeu d'essai | 0 |
| Maillons invalides — chaîne du registre / chaîne d'audit | 0 / 0 |

Scénario fonctionnel joué : émission de 1 200 actions, cession de 200 titres avec date d'acte (01/03) distincte de la date d'effet (05/03), rafraîchissement de la vue matérialisée, distribution de 4 800 000 XOF sur deux bénéficiaires avec retenue à la source de 15 %.

- `positions_asof(…, '2026-02-01')` → 1 200 actions pour le cédant (avant effet).
- `positions_asof(…, '2026-06-01')` → 1 000 / 200 (après effet). **La bitemporalité fonctionne.**
- `assert_registry_invariant` → `issued = 1200`, `held = 1200`, `is_consistent = true`.
- `v_dashboard_capital` → 2 actionnaires, 1 200 actions, 12 000 000 XOF de capital.

Neuf tests négatifs, tous rejetés par la base :

| # | Tentative | Rejet |
|---|---|---|
| 1 | Écriture déséquilibrée (−50 sans contrepartie) | trigger contrainte différé d'équilibre |
| 2 | Mouvement antidaté rendant un solde négatif **à une date intermédiaire** (solde final positif) | fonction fenêtre sur la série complète |
| 3 | `UPDATE registry.movements` | trigger append-only |
| 4 | `DELETE registry.movement_lines` | trigger append-only |
| 5 | Capital souscrit 9 000 000 XOF | `check_minimum_capital` (art. 387) |
| 6 | Réserve légale dotée à 5 % au lieu de 10 % | `check_profit_allocation` (art. 546 2°) |
| 7 | Mise en paiement au 30/11 pour une clôture au 31/12 | `check_payment_deadline` (art. 146, limite 30/09) |
| 8 | Ligne de dividende portant le total à 4 804 000 pour une enveloppe de 4 800 000 | `check_distribution_total` |
| 9 | `UPDATE audit.events` | trigger append-only |

Le test n° 2 est le plus significatif : un contrôle qui ne testerait que le solde courant l'aurait laissé passer.
