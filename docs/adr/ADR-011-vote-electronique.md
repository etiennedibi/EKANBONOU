# ADR-011 — Vote électronique : corps électoral, intégrité, non-répudiation, recomptage

| | |
|---|---|
| Statut | **Accepté — révisé le 2026-07-22** (révision r2 : corps électoral calculé et non reporté, quorums et majorités codés en dur, versionnement du bulletin réconcilié avec l'unicité, procurations, urne secrète sans quasi-identifiant) |
| Date | 2026-07-22 |
| Décideurs | Architecture Ekanbonou SA |
| Lié à | ADR-003, ADR-005, ADR-009, ADR-013 |

> **Révision r2 — ce qui change par rapport à r1.** (a) Les quorums, majorités et délais de convocation ne sont **plus paramétrés en base** : ils sont codés en dur dans `packages/domain/meetings`, conformément à RG-B-03 de `docs/03-specifications-fonctionnelles.md`. (b) Le titre de vote n'est plus un report de position : c'est une **fonction pure** produisant séparément numérateur et dénominateur. (c) L'index unique global est remplacé par un **index unique partiel** compatible avec le versionnement. (d) La clé d'idempotence porte sur le **bulletin complet**, plus sur une résolution. (e) Les procurations acceptent le **pouvoir en blanc** et le **cumul de mandats**. (f) L'urne secrète ne porte plus de poids de voix. (g) La date d'arrêté n'est plus un invariant inconditionnel.

## Contexte

Le cahier des charges impose les votes électroniques en assemblée générale (exigence 4.D). La résolution adoptée par ce vote est un acte social opposable, susceptible d'être **attaqué en nullité**. Le système doit pouvoir démontrer, plusieurs années après :

- que le votant était bien celui qu'il prétendait être (non-répudiation) ;
- qu'il disposait bien du nombre de **voix exerçables** comptabilisé ;
- qu'il n'a voté qu'une fois, et que la version retenue est la bonne ;
- que son bulletin a été pris en compte, sans altération ;
- que le quorum a été calculé sur le bon dénominateur ;
- que le dépouillement est reproductible par un tiers.

L'AUSCGIE révisé admet la participation aux assemblées par visioconférence ou moyens de télécommunication permettant l'identification des participants (art. 133-2, sous condition statutaire — les participants **votent oralement**, ce n'est pas un vote par clic), ainsi que le vote par correspondance (art. 133-1, également sous condition statutaire).

**Les règles de quorum, de majorité et les délais de convocation sont d'ordre public** au sens de l'art. 2 de l'AUSCGIE : toute clause contraire est réputée non écrite. La révision r1 les rendait « paramétrées en base, jamais codées en dur », sans plancher légal contraint : un exploitant pouvait faire adopter une résolution sous un quorum ou une majorité inférieurs au minimum légal, en ne laissant en base **aucune anomalie détectable**. C'était une fabrique de résolutions annulables. Ce point est corrigé en §0.

Contrainte de charge : 10 000 actionnaires, ~120 000 votes sur 12 résolutions, concentrés sur quelques minutes.

## Décision

### 0. Ce qui est codé en dur, ce qui est paramétrable

**Règle de partage, alignée sur RG-B-03 de `docs/03-specifications-fonctionnelles.md` :** est configurable **uniquement** ce pour quoi l'AUSCGIE écrit expressément « les statuts peuvent ». Tout le reste est codé en dur dans le domaine et testé.

**Codé en dur dans `packages/domain/meetings/` — jamais en base, jamais en variable d'environnement :**

| Règle | Portée |
|---|---|
| Quorum par type d'assemblée (AGO / AGE / spéciale) **et par rang de convocation** (1re, 2e, 3e) | art. 549, 553, 556 |
| Majorité requise par type de résolution | art. 550, 554 |
| Délai de convocation, **compté à la réception** : 15 jours sur 1re convocation, 6 jours sur convocations suivantes | art. 518 |
| Interdiction de modifier l'ordre du jour sur 2e et 3e convocation | art. 524 |
| Base du quorum : actions ayant le droit de vote, exclusion de l'auto-détention | art. 542, 552 |
| Dotation à la réserve légale et bénéfice distribuable | art. 143, 546 2° (cf. ADR-004) |
| Délai de mise en paiement du dividende (9 mois) | art. 146 (cf. ADR-004) |

Ces valeurs sont couvertes par **un test unitaire par type d'assemblée et par rang de convocation**, plus un test de non-régression par article visé. Une valeur qui change ne peut changer que par un commit revu, jamais par un `UPDATE`.

**Paramétrable dans `core.statutory_parameters` — options que l'AUSCGIE ouvre expressément aux statuts :**

| Paramètre | Article | Contrainte de plancher/plafond en base |
|---|---|---|
| `uses_record_date_j3` | 541 | booléen ; si vrai, la date d'arrêté est **le 3e jour ouvré précédent à 00 h 00 locale**, valeur non modifiable |
| `allows_postal_vote` | 133-1 | booléen |
| `allows_remote_participation` | 133-2 | booléen ; implique le vote **oral** constaté par le bureau |
| `first_dividend_rate` | 145 | `numeric(9,6)`, `CHECK (first_dividend_rate is null or first_dividend_rate between 0 and 0.25)`, calculé sur le montant **libéré** |
| `vote_cap_per_shareholder` | 543 | `bigint`, `CHECK (> 0)` ; **inopposable en AGE** (art. 552), contrôlé par la fonction de calcul |
| `double_voting_rights_enabled` / `double_voting_seniority` | 544 | `CHECK (double_voting_seniority >= interval '2 years')` — le plancher légal est en base |

La table porte `exclude using gist (company_id with =, validity with &&)` : les paramètres sont **versionnés dans le temps**, et le calcul lit ceux en vigueur à la date de l'assemblée.

> **Point ouvert bloquant** — Les valeurs numériques exactes des quorums et des majorités, article par article, doivent être arrêtées **avant tout développement du module D**. Elles sont portées au point **A3** de l'annexe A de `01-architecture.md` avec cette échéance. La mention « à confirmer article par article » ne peut pas coexister avec du code livré : soit les valeurs sont arrêtées et codées, soit le module D n'est pas développé.

### 1. Corps électoral : **calculé**, jamais reporté

Le titre de vote **n'est pas** un report des quantités détenues. Un quorum calculé sur la position brute est un motif direct de nullité des résolutions.

`registry.voting_rights_asof(company_id, record_date)` est une **fonction pure du domaine** (sans effet de bord, rejouable) qui prend en entrée :

- le snapshot de positions à la date d'arrêté (`registry.positions_asof`) ;
- le **type d'assemblée** (AGO / AGE / spéciale) ;
- la **nature du droit par compte-titres** (`PP`, `US`, `NP`, `IND`) ;
- l'**état de libération** et les défauts de libération (`registry.payment_defaults`) ;
- l'**auto-détention** (comptes `TREASURY`) ;
- la désignation d'un **mandataire d'indivision** (`registry.undivided_ownerships.mandatary_party_id`) ;
- l'**ancienneté de détention** (droit de vote double, si statutaire ; `movements.keeps_seniority` conserve l'ancienneté en cas de succession, liquidation de communauté ou donation entre vifs) ;
- le **plafonnement statutaire** du nombre de voix (inapplicable en AGE).

Elle produit, **séparément et pour chaque titulaire** :

| Sortie | Sens |
|---|---|
| `shares` | actions détenues |
| `votes_theoretical` | **dénominateur du quorum** : voix attachées aux actions **ayant le droit de vote** |
| `votes_exercisable` | **numérateur** : voix effectivement exerçables par ce titulaire à cette assemblée |
| `suspended` | vrai si les droits sont suspendus (défaut de libération, indivision sans mandataire) |

Règles portées par la fonction, et non par l'appelant :

1. **Auto-détention** : exclue du numérateur **et** du dénominateur (art. 542).
2. **Actions non intégralement libérées en défaut** : droits **suspendus** — retirées du numérateur, maintenues au dénominateur.
3. **Indivision sans mandataire unique désigné** : voix **inexerçables au numérateur, maintenues au dénominateur**.
4. **Démembrement** : le droit de vote appartient à l'usufruitier en AGO et au nu-propriétaire en AGE (sauf clause statutaire contraire licite) — la fonction reçoit le type d'assemblée précisément pour cela.
5. **Droit de vote double** : appliqué seulement si `double_voting_rights_enabled`, sur les actions détenues depuis au moins `double_voting_seniority`, nominatives et intégralement libérées.
6. **Plafonnement statutaire** : appliqué en AGO uniquement.

**Note de calcul horodatée.** Chaque exécution produit une note de calcul (paramètres statutaires en vigueur, type d'assemblée, rang de convocation, effectifs par catégorie d'exclusion, totaux) horodatée et scellée. `assembly.quorum_computations` la conserve avec `snapshot_sha256`, **résolution par résolution** lorsque des exclusions de vote existent (`assembly.vote_exclusions` : conventions réglementées, apports en nature, avantages particuliers).

**Date d'arrêté : deux modes, non un invariant.** La révision r1 posait sans condition que « aucune modification de position postérieure n'affecte le scrutin en cours ». C'est faux en droit OHADA : le droit de participer est attaché à l'inscription en compte, et le décalage d'une date de référence antérieure à l'assemblée n'est opposable **que si les statuts le prévoient** (art. 541). Posé sans condition, ce principe prive du droit de vote un cessionnaire régulièrement inscrit avant l'assemblée et fait voter un cédant qui n'est plus actionnaire.

| Mode | Condition | Conséquence technique |
|---|---|---|
| `T_MINUS_3_BUSINESS_DAYS` | `core.statutory_parameters.uses_record_date_j3 = true` | snapshot produit à J-3 ouvré 00 h 00 `Africa/Porto-Novo`, scellé, `electorate_hash` publié avant l'ouverture |
| `MEETING_DAY` (**défaut**) | statuts silencieux | snapshot produit **à l'ouverture de la séance**, et **blocage des inscriptions au registre pendant toute la séance** (`registry.apply_operation()` refuse avec `REGISTRE_GELE_SEANCE`) |

`assembly.meetings.record_date_rule` porte le mode retenu ; il est déterminé par les paramètres statutaires en vigueur, jamais saisi librement.

> **Point ouvert** — Les statuts de Ekanbonou SA prévoient-ils la date de référence de l'art. 541 ? Porté au point **A10** de l'annexe A de `01-architecture.md`, mention « statuts à vérifier avant la première AG », au même titre que A7. Impact si non prévue : le mode `MEETING_DAY` s'applique, avec gel du registre en séance.

Le titre de vote résultant est validé en maker/checker puis **scellé par un hash publié avant l'ouverture du scrutin** (`assembly.meetings.electorate_hash`).

### 2. Un bulletin = une transaction

`POST /v1/meetings/{id}/ballots` porte les votes sur **toutes** les résolutions. Un appel par résolution multiplierait par 12 le débit d'écriture au pic et rendrait l'atomicité du bulletin impossible.

Écriture exclusivement via `assembly.record_ballot()` en `SECURITY DEFINER` (propriétaire `app_writer`, cf. ADR-006 §5), transaction `SERIALIZABLE`, `SELECT ... FOR UPDATE` sur le titre de vote et sur la version courante du bulletin.

**Clé d'idempotence — au niveau du bulletin, pas de la résolution.**

```
idempotency_key = sha256(meeting_id ‖ voter_id ‖ canonical_json(bulletin_complet))
```

La révision r1 définissait `sha256(assemblee_id ‖ resolution_id ‖ actionnaire_id)` : une soumission couvrant N résolutions n'a pas de `resolution_id` unique, la clé était donc soit incalculable, soit calculée sur une résolution arbitraire, et le protocole *insert-then-run* d'ADR-008 §4 devenait inapplicable (quelle clé insérer avant l'effet ?). Un rejeu partiel était ininterprétable côté serveur.

Alternative acceptée, équivalente : identifiant de bulletin `ballot_submission_id` **généré côté client** (UUID v4), transmis dans l'en-tête `Idempotency-Key` et repris tel quel comme clé. Retenue quand le client doit pouvoir rejouer avant d'avoir sérialisé le contenu.

Cette clé unique est propagée **à l'identique** dans trois endroits, et un test CI vérifie qu'ils s'accordent :
1. la file IndexedDB de la PWA (ADR-013 §5) ;
2. la table d'idempotence applicative (ADR-008 §4) ;
3. la contrainte d'unicité en base sur la soumission.

Test de charge chaos obligatoire : rejouer N fois le même bulletin **partiellement transmis** et vérifier qu'il en résulte exactement une soumission effective.

### 3. Anti-double-vote — trois barrières compatibles entre elles

La révision r1 posait dans le même paragraphe deux mécanismes **mutuellement exclusifs** : un index `UNIQUE (assemblee_id, resolution_id, votant_id)` et un versionnement où « un bulletin postérieur porte `remplace_bulletin_id` ». Avec l'index unique global, l'insertion du bulletin de remplacement échoue en `23505` : le versionnement est impossible, et avec lui toute règle de préséance et toute correction avant clôture. Tranché en r2 : **immuabilité + versionnement conservés, unicité rendue partielle.**

**Barrière 1 — unicité de la version effective.**

```sql
create unique index ballots_one_effective
  on assembly.ballots (resolution_id, voter_token)
  where replaced_by_id is null;
```

Un seul bulletin effectif par (résolution, votant) **à tout instant**. La substitution est atomique et se fait **exclusivement** dans `assembly.record_ballot()`, sous `SERIALIZABLE` : `SELECT ... FOR UPDATE` sur la version courante, `UPDATE ... SET replaced_by_id = <nouveau>` — seule mutation autorisée sur cette colonne, par exception explicite au trigger d'immuabilité — puis `INSERT` de la nouvelle version. Contrainte complémentaire : `replaced_by_id` est `UNIQUE` (une version ne peut être remplacée que par une seule autre), ce qui interdit toute fourche de la chaîne de remplacement.

**Barrière 2 — fenêtre temporelle, vérifiée dans la fonction** : `received_at BETWEEN vote_opened_at AND vote_closed_at`, `assembly.meetings.status = 'open'`.

**Barrière 3 — compteur borné de re-votes**, par (résolution, votant), avec motif journalisé. Au-delà, refus `VOTE_REVISIONS_EXCEDEES` et alerte SIEM. Une révision de bulletin est légitime ; cinquante ne le sont pas.

**Règle de préséance — tranchée, pas renvoyée à une hypothèse.**

1. Le **vote en séance prime** le vote par correspondance et le vote exprimé par le mandataire, quelle que soit la chronologie : l'émargement de l'actionnaire en séance révoque le mandat (§9).
2. À canal égal, **la dernière expression valide avant la clôture** prime.
3. Un bulletin reçu après `vote_closed_at` est **rejeté**, jamais mis en attente.

Ces trois règles sont couvertes par des **scénarios de dépouillement testables** (`packages/domain/meetings/tally.test.ts`) : correspondance puis séance, séance puis correspondance, deux expressions en séance, expression après clôture, mandant présent après vote du mandataire.

**Abstentions, votes blancs et nuls.** `assembly.ballots.choice ∈ FOR | AGAINST | ABSTAIN | BLANK`, plus le cas `NULL` (bulletin nul constaté par le bureau). Règle de dépouillement, absente de r1 alors que `recompter` était censé calculer les majorités :

> Les **voix exprimées** (`votes_expressed`) = `votes_for + votes_against`. **Abstentions, blancs et nuls sont exclus des voix exprimées** mais **comptent pour le quorum** (le votant est présent ou représenté). La majorité est calculée sur `votes_expressed`, jamais sur le total des présents.

`assembly.resolution_results` conserve les cinq compteurs séparément (`votes_for`, `votes_against`, `votes_abstain`, `votes_blank`, `votes_expressed`), plus `majority_num` / `majority_den` et `adopted`.

### 4. Non-répudiation

Chaque bulletin exige un **step-up AAL2 au moment du vote** : OTP frais de moins de 5 minutes, ou TOTP si enrôlé. Le système conserve, avec le bulletin, la **preuve d'authentification** : `session_id`, `aal`, méthode et horodatage du step-up, IP, `device_id`. C'est cette preuve qui fonde la non-répudiation, pas le bulletin seul. En **mode nominatif**, elle est portée par `assembly.attendance_entries` et reliée au bulletin par `assembly.ballot_identities` ; en **mode secret**, elle est portée par l'émargement seul (§6).

Pour chaque bulletin, le serveur chaîne et scelle :

```
previous_hash = hash du bulletin précédent de la même résolution (genèse sinon)
hash          = sha256(previous_hash ‖ canonical_payload(bulletin))
signature     = Ed25519(hash, clé de scrutin détenue dans le KMS externe)
```

où `canonical_payload` est la concaténation ordonnée et normalisée de `resolution_id`, `voter_token`, `choice` ou `encrypted_choice`, `weight_votes`, `channel`. Le chaînage est sérialisé par `pg_advisory_xact_lock` **par résolution** — jamais globalement, pour ne pas sérialiser tout le scrutin sur un verrou unique.

### 5. Horodatage

Horloge serveur NTP, `received_at timestamptz` via `clock_timestamp()`. Pour la valeur probante, **contre-signature RFC 3161** du lot horaire de bulletins auprès d'une autorité d'horodatage, jeton conservé (`timestamp_token`). Heures d'ouverture et de clôture du scrutin décidées par le bureau et journalisées comme des **opérations validées** (maker/checker), pas comme un simple paramètre.

**En mode secret, la précision d'horodatage est un canal de ré-identification** : `received_at` est tronqué à la minute et les bulletins sont publiés **par lots mélangés**, jamais dans l'ordre d'insertion.

### 6. Secret du vote — mode nominatif par défaut, mode secret sans quasi-identifiant

En SA OHADA, le vote est normalement nominatif (feuille de présence, PV) : le **mode nominatif est le défaut** et il maximise l'auditabilité. En mode nominatif, `assembly.ballot_identities (ballot_id, resolution_id, attendance_id)` relie le bulletin à l'émargement, avec `unique (resolution_id, attendance_id)`.

Un **mode secret paramétrable par résolution** (élections d'organes, si les statuts l'exigent) supprime cette table de correspondance. Trois défauts de la révision r1 sont corrigés.

**(a) Le poids de voix est un quasi-identifiant.** Conserver `nb_voix` à la fois sur l'émargement et sur le bulletin de l'urne rendait la ré-identification triviale : sur 10 000 actionnaires, la grande majorité des porteurs a un nombre d'actions unique, et une équi-jointure sur le nombre de voix suffit. Deux constructions admises, dans cet ordre de préférence :

1. **Jeton unitaire (retenu par défaut)** : un jeton = **une voix**. Un porteur de 1 200 voix reçoit 1 200 jetons. `assembly.ballots.weight_votes` vaut alors toujours 1 en mode secret, et le poids disparaît de l'urne. Coût : volume de bulletins proportionnel aux voix, borné par le capital, à provisionner au test de charge.
2. **Bucketisation avec k-anonymat vérifié** : le poids est remplacé par une tranche de voix, et l'ouverture du scrutin secret est **refusée** si une tranche compte moins de `k` porteurs (`k ≥ 5`, paramétrable à la hausse). Le contrôle est exécuté **avant** l'ouverture, pas après le dépouillement.

**(b) Un jeton par résolution, jamais un jeton par votant.** Un jeton unique commun aux 12 résolutions permet de reconstituer le profil de vote complet d'un porteur. Le jeton est **distinct par résolution** ; `unique (resolution_id, voter_token)` porte l'anti-double-vote.

**(c) La correspondance jeton ↔ votant n'est jamais persistée.** La révision r1 la faisait « détruire à l'émargement ». Cette destruction est **illusoire dans l'architecture retenue** : le PITR de 7 jours permet de restaurer un instant antérieur à la destruction, et surtout la sauvegarde logique quotidienne est déposée dans un coffre **S3 Object Lock mode Compliance, rétention 10 ans** — un support que personne, pas même le compte racine, ne peut purger. Le mécanisme censé protéger le secret produisait exactement l'artefact qu'il prétendait détruire, pour dix ans.

Construction retenue : **le serveur ne doit jamais pouvoir relier le jeton au votant.**

- Le jeton est **généré côté client** ; seul son **condensat non inversible** (`sha256`) est enregistré, et il l'est dans l'urne, pas en regard de l'identité.
- L'émargement enregistre **uniquement** qu'un droit de vote a été consommé pour cette résolution (`assembly.attendance_entries` + compteur), jamais le jeton ni son condensat.
- Variante équivalente admise si le contrôle client est jugé insuffisant : **signature aveugle** du jeton par la clé de scrutin détenue au KMS — le serveur signe sans voir, le votant dévoile ensuite.
- **Tant qu'aucune de ces deux constructions n'est livrée, le mode secret est interdit.** Il n'est pas activable par paramètre : il est absent du code.

**Sauvegardes.** ADR-012 §4 porte la liste des tables **exclues du `pg_dump`** et le contrôle CI correspondant. Aucune table susceptible de porter une correspondance jeton ↔ votant n'existe ; si une telle table était introduite, la CI doit échouer.

**Séparation des rôles.** Les deux jeux vivent dans deux schémas distincts avec des rôles distincts et **aucune clé étrangère** entre eux ; seuls les **cardinaux** doivent concorder. Revue de code obligatoire à deux sur ce module ; interdiction absolue de journaliser le contenu d'un bulletin.

### 7. Preuve remise à l'actionnaire

Récépissé PDF généré **immédiatement et synchroniquement** (PDFKit, 20-80 ms — cf. ADR-007) : assemblée, résolutions, nombre de voix exprimées, horodatage, empreinte du bulletin, QR code encodant cette empreinte, signature détachée Ed25519. Confirmation SMS/e-mail mentionnant **uniquement l'empreinte**, jamais le sens du vote, et **jamais par URL signée** (cf. ADR-007 §7) : le lien renvoie vers l'espace authentifié.

Page publique de vérification : la saisie d'une empreinte confirme la présence du bulletin dans l'urne scellée, sans divulguer le sens en mode secret.

### 8. Dépouillement reproductible

`assembly.tally(meeting_id)` est une **fonction pure et rejouable** : elle sélectionne les versions effectives (`replaced_by_id is null`), applique la règle de préséance, exclut abstentions, blancs et nuls des voix exprimées, recalcule quorum et majorités à partir des règles **codées en dur** du domaine, et renvoie un rapport incluant la **racine de Merkle** des bulletins retenus. Les résultats officiels sont stockés avec cette racine. Le commissaire aux comptes ou l'huissier relance la fonction et compare les racines : toute divergence est immédiatement détectable.

**Export d'urne** remis à l'huissier : JSON de tous les bulletins + manifeste SHA-256 + ancres horodatées + **code source de la fonction de dépouillement**, permettant un recomptage indépendant hors du système.

> **Clause de non-cumul (mode secret).** L'export d'urne et la feuille de présence détaillée en voix **ne sont jamais remis au même destinataire**, ni simultanément ni successivement : mis entre les mêmes mains, ils reconstituent la correspondance que le mode secret existe pour empêcher. Le destinataire de l'export d'urne reçoit une feuille de présence **agrégée** (effectifs et totaux, sans voix par personne). Ce non-cumul est nominatif, journalisé, et vérifié avant chaque remise.
>
> **Test automatique de ré-identification**, bloquant, exécuté **avant publication des résultats** : jointure de l'export d'urne et de l'émargement sur **tous** les attributs communs ; toute correspondance de cardinalité 1 fait échouer la publication.

### 9. Procurations

`assembly.proxies` :

```sql
id, company_id,
principal_party_id uuid not null,          -- le mandant
agent_party_id     uuid,                    -- NULLABLE : null = pouvoir EN BLANC
proxy_kind varchar(10) not null default 'NOMINATIF'
  check (proxy_kind in ('NOMINATIF','EN_BLANC')),
meeting_id uuid not null references assembly.meetings(id),
second_meeting_id uuid references assembly.meetings(id),   -- art. 538
meeting_type_covered varchar(20) not null,
scope varchar(20) not null check (scope in ('ALL_RESOLUTIONS','LISTED_RESOLUTIONS')),
principal_shares bigint not null, principal_votes bigint not null,
bon_pour_pouvoir boolean not null default false,
signed_on date not null, document_id uuid, document_sha256 bytea,
status varchar(20) not null check (status in ('submitted','validated','rejected','revoked','used')),
validated_by uuid, validated_at timestamptz, revoked_at timestamptz, revocation_cause varchar(30),
constraint proxies_agent_rule check ((proxy_kind = 'EN_BLANC') = (agent_party_id is null)),
constraint proxies_distinct   check (agent_party_id is null or principal_party_id <> agent_party_id),
constraint proxies_mandate_form check (status <> 'validated' or bon_pour_pouvoir)
```

Quatre corrections par rapport à r1 :

**(a) Le pouvoir en blanc est représentable.** `agent_party_id` est nullable, `proxy_kind = 'EN_BLANC'`. La règle de vote qui s'y attache est implémentée dans le domaine, pas laissée à l'appréciation d'un opérateur : **le président de séance émet un vote favorable aux résolutions présentées ou agréées par le conseil d'administration, et défavorable à toutes les autres.** L'agrément du conseil est porté par `assembly.resolutions.board_endorsed` ; une résolution sans valeur explicite bloque le dépouillement des pouvoirs en blanc plutôt que de deviner.

**(b) Le mandat est rattaché à une assemblée identifiée, pas à un intervalle de dates.** `meeting_id` est obligatoire ; `second_meeting_id` couvre le cas de l'art. 538 (une AGO et une AGE tenues le même jour ou dans un délai de sept jours). Les colonnes `date_debut` / `date_fin` de r1 ne traduisaient pas la portée réelle du mandat.

**(c) Le cumul de mandats est représentable, avec un sens de vote par mandant.** Le titre de vote n'est pas « une ligne par actionnaire » : il est matérialisé par `assembly.voting_entitlements`, produit **par (assemblée, votant, mandant)** —

```sql
assembly.voting_entitlements (
  meeting_id uuid not null references assembly.meetings(id),
  voter_party_id uuid not null references core.parties(id),
  principal_party_id uuid references core.parties(id),   -- NULL = voix propres du votant
  proxy_id uuid references assembly.proxies(id),
  votes_theoretical bigint not null,
  votes_exercisable bigint not null,
  source varchar(20) not null check (source in ('OWN','PROXY','BLANK_PROXY')),
  is_active boolean not null default true,               -- neutralisé par l'émargement du mandant
  unique (meeting_id, voter_party_id, principal_party_id))
```

`principal_party_id IS NULL` porte les **voix propres** du votant ; une ligne par mandat porte les voix de chaque mandant. Un bulletin peut donc exprimer un sens **différent pour chaque mandant**, ce qui est l'obligation du mandataire, et le mandataire peut voter ses propres actions. Le modèle r1, à une ligne par actionnaire, rendait ces deux cas impossibles.

**(d) Le trigger d'exclusion mutuelle est supprimé.** La règle r1 — « vote direct interdit si une procuration active existe, et réciproquement » — était juridiquement fausse dans les deux sens : la présence de l'actionnaire en séance **révoque** le mandat et ne peut pas le priver de son droit de vote ; et la réciproque empêcherait un mandataire de voter ses propres actions. Règle correcte, implémentée dans `assembly.record_attendance()` :

> **L'émargement de l'actionnaire en séance révoque automatiquement le mandat** (`status = 'revoked'`, `revocation_cause = 'PRESENCE_MANDANT'`, horodaté et journalisé en sévérité `notice`) **et neutralise les voix correspondantes chez le mandataire** : la ligne de titre de vote portant ce `principal_party_id` est marquée inactive, et tout bulletin postérieur du mandataire l'ignore. Si le mandataire avait déjà voté pour ce mandant, la règle de préséance §3.1 fait primer le vote en séance du mandant.

Contrôles conservés : mentions obligatoires de l'art. 538 dont la formule littérale « **BON POUR POUVOIR** » (bloquante à la validation), qualité requise du mandataire, plafond éventuel de voix par mandataire, incompatibilités. **Validation maker/checker par le secrétariat avant l'ouverture du scrutin**, révocation possible jusqu'à une heure limite paramétrable, chaque étape journalisée. Toute procuration validée alimente automatiquement la feuille de présence et le calcul de quorum.

### 10. Résilience au réseau

La PWA sérialise le bulletin dans IndexedDB avec la clé d'idempotence **de niveau bulletin** (§2) et le rejoue par Background Sync. L'index unique **partiel** (§3, barrière 1) rend le rejeu agressif inoffensif sans interdire le versionnement.

**La file de bulletins est explicitement exclue de la purge automatique** du service worker : elle survit à l'expiration de session par inactivité et est chiffrée par une clé **indépendante de la session**. Voir ADR-013 §3 et §5 — sans cette exclusion, le critère « zéro vote perdu » du §11 est faux.

### 11. Charge

Compteur de quorum servi par endpoint mis en cache CDN (TTL 5 s), sondé toutes les 15 s ± 5 s de gigue. Realtime réservé aux ~20 comptes du bureau (le plafond de messages du plan **Pro** effectivement souscrit, et non celui du plan Team, rend une diffusion générale impossible — cf. `01-architecture.md` §3.2 et ADR-012 §2). Gel des déploiements 72 h avant, compute pré-dimensionné plusieurs jours avant, test de charge à 1,5× le pic à J-14 avec critère **zéro vote perdu**.

## Conséquences

**Positives**
- Le corps électoral est calculé selon la loi, pas reporté depuis une position brute : le motif de nullité le plus fréquent est traité à la racine.
- Quorums et majorités ne sont pas modifiables par paramétrage : fabriquer une résolution annulable exige un commit revu, pas un `UPDATE`.
- Le versionnement et l'anti-double-vote coexistent : la règle de préséance est implémentable et testable.
- La clé d'idempotence est cohérente avec l'unité de transaction : le rejeu réseau ne peut produire ni double vote ni vote perdu ni enregistrement partiel.
- Les procurations couvrent le pouvoir en blanc et le cumul de mandats, qui sont la pratique réelle des AG de SA.
- Le mode secret ne conserve aucun quasi-identifiant et aucune correspondance persistée : il résiste au PITR et au coffre WORM.

**Négatives assumées**
- Step-up obligatoire au moment du vote : friction réelle, coût SMS réel, risque de saturation de la passerelle à l'ouverture. Mitigation : pré-authentification 24-48 h avant, TOTP encouragé, provisionnement explicite du débit SMS.
- Le jeton unitaire multiplie le volume de bulletins en mode secret par le nombre moyen de voix. Borné par le capital, mais à provisionner explicitement au test de charge ; c'est le prix du secret sans quasi-identifiant.
- Le mode secret impose une séparation de schémas et de rôles qui complique l'exploitation et interdit certaines requêtes de contrôle. Assumé, strictement limité aux résolutions qui l'exigent, et **indisponible tant que la construction sans persistance n'est pas livrée**.
- Le mode `MEETING_DAY` impose de **geler les inscriptions au registre pendant la séance**. Contrainte d'exploitation réelle, à annoncer au secrétariat.
- La transaction `SERIALIZABLE` peut produire des erreurs de sérialisation sous forte concurrence. Mitigation : reprise automatique côté NestJS sur `40001`, bornée à 3 tentatives, avec la même clé d'idempotence.
- Le versionnement des bulletins alourdit le dépouillement (sélection de la version effective). Nécessaire, et désormais testé par scénarios.

## Alternatives écartées

| Alternative | Motif du rejet |
|---|---|
| **Quorums et majorités paramétrés en base** (révision r1) | Règles d'ordre public (art. 2 AUSCGIE) : les rendre modifiables sans plancher légal permet d'adopter une résolution sous le minimum légal sans laisser d'anomalie en base. Contredit RG-B-03 de la spécification fonctionnelle. |
| **Index unique global `(meeting, resolution, voter)`** (révision r1) | Interdit physiquement le bulletin de remplacement décrit dans le même ADR : `23505` à l'insertion, préséance inapplicable. Remplacé par un index unique **partiel** sur la version effective. |
| **Clé d'idempotence par résolution** (révision r1) | Incohérente avec « un bulletin = une transaction » : 12 clés pour une transaction, protocole insert-then-run inapplicable, rejeu partiel ininterprétable. |
| **Poids de voix conservé dans l'urne secrète** (révision r1) | Quasi-identifiant : ré-identification par simple équi-jointure sur une base de 10 000 porteurs. |
| **Table de correspondance jeton ↔ votant détruite à l'émargement** (révision r1) | Destruction illusoire : PITR 7 j et sauvegarde en Object Lock Compliance 10 ans conservent l'artefact que le mécanisme prétend supprimer. |
| **Exclusion mutuelle vote direct / procuration par trigger** (révision r1) | Juridiquement faux dans les deux sens. Remplacé par la révocation du mandat à l'émargement du mandant. |
| **Un appel HTTP par résolution** | Multiplie par 12 le débit d'écriture au pic et rend l'atomicité du bulletin impossible : un votant pourrait avoir voté 7 résolutions sur 12. |
| **Vote sans step-up, sur la seule session ouverte** | Une session volée ou un terminal partagé suffit à voter à la place d'un actionnaire. Non-répudiation impossible à soutenir. |
| **Chiffrement homomorphe / mixnets** | État de l'art du vote secret vérifiable, mais complexité et coût de vérification disproportionnés pour une AG de SA où le vote est normalement nominatif. |
| **Prestataire externe de vote électronique** | Externalise la preuve et les données nominatives ; nouveau responsable de traitement, nouvelle formalité APDP, et perte du couplage avec le registre qui est précisément la valeur du produit. |
| **`UPDATE` du bulletin en cas de second vote** | Détruit la trace du premier vote. Incompatible avec l'immuabilité et avec toute contestation ultérieure. |
