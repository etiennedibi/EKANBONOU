# Ekanbonou SA — Spécifications fonctionnelles détaillées (Modules A à F, Notifications, Rapports)

Document : `docs/03-specifications-fonctionnelles.md`
Version : 1.1 — 22 juillet 2026
Statut : base contractuelle de développement Sprint 1 → Sprint 4
Révision 1.1 — corrections de conformité (art. 127, 128, 518, 543/552, 556, 746-1 AUSCGIE), correction de l'arithmétique entière du module C, durcissement du socle transverse T (authentification, sessions, exports, cache PWA, garde des clés d'intégrité), correction des critères d'acceptation numériquement faux. Le détail des points tranchés figure au §13.
Cadre juridique de référence : Acte uniforme OHADA relatif au droit des sociétés commerciales et du GIE (AUSCGIE) révisé du 30 janvier 2014, en vigueur depuis le 5 mai 2014. Société anonyme de droit béninois, non cotée, ne faisant pas appel public à l'épargne.

---

## 0. Préambule

### 0.1 Objet et portée

Le présent document spécifie le comportement fonctionnel attendu du logiciel de gestion des actionnaires de Ekanbonou SA. Il couvre :

| Code | Module | Source CDC |
|---|---|---|
| A | Gestion des actionnaires | CDC §4.A |
| B | Gestion des actions et des mouvements | CDC §4.B |
| C | Gestion des dividendes | CDC §4.C |
| D | Assemblées générales | CDC §4.D |
| E | Tableau de bord | CDC §4.E |
| F | Documents | CDC §4.F |
| N | Notifications (transverse) | CDC §6 |
| R | Rapports | CDC §7 |
| T | Socle transverse : identité, droits, audit, performance | CDC §3, §5, §8, §9 |

Ne sont pas dans le périmètre de ce document : l'architecture technique détaillée (voir `docs/01-architecture.md`), le modèle physique de données (voir `docs/02-modele-donnees.md`), les décisions d'architecture (voir `docs/adr/`). Les extraits SQL présents ici sont normatifs sur la **sémantique** de la règle, pas sur l'implémentation.

### 0.2 Conventions de rédaction

- **UC-x-nn** : cas d'usage. **RG-x-nn** : règle de gestion. **EC-x-nn** : écran. **CL-x-nn** : cas limite. **CDC-§** : exigence du cahier des charges.
- Les identifiants de code, de table, de colonne, de rôle et d'énumération sont en **anglais** ; la rédaction est en **français**.
- Les mots **DOIT / NE DOIT PAS / PEUT** ont valeur normative (RFC 2119).
- Toute affirmation non sourcée par l'AUSCGIE, le Code du numérique béninois ou le CDC et néanmoins nécessaire est marquée **HYPOTHÈSE À VALIDER** et reprise en annexe §13.
- Les montants sont en **XOF, exposant décimal 0** : tous les calculs monétaires se font en entiers (`bigint`, unité mineure = 1 F CFA). Aucun `float`/`double` n'est autorisé dans le domaine métier.
- Les sprints sont notés `S1`, `S2`, `S3`, `S4`. `S1` = socle + Module A + Module B + tableau de bord v1.
- **Intégrité référentielle du document.** Tout identifiant `RG-x-nn`, `UC-x-nn`, `CL-x-nn`, `EC-x-nn`, `M-nn`, `H-nn` et toute référence `§n.n` cités dans ce document DOIVENT exister. Un contrôle automatisé exécuté en intégration continue extrait les identifiants définis et les identifiants cités, et **échoue** sur toute citation orpheline ou tout identifiant défini deux fois. Le document contient plusieurs centaines de renvois : le contrôle manuel ne tient pas dans le temps. La réalisation du contrôle relève de `ingenieur-devops` (zone `.github/`) ; l'**exigence** est portée ici.
- **Non-régression sur les visas d'articles.** Un contrôle automatisé vérifie que le catalogue des messages destinés à l'utilisateur (codes d'erreur, messages d'écran, critères d'acceptation) **et le corps du présent document** ne référencent l'**art. 516** que pour désigner l'**auteur** de la convocation, et l'**art. 518** pour les **modes**, les **délais** et l'**accord écrit préalable**. Toute inversion est un échec de build. Le contrôle porte sur l'ensemble des fichiers `docs/**.md` et sur `packages/domain` : la révision 1.1 a laissé passer deux inversions au §7.1 et au §10.10, corrigées en révision 1.2 ; le contrôle n'était pas implémenté, sa réalisation est une tâche **bloquante** de `ingenieur-devops` avant la clôture du Sprint 1.
- Les identifiants (`RG-`, `UC-`, `CL-`, `EC-`, `H-`) ne sont **jamais réattribués** : la suppression d'un élément laisse un trou de numérotation, documenté sur place.
- **Convention de nommage des objets de base.** Les noms de table et de colonne cités ici **font foi pour les migrations**, sous les règles suivantes.
  - **Montants monétaires** : `bigint` suffixé **`_xof`** (ADR-004, *Accepté*). Le suffixe `_minor` est proscrit ; `numeric`, `float` et `money` sont interdits pour une valeur monétaire. Les taux et ratios restent en `numeric(p,s)` et ne sont jamais suffixés `_xof`.
  - **Audit** : journal probant `audit.events`, colonnes `previous_hash` / `hash` / `seq bigint generated always as identity` ; journal de connexion `audit.login_events` ; contrôle par `audit.verify_chain()` (ADR-009, *Accepté*). Les graphies `audit_log` et `prev_hash` sont proscrites.
  - **Nombre grammatical** : la rédaction désigne l'**entité** au singulier (« une `party` à l'état `ACTIVE` »), la **table physique** est son pluriel. Table de correspondance normative, seule consommée par les migrations, `packages/domain` et les politiques RLS : `party` → `parties`, `party_history` → `party_histories`, `party_phone_history` → `party_phone_histories`, `movement` → `movements`, `movement_line` → `movement_lines`, `securities_account` → `securities_accounts`, `lot` → `lots`, `share_class_version` → `share_class_versions`, `capital_operation` → `capital_operations`, `dismemberment` → `dismemberments`, `undivided_ownership` → `undivided_ownerships`, `rights_routing` → `rights_routings`, `ballot` → `ballots`, `attendance_entry` → `attendance_entries`, `resolution` → `resolutions`, `distribution` → `distributions`, `dividend_line` → `dividend_lines`, `import_run` → `import_runs`, `import_line_result` → `import_line_results`, `notification_event` → `notification_events`, `notification` → `notifications`, `notification_proof` → `notification_proofs`, `outbox` → `outbox_messages`, `delivery_event` → `delivery_events`. `paid_up_entries`, `encumbrances` et `audit_client_contexts` sont déjà au pluriel.
  - Le contrôle d'intégrité référentielle du point précédent porte **aussi** sur les identifiants de table et de colonne et sur l'**existence des chemins de fichiers** cités (`docs/…`), pas seulement sur les identifiants `RG-`/`UC-`.

### 0.3 Profils utilisateurs (CDC §3)

| Code technique | Profil | Nature de l'accès |
|---|---|---|
| `ADMIN_SYS` | Administrateur système | Configuration, comptes, rôles, supervision technique. **N'a pas** le droit de signer une écriture de registre ni de valider une distribution. |
| `PDG` | Président-Directeur Général | Représentant légal au sens de l'art. 746-1 AUSCGIE. Signature des écritures du registre, présidence de l'AG, certification des copies de PV (art. 536). |
| `DIR_FIN` | Direction Financière | Dividendes, exports comptables, appels de fonds, états financiers. |
| `SEC_GEN` | Secrétariat Général | Fiches actionnaires, saisie des mouvements, convocations, feuille de présence, PV. |
| `CAC` | Commissaire aux comptes | **Consultation seule**, permanente et non restreignable (art. 718, 720, 746-2 AUSCGIE). Aucune écriture. |
| `SHAREHOLDER` | Actionnaire | Espace personnel : ses propres données, ses documents, ses AG, ses dividendes. |

**RG-T-01** — Un utilisateur peut porter plusieurs profils ; les droits sont l'union des droits des profils, **sauf** les incompatibilités de la table RG-T-02.

**RG-T-02** — Incompatibilités bloquantes à l'affectation d'un profil :
- `CAC` est exclusif de tout autre profil (indépendance, art. 697-698 AUSCGIE) ;
- `ADMIN_SYS` ne peut être cumulé avec `PDG` ni `DIR_FIN` (séparation des pouvoirs : celui qui administre les droits ne signe pas les actes) ;
- **`SEC_GEN` ne peut être cumulé avec `PDG`, ni avec une délégation de signature au sens de UC-B-09 A2.** Toute la séparation des pouvoirs du présent document repose sur le couple préparateur/signataire (« `SEC_GEN` saisit, `PDG` signe » : UC-B-06, UC-B-09, UC-B-10, UC-B-11, UC-B-17 ; « `SEC_GEN` propose, `PDG` valide » : UC-A-08, RG-A-27). Un utilisateur unique portant les deux profils préparerait **et** signerait une écriture de registre, c'est-à-dire opérerait seul un transfert de propriété d'actions (art. 744-1) et le scellerait dans une chaîne réputée infalsifiable.
- Si l'organisation rend un cumul `SEC_GEN`/`PDG` opérationnellement inévitable, il n'est autorisé que sous réserve cumulative : (a) l'affectation est elle-même une opération maker/checker (RG-T-17), (b) toute opération à double contrôle exige alors l'intervention d'un **tiers habilité distinct** comme validateur, (c) chaque occurrence est journalisée en `INTERNAL_CONTROL_EXCEPTION` et remontée au `CAC` dans le rapport de conformité UC-R-06.

**RG-T-03** — Toute action d'écriture est refusée si la session ne porte pas explicitement le profil requis par le cas d'usage. Le refus est journalisé avec `outcome = DENIED`. Le contrôle de profil est **nominal** : il ne suffit jamais à lui seul sur une opération à double contrôle, où s'ajoute le contrôle **identitaire** de RG-T-17.

Les règles transverses de **double contrôle identitaire** (RG-T-17), de **session, révocation et délégation** (RG-T-18), de **garde des clés d'intégrité** (RG-T-19), de **récupération de compte** (RG-T-20), de **quota de lecture** (RG-T-21) et d'**activation de l'espace actionnaire** (RG-T-22) sont énoncées au §9.2 et s'appliquent à **tous** les modules.

### 0.4 Modèle conceptuel partagé (rappel normatif)

Les règles de gestion de tous les modules s'appuient sur ce noyau. Il est spécifié en détail dans `docs/02-modele-donnees.md` ; en voici les invariants dont dépend la lecture des RG.

**M-01 — Registre = grand livre append-only en partie double.** Aucune position n'est stockée comme champ mutable. Les `securities_account` sont typés selon une énumération **limitative** : `ISSUANCE` (contrepartie négative des actions créées), `HOLDING`, `TREASURY` (auto-détention), `CANCELLATION` (contrepartie des actions annulées), `ESCROW`, `TRANSIT`.

Les natures de `movement` se répartissent en **deux familles disjointes**, et le modèle ne connaît **aucune** autre famille :

- **Mouvements quantitatifs** — ils déplacent des actions. Ils produisent un `movement` (en-tête) et **≥ 2** `movement_line` (postings signés, en actions). Natures : `INITIAL_ISSUANCE`, `CAPITAL_INCREASE_SUBSCRIPTION`, `TRANSFER`, `GIFT`, `INHERITANCE`, `CONVERSION`, `SPLIT`, `REVERSE_SPLIT`, `CAPITAL_REDUCTION`, `TREASURY_BUYBACK`, `CANCELLATION`, `ESCROW_IN`, `ESCROW_RELEASE`, `CORRECTION`.
- **Mouvements non quantitatifs** — ils constatent un fait juridique inscriptible au registre **sans déplacer aucune action**. Ils produisent un `movement` (en-tête, numéroté, signé et chaîné comme les autres) et **zéro** `movement_line` ; leur effet est porté par une table dédiée, chaînée et rattachée au mouvement. Liste **fermée** : `PAID_UP_INCREASE` → `paid_up_entries` (`paid_up_delta_xof`, `lot_id`) ; `PLEDGE`, `PLEDGE_RELEASE` → `encumbrances` ; `RIGHTS_ROUTING_CHANGE` → `rights_routing` ; **`DISMEMBERMENT`, `DISMEMBERMENT_RELEASE` → `dismemberments`** (voir UC-B-20 et RG-B-58).

**Aucune `movement_line` de quantité nulle n'est autorisée** : une ligne de quantité 0 n'a aucune signification en partie double et masquerait un mouvement mal qualifié. Il n'existe **pas** de compte technique de suivi de libération ni de grèvement : un type de compte absent de l'énumération limitative ci-dessus ne peut être référencé nulle part.

**M-02 — Invariant d'équilibre.** Pour tout `movement` **quantitatif** : `COUNT(movement_line) >= 2`, `SUM(movement_line.quantity) = 0` et `movement_line.quantity <> 0` pour chaque ligne. Pour tout `movement` **non quantitatif** : `COUNT(movement_line) = 0` et l'existence d'exactement une entrée dans la table dédiée de sa nature. Contrôles par `CONSTRAINT TRIGGER DEFERRABLE INITIALLY DEFERRED`.

**M-03 — Invariant de solde.** Aucun compte de type `HOLDING`, `TREASURY`, `ESCROW` ne peut présenter un solde négatif **à aucune date de valeur**, y compris intermédiaire (contrôle par fonction fenêtre sur la série chronologique complète, pas seulement sur le solde courant). Le compte `ISSUANCE` a un solde ≤ 0 par construction.

**M-04 — Bitemporalité.** Trois dates non fongibles par mouvement :
- `operation_date` : date de l'acte (ordre de mouvement, acte de cession, PV d'AG) ;
- `effective_date` : date de valeur = date d'inscription en compte, qui **opère le transfert de propriété** (art. 744-1 AUSCGIE) ;
- `recorded_at` (`timestamptz`) : date d'enregistrement système, monotone.
Contrainte : `operation_date <= effective_date`. Toute restitution accepte deux paramètres : **date de valeur** et **date de connaissance**.

**M-05 — Immuabilité.** Aucun `UPDATE` ni `DELETE` sur `movements`, `movement_lines`, `ballots`, `attendance_entries`, `audit.events`, `audit.login_events`, `delivery_events`. Toute correction est une **contre-passation** : écriture inverse (mêmes comptes, quantités opposées, **même `effective_date`**, `recorded_at` = aujourd'hui), référençant le mouvement corrigé et portant un motif obligatoire. Le rôle applicatif ne dispose que de `INSERT`/`SELECT`.

**Corollaire — aucune donnée à durée de vie courte dans une charge chaînée.** Une table immuable et chaînée ne peut pas porter une donnée soumise à purge : l'engagement de rétention serait techniquement inexécutable (RG-A-13 (e)). `audit.events` et `audit.login_events` ne portent donc **jamais** d'adresse IP ni d'empreinte de session en clair, mais un `client_context_id` référençant la table **latérale et non chaînée** `audit_client_contexts (id, ip, user_agent, session_fingerprint, first_seen_at)`, purgeable à 12 mois **sans toucher ni la ligne d'audit ni la chaîne**. Voir RG-A-13, RG-A-35, RG-T-10 et RG-T-19.

**M-06 — Numérotation sans trou.** `movement.registry_number` est attribué par un compteur transactionnel verrouillé par société (`UPDATE ... RETURNING`), garantissant l'absence de trou en cas de rollback, conformément à l'exigence de numéro d'ordre de l'art. 746-1.

**M-07 — Chaînage d'intégrité.** Chaque `movement`, chaque `ballot`, chaque ligne d'`audit.events` porte `previous_hash` et `hash = HMAC-SHA256(clé, previous_hash || payload_canonique_RFC8785)`, plus une séquence `seq bigint generated always as identity` par flux (ADR-009). Sérialisation par `pg_advisory_xact_lock`. Ancrage externe quotidien (horodatage RFC 3161 / dépôt notarié). **La clé HMAC ne réside jamais dans la base** et son régime de garde est normé par **RG-T-19** : sans lui, un porteur de la clé reconstruit une chaîne cohérente après altération et tout contrôle d'intégrité passe au vert. **Aucune empreinte de chaînage n'est jamais recalculée** sur une ligne existante (RG-A-12).

**M-08 — Signature d'écriture.** Chaque écriture du registre porte une signature nominative du représentant légal ou de son délégué (art. 746-1 in fine). Un horodatage automatique **ne vaut pas** signature. Voir UC-B-09.

**M-09 — Règles versionnées.** `share_class_version` (nominal, coefficient de voix, éligibilité au vote double, rang de dividende) est daté par `daterange` avec `EXCLUDE USING gist`. Tout calcul rétroactif utilise la version en vigueur **à la date de valeur**, jamais la version courante.

**M-10 — Lots.** Toute entrée en position crée un `lot` portant : quantité, `nominative_entry_date` (point de départ du délai de 2 ans du vote double), `dividend_entitlement_date` (date de jouissance), `nominal_value_xof`, `paid_up_xof` (fraction libérée), `preserves_seniority` (booléen). Imputation en sortie : **FIFO**, convention figée dans le code et dans la procédure interne.

**M-11 — Quatre dénominateurs.** Ne jamais utiliser un dénominateur unique :
- `D_CAPITAL` = actions **en circulation**, **auto-détention incluse** (base du capital social). Attention : ce n'est **pas** le total historiquement émis — les actions annulées sont portées au compte `CANCELLATION` et **retranchées** (RG-B-52, RG-B-54). Formule normative en RG-B-52 ;
- `D_DISTRIB` = `D_CAPITAL` − auto-détenues − actions à droit au dividende suspendu (base des distributions, art. 640, 775) ;
- `D_VOTE_AGO` = actions **ayant le droit de vote** (art. 549) ;
- `D_VOTE_AGE` = **les actions** (art. 553), auto-détenues et suspendues art. 775 exclues, mais **actions de préférence sans droit de vote incluses**.

**M-12 — Comparaison de seuils.** Un franchissement de seuil se teste en arithmétique entière sur le rationnel exact : `numerateur * 100 >= seuil_pct * denominateur`. Jamais sur un pourcentage arrondi. Les pourcentages ne sont **jamais** persistés comme donnée de référence.

---

## 1. Module A — Gestion des actionnaires

### 1.1 Objectif et périmètre

Constituer et maintenir le référentiel des personnes physiques et morales titulaires de droits sur le capital de Ekanbonou SA, ainsi que de leurs mandataires, ayants droit et représentants. Le module A **ne détient aucune quantité d'actions** : les positions sont dérivées du registre (module B). Il porte l'identité, les coordonnées, les consentements de notification, les pièces justificatives et l'historique des modifications.

Périmètre inclus : personnes physiques, personnes morales, indivisions, démembrements (usufruitier / nu-propriétaire), successions en cours, mandataires d'AG, créanciers nantis (en tant que tiers identifiés), import/export de masse, archivage des documents d'identité.

Périmètre exclu : quantités, mouvements, participations (module B) ; paiements (module C).

### 1.2 Acteurs

| Profil | Droits sur le module A |
|---|---|
| `SEC_GEN` | Création, mise à jour, archivage documentaire, import, export, gestion des consentements. |
| `PDG` | Idem `SEC_GEN` + validation des fusions de doublons et des désactivations de fiche. |
| `DIR_FIN` | Lecture complète + mise à jour des données bancaires et fiscales uniquement. |
| `ADMIN_SYS` | Lecture des métadonnées techniques, aucune lecture des pièces d'identité en clair, aucune écriture métier. |
| `CAC` | Lecture intégrale permanente, export horodaté (art. 718). |
| `SHAREHOLDER` | Lecture et demande de rectification de sa **propre** fiche ; mise à jour directe des coordonnées non structurantes (téléphone secondaire, e-mail, adresse postale) sous workflow de validation. |

### 1.3 Cas d'usage

---

#### UC-A-01 — Créer une fiche actionnaire (personne physique ou morale)

- **Acteur principal** : `SEC_GEN` (ou `PDG`). Sprint : **S1**.
- **Préconditions** : session authentifiée et MFA validé ; la société est paramétrée (UC-B-01).
- **Scénario nominal** :
  1. L'acteur ouvre EC-A-01 et choisit le type : `NATURAL_PERSON`, `LEGAL_ENTITY`, `UNDIVIDED_ESTATE` (indivision), `ESTATE_IN_PROBATE` (succession en cours).
  2. Il saisit le bloc **identité** : pour une personne physique, nom, prénoms, date et lieu de naissance, nationalité, sexe, domicile complet (art. 746-1 2° exige nom, prénoms **et domicile**) ; pour une personne morale, dénomination, forme, numéro RCCM ou équivalent étranger, siège, représentant légal, pièce de délégation.
  3. Il saisit le bloc **coordonnées** : téléphone principal au format E.164 béninois à 10 chiffres (`+22901XXXXXXXX`), e-mail, adresse postale de correspondance, pays de résidence fiscale.
  4. Il saisit le bloc **professionnel** : profession ou secteur d'activité, employeur, fonction, qualité de personne politiquement exposée (PPE) — champ LBC/FT.
  5. Il saisit le bloc **bancaire et fiscal** : IBAN/RIB ou compte mobile money, IFU béninois le cas échéant, régime de retenue à la source applicable.
  6. Il joint au moins une pièce d'identité (UC-A-04) : le système calcule le SHA-256, chiffre le fichier et le stocke.
  7. Il enregistre les **consentements de notification** (UC-A-10), en particulier l'accord écrit préalable requis par l'**art. 518** AUSCGIE pour la convocation par courrier électronique ou par télécopie. (L'art. 516 régit les **auteurs** de la convocation, non ses modes — voir UC-D-01 et RG-D-03.)
  8. Le système exécute les contrôles RG-A-01 à RG-A-09 et le contrôle de doublon RG-A-10.
  9. Le système crée la fiche à l'état `ACTIVE`, génère un `party_reference` immuable, écrit l'événement d'audit et notifie.
- **Scénarios alternatifs** :
  - **A1 — Doublon probable** : si le score de similitude ≥ 0,85 (RG-A-10), le système affiche les fiches candidates et propose : *Rattacher à la fiche existante* / *Créer quand même avec justification* / *Annuler*. La création forcée exige un motif texte ≥ 20 caractères, journalisé.
  - **A2 — Actionnaire non résident** : les blocs IFU et retenue béninoise deviennent optionnels ; le champ `tax_residence_country` et, le cas échéant, la convention fiscale invoquée deviennent obligatoires.
  - **A3 — Indivision** : le système impose la création préalable ou simultanée des indivisaires et de leurs quotes-parts en fractions exactes (`numerator`/`denominator`), et la désignation d'un mandataire unique (RG-A-15).
  - **A4 — Personne morale actionnaire** : le système exige l'identification du ou des bénéficiaires effectifs (RG-A-16).
- **Scénarios d'erreur** :
  - **E1** — Téléphone non conforme au plan de numérotation à 10 chiffres : **rejet bloquant**, message explicitant la migration du **30 novembre 2024** (passage de 8 à 10 chiffres, préfixe `01`). Le système **ne propose aucune valeur convertie** et n'applique **jamais** de conversion `+229XXXXXXXX` → `+22901XXXXXXXX`, ni automatiquement ni sur simple confirmation de l'opérateur de saisie : un numéro à 8 chiffres est obsolète depuis le 30/11/2024 et le numéro à 10 chiffres correspondant peut désigner aujourd'hui **un tiers**. Or ce champ est l'identifiant d'authentification du produit (RG-T-05) : une conversion erronée rattache un compte à quelqu'un d'autre. Le numéro DOIT être **recollecté à la source** auprès du titulaire et enregistré comme tel, la pièce ou la trace de recollecte étant référencée. En import de masse, la ligne est mise en **rapport d'exception** (code `IMP-003`) traité manuellement, jamais rattrapée automatiquement.
  - **E2** — Téléphone déjà rattaché à un compte utilisateur actif : rejet, car le téléphone est l'identifiant d'authentification (CDC §5).
  - **E3** — Pièce d'identité illisible / format non accepté / > 10 Mo : rejet du fichier, la saisie est conservée en brouillon.
  - **E4** — Perte de session pendant la saisie : le brouillon est restauré (auto-sauvegarde locale toutes les 15 s, y compris hors ligne via la PWA). Le brouillon est **chiffré par une clé dérivée de la session**, purgé à la déconnexion, à l'expiration de session et au plus tard après 12 heures, et **ne contient jamais** en clair les champs `id_document_number`, `bank_account`, `mobile_money_msisdn`, `tax_id` ni `birth_date` : ces champs sont exclus de l'auto-sauvegarde locale et resaisis à la restauration (RG-T-15).
- **Postconditions** : une `party` à l'état `ACTIVE` existe ; aucune position n'est créée ; la fiche est visible par `CAC`.
- **Règles de gestion appliquées** : RG-A-01, 02, 03, 04, 05, 06, 07, 08, 09, 10, 15, 16.
- **Traces d'audit** : `audit.events` (`operation=I`, `table=party`, `after` = payload canonique complet, acteur, IP, user-agent, `txid`), plus une entrée `party_history` de type `CREATION`.
- **Notifications déclenchées** : aucune vers l'actionnaire à ce stade (la fiche n'ouvre pas encore de droits). Notification interne `SEC_GEN` + `PDG` si création forcée malgré doublon (A1).

**Critères d'acceptation**

```gherkin
Fonctionnalité: Création d'une fiche actionnaire

Scénario: Création nominale d'une personne physique résidente
  Etant donné que je suis authentifié avec le profil SEC_GEN
  Et que la société Ekanbonou SA est paramétrée
  Quand je crée une fiche "AHOUANSOU" "Koffi Marcel", née le 12/03/1978 à Porto-Novo,
       domiciliée "Lot 214, Quartier Gbedjromede, Cotonou", téléphone "+2290197123456"
  Et que je joins une carte nationale d'identité au format PDF de 1,2 Mo
  Alors la fiche est créée avec le statut ACTIVE
  Et un party_reference immuable au format "EKB-SH-000001" est attribué
  Et une entrée audit.events de type I sur la table party est écrite avec mon identifiant

Scénario: Rejet d'un numéro de téléphone à 8 chiffres
  Etant donné que je suis authentifié avec le profil SEC_GEN
  Quand je saisis le téléphone "+22997123456"
  Alors la création est refusée
  Et le message indique que le plan de numérotation béninois impose 10 chiffres avec le préfixe 01 depuis le 30 novembre 2024
  Et le système ne propose aucune valeur convertie
  Et aucune conversion de "+22997123456" vers "+2290197123456" n'est enregistrée, y compris si je la saisis manuellement sans nouvelle preuve de recollecte

Scénario: La validité du numéro est établie par la bibliothèque de normalisation, jamais par comptage
  Etant donné un numéro béninois valide postérieur à la migration du 30 novembre 2024
  Quand le système contrôle sa validité
  Alors le contrôle est effectué par libphonenumber-js avec des métadonnées postérieures à novembre 2024
  Et un test d'intégration continue échoue si les métadonnées embarquées sont antérieures à cette date

Scénario: Détection de doublon sur nom, date de naissance et domicile
  Etant donné qu'il existe une fiche ACTIVE "AHOUANSOU Koffi Marcel" née le 12/03/1978
  Quand je crée une fiche "AHOUANSSOU Koffi M." née le 12/03/1978 au même domicile
  Alors le système affiche la fiche candidate avec un score de similitude supérieur ou égal à 0,85
  Et la création n'est possible qu'après saisie d'un motif d'au moins 20 caractères
  Et ce motif est journalisé dans audit.events

Scénario: L'administrateur système ne peut pas lire une pièce d'identité
  Etant donné que je suis authentifié avec le profil ADMIN_SYS
  Quand j'ouvre la fiche "EKB-SH-000001"
  Alors les métadonnées du document (nom, taille, empreinte SHA-256, date) sont affichées
  Et l'action de téléchargement du document est absente
  Et tout appel direct à GET /v1/parties/{id}/documents/{docId}/content avec ma session retourne 403
  Et le refus est journalisé avec mon identité, l'identifiant du document, mon adresse IP et l'horodatage
  Et aucune URL signée ni URL publique n'a été émise sur le bucket des pièces d'identité pour cette requête
```

---

#### UC-A-02 — Mettre à jour une fiche actionnaire

- **Acteur** : `SEC_GEN`, `PDG`, `DIR_FIN` (champs bancaires/fiscaux), `SHAREHOLDER` (champs libres de sa fiche). Sprint : **S1**.
- **Préconditions** : fiche existante à l'état `ACTIVE` ou `SUSPENDED`.
- **Scénario nominal** :
  1. L'acteur ouvre EC-A-02, modifie un ou plusieurs champs.
  2. Le système classe chaque champ modifié selon RG-A-11 : `FREE` (application immédiate), `CONTROLLED` (application après validation `SEC_GEN`), `STRUCTURING` (application après validation `PDG` + pièce justificative obligatoire).
  3. Le système présente un **diff avant/après** champ par champ et exige une confirmation.
  4. À la validation, une entrée `party_history` est créée avec valeurs avant, valeurs après, acteur, motif, référence de la pièce justificative.
- **Scénarios alternatifs** :
  - **A1 — Modification par l'actionnaire depuis son espace** : la demande entre en file `PENDING_REVIEW` ; l'actionnaire voit la mention « en cours de validation » ; `SEC_GEN` accepte ou refuse avec motif.
  - **A2 — Changement d'identité (nom marital, changement de dénomination sociale)** : classé `STRUCTURING`, exige un acte justificatif ; la fiche conserve son `party_reference` et l'ancienne dénomination reste consultable dans l'historique et **reste imprimée** sur les écritures antérieures du registre.
  - **A3 — Changement de coordonnées bancaires** : double validation (`DIR_FIN` saisit, `PDG` ou second `DIR_FIN` valide) ; gel de 5 jours ouvrés avant utilisation dans un paiement de dividende (anti-fraude). **HYPOTHÈSE À VALIDER** : durée du gel à confirmer par la Direction Financière.
- **Scénarios d'erreur** :
  - **E1** — Modification concurrente : contrôle optimiste par `version`. En cas de conflit, le système affiche le diff de l'autre modification et refuse l'écrasement silencieux.
  - **E2** — Modification d'un champ `STRUCTURING` sans pièce justificative : rejet bloquant.
- **Postconditions** : fiche à jour ; historique complet et non modifiable ; les écritures de registre antérieures ne sont **jamais** rétro-modifiées.
- **RG** : RG-A-11, 12, 13, 17.
- **Audit** : `audit.events` (`U`) + `party_history`.
- **Notifications** : N-TPL-A-PROFILE-CHANGED à l'actionnaire (e-mail + SMS de rappel) pour toute modification `CONTROLLED` ou `STRUCTURING`, et **systématiquement** pour un changement de téléphone, d'e-mail ou de coordonnées bancaires (alerte de sécurité, CDC §6).

```gherkin
Scénario: Le changement de coordonnées bancaires exige une double validation
  Etant donné que je suis authentifié avec le profil DIR_FIN
  Quand je modifie l'IBAN de l'actionnaire "EKB-SH-000001"
  Alors la modification est enregistrée avec le statut PENDING_SECOND_APPROVAL
  Et l'IBAN effectif utilisé pour tout paiement reste l'ancien
  Et une notification d'alerte de sécurité est envoyée à l'actionnaire par e-mail et par SMS

Scénario: Une modification concurrente ne peut pas écraser silencieusement
  Etant donné que l'utilisateur U1 a chargé la fiche en version 7
  Et que l'utilisateur U2 a enregistré une modification portant la fiche en version 8
  Quand U1 enregistre sa modification
  Alors le système refuse l'enregistrement avec une erreur de conflit de version
  Et affiche le diff introduit par U2

Scénario: L'historique conserve le nom d'origine porté par une écriture de registre
  Etant donné que l'actionnaire "EKB-SH-000001" a acquis 500 actions le 10/01/2025 sous le nom "SOSSOU Adjo"
  Et qu'elle change de nom pour "HOUNKPATIN Adjo" le 04/06/2026
  Quand j'édite le registre des actionnaires arrêté au 31/12/2025
  Alors l'écriture du 10/01/2025 mentionne "SOSSOU Adjo"
  Et la fiche courante mentionne "HOUNKPATIN Adjo"
```

---

#### UC-A-03 — Rechercher et consulter les actionnaires

- **Acteur** : tous profils internes + `CAC`. Sprint : **S1**.
- **Scénario nominal** : recherche plein texte (nom, référence, téléphone, e-mail, RCCM) avec filtres (statut, catégorie d'actions détenue, tranche de participation, pays, présence de nantissement, dernière AG participée) ; tri ; pagination serveur ; export du résultat (UC-A-07).
- **Alternatifs** : **aucune recherche hors ligne sur le référentiel actionnaires.** Le référentiel n'est jamais mis en cache par le service worker (`NetworkOnly` sur les routes de données, RG-T-15). Hors ligne, l'écran affiche un état explicite « référentiel indisponible hors ligne » et propose uniquement le rappel des **fiches déjà ouvertes dans la session courante**, conservées en mémoire volatile (jamais en `Cache Storage` ni en `IndexedDB`) et purgées à la fermeture de l'onglet, à la déconnexion et à l'expiration de session.
- **Erreurs** : budget de latence aligné sur RG-T-04 (P95 < 3 s **mesuré côté client**, dont 90 à 130 ms de RTT incompressibles vers la région Supabase la plus proche). Repli sur index simple à **1,5 s** ; abandon de la requête et message explicite à **2,5 s** ; jamais de time-out silencieux. Aucun seuil de dégradation ne peut être supérieur au budget de RG-T-04.
- **RG** : RG-A-14 (cloisonnement `SHAREHOLDER`), RG-A-34 (quota de lecture), RG-T-04 (performance), RG-T-15 (hors ligne), RG-T-21 (anti-aspiration).
- **Audit** : toute consultation de la **liste des actionnaires** est journalisée (`READ_LIST`), **sans exception de profil, y compris le `CAC`**. L'indépendance de l'art. 718 interdit de **restreindre** l'accès du commissaire aux comptes, non de le **tracer** ; le document prévoit déjà la journalisation de ses exports horodatés. La consultation individuelle est journalisée en volume agrégé (une entrée par session et par fiche).
- **Anti-aspiration** : la pagination serveur est plafonnée en profondeur et en volume servi (RG-A-34) ; le dépassement est journalisé en `SECURITY_EVENT` et alerté à `PDG` et `CAC`. Sans ce plafond, l'itération sur la pagination reconstitue l'intégralité du référentiel en contournant les contrôles d'export de UC-A-07.

---

#### UC-A-04 — Archiver un document d'identité

- **Acteur** : `SEC_GEN`. Sprint : **S1**.
- **Scénario nominal** :
  1. Sélection du type : `NATIONAL_ID`, `PASSPORT`, `RESIDENCE_PERMIT`, `RCCM_EXTRACT`, `STATUTES`, `POWER_OF_ATTORNEY`, `PROOF_OF_ADDRESS`, `DEATH_CERTIFICATE`, `PROBATE_DEED`, `OTHER`.
  2. Dépôt du fichier (PDF, JPEG, PNG, HEIC ; ≤ 10 Mo ; conversion PDF/A côté serveur).
  3. Saisie du numéro de pièce, de l'autorité émettrice, des dates d'émission et d'expiration.
  4. Calcul du SHA-256, chiffrement au repos, stockage dans un bucket **privé**. **Aucune URL signée n'est jamais émise** : la consultation passe exclusivement par le proxy backend authentifié de RG-A-18.
- **Alternatifs** : remplacement d'une pièce expirée → l'ancienne passe à `SUPERSEDED`, **jamais supprimée**.
- **Erreurs** : fichier corrompu, type MIME incohérent avec l'extension, antivirus positif → rejet, journalisation `SECURITY_EVENT`.
- **RG** : RG-A-06, RG-A-18, RG-A-19.
- **Notifications** : N-TPL-A-ID-EXPIRING à J-60 et J-15 avant expiration de la pièce (e-mail + SMS de rappel).

---

#### UC-A-05 — Consulter l'historique des modifications d'une fiche

- **Acteur** : `SEC_GEN`, `PDG`, `CAC`, `SHAREHOLDER` (sa fiche). Sprint : **S1**.
- **Scénario nominal** : affichage chronologique inversé des entrées `party_history` : horodatage, acteur, profil utilisé, champ, valeur avant, valeur après, motif, pièce justificative, adresse IP. Filtre par période et par champ. Export PDF horodaté et scellé.
- **RG** : RG-A-12 (l'historique est append-only et jamais purgé), RG-A-13 (rétention ≥ 10 ans après radiation), RG-A-36 (restitution au `SHAREHOLDER`).
- **Cas limites** :
  - les valeurs avant/après des champs sensibles (IBAN, numéro de pièce) sont **masquées** (4 derniers caractères) pour tout profil autre que `PDG`, `DIR_FIN`, `CAC` ;
  - **restitution servie au `SHAREHOLDER` (RG-A-36)** : l'acteur est réduit à l'**organe** (« Secrétariat Général », « Direction Financière », « Président-Directeur Général », « Actionnaire — vous-même ») **sans identité nominative** ; l'**adresse IP et l'empreinte de session sont absentes de la vue**. Motif : l'actionnaire est un tiers à l'entreprise ; lui servir le nom et l'IP des agents qui ont traité son dossier cartographie le personnel, les plages d'adresses du siège et les horaires, et arme une ingénierie sociale ciblée sur `SEC_GEN`, seul profil habilité à préparer les mouvements de registre. L'identité nominative, l'adresse IP et l'empreinte de session restent visibles pour `PDG`, `CAC` et l'audit interne.

---

#### UC-A-06 — Importer des actionnaires en masse (simulation puis import réel)

- **Acteur** : `SEC_GEN` avec habilitation `BULK_IMPORT`. Sprint : **S1**.
- **Préconditions** : gabarit de fichier téléchargé depuis EC-A-06 ; version de gabarit acceptée.
- **Scénario nominal** :
  1. **Dépôt** du fichier (CSV UTF-8 avec BOM, séparateur `;`, ou XLSX première feuille). Taille ≤ 20 Mo, ≤ 20 000 lignes.
  2. **Détection de format** : le système lit l'en-tête, vérifie la présence et l'ordre des colonnes obligatoires et le numéro de version du gabarit en cellule A1.
  3. **Passe 1 — validation syntaxique** ligne par ligne : types, formats, cardinalités, énumérations.
  4. **Passe 2 — validation sémantique** : unicité intra-fichier, unicité vis-à-vis de la base, cohérence des relations (indivision → indivisaires, quotes-parts sommant à 1), plausibilité (date de naissance, expiration de pièce).
  5. **Passe 3 — simulation (dry-run) obligatoire** : le système produit un `import_run` à l'état `SIMULATED` contenant le **rapport d'impact** : nombre de créations, de mises à jour, de lignes ignorées, de lignes en erreur, et le diff champ par champ pour chaque mise à jour projetée. **Aucune écriture métier n'est effectuée.**
  6. **Rapport d'erreurs ligne à ligne** téléchargeable : fichier source enrichi de trois colonnes `import_status` (`OK` / `WARNING` / `ERROR`), `import_error_codes` (liste), `import_error_messages` (français). Une ligne peut porter plusieurs erreurs.
  7. **Validation humaine sous maker/checker (RG-A-36 bis, RG-T-17)** : l'acteur consulte le rapport et **soumet** l'import réel ; un **second utilisateur habilité et distinct**, qui n'est ni le déposant du fichier ni le bénéficiaire d'une ligne du fichier, **vise le rapport de simulation et l'empreinte SHA-256 du fichier** et déclenche l'import. La coche « J'ai pris connaissance du rapport de simulation » est portée par le **validateur**, pas par le soumetteur : un opérateur unique ne peut jamais déclencher un import réel. Le système refuse l'import réel si le rapport de simulation date de plus de 24 heures ou si le fichier a changé (comparaison SHA-256).
  8. **Passe 4 — import réel transactionnel** par lots de 500 lignes, dans une transaction unique par lot, avec le mode d'erreur choisi : `ABORT_ALL` (défaut) ou `SKIP_ERRORS`.
  9. **Clôture** : l'`import_run` passe à `COMMITTED`, avec compteurs définitifs, et le rapport final est archivé et scellé.
- **Scénarios alternatifs** :
  - **A1 — Mode `UPSERT`** : la clé de rapprochement est, par ordre de priorité, `external_reference`, puis `phone_e164`, puis le triplet (nom normalisé, prénoms normalisés, date de naissance). L'acteur choisit la clé au lancement ; le système affiche le taux de correspondance obtenu **avant** de poursuivre. **Colonnes interdites en `UPSERT` (RG-A-36 ter)** : la colonne 15 `phone_e164` — identifiant d'authentification du produit — et la colonne 24 `bank_account` **ne sont acceptées qu'en mode `GENESIS`**. En `UPSERT`, toute ligne portant une valeur différente de l'existante sur l'une de ces deux colonnes est mise en **anomalie** (`IMP-016`) et **routée sans écriture** vers le flux unitaire correspondant : UC-A-02 A3 (double validation `DIR_FIN`/`PDG` + gel de 5 jours ouvrés) pour le compte bancaire, CL-A-04 (maker/checker, OTP sur l'ancien **et** le nouveau numéro, révocation des sessions, refroidissement de 24 h) pour le téléphone. Sans cette règle, l'import contourne intégralement les contrôles unitaires et permet à un opérateur unique de réaffecter en une passe les identifiants de connexion et les coordonnées de paiement de tout l'actionnariat — la réversion `PDG` de 72 h étant inopérante si les prises de contrôle de comptes ou les virements ont déjà été déclenchés.
  - **A2 — Import incluant des positions initiales** : les colonnes de quantité ne sont acceptées que pour le **premier** import de reprise (`GENESIS`), et produisent alors des mouvements `INITIAL_ISSUANCE` du module B soumis à la signature UC-B-09. Hors reprise, ces colonnes sont rejetées.
  - **A3 — Import partiel repris** : en cas d'interruption, l'`import_run` conserve l'offset du dernier lot commité ; la reprise repart de cet offset avec contrôle d'idempotence par `(import_run_id, source_line_number)`.
- **Scénarios d'erreur** :
  - **E1** — En-tête non reconnu ou version de gabarit obsolète : rejet global, aucun traitement.
  - **E2** — Encodage non UTF-8 détecté : rejet avec message indiquant la conversion attendue (les caractères béninois `ɛ`, `ɖ`, `ŋ` doivent survivre).
  - **E3** — Plus de 30 % de lignes en `ERROR` : le système bloque l'import réel et impose une correction du fichier source (garde-fou anti-corruption de référentiel).
  - **E4** — Fichier identique déjà importé (même SHA-256, statut `COMMITTED`) : rejet pour cause de doublon, sauf forçage motivé par `PDG`.
  - **E5** — **Plafond de champs sensibles touchés** : si un même `import_run` projette plus de **200 lignes** ou plus de **2 %** du référentiel portant une modification de champ `CONTROLLED` ou `STRUCTURING` (RG-A-11), l'import réel est **bloqué** ; il n'est débloquable que par une validation nominative du `PDG`, journalisée en `INTERNAL_CONTROL_EXCEPTION` et notifiée au `CAC`. Une alerte est émise dès le franchissement de la moitié du plafond.
  - **E6** — Le validateur désigné est le soumetteur, le déposant du fichier, ou le bénéficiaire de l'une des lignes du fichier : refus + `SECURITY_EVENT` (RG-T-17).
- **Postconditions** : fiches créées/mises à jour ; `import_run` archivé avec fichier source, rapport de simulation, rapport final, empreintes SHA-256 des trois.
- **RG** : RG-A-20 à RG-A-27, RG-A-36 bis (maker/checker de l'import), RG-A-36 ter (classe de champ maximale importable), RG-T-17.
- **Audit** : une entrée `audit.events` par ligne écrite, portant `import_run_id` et `source_line_number` ; l'`import_run` est lui-même scellé et chaîné.
- **Notifications** : N-TPL-A-IMPORT-DONE à l'initiateur et à `PDG` (récapitulatif chiffré). Aucune notification aux actionnaires importés (sauf activation explicite de la campagne d'invitation à l'espace personnel, UC-A-11).

**Format d'import — colonnes du gabarit `party_import_v1`**

| # | Colonne | Type | Obligatoire | Règle |
|---|---|---|---|---|
| 1 | `external_reference` | texte ≤ 32 | non | unique si renseigné |
| 2 | `party_type` | énum `NATURAL_PERSON`\|`LEGAL_ENTITY` | oui | — |
| 3 | `last_name` | texte ≤ 100 | oui si `NATURAL_PERSON` | non vide après trim |
| 4 | `first_names` | texte ≤ 150 | oui si `NATURAL_PERSON` | — |
| 5 | `legal_name` | texte ≤ 200 | oui si `LEGAL_ENTITY` | — |
| 6 | `legal_form` | texte ≤ 50 | oui si `LEGAL_ENTITY` | — |
| 7 | `registration_number` | texte ≤ 50 | oui si `LEGAL_ENTITY` | format RCCM `XX-COT-01-YYYY-B-NNNNN` toléré libre |
| 8 | `birth_date` | date ISO `YYYY-MM-DD` | oui si `NATURAL_PERSON` | ≥ 1900-01-01 et âge ≥ 18 ans |
| 9 | `birth_place` | texte ≤ 100 | non | — |
| 10 | `nationality` | ISO 3166-1 alpha-2 | oui | — |
| 11 | `address_line1` | texte ≤ 150 | **oui** | requis par l'art. 746-1 2° (domicile) |
| 12 | `address_line2` | texte ≤ 150 | non | — |
| 13 | `city` | texte ≤ 80 | oui | — |
| 14 | `country` | ISO 3166-1 alpha-2 | oui | — |
| 15 | `phone_e164` | texte | oui | `^\+[1-9]\d{7,14}$` ; si `+229` alors `^\+22901\d{8}$` |
| 16 | `email` | texte ≤ 254 | **oui sauf déclaration d'absence** | RFC 5322 simplifié ; obligatoire si `email_consent = TRUE` ; e-mail de secours au sens de RG-A-01 — absence sans déclaration = `IMP-018`, fiche marquée `SINGLE_CHANNEL` |
| 17 | `email_consent` | booléen | non | `TRUE` uniquement si `email_consent_evidence_ref` renseigné |
| 18 | `email_consent_date` | date ISO | oui si consentement | ≤ date du jour |
| 19 | `email_consent_evidence_ref` | texte ≤ 64 | oui si consentement | référence de la pièce signée (**art. 518**) |
| 20 | `occupation` | texte ≤ 100 | non | — |
| 21 | `employer` | texte ≤ 100 | non | — |
| 22 | `tax_residence_country` | ISO alpha-2 | oui | — |
| 23 | `tax_id` | texte ≤ 30 | non | IFU si Bénin |
| 24 | `bank_account` | texte ≤ 34 | non | IBAN validé mod-97 si commence par 2 lettres |
| 25 | `mobile_money_msisdn` | texte | non | même règle que `phone_e164` |
| 26 | `is_pep` | booléen | non | défaut `FALSE` |
| 27 | `id_document_type` | énum | non | — |
| 28 | `id_document_number` | texte ≤ 40 | oui si type renseigné | — |
| 29 | `id_document_expiry` | date ISO | non | alerte si < aujourd'hui |
| 30 | `share_class_code` | texte ≤ 16 | **reprise seulement** | doit exister |
| 31 | `share_quantity` | entier > 0 | **reprise seulement** | — |
| 32 | `paid_up_amount_xof` | entier ≥ 0 | **reprise seulement** | ≥ 25 % de `nominal × quantité` (art. 389) |
| 33 | `nominative_entry_date` | date ISO | **reprise seulement** | base du délai de vote double |
| 34 | `dividend_entitlement_date` | date ISO | **reprise seulement** | défaut = `nominative_entry_date` |
| 35 | `notes` | texte ≤ 500 | non | — |

**Codes d'erreur d'import (extrait normatif)**

| Code | Sévérité | Message français |
|---|---|---|
| `IMP-001` | ERROR | Colonne obligatoire absente ou vide. |
| `IMP-002` | ERROR | Format de date invalide, attendu AAAA-MM-JJ. |
| `IMP-003` | ERROR | Numéro de téléphone non conforme au plan de numérotation béninois à 10 chiffres, obligatoire depuis le 30 novembre 2024. Ligne portée au rapport d'exception : aucune conversion automatique n'est appliquée. |
| `IMP-004` | ERROR | Doublon à l'intérieur du fichier sur la clé de rapprochement retenue. |
| `IMP-005` | WARNING | Fiche existante en base : la ligne sera traitée en mise à jour. |
| `IMP-006` | ERROR | Consentement e-mail déclaré sans référence de preuve écrite (art. 518 AUSCGIE). |
| `IMP-007` | ERROR | Catégorie d'actions inconnue. |
| `IMP-008` | ERROR | Montant libéré inférieur au quart de la valeur nominale souscrite (art. 389 AUSCGIE). |
| `IMP-009` | ERROR | Colonnes de position présentes hors mode de reprise initiale. |
| `IMP-010` | WARNING | Pièce d'identité expirée. |
| `IMP-011` | ERROR | Quotes-parts d'indivision ne totalisant pas 1. |
| `IMP-012` | ERROR | IBAN invalide (contrôle mod-97). |
| `IMP-013` | WARNING | Adresse e-mail syntaxiquement valide mais domaine sans enregistrement MX. |
| `IMP-014` | ERROR | Âge inférieur à 18 ans sans représentant légal déclaré. |
| `IMP-015` | ERROR | Encodage de fichier non UTF-8. |
| `IMP-016` | ERROR | Modification de numéro de téléphone ou de coordonnées bancaires interdite en mode UPSERT : la ligne est routée vers la procédure unitaire de changement d'identifiant de connexion (CL-A-04) ou de coordonnées bancaires (UC-A-02 A3). |
| `IMP-017` | ERROR | Champ d'une classe de sensibilité supérieure à celle que le profil de l'importateur peut modifier à l'unité (RG-A-11, RG-A-36 ter). |
| `IMP-018` | WARNING | Adresse e-mail absente sans déclaration explicite d'absence d'e-mail : la fiche sera marquée `SINGLE_CHANNEL` (RG-A-01). |

**Réversibilité de l'import (RG-A-27)** — Un `import_run` `COMMITTED` est réversible pendant **72 heures** par `PDG` uniquement, et uniquement si aucune des entités touchées n'a été modifiée depuis par une autre opération. La réversion :
- pour les **créations** : passe les fiches à l'état `REVERTED_BY_IMPORT` (jamais de `DELETE`) et les exclut de tous les calculs ;
- pour les **mises à jour** : écrit une nouvelle entrée `party_history` restaurant les valeurs antérieures (pas de `UPDATE` destructif de l'historique) ;
- pour les **mouvements de reprise** : produit des **contre-passations** (M-05), jamais des suppressions ;
- est elle-même un `import_run` de type `REVERSAL`, scellé et journalisé.
Au-delà de 72 heures, ou si une entité a été touchée entre-temps, la réversion globale est refusée et seule la correction unitaire est possible.

```gherkin
Scénario: La simulation n'écrit rien en base
  Etant donné un fichier d'import de 1 000 lignes dont 12 en erreur
  Quand je lance la simulation
  Alors un import_run au statut SIMULATED est créé
  Et le nombre de fiches en base est strictement inchangé
  Et le rapport d'erreurs contient exactement 12 lignes en statut ERROR avec leur numéro de ligne source

Scénario: L'import réel est refusé si le fichier a changé depuis la simulation
  Etant donné une simulation validée pour un fichier d'empreinte SHA-256 "a1b2..."
  Quand je lance l'import réel avec un fichier d'empreinte "c3d4..."
  Alors l'import est refusé
  Et le message indique que la simulation ne correspond pas au fichier soumis

Scénario: Blocage au-delà de 30 % de lignes en erreur
  Etant donné un fichier de 1 000 lignes dont 350 en statut ERROR
  Quand je tente de lancer l'import réel
  Alors le système refuse et impose la correction du fichier source
  Et aucune écriture métier n'est effectuée

Scénario: Réversion d'un import dans les 72 heures
  Etant donné un import_run COMMITTED il y a 10 heures ayant créé 400 fiches
  Et qu'aucune de ces fiches n'a été modifiée depuis
  Quand le PDG demande la réversion
  Alors les 400 fiches passent au statut REVERTED_BY_IMPORT
  Et aucune ligne n'est supprimée physiquement de la table party
  Et un import_run de type REVERSAL est créé et scellé

Scénario: L'import réel exige un validateur distinct du soumetteur
  Etant donné une simulation validée pour un fichier d'empreinte SHA-256 "a1b2..." que j'ai déposé
  Quand je tente de déclencher moi-même l'import réel
  Alors le déclenchement est refusé
  Et l'événement est journalisé en SECURITY_EVENT
  Et l'import réel n'est possible qu'après visa du rapport de simulation et de l'empreinte "a1b2..." par un second utilisateur habilité et distinct

Scénario: Un import en mode UPSERT ne peut pas changer un numéro de téléphone
  Etant donné un fichier d'import en mode UPSERT portant, sur 3 000 lignes, un phone_e164 différent de celui enregistré
  Quand je lance la simulation
  Alors les 3 000 lignes sont en statut ERROR avec le code IMP-016
  Et aucune de ces lignes n'est appliquée par l'import réel
  Et chacune est routée vers la procédure unitaire de CL-A-04

Scénario: Blocage d'un import touchant massivement des champs structurants
  Etant donné un fichier d'import projetant 640 modifications de champs STRUCTURING
  Quand je tente de lancer l'import réel
  Alors l'import est bloqué au titre du plafond de champs sensibles
  Et le déblocage exige une validation nominative du PDG journalisée en INTERNAL_CONTROL_EXCEPTION
  Et le CAC en est notifié

Scénario: Un consentement e-mail sans preuve écrite est rejeté
  Etant donné une ligne d'import avec email_consent = TRUE et email_consent_evidence_ref vide
  Quand je lance la simulation
  Alors la ligne est en statut ERROR avec le code IMP-006
  Et le message cite l'article 518 de l'AUSCGIE

Scénario: Le catalogue de messages ne confond jamais l'article 516 et l'article 518
  Etant donné le catalogue complet des messages destinés à l'utilisateur
  Quand le contrôle de non-régression des visas d'articles s'exécute en intégration continue
  Alors aucun message relatif au mode de convocation, au délai de convocation ou à l'accord écrit préalable ne cite l'article 516
  Et l'article 516 n'est cité que pour désigner l'auteur de la convocation
```

---

#### UC-A-07 — Exporter les données actionnaires

- **Acteur** : `SEC_GEN`, `PDG`, `DIR_FIN`, `CAC` (demandeur) ; **approbateur distinct** obligatoire au-delà du seuil (RG-A-28). Sprint : **S1**.
- **Scénario nominal** :
  1. Choix du périmètre : sélection courante de la recherche, ou totalité, ou périmètre d'une AG (corps électoral à la record date).
  2. Choix du format : `CSV` (UTF-8 BOM, `;`), `XLSX`, `PDF` (document opposable, voir module F), `JSON-OCF` (Open Cap Format, interopérabilité).
  3. Choix du niveau de confidentialité : `PUBLIC_INTERNE` (identité + participation), `COMPLET` (avec coordonnées), `FISCAL` (avec IBAN et régime fiscal — réservé `DIR_FIN`, `CAC`).
  4. **Motivation obligatoire** : finalité, destinataire prévu, base légale, texte libre ≥ 20 caractères.
  5. **Maker/checker (RG-A-28)** : tout export de niveau `COMPLET` ou `FISCAL`, et tout export de **plus de 50 lignes** quel que soit le niveau, entre en file `PENDING_SECOND_APPROVAL`. L'approbateur est un utilisateur **distinct** du demandeur (RG-T-17) et habilité au niveau de confidentialité demandé. Sans approbation, **aucun fichier n'est produit**. **Régime dérogatoire nommé du `CAC` (RG-A-28 bis)** : le commissaire aux comptes n'est soumis à **aucun blocage a priori** — son accès est permanent et non restreignable (art. 718, RG-R-05) et `RG-T-02` le rend exclusif de tout autre profil, de sorte qu'avec un commissaire unique il n'existe aucun approbateur habilité. Sa demande est donc servie sans file d'approbation, **sous contreparties cumulatives obligatoires** : notification immédiate et non désactivable au `PDG`, filigrane et marquage individuel RG-A-29 bis, journalisation `EXPORT_*` complète avec empreinte du fichier, et revue périodique portée au rapport de conformité UC-R-06. En cas de **co-commissariat** (plusieurs `CAC` enregistrés), l'approbation par le second commissaire redevient la **voie nominale** et la dérogation ne s'applique plus.
  6. **Quota (RG-A-34)** : quota glissant par utilisateur (lignes/jour, exports/jour, exports de niveau `FISCAL`/mois) avec coupe-circuit automatique et alerte `PDG`.
  7. Le système génère l'export de manière asynchrone, y appose un filigrane nominatif (nom de l'utilisateur, horodatage, référence d'export) **et un marquage individuel** (RG-A-29 bis).
  8. **Remise** : le fichier est mis à disposition **dans l'espace authentifié du demandeur uniquement**. **Aucun lien signé porteur n'est émis.** Le téléchargement exige une session authentifiée, est unitaire, journalisé, révocable et expire à la fin de la session ou à H+24, la première échéance atteinte l'emportant.
- **Erreurs** : export `FISCAL` demandé par un profil non habilité → refus + `SECURITY_EVENT` ; approbateur identique au demandeur → refus + `SECURITY_EVENT` ; quota dépassé → refus, coupe-circuit, alerte.
- **RG** : RG-A-28 (double validation, filigrane, traçabilité), RG-A-28 bis (régime dérogatoire du `CAC`), RG-A-29 (aucun secret d'authentification ni fichier d'identité brut), RG-A-29 bis (marquage individuel), RG-A-34 (quota), RG-T-17 (double contrôle identitaire).
- **Audit** : `EXPORT_REQUESTED` (demandeur, motif, périmètre, niveau), `EXPORT_APPROVED` (approbateur), `EXPORT_GENERATED` (format, nombre de lignes, **empreinte SHA-256 du fichier produit**, graine du marquage individuel), `EXPORT_DOWNLOADED` (identité, IP, horodatage, octets servis). Cette trace est requise pour instruire un contentieux fondé sur l'art. 528 AUSCGIE et pour attribuer une fuite.

```gherkin
Scénario: Un export fiscal exige une seconde validation par un utilisateur distinct
  Etant donné que je suis authentifié avec le profil DIR_FIN
  Quand je demande un export de niveau FISCAL portant sur 10 000 actionnaires
  Alors la demande passe au statut PENDING_SECOND_APPROVAL
  Et aucun fichier n'est produit
  Et une tentative d'approbation par moi-même est refusée et journalisée en SECURITY_EVENT
  Et l'approbation par un second utilisateur habilité et distinct déclenche la génération

Scénario: Aucun lien porteur n'est émis pour un export
  Etant donné un export approuvé et généré
  Quand j'ouvre la notification de mise à disposition
  Alors elle ne contient aucune URL de téléchargement directement consommable
  Et le téléchargement n'est possible que depuis mon espace authentifié
  Et l'empreinte SHA-256 du fichier produit figure dans audit.events

Scénario: Le quota d'export déclenche un coupe-circuit
  Etant donné un utilisateur ayant déjà exporté 3 fois le périmètre complet dans la journée
  Quand il demande un quatrième export de masse
  Alors la demande est refusée
  Et l'événement est journalisé en SECURITY_EVENT
  Et une alerte est émise vers le PDG et le CAC
```

---

#### UC-A-08 — Fusionner deux fiches en doublon

- **Acteur** : `SEC_GEN` propose, `PDG` valide. Sprint : **S2**.
- **Scénario nominal** : sélection de la fiche `SURVIVOR` et de la fiche `MERGED` ; choix champ par champ de la valeur retenue ; le système bascule toutes les références (comptes-titres, documents, procurations, lignes de dividende, émargements) vers `SURVIVOR` par des **mouvements de transfert de compte à compte** signés, jamais par mise à jour de clés étrangères historiques ; `MERGED` passe à `MERGED_INTO(SURVIVOR)` et reste consultable.
- **Erreurs** : fusion refusée si les deux fiches ont voté à la même AG (double vote potentiel — voir CL-D-06), ou si l'une est en succession ouverte.
- **RG** : RG-A-30.
- **Audit** : `MERGE` avec les deux références, la table des choix de champs, et la liste des mouvements générés.

---

#### UC-A-09 — Enregistrer un décès et ouvrir une succession

- **Acteur** : `SEC_GEN`. Sprint : **S2**.
- **Préconditions** : acte de décès déposé.
- **Scénario nominal** :
  1. Passage de la fiche à `DECEASED` avec date du décès.
  2. Création d'une `party` de type `ESTATE_IN_PROBATE` (indivision successorale) rattachée au défunt.
  3. Les actions **ne bougent pas** tant que la dévolution n'est pas produite : la position reste sur le compte du défunt, désormais géré par l'indivision successorale.
  4. Désignation du **mandataire unique** de l'indivision successorale, **choisi parmi les indivisaires** sauf clause contraire des statuts (**art. 127 AUSCGIE**, RG-A-15). En cas de désaccord entre indivisaires, le mandataire est **désigné par la juridiction compétente** à la demande de l'indivisaire le plus diligent : le système enregistre la décision judiciaire (juridiction, référence, date, identité du mandataire désigné, pièce justificative) et la traite comme une désignation régulière. Tant qu'aucun mandataire n'est désigné, la position passe à l'état **`MANDATAIRE_NON_DESIGNE — voie judiciaire ouverte`** : alerte permanente sur la fiche et dans EC-D-07, blocage du **seul émargement** au titre de cette position, **jamais suppression du droit de vote**, qui demeure et redevient exerçable dès la désignation.
  5. Suspension automatique des notifications marketing ; maintien des convocations légales, adressées au mandataire de l'indivision et, à défaut de mandataire désigné, à **chacun des indivisaires connus** (art. 519 et RG-D-07 : les copropriétaires d'actions indivises sont convoqués dans les mêmes formes que les actionnaires).
  6. À réception de l'acte de dévolution : UC-B-10 produit les mouvements de transmission vers les héritiers, avec `preserves_seniority = TRUE` (art. 545 : la succession ne fait pas perdre le droit de vote double).
- **Cas limites** : décès entre la record date et la tenue de l'AG → voir CL-D-03.
- **RG** : RG-A-31, RG-A-15, RG-B-32, RG-B-33, RG-B-56, CL-D-03.
- **Notifications** : arrêt immédiat de tout envoi au numéro et à l'e-mail du défunt ; bascule sur les coordonnées du mandataire successoral.

---

#### UC-A-10 — Gérer les consentements et préférences de notification

- **Acteur** : `SEC_GEN`, `SHAREHOLDER`. Sprint : **S1**.
- **Scénario nominal** :
  1. Pour chaque **finalité** (`LEGAL_CONVOCATION`, `DIVIDEND`, `SECURITY_ALERT`, `HOLDING_CHANGE`, `INFORMATIONAL`) et chaque **canal** (`EMAIL`, `SMS`, `POSTAL_LRAR`, `POSTAL_RECEIPT`, `JAL`, `PUSH`), le système enregistre : statut (`GRANTED`, `REVOKED`, `NEVER_GIVEN`), date d'obtention, référence documentaire de la preuve, date de révocation.
  2. Le consentement `EMAIL` + `LEGAL_CONVOCATION` exige impérativement une **preuve écrite préalable** (**art. 518** AUSCGIE) : dépôt du document signé, ou signature électronique dans l'espace actionnaire avec horodatage et journalisation.
  3. La révocation est possible à tout moment ; l'**art. 518** prévoit qu'elle s'exerce par LRAR — le système accepte aussi la révocation depuis l'espace personnel et l'archive comme équivalent, **HYPOTHÈSE À VALIDER** (H-09) par conseil béninois.
- **RG** : RG-A-32, RG-N-01, RG-N-02.
- **Audit** : `CONSENT_GRANTED` / `CONSENT_REVOKED` avec preuve.

```gherkin
Scénario: Sans accord écrit, la convocation par e-mail est impossible
  Etant donné un actionnaire dont le consentement EMAIL/LEGAL_CONVOCATION est NEVER_GIVEN
  Quand le secrétariat général prépare la convocation de l'AGO du 20/06/2027
  Alors le canal légal proposé pour cet actionnaire est LRAR ou LETTRE_RECEPISSE
  Et le canal EMAIL est présenté comme accessoire, sans valeur légale
  Et le workflow de convocation refuse de passer à l'état CONVOQUEE tant qu'aucun mode légal n'est affecté à cet actionnaire

Scénario: La révocation du consentement bascule automatiquement en postal
  Etant donné un actionnaire dont le consentement EMAIL/LEGAL_CONVOCATION est GRANTED depuis le 01/02/2026
  Quand il révoque son consentement le 10/03/2027
  Alors toute convocation postérieure au 10/03/2027 utilise le mode légal LRAR
  Et la preuve de l'accord antérieur reste archivée et consultable

Scénario: Le désabonnement un clic ne supprime pas les convocations légales
  Etant donné un actionnaire qui clique sur le lien de désabonnement d'un e-mail informatif
  Quand la prochaine convocation d'AG est préparée
  Alors il reste destinataire de la convocation par son mode légal
  Et seules les notifications de finalité INFORMATIONAL sont désactivées
```

---

#### UC-A-11 — Activer et gérer l'espace personnel actionnaire

- **Acteur** : `SEC_GEN` (émission de l'invitation), `SHAREHOLDER` (activation). Sprint : **S1**. **Cas d'usage critique de sécurité.**
- **Principe** : l'activation **ne peut jamais reposer sur la seule possession du téléphone**. Le lien d'activation et l'OTP SMS transitent par un canal unique ; un membre du foyer, le porteur d'une carte SIM volée ou le titulaire actuel d'un numéro recyclé prendrait sinon le contrôle complet du compte (position, pièces d'identité, coordonnées bancaires, émission de procuration UC-D-06, vote par correspondance UC-D-07) **sans aucune anomalie détectable**.
- **Scénario nominal (RG-T-22)** :
  1. `SEC_GEN` émet l'invitation. Le système **refuse l'émission** si le `phone_e164` cible est déjà porté par une **autre** `party`, quelle qu'elle soit, avec ou sans compte utilisateur (RG-A-05 devient bloquante à ce stade).
  2. Envoi d'un **lien d'activation à usage unique** (validité 7 jours) et d'un **code OTP par SMS** — première preuve, canal « possession du téléphone ».
  3. **Seconde preuve, sur un canal distinct, obligatoire** — au choix de la société et tracée :
     - un **secret d'activation** à usage unique porté sur un courrier remis par voie postale avec accusé (LRAR ou lettre au porteur contre récépissé), ou remis en main propre contre décharge signée ; ou
     - une **vérification en présentiel** de la pièce d'identité par `SEC_GEN`, avec rapprochement de la pièce archivée (UC-A-04), décharge signée et journalisation nominative ; ou
     - un **lien de confirmation adressé à l'adresse e-mail de secours** préalablement consentie **et vérifiée**, lorsqu'elle existe.
  4. L'actionnaire définit son mot de passe (politique RG-T-06) ; le téléphone devient son identifiant de connexion (CDC §5) — jamais sa clé d'identité, qui reste `party_reference`.
  5. Enrôlement du **dispositif de confiance** (UC-T-07) et du second facteur. Pour le profil `SHAREHOLDER`, l'OTP SMS est admis comme second facteur (RG-T-07 (b)), TOTP ou WebAuthn étant proposés et recommandés ; **toute action patrimoniale exige un step-up lié à la transaction** au sens de RG-T-07 (c). Pour les cinq profils non-actionnaires, l'enrôlement d'un facteur **cryptographique** (WebAuthn, à défaut TOTP RFC 6238) est un **préalable bloquant** à l'ouverture de session : l'OTP SMS ne leur est jamais suffisant.
  6. **E-mail de secours** : lorsque la personne dispose d'une adresse e-mail, son enregistrement **et sa vérification** sont **obligatoires** à l'activation (RG-A-01). À défaut, le compte est marqué `SINGLE_CHANNEL` : la récupération de mot de passe passe alors obligatoirement par le re-KYC agent sous maker/checker de UC-T-03, jamais par OTP seul.
- **Erreurs** : lien expiré → réémission avec nouveau throttling ; seconde preuve absente → activation refusée, compte laissé à `INVITED` ; téléphone déjà porté par une autre `party` → **blocage**, procédure d'assistance manuelle sous maker/checker (CL-A-04).
- **Anti-recyclage de numéro (RG-T-22)** : re-preuve de possession du numéro tous les **90 jours** ; **gel** du compte après **180 jours** sans preuve de vie SMS, levable par re-preuve d'identité ; conservation de l'historique `party_phone_history` (numéro, période, preuve, motif de changement) ; campagne de vie **trimestrielle** ; liaison au dispositif de confiance. Tout changement de numéro déclenche la procédure de CL-A-04 et l'alerte non désactivable UC-N-04.
- **RG** : RG-A-05, RG-T-05, RG-T-06, RG-T-07, RG-T-18, RG-T-22, RG-N-08 (anti-SMS pumping).

```gherkin
Scénario: L'activation exige une seconde preuve sur un canal distinct
  Etant donné une invitation émise pour l'actionnaire "EKB-SH-000001"
  Quand la personne ouvre le lien d'activation et saisit correctement l'OTP reçu par SMS
  Alors le compte n'est pas activé
  Et le système exige le secret d'activation acheminé par courrier avec accusé, ou une vérification présentielle de la pièce d'identité par le secrétariat général

Scénario: Deux actionnaires d'un même foyer ne peuvent pas activer un compte sur le même numéro
  Etant donné deux party distinctes partageant le numéro "+2290197123456" au titre du foyer
  Et qu'une première party a activé son espace personnel sur ce numéro
  Quand le secrétariat général tente d'émettre une invitation pour la seconde party sur le même numéro
  Alors l'émission est refusée
  Et le message impose la collecte d'un numéro propre à la seconde party
```

---

#### UC-A-12 — Désactiver, archiver ou radier une fiche

- **Acteur** : `PDG`. Sprint : **S2**.
- **Règle centrale** : une fiche **ne peut jamais être supprimée**. États : `ACTIVE` → `SUSPENDED` (accès bloqué, données conservées) → `ARCHIVED` (plus aucune position depuis ≥ 1 exercice, sortie des listes actives) → `ANONYMISED`.
- **Périmètre exact de l'état `ANONYMISED`** — l'anonymisation n'est possible qu'après expiration du délai de rétention applicable **et** absence de contentieux ouvert, et elle porte **exclusivement** sur les données de la fiche `party` et de ses dépendances **non reprises au registre** : coordonnées, données professionnelles, données bancaires et fiscales, pièces d'identité, adresses IP de consultation, valeurs `before`/`after` nominatives de `party_history`, bundles `notification_proof` (RG-A-13, RG-N-18).
- **Exclusion expresse et sans terme** : les **écritures du registre des titres nominatifs** et la **table de correspondance** des numéros d'ordre de substitution (CL-F-04) sont **hors du périmètre de l'anonymisation, quelle que soit la date**. L'art. 746-1 al. 3 n'autorise le remplacement du nom de l'ancien titulaire par un numéro d'ordre que **« permettant de retrouver ce nom dans les registres »** : la **réversibilité est une condition de la faculté**, non une modalité optionnelle. Le registre n'est assorti d'aucun terme : il fonde la preuve de la propriété des titres (art. 744-1) et est contrôlé annuellement par le commissaire aux comptes (art. 746-2). Une anonymisation irréversible détruirait sa valeur probante. Ce qui figure au registre est donc **pseudonymisé, jamais anonymisé** ; la table de correspondance est conservée **sans terme**, à diffusion restreinte (`PDG`, `CAC`, sur motif journalisé).
- **Traçabilité** : l'anonymisation est elle-même une **écriture journalisée et chaînée** (`PARTY_ANONYMISED`), portant le périmètre exact des champs traités et le jeton irréversible de substitution.
- **RG** : RG-A-12, RG-A-13, RG-A-33, RG-A-35.

### 1.4 Règles de gestion du module A

| ID | Règle (testable) |
|---|---|
| RG-A-01 | Une `party` de type `NATURAL_PERSON` DOIT porter : nom, prénoms, date de naissance, nationalité, adresse complète (ligne 1, ville, pays), téléphone E.164. Toute absence bloque l'enregistrement. **E-mail de secours** : l'adresse e-mail est **obligatoire dès que la personne en dispose** et sa vérification est bloquante à l'activation de l'espace personnel (UC-A-11 §6) ; l'absence d'e-mail n'est admise que sur déclaration explicite, laquelle marque le compte `SINGLE_CHANNEL` et le prive du parcours de récupération à deux canaux de UC-T-03. Sans e-mail de secours, tout le dispositif anti-recyclage de numéro repose sur un canal unique — celui-là même que l'attaquant contrôle. La colonne 16 du gabarit d'import est en conséquence **obligatoire sauf déclaration d'absence d'e-mail** (code `IMP-018`, sévérité `WARNING`). |
| RG-A-02 | Une `party` de type `LEGAL_ENTITY` DOIT porter : dénomination, forme juridique, numéro d'immatriculation, siège, identité et pièce du représentant légal. |
| RG-A-03 | Le domicile est **obligatoire** pour toute personne susceptible de figurer au registre des titres nominatifs (art. 746-1 2° AUSCGIE). |
| RG-A-04 | `phone_e164` respecte `^\+[1-9]\d{7,14}$`. Pour l'indicatif `+229`, le motif est `^\+22901\d{8}$` (plan de numérotation à 10 chiffres obligatoire depuis le **30/11/2024**). Le motif est un garde-fou de forme : la **validité** se vérifie exclusivement par `libphonenumber-js` avec des métadonnées **postérieures à novembre 2024**, jamais par comptage de caractères. Aucune règle d'import ne borne la validité des numéros à 8 chiffres sur une autre date, et aucune conversion 8 → 10 chiffres n'est jamais appliquée automatiquement (UC-A-01 E1, `IMP-003`). |
| RG-A-05 | `phone_e164` est unique parmi les `party` disposant d'un compte utilisateur actif. Deux `party` **sans compte** peuvent partager un numéro (foyer), avec avertissement — mais cette tolérance **cesse à l'activation** : l'émission d'une invitation et l'activation d'un espace personnel sont **bloquées** si le numéro est déjà porté par une autre `party`, avec ou sans compte (RG-T-22). Sans ce blocage, le membre du foyer qui reçoit le SMS active le compte de l'**autre** actionnaire. |
| RG-A-06 | La détention d'au moins une **pièce d'identité non expirée** est une condition **bloquante à l'ouverture d'un compte-titres** au nom d'une `party` (première entrée en position). Sur un **mouvement ultérieur**, une pièce expirée produit une **alerte de conformité LBC/FT** (`KYC_STALE`) et un délai de régularisation de 90 jours, **jamais un blocage de l'inscription au registre**. Aucune disposition de l'AUSCGIE ne subordonne l'inscription à une condition de ce type : les limitations à la transmission des actions sont énumérées **limitativement** aux art. 764 à 771-3, et l'art. 744-1 fait de l'inscription en compte l'acte qui **opère** le transfert de propriété. Bloquer l'inscription pour une pièce périmée priverait le cessionnaire de sa propriété pour un motif administratif et engagerait la responsabilité de la société. Le blocage exceptionnel d'un mouvement pour motif LBC/FT n'est possible que sur **décision motivée, nominative et tracée du `PDG`**, elle-même notifiée aux parties. |
| RG-A-07 | L'âge minimum est de 18 ans, sauf déclaration d'un représentant légal (tuteur/administrateur légal) avec pièce justificative. |
| RG-A-08 | `party_reference` suit le motif `EKB-SH-NNNNNN`, séquentiel, immuable, jamais réattribué. |
| RG-A-09 | Les champs texte d'identité sont normalisés pour la recherche (suppression des diacritiques, majuscules, compression des espaces) mais **stockés en forme d'origine** ; l'impression des documents opposables utilise la forme d'origine. |
| RG-A-10 | Score de doublon = 0,45 × similitude(nom+prénoms, Jaro-Winkler) + 0,25 × égalité(date de naissance) + 0,20 × similitude(adresse, trigrammes) + 0,10 × égalité(téléphone). Seuil d'alerte : 0,85. Seuil de blocage : aucun (l'humain tranche, avec motif). |
| RG-A-11 | Classification des champs : `FREE` = téléphone secondaire, e-mail secondaire, profession, employeur, notes. `CONTROLLED` = adresse, e-mail principal, téléphone principal, IFU. `STRUCTURING` = nom/dénomination, date de naissance, nationalité, forme juridique, numéro d'immatriculation, IBAN, statut de la fiche. |
| RG-A-12 | `party_history` est append-only : aucune entrée n'est **supprimée**, aucune n'est **réécrite**, et **aucune empreinte de chaînage n'est jamais recalculée**. Un chemin légitime de recalcul de chaîne détruirait toute la valeur probante du système : quiconque détiendrait la clé HMAC de M-07 pourrait reconstruire, après altération, une chaîne parfaitement cohérente que la vérification quotidienne de RG-B-43 validerait au vert. L'anonymisation de RG-A-35 procède donc **sans toucher la ligne d'origine** : (a) la charge nominative de l'entrée est stockée dès l'origine **hors chaîne**, dans la table latérale purgeable `party_history_payloads (history_id, before_json, after_json)`, la ligne chaînée ne portant que l'**empreinte** de cette charge ; (b) l'anonymisation purge la table latérale et écrit un **événement compensatoire chaîné en fin de flux** (`PARTY_HISTORY_ANONYMISED`, périmètre, jeton de substitution) ; (c) la ligne d'origine, sa position et son empreinte demeurent **inchangées**, de sorte que la chaîne reste vérifiable contre l'ancrage externe antérieur (RG-T-12, RG-T-19). |
| RG-A-13 | **Rétention par catégorie de donnée**, jamais par règle unique — appliquer mécaniquement une durée courte détruirait des données dont l'OHADA impose la conservation, et une règle « jamais purgé » rend l'engagement d'anonymisation intenable : (a) **mentions du registre des titres nominatifs et table de correspondance** : conservation **sans terme**, hors périmètre d'anonymisation (UC-A-12) ; (b) **PV, feuilles de présence et annexes** : 10 ans (RG-D-36) ; (c) **preuves de notification** (`notification_proof`) : 10 ans (RG-N-18), puis anonymisation du snapshot d'identité et de coordonnées ; (d) **valeurs `before`/`after` de champs sensibles** de `party_history` (IBAN, numéro de pièce, IFU) : 10 ans après la dernière opération sur la fiche ; (e) **adresses IP de consultation et empreintes de session** : 12 mois. Cette durée n'est **exécutable** que parce qu'aucune de ces données ne réside dans une charge chaînée : `audit.events` et `audit.login_events` ne portent qu'un `client_context_id` référençant la table latérale **non chaînée** `audit_client_contexts`, purgée à 12 mois **sans toucher ni la ligne d'audit ni la chaîne** (M-05, RG-T-10). Promettre à la fois « rien n'est jamais modifié » et « les IP sont purgées à 12 mois » sur la **même** table est une contradiction dont la résolution, en production, est toujours l'abandon silencieux de la règle de rétention ; (f) **données de la fiche non reprises au registre** : 10 ans après la dernière opération. Toute durée est prorogée à la durée du contentieux si une action est ouverte. L'anonymisation avant le terme applicable est interdite. **HYPOTHÈSE À VALIDER** (**H-21**) : durées (d), (e), (f) à confirmer au regard de la loi 2017-20 et de la doctrine APDP. |
| RG-A-14 | Un `SHAREHOLDER` n'accède à une fiche `party` **complète** qu'au titre d'une **qualité patrimoniale** : titulaire, co-indivisaire, usufruitier, nu-propriétaire, représentant légal d'un mineur ou d'un majeur protégé, mandataire successoral. **La qualité de mandataire d'assemblée (art. 538) n'ouvre AUCUN accès à la fiche du mandant.** Le mandataire d'assemblée n'accède qu'aux éléments strictement nécessaires à l'exercice du mandat — `party_reference`, nom d'usage, nombre d'actions et nombre de voix **pour la seule assemblée visée** —, pour la seule durée de la portée temporelle du mandat (RG-D-17), et chaque accès est journalisé. Un mandat de vote ne confère aucun droit sur les données personnelles du mandant : sans cette distinction, un tiers non actionnaire collectant 47 procurations (RG-D-16, scénario associé) obtiendrait par RLS un accès en lecture à 47 fiches complètes. La politique RLS DOIT distinguer explicitement la qualité `MANDATAIRE_AG` des qualités patrimoniales ; le cloisonnement est appliqué par RLS Postgres, pas seulement par l'interface. |
| RG-A-15 | **Indivision — art. 127 AUSCGIE.** À défaut de clause contraire des statuts, les copropriétaires d'une action indivise sont représentés par un **mandataire unique choisi parmi les indivisaires** ; le système refuse la désignation d'un mandataire extérieur à l'indivision tant qu'aucune clause statutaire contraire n'est référencée. **En cas de désaccord, le mandataire est désigné par la juridiction compétente à la demande de l'indivisaire le plus diligent** : la décision judiciaire est enregistrée (juridiction, référence, date, pièce) et vaut désignation régulière. Il n'existe donc **jamais** d'état « vote inexerçable » : l'état est `MANDATAIRE_NON_DESIGNE — voie judiciaire ouverte`, avec alerte permanente et blocage du **seul émargement** au titre de cette position ; le droit de vote n'est **jamais supprimé**. Priver l'indivision de son droit de vote exposerait à la nullité de la délibération (art. 129-1) et à la sanction pénale de l'art. 891-3 (empêcher un actionnaire de participer à une assemblée). Effet sur le quorum tant qu'aucun mandataire n'est désigné : les actions concernées sortent du **numérateur** (personne ne peut émarger pour elles) et **restent au dénominateur** — voir RG-B-52, CL-D-03 et CL-D-13. |
| RG-A-16 | Toute `party` de type `LEGAL_ENTITY` détentrice doit déclarer ses bénéficiaires effectifs (personnes physiques détenant directement ou indirectement > 25 % ou exerçant le contrôle). **HYPOTHÈSE À VALIDER** : périmètre exact de l'obligation béninoise LBC/FT, hors AUSCGIE. |
| RG-A-17 | Toute modification de `STRUCTURING` exige une pièce justificative référencée et son empreinte SHA-256. |
| RG-A-18 | Les documents d'identité sont chiffrés au repos. **L'accès se fait exclusivement par un endpoint backend authentifié** — `GET /v1/parties/{id}/documents/{docId}/content` — qui, **à chaque requête** : vérifie la session, le profil et le motif ; refuse `ADMIN_SYS` en toutes circonstances ; streame le contenu déchiffré (`Cache-Control: no-store`) sans jamais exposer d'URL de stockage ; journalise l'**accès effectif** (identité, profil, motif, horodatage, IP, user-agent, octets servis, empreinte du document). L'accès est **révocable immédiatement**. **`createSignedUrl` et `getPublicUrl` sont formellement interdits sur le bucket des pièces d'identité**, et un test automatisé échoue si l'un d'eux apparaît sur ce bucket. Motif : une URL signée est un jeton **porteur**, non lié à la session — transmissible, rejouable jusqu'à expiration, non révocable, et invérifiable a posteriori quant à l'identité du consommateur réel. Elle rend structurellement impossibles l'exigence de journalisation « avec le motif » de la présente règle et le critère d'acceptation de refus opposé à `ADMIN_SYS` (UC-A-01), puisqu'une URL signée valide répond `200` à un appelant non authentifié. La même règle s'applique à **tout document nominatif** produit par le module F. |
| RG-A-19 | Un document n'est jamais remplacé sur place : le nouveau dépôt crée une version, l'ancienne passe à `SUPERSEDED`. |
| RG-A-20 | Un import réel est impossible sans simulation validée du **même** fichier (même SHA-256) datant de moins de 24 heures. |
| RG-A-21 | La simulation n'effectue aucune écriture dans les tables métier ; elle n'écrit que dans `import_run` et `import_line_results`. |
| RG-A-22 | Le rapport d'erreurs est produit ligne à ligne, avec numéro de ligne source, statut, codes et messages en français ; une ligne peut cumuler plusieurs codes. |
| RG-A-23 | Le taux de lignes en `ERROR` supérieur à 30 % bloque l'import réel. |
| RG-A-24 | L'import est idempotent : la clé `(import_run_id, source_line_number)` interdit le double traitement d'une ligne en cas de reprise. |
| RG-A-25 | Le mode `ABORT_ALL` annule le lot entier en cas d'erreur ; le mode `SKIP_ERRORS` commite les lignes valides et laisse les autres en `ERROR`, sans état intermédiaire silencieux. |
| RG-A-26 | Les colonnes de position (30 à 34) ne sont acceptées qu'en mode `GENESIS`, une seule fois par société, et produisent des mouvements soumis à signature UC-B-09. |
| RG-A-27 | Réversibilité : 72 heures, par `PDG`, sans modification concurrente, par contre-passation et changement d'état, jamais par suppression. |
| RG-A-28 | **Tout export de masse est soumis à maker/checker.** Sont concernés : tout export de niveau `COMPLET` ou `FISCAL`, et tout export de **plus de 50 lignes** quel que soit le niveau. Le demandeur motive ; un **second utilisateur habilité et distinct** approuve. Contrainte portée **en base** : `CHECK (submitted_by IS NOT NULL)`, `CHECK (validated_by IS NULL OR (submitted_by IS NOT NULL AND validated_by <> submitted_by))`, `CHECK (status <> 'generated' OR validated_by IS NOT NULL)` (RG-T-17). Tout export est en outre filigrané (utilisateur, horodatage, référence d'export) et journalisé avec l'**empreinte SHA-256 du fichier produit**, l'enregistrement du hash étant **bloquant** : sans lui, le fichier n'est pas mis à disposition. Le filigrane seul n'est **pas** une protection : il ne survit pas à une conversion CSV/XLSX ni à une recopie. |
| RG-A-29 | Aucun export ne contient de secret d'authentification, de mot de passe ni de fichier d'identité brut ; l'export des pièces d'identité est un flux distinct, soumis à motif, réservé à `PDG`, `DIR_FIN` et `CAC`, et servi par le proxy de RG-A-18. |
| RG-A-29 bis | **Marquage individuel anti-fuite.** Chaque export porte un marquage propre au couple (demandeur, référence d'export) permettant d'attribuer une fuite à partir d'une copie même reformatée : lignes-témoins (`canary rows`) neutres et non exploitables métier, insérées à des positions déterministes dérivées d'une graine secrète, **et** permutation déterministe des critères de tri secondaires. La graine et la table des témoins sont conservées en journal, hors du fichier. Une extraction remise à un tiers est donc traçable indépendamment du filigrane visuel. |
| RG-A-30 | Une fusion est interdite si les deux fiches ont émargé à une même assemblée, ou si l'une est en succession ouverte, ou si l'une porte un nantissement actif non transféré. |
| RG-A-31 | À l'enregistrement d'un décès, les positions restent en place ; seuls l'exercice des droits et le canal de notification basculent vers le mandataire successoral. |
| RG-A-32 | Le consentement `EMAIL` (et `FAX`) pour la finalité `LEGAL_CONVOCATION` n'est valide qu'avec une **preuve écrite préalable** au sens de l'**art. 518 AUSCGIE**, référencée et archivée. Sans preuve, le statut est forcé à `NEVER_GIVEN`. |
| RG-A-33 | Aucune `party` n'est jamais supprimée physiquement. |
| RG-A-34 | **Quota de lecture et d'export.** Plafond de lignes servies par utilisateur et par fenêtre glissante sur les endpoints de liste, de recherche et d'export ; profondeur de pagination maximale ; détection d'énumération séquentielle (progression monotone de l'offset, cadence anormale). Le dépassement est refusé, journalisé en `SECURITY_EVENT`, alerté à `PDG` et `CAC`, et déclenche un coupe-circuit sur le compte. Sans ce plafond, l'itération sur la pagination reconstitue l'intégralité du référentiel en contournant intégralement UC-A-07 (filigrane, niveau de confidentialité, maker/checker, journalisation `EXPORT`). |
| RG-A-35 | **Anonymisation exhaustive et bornée.** Au terme de la rétention applicable (RG-A-13) et en l'absence de contentieux, l'anonymisation porte sur **toutes** les occurrences de la donnée nominative concernée : fiche `party`, charges latérales `party_history_payloads`, contextes `audit_client_contexts`, bundles `notification_proof`, journaux applicatifs. Elle procède **exclusivement par purge de tables latérales non chaînées et par événement compensatoire chaîné** (RG-A-12) : **aucune ligne chaînée n'est réécrite, aucune empreinte n'est recalculée**. Elle **exclut expressément et sans terme** les écritures du registre des titres nominatifs et leur table de correspondance (UC-A-12, CL-F-04). L'opération est elle-même une écriture journalisée et chaînée. Une fiche déclarée `ANONYMISED` alors qu'une donnée nominative subsiste dans une charge latérale, un contexte client ou un bundle de preuve est un **manquement**, contrôlé par un test automatisé de balayage qui vérifie en outre qu'**aucune adresse IP ne subsiste dans une charge chaînée au-delà de son terme**. |
| RG-A-36 | **Restitution de l'historique au `SHAREHOLDER`.** La vue servie à l'actionnaire sur sa propre fiche affiche l'acteur au niveau de l'**organe** (« Secrétariat Général », « Direction Financière », « Président-Directeur Général »), **jamais** son identité nominative, et **n'expose ni adresse IP ni empreinte de session**. L'identité nominative et le contexte client restent visibles pour `PDG`, `CAC` et l'audit interne. Contrôle testable : la réponse de `GET /v1/parties/{self}/history` avec une session `SHAREHOLDER` ne contient aucun champ `actor_user_id`, `actor_name`, `ip` ni `session_fingerprint`. |
| RG-A-36 bis | **L'import de masse est une opération maker/checker.** Le déclenchement de l'import réel (UC-A-06 §7) exige un **validateur habilité, distinct du soumetteur et du déposant du fichier**, et qui n'est bénéficiaire d'aucune ligne du fichier. Le validateur vise le rapport de simulation **et** l'empreinte SHA-256 du fichier. Contraintes portées en base, identiques à RG-A-28 : `CHECK (submitted_by IS NOT NULL)`, `CHECK (validated_by IS NULL OR (submitted_by IS NOT NULL AND validated_by <> submitted_by))`, `CHECK (status <> 'committed' OR validated_by IS NOT NULL)` (RG-T-17). |
| RG-A-36 ter | **Plafond de classe et de volume à l'import.** Un import ne peut **jamais** appliquer un changement d'une **classe supérieure** (RG-A-11) à celle que le profil de l'importateur peut appliquer à l'unité : toute ligne en infraction est rejetée en `IMP-017`. Les colonnes 15 (`phone_e164`) et 24 (`bank_account`) ne sont acceptées qu'en mode `GENESIS` ; en `UPSERT`, elles produisent `IMP-016` et un routage vers le flux unitaire (CL-A-04, UC-A-02 A3) **sans aucune écriture directe**. Un même `import_run` touchant plus de **200 lignes** ou plus de **2 %** du référentiel sur des champs `CONTROLLED`/`STRUCTURING` est bloqué (UC-A-06 E5), débloquable par la seule validation nominative du `PDG`, journalisée `INTERNAL_CONTROL_EXCEPTION` et notifiée au `CAC`, avec alerte dès la moitié du plafond. |

### 1.5 Écrans du module A

| ID | Écran | Rôle | Données affichées | Actions | États | Règles d'affichage par profil |
|---|---|---|---|---|---|---|
| EC-A-01 | Création de fiche | Saisie guidée en 5 sections (identité, coordonnées, professionnel, bancaire/fiscal, documents & consentements) | Formulaire, indicateur de complétude, panneau de doublons temps réel | Enregistrer brouillon, Valider, Annuler | vide / saisie / validation en cours / doublon détecté / erreur / succès | `DIR_FIN` : section bancaire seule éditable. `ADMIN_SYS` : accès refusé. |
| EC-A-02 | Fiche actionnaire (détail) | Vue 360° | Identité, statut, participation calculée (lecture depuis module B), comptes-titres, lots, grèvements, documents, consentements, historique, AG participées, dividendes perçus | Modifier, Ajouter document, Éditer attestation, Ouvrir succession, Suspendre | chargement / complet / partiel (module B indisponible) / erreur | `SHAREHOLDER` : sa fiche uniquement, sans bloc « notes internes » ni score de risque. `CAC` : tout, lecture seule, bouton « Export horodaté ». |
| EC-A-03 | Liste et recherche | Exploration | Tableau paginé : référence, nom, catégorie(s), actions, % capital, % voix, statut, dernière AG | Filtrer, Trier, Exporter, Sélection multiple | vide (aucun actionnaire) / résultats / aucun résultat pour le filtre / chargement / **hors ligne (référentiel indisponible, aucune donnée nominative en cache)** / quota atteint | `SHAREHOLDER` : **cet écran de gestion lui est toujours inaccessible**. Son droit de communication s'exerce par la ressource « liste des actionnaires » de EC-F-04, servie sous **deux régimes distincts** (RG-E-05) : régime **art. 525** (liste arrêtée de l'assemblée en cours, pendant la fenêtre) et régime **art. 526** (information permanente, listes arrêtées des trois derniers exercices clos, **jamais** la position courante). |
| EC-A-04 | Coffre documentaire | Gestion des pièces | Type, numéro, autorité, dates, empreinte SHA-256, version, statut, **journal des accès effectifs** | Déposer, Remplacer, Télécharger (motif obligatoire, via le proxy RG-A-18), Marquer expiré | vide / liste / téléversement / antivirus en cours / rejeté | `ADMIN_SYS` : métadonnées seules, action de téléchargement absente et endpoint refusé (403 journalisé). Aucune URL signée n'est jamais exposée à l'écran. |
| EC-A-05 | Historique des modifications | Traçabilité | Timeline : date, acteur, profil, champ, avant, après, motif, pièce, IP | Filtrer, Exporter PDF scellé | vide / liste / chargement | Masquage des 4 derniers caractères des champs sensibles hors `PDG`/`DIR_FIN`/`CAC`. **`SHAREHOLDER` (RG-A-36) : colonne « acteur » réduite à l'organe, sans identité nominative ; colonnes « IP » et « empreinte de session » absentes de la vue et de l'export.** |
| EC-A-06 | Assistant d'import | Import en 4 étapes | Étape 1 dépôt ; étape 2 mapping et clé de rapprochement ; étape 3 rapport de simulation (compteurs + diff + erreurs) ; étape 4 exécution et suivi | Télécharger gabarit, Simuler, Télécharger rapport, Confirmer import, Annuler, Reverser | vide / analyse / simulé / prêt / en cours (barre + lignes/s) / terminé / échec partiel / bloqué (>30 % erreurs) | Réservé aux porteurs de l'habilitation `BULK_IMPORT`. Bouton « Reverser » visible `PDG` seul, et seulement < 72 h. |
| EC-A-07 | Export | Extraction | Périmètre, format, niveau de confidentialité, estimation du nombre de lignes | Générer, Télécharger, Historique des exports | vide / génération / prêt / expiré / refusé | Niveau `FISCAL` masqué hors `DIR_FIN`/`CAC`. |
| EC-A-08 | Consentements | Conformité | Matrice finalités × canaux, statut, date, preuve | Accorder, Révoquer, Joindre preuve | vide / matrice / preuve manquante (alerte rouge) | `SHAREHOLDER` : sa matrice, avec explication du caractère non désabonnable des convocations légales. |
| EC-A-09 | Mon profil (espace actionnaire) | Autonomie | Identité, coordonnées, consentements, documents, demandes en cours | Demander une rectification, Mettre à jour coordonnées, Télécharger attestation | chargement / à jour / demande en attente / rejetée | `SHAREHOLDER` uniquement. |

### 1.6 Cas limites et pièges — module A

| ID | Situation | Comportement attendu |
|---|---|---|
| CL-A-01 | Deux actionnaires homonymes, même date de naissance, adresses différentes | Alerte de doublon, création autorisée avec motif ; les documents opposables ajoutent la mention du domicile pour lever l'ambiguïté (art. 746-1 2°). |
| CL-A-02 | Actionnaire sans téléphone ni e-mail (diaspora, personne âgée) | Fiche créable avec adresse postale seule ; le système marque `NOTIFICATION_CHANNEL_MISSING` et force le mode légal `LRAR` + insertion JAL ; l'espace personnel est indisponible (l'authentification requiert un téléphone). |
| CL-A-03 | Actionnaire mineur héritier | Fiche créée avec `legal_representative_party_id` obligatoire ; les droits sont exercés par le représentant ; l'espace personnel est ouvert au nom du représentant. |
| CL-A-04 | Changement de numéro de téléphone = changement d'identifiant de connexion | **Opération maker/checker** (RG-T-17) lorsqu'elle est opérée depuis le back-office : soumetteur ≠ validateur, **aucun des deux n'étant le compte cible**. Procédure en deux temps : OTP sur l'ancien numéro **et** sur le nouveau ; à défaut d'accès à l'ancien, procédure d'assistance avec vérification de la pièce d'identité et validation `PDG`. Alerte de sécurité non désactivable sur les deux numéros et sur l'e-mail de secours. **Révocation immédiate de toutes les sessions et de tous les appareils de confiance** (RG-T-18), délai de refroidissement de 24 h avant toute action patrimoniale, conservation de l'entrée dans `party_phone_history`. |
| CL-A-05 | Import contenant un actionnaire déjà décédé | La ligne est acceptée mais la fiche est créée à `DECEASED` si `death_date` est fourni ; sinon `WARNING` demandant confirmation. |
| CL-A-06 | Fiche sans position, jamais actionnaire (prospect, mandataire externe) | Autorisée, mais exclue de tous les états légaux (liste des actionnaires, registre, corps électoral) : le filtre est `position > 0` à la date d'arrêté, jamais l'existence de la fiche. |
| CL-A-07 | Actionnaire figurant à la fois comme usufruitier d'un lot et plein propriétaire d'un autre | Une seule `party`, plusieurs comptes-titres avec `right_nature` distincts ; les droits sont agrégés par nature au moment du calcul, jamais par fusion de comptes. |
| CL-A-08 | Actionnaire ajouté après la date d'arrêté du registre pour une AG | La fiche existe, mais le corps électoral est figé (voir RG-D-05 et CL-D-04) : il ne vote pas, sauf si les statuts retiennent la record date du jour de l'assemblée et que son inscription est antérieure à l'ouverture. |

---

## 2. Module B — Gestion des actions et des mouvements

### 2.1 Objectif et périmètre

Tenir le **registre des titres nominatifs** de Ekanbonou SA au sens des articles 744-1, 746-1 et 746-2 de l'AUSCGIE, et en dériver toutes les positions, participations et droits à toute date de valeur et à toute date de connaissance.

Périmètre : paramétrage du capital et des catégories d'actions ; émission initiale et augmentations ; souscription, libération et défaut de libération ; cession, agrément, préemption ; transmission par succession et donation ; nantissement, séquestre, mainlevée ; conversion de catégorie ; division et regroupement du nominal ; réduction de capital et annulation ; rachat d'actions propres ; démembrement et indivision ; contre-passation ; restitution et export certifié du registre.

Le module B est la **source unique de vérité** des quantités. Aucune quantité n'est stockée ailleurs sous forme mutable.

### 2.2 Acteurs

| Profil | Droits |
|---|---|
| `SEC_GEN` | Préparation et saisie de tous les mouvements ; aucun mouvement n'est inscrit sans signature (M-08). |
| `PDG` | Signature des écritures du registre (art. 746-1 in fine), décision d'agrément si les statuts la confient au conseil, validation des contre-passations. Peut déléguer la signature (délégation tracée, datée, révocable, UC-B-09 A2). |
| `DIR_FIN` | Appels de fonds, suivi des libérations, mises en demeure de l'art. 775, opérations sur capital côté trésorerie. |
| `CAC` | Lecture permanente, export horodaté, constatation annuelle (art. 746-2). |
| `SHAREHOLDER` | Lecture de ses propres lignes, de ses lots, de ses grèvements ; initiation d'une demande d'agrément en tant que cédant. |
| `ADMIN_SYS` | Aucune écriture métier. |

### 2.3 Cas d'usage

---

#### UC-B-01 — Paramétrer la société, le capital et les catégories d'actions

- **Acteur** : `PDG` (validation), `SEC_GEN` (saisie). Sprint : **S1**.
- **Préconditions** : statuts notariés disponibles.
- **Scénario nominal** :
  1. Saisie des mentions sociales : dénomination, sigle, forme (SA), siège, numéro RCCM, date d'immatriculation, durée, date de clôture de l'exercice, journal d'annonces légales habituel.
  2. Saisie des **paramètres statutaires optionnels** (uniquement ceux que l'AUSCGIE ouvre expressément — RG-B-03) : record date à J-3 ouvrés (art. 541), vote par correspondance (art. 133-1), participation à distance (art. 133-2), premier dividende (art. 145), plafonnement statutaire du nombre de voix (art. 543), droit de vote double (art. 544), clauses d'agrément / de préemption / d'inaliénabilité (art. 765-1 s.), souscription à titre réductible (art. 575).
  3. Création des catégories d'actions (`share_class`) et de leur première version datée (`share_class_version`) : code, libellé, nominal en XOF entier, coefficient de voix, éligibilité au vote double et durée, rang de dividende, taux de dividende prioritaire, caractère cumulatif, ratio de conversion, référence de l'article des statuts.
  4. Contrôles RG-B-01 à RG-B-06.
  5. Publication du paramétrage : verrouillage, toute évolution ultérieure passe par une nouvelle version datée (M-09) référencée à un PV d'AGE.
- **Erreurs** :
  - **E1** — Nominal non entier ou ≤ 0 : rejet (art. 387, 750).
  - **E2** — Capital social < 10 000 000 XOF : rejet bloquant (art. 387).
  - **E3** — Chevauchement de périodes de version pour une même catégorie : rejet (contrainte `EXCLUDE USING gist`).
  - **E4** — Activation du vote par correspondance sans référence à la clause statutaire : rejet (art. 133-1).
- **Postconditions** : société paramétrée, versions de catégories actives, `nominal` et `voting_coefficient` disponibles pour tout calcul rétroactif.
- **RG** : RG-B-01 à RG-B-06, RG-B-40.
- **Audit** : `CONFIG_PUBLISHED` avec le diff intégral et la référence du PV.

```gherkin
Scénario: Refus d'un nominal décimal
  Etant donné que je paramètre une catégorie d'actions ORD
  Quand je saisis une valeur nominale de 10 000,50 XOF
  Alors le paramétrage est refusé
  Et le message cite les articles 387 et 750 de l'AUSCGIE imposant un nominal en nombre entier

Scénario: Refus d'un capital inférieur au minimum légal
  Etant donné que je paramètre Ekanbonou SA sans appel public à l'épargne
  Quand je déclare un capital social de 9 000 000 XOF
  Alors le paramétrage est refusé avec référence à l'article 387 de l'AUSCGIE

Scénario: Le vote par correspondance exige une clause statutaire référencée
  Etant donné que je paramètre les modalités d'assemblée
  Quand j'active le vote par correspondance sans renseigner l'article des statuts qui le prévoit
  Alors l'activation est refusée avec référence à l'article 133-1 de l'AUSCGIE
```

---

#### UC-B-02 — Enregistrer l'émission initiale (reprise du capital existant)

- **Acteur** : `SEC_GEN` saisit, `PDG` signe. Sprint : **S1**.
- **Préconditions** : UC-B-01 effectué ; aucune écriture antérieure (opération unique par société, mode `GENESIS`).
- **Scénario nominal** :
  1. Import ou saisie de la répartition initiale : par actionnaire, catégorie, quantité, montant libéré, date d'entrée au nominatif, date de jouissance, plages de numéros de titres.
  2. Le système construit un `movement` de nature `INITIAL_ISSUANCE` avec : une ligne négative sur le compte `ISSUANCE` de la catégorie (− total), et une ligne positive par compte `HOLDING`.
  3. Contrôle d'équilibre (M-02), contrôle de solde (M-03), contrôle de non-chevauchement des plages de numéros (contrainte GiST), contrôle `capital = Σ(quantité × nominal)` et `capital ≥ 10 000 000`.
  4. Contrôle de libération : `Σ paid_up ≥ 25 % × Σ(quantité × nominal)` (art. 389).
  5. Signature (UC-B-09), attribution du `registry_number` 1 (M-06), chaînage (M-07).
- **Erreurs** : total des quantités incohérent avec le capital déclaré ; chevauchement de numéros ; actionnaire **sans aucune pièce d'identité archivée** (RG-A-06) — une pièce **expirée** ne bloque jamais l'inscription, elle produit l'alerte `KYC_STALE` et un délai de régularisation de 90 jours (RG-A-06, RG-B-26 §3).
- **Postconditions** : registre initialisé ; toutes les positions dérivables ; capital social calculé.
- **RG** : RG-B-07, RG-B-08, RG-B-09, RG-B-10.
- **Notifications** : aucune (opération de reprise).

---

#### UC-B-03 — Enregistrer une augmentation de capital et les souscriptions

- **Acteur** : `SEC_GEN` + `DIR_FIN` ; `PDG` signe. Sprint : **S3**.
- **Préconditions** : PV d'AGE décidant ou autorisant l'augmentation (art. 564), rapport du CA/AG et rapport du CAC référencés ; capital antérieur **intégralement libéré** si l'augmentation est en numéraire (art. 572).
- **Scénario nominal** :
  1. Création de l'`capital_operation` : type (`CASH`, `IN_KIND`, `CAPITALISATION_OF_RESERVES`), montant, nombre d'actions nouvelles, prime d'émission, catégorie, date de jouissance des actions nouvelles, référence PV, date limite de réalisation (≤ 3 ans, art. 571).
  2. Configuration du **droit préférentiel de souscription** : irréductible par défaut (art. 573, 757) ; à titre réductible seulement si l'AG l'a expressément prévu (art. 575) ; suppression au profit de bénéficiaires nommément désignés seulement sur rapport et vote AGE, avec exclusion des bénéficiaires du vote, du quorum et de la majorité (art. 587).
  3. Ouverture de la période de souscription : durée ≥ **20 jours** (art. 577), clôture anticipée possible si tous les droits sont exercés ou après renonciations individuelles (art. 578).
  4. Calcul et notification des droits par actionnaire, proportionnellement à sa participation ; suivi des exercices, renonciations et cessions de DPS.
  5. Clôture : contrôle de la souscription intégrale ou, si l'AG l'a prévu, limitation aux souscriptions reçues si elles atteignent ≥ 75 % (art. 579), ou limitation d'office si ≥ 97 % (art. 580).
  6. Constatation par déclaration notariée de souscription et de versement (art. 572) : saisie de sa référence, qui conditionne la date de réalisation.
  7. Génération du `movement` `CAPITAL_INCREASE_SUBSCRIPTION` : ligne négative sur `ISSUANCE`, lignes positives sur les souscripteurs, création des lots avec date de jouissance.
  8. Signature, publication, mise à jour du capital.
- **Alternatifs** :
  - **A1 — Incorporation de réserves** : quorum et majorité d'AGO (art. 565) ; attribution gratuite proportionnelle ; traitement des **rompus** obligatoire (RG-B-20).
  - **A2 — Apport en nature** : actions intégralement libérées dès l'émission ; rapport du commissaire aux apports référencé ; l'action d'apport n'est convertible au porteur qu'après 2 ans (art. 749) — sans objet ici, la société étant non cotée et toutes les actions nominatives.
  - **A3 — Délégation au conseil** : plafond et durée ≤ 24 mois (art. 567-1) ; le système décompte la durée et bloque au-delà.
- **Erreurs** :
  - **E1** — Capital antérieur non intégralement libéré et augmentation en numéraire : blocage (art. 572).
  - **E2** — Délai de DPS < 20 jours : blocage (art. 577, sanction art. 894).
  - **E3** — Souscriptions < 75 % sans clause de limitation : l'augmentation est déclarée non réalisée ; le système propose la restitution des fonds.
  - **E4** — Réalisation au-delà de 3 ans après l'AG : blocage (art. 571).
- **Postconditions** : capital augmenté, actions nouvelles inscrites, DPS soldés, échéancier de libération créé.
- **RG** : RG-B-11 à RG-B-19.
- **Audit** : `CAPITAL_OPERATION_OPENED`, `SUBSCRIPTION_RECORDED`, `CAPITAL_OPERATION_CLOSED`, plus l'écriture de registre.
- **Notifications** : ouverture de la souscription (e-mail + SMS de rappel), rappel à J-5 de la clôture du DPS, confirmation d'attribution, avis de modification de participation (CDC §6).

```gherkin
Scénario: Le délai de souscription ne peut être inférieur à 20 jours
  Etant donné une augmentation de capital en numéraire décidée par l'AGE du 12/05/2027
  Quand je fixe une période de souscription du 20/05/2027 au 05/06/2027, soit 17 jours
  Alors l'ouverture est refusée
  Et le message cite l'article 577 de l'AUSCGIE et la sanction de l'article 894

Scénario: Blocage d'une augmentation en numéraire sur capital non intégralement libéré
  Etant donné que 4 000 actions sur 10 000 ne sont libérées qu'à hauteur de 50 %
  Quand je tente d'ouvrir une augmentation de capital en numéraire
  Alors l'opération est refusée avec référence à l'article 572 de l'AUSCGIE

Scénario: Limitation du montant aux souscriptions reçues
  Etant donné une augmentation de 100 000 000 XOF dont l'AG a expressément prévu la limitation
  Et que les souscriptions reçues atteignent 80 000 000 XOF, soit 80 %
  Quand je clôture la période de souscription
  Alors l'augmentation est réalisée pour 80 000 000 XOF
  Et le procès-verbal généré mentionne l'application de l'article 579 de l'AUSCGIE

Scénario: Exclusion du bénéficiaire d'une suppression de DPS
  Etant donné une résolution d'AGE supprimant le DPS au profit de l'actionnaire "EKB-SH-000042"
  Quand le moteur calcule le quorum et la majorité de cette résolution
  Alors les actions de "EKB-SH-000042" sont exclues du quorum et de la majorité de cette seule résolution
  Et elles restent comptées pour les autres résolutions de la même assemblée
```

---

#### UC-B-04 — Appeler et enregistrer une libération

- **Acteur** : `DIR_FIN`. Sprint : **S3**.
- **Scénario nominal** :
  1. Création d'un appel de fonds : fraction appelée, date d'exigibilité, actions concernées (par lot).
  2. Notification individuelle avec bordereau de versement.
  3. Enregistrement des versements reçus : le système crée un `movement` de nature `PAID_UP_INCREASE`, qui est un **mouvement non quantitatif** au sens de M-01 : il porte **zéro `movement_line`** — aucune ligne de quantité nulle n'existe dans le modèle — et son effet est porté par exactement une entrée `paid_up_entries (movement_id, lot_id, paid_up_delta_xof)`, chaînée et numérotée au registre comme tout mouvement (RG-B-21, RG-B-57). Le lot est mis à jour par une nouvelle ligne de lot, jamais par `UPDATE`.
  4. Recalcul de la négociabilité : une action entièrement libérée devient négociable (art. 761) si la société est immatriculée.
- **Erreurs** : versement supérieur au solde à libérer → rejet ; versement partiel accepté avec imputation FIFO sur les lots les plus anciens.
- **RG** : RG-B-21, RG-B-22, RG-B-23.
- **Notifications** : appel de fonds, rappel à J-7, accusé de libération, avis d'entrée en négociabilité.

---

#### UC-B-05 — Traiter un défaut de libération (art. 775)

- **Acteur** : `DIR_FIN` + `PDG`. Sprint : **S3**.
- **Scénario nominal** :
  1. À l'échéance impayée, le système crée un dossier `PAYMENT_DEFAULT` et propose la mise en demeure (lettre au porteur contre récépissé ou LRAR).
  2. Émission de la MED : date d'envoi, date de réception (obligatoire pour armer le délai).
  3. Compteur automatique de **un mois** à compter de la MED. À l'expiration sans paiement, le système bascule les lots concernés en `RIGHTS_SUSPENDED` : perte du droit de vote, déduction du quorum et des majorités, suspension du droit au dividende et du DPS.
  4. Le système ouvre la procédure de vente : publication au JAL à J+30 de la MED, avis au débiteur, mise en vente au plus tôt 15 jours après l'envoi de la lettre (art. 776).
  5. Sur paiement, levée immédiate de la suspension (les droits ne sont pas rétroactivement rétablis pour les assemblées déjà tenues).
- **Erreurs** : tentative de suspension avant MED ou avant expiration du mois → **blocage** ; une suspension prématurée est constitutive de l'infraction de l'art. 891-3 (empêcher un actionnaire de participer à une assemblée).
- **RG** : RG-B-24, RG-B-25.
- **Audit** : `MED_SENT`, `MED_RECEIVED`, `RIGHTS_SUSPENDED`, `RIGHTS_RESTORED`, chacune avec la pièce justificative.
- **Notifications** : MED (canal légal), avertissement à J-7 de l'expiration du mois, notification de suspension des droits, notification de rétablissement.

```gherkin
Scénario: Impossible de suspendre les droits sans mise en demeure
  Etant donné un actionnaire dont le versement appelé est impayé depuis 45 jours
  Et qu'aucune mise en demeure n'a été enregistrée
  Quand je tente de suspendre ses droits
  Alors l'opération est refusée avec référence à l'article 775 de l'AUSCGIE

Scénario: Suspension automatique au terme d'un mois après réception de la mise en demeure
  Etant donné une mise en demeure reçue le 03/03/2027 et restée sans effet
  Quand la date système atteint le 04/04/2027
  Alors les lots concernés passent au statut RIGHTS_SUSPENDED
  Et ils sont exclus du quorum, des majorités, du droit au dividende et du droit préférentiel de souscription

Scénario: Les droits suspendus ne sont pas rétablis rétroactivement
  Etant donné des lots suspendus le 04/04/2027
  Et une AGO tenue le 20/05/2027 dont le quorum a été calculé hors ces lots
  Quand le versement est régularisé le 02/06/2027
  Alors les droits sont rétablis à compter du 02/06/2027
  Et le quorum de l'AGO du 20/05/2027 reste inchangé dans les archives
```

---

#### UC-B-06 — Enregistrer une cession d'actions (instruction et contrôle de validité)

- **Acteur** : `SEC_GEN` saisit ; `SHAREHOLDER` cédant peut initier ; `PDG` signe l'inscription. Sprint : **S1** (cas simple sans clause de transmission), **S2** (agrément/préemption).
- **Préconditions** : cédant et cessionnaire identifiés en module A ; acte de cession constaté par écrit (art. 763-1) déposé.
- **Scénario nominal** :
  1. Saisie de l'ordre de mouvement : cédant, cessionnaire, catégorie, quantité, prix unitaire, **date de l'acte** (`operation_date`), **date d'effet convenue entre les parties** et **date de notification à la société** (art. 744-1).
  2. Contrôle de validité RG-B-26 (bloc complet ci-dessous) : disponibilité, grèvements, libération, clauses statutaires, exclusions de l'art. 765.
  3. Si une clause d'agrément s'applique → bascule vers UC-B-07 ; si une clause de préemption s'applique → UC-B-08 ; sinon poursuite.
  4. Saisie de la **formalité d'opposabilité** accomplie (art. 763-1) : signification d'huissier, notification avec preuve de réception, acceptation par acte authentique, ou dépôt d'un original au siège contre attestation de dépôt délivrée par le PDG.
  5. Génération du `movement` `TRANSFER` : ligne − sur le compte du cédant, ligne + sur le compte du cessionnaire ; imputation FIFO sur les lots ; `preserves_seniority = FALSE` (perte de l'ancienneté du vote double, art. 545) sauf exceptions de RG-B-33.
  6. Attribution des numéros de titres cédés (plages), inscription dans `numbered_holding` avec contrainte de non-chevauchement.
  7. Signature (UC-B-09), inscription définitive : **c'est l'inscription qui opère le transfert de propriété** (art. 744-1).
  8. Édition automatique de l'attestation d'inscription au cessionnaire et de l'avis de mouvement au cédant.
- **Scénarios alternatifs** :
  - **A1 — Cession d'actions non entièrement libérées** : autorisée uniquement en la forme civile (écrit + formalité d'opposabilité) ; le système interdit la qualification « négociation » (art. 759, 761, sanction art. 888) et transfère la dette de libération avec solidarité du cédant et des cessionnaires successifs (art. 777) — enregistrée comme engagement, non comme quantité.
  - **A2 — Cession partielle d'un lot** : le lot est scindé ; la fraction conservée garde son `nominative_entry_date`, la fraction cédée en crée un nouveau chez le cessionnaire avec `nominative_entry_date = effective_date`.
  - **A3 — Cession à titre gratuit (donation)** : nature `GIFT` ; prix nul autorisé ; si donation entre vifs au profit d'un conjoint ou d'un parent au degré successible, `preserves_seniority = TRUE` (art. 545) et les clauses d'agrément/préemption/inaliénabilité sont **inopposables** si le bénéficiaire est conjoint, ascendant ou descendant (art. 765).
- **Scénarios d'erreur** :
  - **E1 — Quantité supérieure à la position disponible** : rejet avec affichage du détail (position brute, quantité nantie, quantité sous séquestre, quantité disponible) — voir CL-B-01.
  - **E2 — Cession antidatée créant un solde négatif à une date intermédiaire** : rejet par le contrôle M-03 sur la série complète — voir CL-B-02.
  - **E3 — Clause d'inaliénabilité en cours** : rejet, sauf mutation exclue par l'art. 765 ; le message indique la date de fin d'inaliénabilité.
  - **E4 — Cédant décédé à la date de l'acte** : rejet ; la voie est UC-B-10 (succession).
  - **E5 — Formalité d'opposabilité non renseignée** : l'inscription est possible mais le mouvement est marqué `ENFORCEABILITY_PENDING` ; le registre et les attestations portent la mention « opposabilité à la société non encore constituée » ; blocage de l'exercice des droits de vote du cessionnaire tant que la notification à la société n'est pas enregistrée.
- **Postconditions** : positions modifiées à la date d'effet ; registre incrémenté d'une écriture signée ; participations recalculées ; alertes de franchissement de seuil évaluées.
- **RG** : RG-B-26 à RG-B-35.
- **Audit** : `MOVEMENT_DRAFTED`, `MOVEMENT_SIGNED`, `MOVEMENT_POSTED`, avec empreinte de l'acte de cession.
- **Notifications** : cédant et cessionnaire (modification des participations, CDC §6) ; `PDG` et `DIR_FIN` si franchissement de seuil ; `CAC` en flux d'information continu.

```gherkin
Scénario: Cession au profit d'un cessionnaire dont la pièce d'identité est expirée
  Etant donné un cessionnaire dont la seule pièce d'identité archivée a expiré le 01/01/2027
  Quand j'enregistre à son profit une cession de 500 actions avec date d'effet au 15/06/2027
  Alors l'inscription au registre est effectuée et la cession est opposable
  Et une alerte de conformité KYC_STALE est ouverte avec un délai de régularisation de 90 jours
  Et aucun blocage de l'inscription n'est opposé au cessionnaire

Scénario: Cession au profit d'un cessionnaire entrant sans aucune pièce archivée
  Etant donné un cessionnaire nouvellement créé, domicile renseigné, sans aucune pièce d'identité archivée
  Quand j'enregistre à son profit une cession de 500 actions avec date d'effet au 15/06/2027
  Alors l'inscription au registre est effectuée et le transfert de propriété est opéré au 15/06/2027
  Et son compte-titres est ouvert à l'état KYC_PENDING avec position gelée en sortie
  Et toute cession, tout nantissement et tout paiement de dividende depuis ce compte sont refusés, le dividende étant consigné
  Et son droit de vote demeure entier
  Et le gel est levé automatiquement à l'archivage d'une pièce recevable, au plus tard sous 90 jours
  Et seul un blocage LBC/FT motivé et nominatif du PDG peut refuser l'inscription elle-même

Scénario: Rejet d'une cession portant sur plus d'actions que détenues
  Etant donné un actionnaire détenant 1 000 actions ORD au 15/06/2027
  Quand je saisis une cession de 1 200 actions ORD avec date d'effet au 15/06/2027
  Alors la cession est refusée
  Et le message détaille la position brute de 1 000, la quantité nantie de 0 et la quantité disponible de 1 000

Scénario: Rejet d'une cession antidatée créant un solde négatif intermédiaire
  Etant donné un actionnaire dont la position est de 0 action du 01/01/2027 au 30/06/2027 puis de 500 actions à compter du 01/07/2027
  Quand je saisis une cession de 300 actions avec date d'effet au 15/03/2027
  Alors la cession est refusée
  Et le message indique la date de valeur à laquelle le solde deviendrait négatif

Scénario: Le transfert de propriété résulte de l'inscription, non de la signature de l'acte
  Etant donné un acte de cession signé le 02/04/2027 et une inscription au registre le 18/04/2027 avec date d'effet convenue au 15/04/2027
  Quand j'interroge la position du cessionnaire au 10/04/2027
  Alors la position est nulle
  Et quand j'interroge la position au 16/04/2027, elle est égale à la quantité cédée

Scénario: Les actions nanties ne sont pas cessibles au-delà de la quotité libre
  Etant donné un actionnaire détenant 1 000 actions dont 600 nanties au profit d'un créancier
  Quand je saisis une cession de 500 actions
  Alors la cession est refusée
  Et le message indique une quantité disponible de 400 actions

Scénario: Inopposabilité des clauses de transmission à une cession au profit d'un descendant
  Etant donné des statuts comportant une clause d'agrément par le conseil d'administration
  Quand je saisis une cession du père au profit de son fils, qualité justifiée par un acte d'état civil
  Alors aucun workflow d'agrément n'est déclenché
  Et le mouvement mentionne l'exclusion de l'article 765 de l'AUSCGIE
```

---

#### UC-B-07 — Instruire une demande d'agrément

- **Acteur** : `SHAREHOLDER` cédant (demande), `SEC_GEN` (instruction), `PDG` ou AGO (décision). Sprint : **S2**.
- **Préconditions** : clause d'agrément statutaire ; société non cotée (art. 765-3) ; mutation non exclue par l'art. 765.
- **Scénario nominal** :
  1. Dépôt de la demande par lettre au porteur contre récépissé, LRAR ou télécopie, comportant les mentions de l'art. 767 : nom, prénoms, qualité et adresse du cessionnaire, nombre d'actions, **prix offert**. Le système refuse une demande incomplète.
  2. Enregistrement de la **date de réception** : elle arme le compteur légal de **3 mois** (art. 768).
  3. Convocation de l'organe compétent (conseil ou AGO selon les statuts). **Le cédant ne prend pas part au vote et ses actions sont déduites du quorum et de la majorité**, y compris s'il est administrateur (art. 766). Le moteur applique une exclusion **au niveau de la résolution** (RG-D-27).
  4. Décision : `GRANTED` (notification au cédant) ou `REFUSED`.
  5. En cas de refus : compteur de **3 mois** pour faire acquérir les actions par un actionnaire, un tiers ou la société (art. 769). À défaut d'accord sur le prix, expertise (art. 770) et **prorogation maximale de 3 mois** (art. 771).
  6. À l'expiration de l'un ou l'autre compteur sans issue, le système bascule automatiquement en `DEEMED_GRANTED` et notifie tous les acteurs.
- **Alternatifs** : renonciation du cédant à tout moment (art. 771-1) ; les acquéreurs ayant proposé l'expertise acceptée par le cédant ne peuvent se rétracter.
- **Erreurs** : décision saisie après l'expiration du délai de 3 mois → refusée, l'agrément étant déjà réputé donné.
- **Postconditions** : la cession est déblocable (UC-B-06 étape 4) ou rachetée par un tiers.
- **RG** : RG-B-36 à RG-B-39.
- **Audit** : `APPROVAL_REQUESTED`, `APPROVAL_DECIDED`, `APPROVAL_DEEMED_GRANTED`, `BUYBACK_PERIOD_EXPIRED`.
- **Notifications** : accusé de réception au cédant, convocation de l'organe, notification de décision, alertes internes à J-15 et J-5 de chaque échéance.

```gherkin
Scénario: Le silence de trois mois vaut agrément
  Etant donné une demande d'agrément reçue le 10/01/2027
  Et qu'aucune décision n'a été notifiée
  Quand la date système atteint le 11/04/2027
  Alors le dossier bascule automatiquement au statut DEEMED_GRANTED
  Et le cédant, le cessionnaire et le PDG sont notifiés

Scénario: L'absence de rachat dans les trois mois du refus vaut agrément
  Etant donné un refus d'agrément notifié le 05/02/2027
  Et qu'aucune acquisition n'a été réalisée
  Quand la date système atteint le 06/05/2027
  Alors le dossier bascule au statut DEEMED_GRANTED
  Sauf si une expertise est en cours, auquel cas l'échéance est prorogée de trois mois au maximum

Scénario: Le cédant est exclu du quorum et de la majorité de la résolution d'agrément
  Etant donné un cédant détenant 30 % des actions et membre du conseil d'administration
  Quand la résolution d'agrément est mise aux voix
  Alors ses actions sont exclues du quorum et de la majorité de cette résolution
  Et le procès-verbal mentionne cette exclusion et vise l'article 766 de l'AUSCGIE

Scénario: Demande d'agrément incomplète
  Etant donné une demande d'agrément ne mentionnant pas le prix offert
  Quand je l'enregistre
  Alors l'enregistrement est refusé
  Et le compteur de trois mois n'est pas armé
```

---

#### UC-B-08 — Exercer un droit de préemption

- **Acteur** : `SEC_GEN`, bénéficiaires actionnaires. Sprint : **S3**.
- **Scénario nominal** : notification du projet de cession aux bénéficiaires **aux prix et conditions notifiés** (art. 771-2) ; délai statutaire de réponse ; répartition entre préempteurs multiples selon la règle statutaire (proportionnelle par défaut, avec plus forts restes sur les rompus) ; à défaut d'exercice, poursuite de la cession initiale.
- **Règle de nullité différenciée (RG-B-39)** : la violation d'une clause **statutaire** entraîne la nullité de plein droit ; la violation d'une clause **extrastatutaire** (pacte, art. 2-1) n'entraîne nullité que s'il est démontré que le cessionnaire en avait connaissance. Le logiciel **ne doit jamais** afficher « cession nulle » pour une clause de pacte : il affiche « cession contestable, nullité subordonnée à la preuve de la connaissance du cessionnaire ».
- **Notifications** : projet de cession aux bénéficiaires, rappel à mi-délai, résultat.

---

#### UC-B-09 — Signer et inscrire une écriture au registre

- **Acteur** : `PDG` ou délégué. Sprint : **S1**. **Cas d'usage critique : aucune écriture n'existe sans lui.**
- **Préconditions** : mouvement à l'état `DRAFT`, contrôles passés.
- **Scénario nominal** :
  1. Le signataire ouvre la file de signature (EC-B-05) et consulte l'écriture : les **mentions minimales de l'art. 746-1** sont affichées in extenso (liste légale introduite par « et notamment » — voir §6.4.3).
  2. Il déclenche la signature : **authentification renforcée par facteur cryptographique** — WebAuthn (recommandé) ou TOTP RFC 6238, **jamais OTP SMS** (RG-T-07) — avec **liaison à la transaction** : le défi d'authentification intègre l'empreinte du payload à signer, de sorte que « ce que je vois est ce que je signe ». Affichage d'un résumé non modifiable, saisie de la mention manuscrite dactylographiée « Lu et approuvé — inscription au registre des titres nominatifs ».
  3. Le système : attribue le `registry_number` (compteur transactionnel, M-06), calcule le `hash` chaîné (M-07), enregistre `signed_by`, `signed_at`, `signature_method`, **`signature_mode` (`UNITARY` / `BATCH`)**, la **référence du défi d'authentification**, l'empreinte du payload signé, et passe le mouvement à `POSTED`.
  4. **Revérification de la délégation en base** au moment exact de la signature, jamais depuis une revendication portée par le jeton de session (RG-T-18).
- **Alternatifs** :
  - **A1 — Signature groupée** : **20 écritures au maximum** en une session, dont la fenêtre est de **5 minutes**. Chaque écriture reçoit sa propre signature individuelle, son propre numéro d'ordre **et une confirmation explicite horodatée** (case de confirmation par écriture, obligatoire) : une preuve de possession unique couvrant un lot ne prouve pas l'intention du signataire écriture par écriture, alors que chaque inscription **opère un transfert de propriété** (art. 744-1). Le défi d'authentification est **lié au lot** : il intègre l'empreinte de l'ensemble des payloads, et le message d'authentification rappelle le **nombre d'écritures** et le **total d'actions concernées**. La session de signature est **interrompue à toute perte de focus** de la fenêtre. `MOVEMENT_SIGNED` journalise le mode (`UNITARY`/`BATCH`), la taille du lot et la référence du défi, afin que le caractère groupé soit opposable en cas de contestation.
  - **A2 — Délégation** : le PDG délègue la signature à une personne nommément désignée, pour une période bornée et un périmètre de natures de mouvement. La délégation est un acte tracé, **révocable avec effet immédiat** : sa validité est revérifiée **en base** à chaque signature et sa révocation invalide sur-le-champ les sessions du délégué (RG-T-18). Sa référence figure dans chaque écriture signée par le délégué (art. 746-1 : « le représentant légal **ou son délégué** »). Le délégué ne peut être un utilisateur portant le profil `SEC_GEN` (RG-T-02).
- **Erreurs** : signature refusée si un contrôle a expiré (les contrôles sont rejoués au moment de la signature, pas seulement à la saisie) ; si la position a changé entre la saisie et la signature, l'écriture retourne en `DRAFT` avec message explicite.
- **Postconditions** : écriture immuable, numérotée, chaînée, signée, opposable.
- **RG** : RG-B-40 à RG-B-43.
- **Audit** : `MOVEMENT_SIGNED` avec identité, méthode, empreinte, référence de délégation.

```gherkin
Scénario: Un horodatage automatique ne vaut pas signature
  Etant donné un mouvement de cession à l'état DRAFT
  Quand le système atteint la date d'effet convenue sans intervention du signataire
  Alors le mouvement reste à l'état DRAFT
  Et il n'apparaît pas dans le registre des titres nominatifs

Scénario: Les contrôles sont rejoués au moment de la signature
  Etant donné un mouvement de cession de 500 actions préparé le 10/06/2027
  Et qu'une autre cession de 800 actions du même cédant a été inscrite le 12/06/2027, ramenant sa position à 200
  Quand le PDG signe le mouvement le 13/06/2027
  Alors la signature est refusée
  Et le mouvement retourne à l'état DRAFT avec le motif de position insuffisante

Scénario: Numérotation continue sans trou après un échec
  Etant donné que la dernière écriture porte le numéro 1 247
  Et qu'une tentative d'inscription échoue et fait l'objet d'un rollback
  Quand l'inscription suivante réussit
  Alors elle porte le numéro 1 248

Scénario: Signature par délégué
  Etant donné une délégation de signature accordée à un délégué nommément désigné ne portant pas le profil SEC_GEN, du 01/01/2027 au 30/06/2027, pour les mouvements de nature TRANSFER
  Quand le délégué signe une cession le 15/03/2027
  Alors l'écriture est valide et mentionne la référence de la délégation
  Et une tentative de signature d'un mouvement de nature CAPITAL_REDUCTION par le même délégué est refusée

Scénario: La révocation d'une délégation prend effet immédiatement
  Etant donné un délégué disposant d'une session ouverte et d'un jeton non expiré
  Quand le PDG révoque sa délégation à 14h00
  Alors toute tentative de signature postérieure à 14h00 est refusée
  Et le refus repose sur une relecture de la délégation en base, non sur le contenu du jeton de session
  Et les sessions du délégué sont invalidées

Scénario: La signature groupée exige une confirmation par écriture
  Etant donné 20 écritures en attente de signature
  Quand j'ouvre une session de signature groupée
  Alors chaque écriture exige une case de confirmation individuelle horodatée
  Et le défi d'authentification présente le nombre d'écritures et le total d'actions concernées
  Et une tentative de constituer un lot de 21 écritures est refusée
  Et la perte de focus de la fenêtre interrompt la session de signature

Scénario: Aucune signature d'écriture par OTP SMS
  Etant donné un signataire dont le seul second facteur enrôlé est un OTP SMS
  Quand il tente de signer une écriture du registre
  Alors la signature est refusée
  Et le message impose l'enrôlement préalable d'un facteur TOTP ou WebAuthn
```

---

#### UC-B-10 — Enregistrer une transmission par succession ou donation

- **Acteur** : `SEC_GEN`, `PDG` signe. Sprint : **S2**.
- **Préconditions** : décès enregistré (UC-A-09) ; acte de dévolution successorale ou acte de donation déposé.
- **Scénario nominal** : saisie de la dévolution (héritiers, quotes-parts) ; option de maintien en indivision successorale ou de partage ; génération du `movement` de nature `INHERITANCE` ou `GIFT` ; `preserves_seniority = TRUE` (art. 545) ; les clauses d'agrément, de préemption et d'inaliénabilité sont **désactivées** (art. 765).
- **Cas limite** : rompus de partage (une action ne se divise pas) → soit maintien en indivision de la fraction non partageable, soit soulte en numéraire ; **jamais** d'arrondi silencieux.
- **RG** : RG-B-32, RG-B-33, RG-B-34.

---

#### UC-B-11 — Inscrire un nantissement et sa mainlevée

- **Acteur** : `SEC_GEN`, `PDG` signe. Sprint : **S2**.
- **Scénario nominal** :
  1. Réception du **projet** de nantissement adressé à la société avec nom, prénoms et nombre d'actions à nantir (art. 773). Enregistrement de la date de réception : compteur de **3 mois**, le silence valant consentement.
  2. Décision de la société : consentement exprès ou silence. Le consentement **emporte agrément du cessionnaire en cas de réalisation forcée** (art. 772), sauf option de rachat par la société pour réduction de capital.
  3. Inscription au registre (art. 746-1 : le nantissement est l'une des opérations obligatoirement inscrites) : `movement` de nature `PLEDGE`, **mouvement non quantitatif** au sens de M-01 — **zéro `movement_line`**, l'effet étant porté par exactement une entrée `encumbrances (movement_id, account_id, quantity_encumbered, creditor_party_id, fruits_in_collateral, …)`, chaînée et numérotée au registre. Le nantissement est un **grèvement**, jamais un mouvement de propriété.
  4. Effets : la quantité grevée est déduite de la quotité cessible ; le **droit de vote reste au propriétaire constituant** (art. 540) ; le dividende suit la convention (par défaut versé au constituant, avec drapeau `fruits_in_collateral`).
  5. Mainlevée : `movement` de nature `PLEDGE_RELEASE`, libérant la quotité.
- **Erreurs** : nantissement portant sur une quantité supérieure au disponible non déjà grevé → rejet.
- **RG** : RG-B-44 à RG-B-47.

```gherkin
Scénario: Un nantissement ne modifie aucune position
  Etant donné un actionnaire détenant 1 000 actions
  Quand j'inscris un nantissement de 600 actions au profit d'une banque
  Alors la position de l'actionnaire reste de 1 000 actions
  Et aucune position n'est créée au nom de la banque
  Et la quotité cessible de l'actionnaire est ramenée à 400 actions

Scénario: Le droit de vote reste au constituant
  Etant donné 600 actions nanties au profit d'une banque
  Quand la feuille de présence de l'AGO est générée
  Alors les 600 actions sont comptées au titre du constituant
  Et le créancier nanti n'apparaît pas comme votant

Scénario: Le silence de trois mois vaut consentement au nantissement
  Etant donné un projet de nantissement reçu le 08/02/2027
  Quand la date système atteint le 09/05/2027 sans décision
  Alors le nantissement est réputé consenti
  Et l'agrément du cessionnaire en cas de réalisation forcée est acquis conformément à l'article 772
```

---

#### UC-B-12 — Inscrire un séquestre et sa levée

- **Acteur** : `SEC_GEN`, `PDG` signe. Sprint : **S3**.
- Le séquestre (quatrième opération de l'art. 746-1) transfère la garde, non la propriété : les actions sont portées sur un compte `ESCROW` rattaché au titulaire d'origine ; l'exercice des droits est régi par la décision judiciaire ou conventionnelle qui l'institue (champ `rights_routing` obligatoire). Sans routage renseigné, les droits de vote sont **inexerçables** et les dividendes sont consignés.

---

#### UC-B-13 — Convertir des actions d'une catégorie vers une autre

- **Acteur** : `SEC_GEN`, `PDG` signe, sur PV d'AGE. Sprint : **S3**.
- Conversion par ratio exact (`ratio_num`/`ratio_den`) ; contrôle du plafond des actions de préférence sans droit de vote (≤ 50 % du capital, art. 778-1) **en transaction, avant validation** ; traitement explicite des rompus ; l'ancienneté de vote double est réinitialisée sauf clause contraire.

---

#### UC-B-14 — Diviser ou regrouper le nominal

- **Acteur** : `SEC_GEN`, `PDG` signe, sur PV d'AGE. Sprint : **S4**.
- Génère un mouvement réel `SPLIT` / `REVERSE_SPLIT` (annulation + émission), jamais une mise à jour des quantités passées. **Invariant contrôlé** : `nominal_avant × quantité_avant = nominal_après × quantité_après`. Traitement des rompus obligatoire (`SALE`, `COMPENSATION`, `ROUND_DOWN`), produisant des lignes explicites. Conservation d'un facteur d'ajustement pour restituer des séries historiques homogènes dans le tableau de bord.

---

#### UC-B-15 — Réduire le capital / annuler des actions

- **Acteur** : `DIR_FIN` + `PDG`, sur PV d'AGE. Sprint : **S4**.
- Contrôles : communication du projet au CAC **45 jours au moins** avant l'AGE (art. 629) — sans quoi la délibération est nulle (art. 630) ; respect de l'égalité entre actionnaires sauf consentement exprès des défavorisés (art. 628) ; délai d'opposition des créanciers de **30 jours** à compter de la publication au JAL, aucune opération ne pouvant commencer pendant ce délai (art. 634, 636), sauf si la réduction est motivée par des pertes (art. 632) ; **blocage absolu** si le capital résultant est < 10 000 000 XOF sans transformation de la société (art. 387, 824).

---

#### UC-B-16 — Racheter des actions propres

- **Acteur** : `DIR_FIN` + `PDG`. Sprint : **S4**.
- Contrôles : interdiction de principe, exceptions limitées (réduction non motivée par des pertes en vue d'annulation ; attribution gratuite de l'art. 626-1) ; **plafond 10 %** du total des actions, contrôlé en transaction ; les actions auto-détenues doivent être nominatives et entièrement libérées ; elles ne donnent pas droit aux dividendes (**art. 640**) et sont privées du droit de vote et exclues du quorum (**art. 542**). Alerte de seuil à 8 % et 9,5 %.
- **Visa du plafond de 10 % — HYPOTHÈSE À VALIDER (H-22)** : l'art. 640 vise la **privation du droit au dividende** des actions propres et l'art. 542 la **privation du droit de vote et l'exclusion du quorum** ; **ni l'un ni l'autre ne porte le plafond de détention**. Aucune disposition de l'AUSCGIE n'a pu être visée avec certitude comme fondement du plafond de 10 %, du blocage transactionnel dur et des alertes graduées à 8 % et 9,5 %. Tant que l'hypothèse n'est pas levée par le conseil juridique béninois, le plafond est traité comme une **limite statutaire et prudentielle paramétrable** de Ekanbonou SA, sa référence d'article statutaire étant obligatoire et affichée ; il ne peut être présenté à l'écran ni dans un message d'erreur comme une prescription de l'art. 640 ou de l'art. 542. Reprise au §13, ligne H-22.

---

#### UC-B-17 — Contre-passer ou rectifier une écriture

- **Acteur** : `SEC_GEN` prépare, `PDG` valide et signe. Sprint : **S1**.
- **Scénario nominal** : sélection de l'écriture erronée ; saisie d'un motif obligatoire ; le système génère une écriture inverse (mêmes comptes, quantités opposées, **même `effective_date`**, `recorded_at` = maintenant), référençant l'écriture corrigée ; puis, le cas échéant, l'écriture rectificative correcte. Les deux nouvelles écritures reçoivent leurs propres numéros d'ordre.
- **Interdit** : `UPDATE`, `DELETE`, réordonnancement, réutilisation d'un numéro d'ordre (esprit de l'art. 135 et logique du numéro d'ordre de l'art. 746-1).
- **RG** : RG-B-48, RG-B-49.

```gherkin
Scénario: Une correction est une contre-passation, pas une modification
  Etant donné une écriture n° 1 320 inscrivant à tort 500 actions au lieu de 50, avec date d'effet au 12/05/2027
  Quand le PDG valide la rectification
  Alors une écriture n° 1 321 est créée avec une quantité de moins 500 et une date d'effet au 12/05/2027
  Et une écriture n° 1 322 est créée avec une quantité de 50 et une date d'effet au 12/05/2027
  Et l'écriture n° 1 320 demeure lisible et inchangée dans le registre

Scénario: Le registre restitué à une date de connaissance antérieure ignore la correction
  Etant donné la contre-passation enregistrée le 20/05/2027
  Quand j'interroge le registre à la date de valeur du 15/05/2027 et à la date de connaissance du 18/05/2027
  Alors la position affichée est de 500 actions
  Et quand j'interroge à la même date de valeur et à la date de connaissance du 25/05/2027, elle est de 50 actions
```

---

#### UC-B-18 — Consulter le registre et une position à date

- **Acteur** : tous profils internes, `CAC`, `SHAREHOLDER` (ses lignes). Sprint : **S1**.
- **Scénario nominal** : sélection d'une **date de valeur** et d'une **date de connaissance** (par défaut : aujourd'hui / maintenant) ; affichage du registre chronologique avec les mentions de l'art. 746-1, et de la table des positions dérivées. Filtres par actionnaire, catégorie, nature d'opération. Comparaison entre deux dates (delta de positions).
- **RG** : RG-B-50 (toute restitution est une fonction pure et déterministe de (registre, règles versionnées, date de valeur, date de connaissance)).

---

#### UC-B-19 — Produire l'export certifié annuel du registre et la déclaration des dirigeants

- **Acteur** : `SEC_GEN` produit, `PDG` signe, `CAC` consomme. Sprint : **S2**.
- **Scénario nominal** : génération d'un PDF/A du registre arrêté à la date de clôture, avec toutes les mentions de l'art. 746-1, la signature de chaque écriture, l'empreinte de la chaîne de hachage et le sceau d'horodatage ; génération du modèle de **déclaration des dirigeants** attestant de la tenue conforme, destinée à être annexée au rapport du CAC (art. 746-2) ; mise à disposition du `CAC` dans son espace, avec journalisation de la remise.
- **RG** : RG-B-51, RG-F-01.

---

#### UC-B-20 — Enregistrer un démembrement ou une indivision

- **Acteur** : `SEC_GEN`, `PDG` signe. Sprint : **S3**.
- Création d'une entité `dismemberment` (usufruitier, nu-propriétaire, origine, dates) ou `undivided_ownership` (indivisaires, quotes-parts exactes, mandataire unique **choisi parmi les indivisaires**, art. 127 — RG-A-15, RG-B-56).

**Routage du droit de vote en cas de démembrement — règle légale, non paramétrable par défaut (art. 128 AUSCGIE, RG-B-55).** L'art. 128 dispose : « À défaut de clause contraire des statuts, si une action ou une part sociale est grevée d'un usufruit, le **droit de vote appartient au nu-propriétaire**, sauf pour les décisions concernant l'**affectation des bénéfices** où il est réservé à l'**usufruitier**. » Le défaut retenu par le système est donc, sans exception :

| Objet du vote | Titulaire du droit de vote par défaut |
|---|---|
| **Toutes** les résolutions, ordinaires comme extraordinaires — approbation des comptes, nomination et révocation des administrateurs, conventions réglementées, modifications statutaires, etc. | **Nu-propriétaire** |
| Résolutions portant **affectation des bénéfices** (affectation du résultat, mise en distribution, dotation de réserves sur le bénéfice de l'exercice) | **Usufruitier** |

Le routage n'est **pas** un paramètre libre : le système ne permet de s'écarter de ce défaut que par **clause contraire expresse des statuts**, dont la **référence d'article statutaire est obligatoire, saisie et affichée** sur l'entité `dismemberment` et sur la feuille de présence. Sans référence statutaire renseignée, le défaut légal s'applique et n'est pas modifiable à l'écran. Motif : l'**art. 129-1 sanctionne de nullité** toute délibération prise en violation des dispositions régissant les droits de vote. Le classement d'une résolution dans la catégorie « affectation des bénéfices » est un attribut de la résolution, arrêté à la construction de l'ordre du jour (UC-D-01) et affiché au procès-verbal.

- **Routage des autres droits**, paramétrable dans les limites du droit civil de l'usufruit et des statuts : **dividende ordinaire à l'usufruitier** (fruit), **distribution de réserves au nu-propriétaire** (produit du capital) — RG-C-18, règle indépendante de la règle de vote ; **DPS au nu-propriétaire**, avec faculté de substitution de l'usufruitier si le nu-propriétaire n'a ni souscrit ni vendu ses droits **8 jours au moins** avant l'expiration du délai (art. 581-585, règle expresse de l'AUSCGIE).
- **Modèle de comptes — arbitrage tranché (RG-B-58)** : le démembrement **ne crée aucun second compte porteur de quantité**. La quotité démembrée reste sur **un seul compte `HOLDING`**, et le démembrement est constaté par un **mouvement non quantitatif de nature `DISMEMBERMENT`** (M-01, RG-B-57) — zéro `movement_line` —, dont l'effet est porté par la table dédiée, chaînée et rattachée au mouvement :

  ```
  dismemberments (movement_id, account_id, quantity,
                  usufruct_party_id, bare_owner_party_id,
                  start_date, end_date, statutory_clause_ref)
  ```

  La levée du démembrement (réunion, décès de l'usufruitier, cession conjointe) est un mouvement `DISMEMBERMENT_RELEASE`, également non quantitatif.

  **Motif de l'arbitrage.** Le modèle antérieur — « deux comptes distincts de `right_nature` différente **sur la même quotité** » — était inimplémentable, l'énumération des types de `securities_account` de M-01 étant limitative et `right_nature` n'étant qu'un attribut : les deux comptes auraient été de type `HOLDING`, avec trois conséquences fatales. (1) L'identité de bouclage de RG-B-54 `solde(ISSUANCE) + solde(HOLDING) + solde(TREASURY) + solde(CANCELLATION) + solde(ESCROW) + solde(TRANSIT) = 0` devenait fausse d'exactement la quantité démembrée, portée deux fois en `HOLDING` : ce contrôle étant vérifié **en transaction** et par le job nocturne avec **gel des inscriptions** (CL-B-10), le système se serait gelé lui-même dès la première inscription d'usufruit. (2) `actions(p)` de RG-B-52 double-comptait les actions démembrées à l'échelle de la population, donc `Σ actions(p) ≠ D_CAPITAL` et tous les pourcentages de capital et franchissements de seuil de M-12 devenaient faux. (3) Aucune nature de mouvement ne permettait d'**inscrire** la création du démembrement : elle ne pouvait pas figurer dans la famille quantitative (`+q` sur l'usufruit et `+q` sur la nue-propriété donnent `SUM = +2q`, violation de M-02) et ne figurait pas dans la liste **fermée** des mouvements non quantitatifs.

  L'option alternative — deux comptes `HOLDING` dont un seul porte la quantité — a été **écartée** : elle interdirait à l'usufruitier de voter sur l'affectation des bénéfices, en violation de l'art. 128 et de RG-B-55.

- **Conséquences propagées** : le **routage du droit de vote** de RG-B-55 se fait par **lecture de `dismemberments`** résolution par résolution, **jamais** par sélection d'un compte ; `actions(p)` de RG-B-52 reste le solde des seuls comptes `HOLDING`, **sans double compte** ; la feuille de présence et le corps électoral (UC-D-02) distinguent les qualités `USUFRUIT` / `NUE_PROPRIÉTÉ` par lecture de la même table. **Test pgTAP obligatoire** : après inscription d'un démembrement, `SUM(soldes par type de compte) = 0` par catégorie **et** `Σ actions(p) = D_CAPITAL`.

### 2.4 Règles de gestion du module B

#### 2.4.1 Paramétrage et capital

| ID | Règle |
|---|---|
| RG-B-01 | La valeur nominale est un entier XOF strictement positif (art. 387 al. 2, 750, 906). Toute valeur décimale est rejetée. |
| RG-B-02 | `capital_social = Σ(quantité en circulation × nominal en vigueur à la date)`, en entiers. Le capital ne peut être < 10 000 000 XOF (art. 387). Le seuil est 100 000 000 XOF en cas d'APE ou de cotation (art. 824) ; le paramètre `is_public_offering` conditionne le seuil appliqué. |
| RG-B-03 | Seuls les paramètres pour lesquels l'AUSCGIE écrit expressément « les statuts peuvent » sont configurables. Tout autre paramètre légal (quorums, majorités, délais de convocation, réserve légale, délais de paiement) est **codé en dur** et non paramétrable (art. 2 : toute clause statutaire contraire est réputée non écrite). |
| RG-B-04 | Toute règle de catégorie (nominal, coefficient de voix, éligibilité au vote double, rang de dividende) est versionnée par `daterange` sans chevauchement. Un calcul à la date `d` utilise la version telle que `period @> d`. |
| RG-B-05 | Les actions de préférence **sans aucun droit de vote** ne peuvent représenter plus de **50 %** du capital social (art. 778-1). Contrôle bloquant en transaction à chaque émission ou conversion. Alerte à 45 %. |
| RG-B-06 | Toutes les actions de Ekanbonou SA sont **nominatives** (art. 748-1, société non cotée et hors dépositaire central). La forme au porteur est structurellement indisponible dans le paramétrage. |

#### 2.4.2 Ledger et intégrité

| ID | Règle |
|---|---|
| RG-B-07 | Chaque mouvement respecte `SUM(quantity) = 0` sur ses lignes (contrôle différé au COMMIT). |
| RG-B-08 | Aucun compte `HOLDING`/`TREASURY`/`ESCROW` ne présente de solde négatif à aucune date de valeur ; le compte `ISSUANCE` a un solde ≤ 0. |
| RG-B-09 | `registry_number` est continu et sans trou par société, attribué par compteur transactionnel verrouillé. |
| RG-B-10 | Chaque mouvement porte la référence de l'acte justificatif et l'empreinte SHA-256 du document archivé. Un mouvement sans pièce est refusé, sauf natures `INITIAL_ISSUANCE` en mode reprise et `CORRECTION` (qui portent un motif). |

#### 2.4.3 Souscription et libération

| ID | Règle |
|---|---|
| RG-B-11 | Le capital doit être entièrement souscrit avant signature des statuts (art. 388) ; contrôle appliqué à la reprise. |
| RG-B-12 | Toute action de numéraire est libérée d'**au moins un quart** du nominal à la souscription (art. 389, 774). Contrôle : `paid_up_xof × 4 ≥ nominal_value_xof × quantity`. |
| RG-B-13 | Le solde est appelé dans un délai maximum de **3 ans**, courant à compter de l'**immatriculation au RCCM** pour les actions de constitution (art. 389) et à compter de la **date de souscription** pour les souscriptions ultérieures (art. 774). Deux échéanciers distincts, jamais confondus. |
| RG-B-14 | Tant que le capital n'est pas intégralement libéré : interdiction d'augmenter le capital autrement que par apports en nature, et interdiction d'émettre des obligations (art. 389). |
| RG-B-15 | Les actions de numéraire non intégralement libérées restent nominatives et ne sont pas négociables (art. 389, 761). Sanction pénale art. 888 — le système bloque toute qualification de « négociation ». |
| RG-B-16 | Le DPS est irréductible et proportionnel (art. 573, 757). Le droit à titre réductible n'existe que si l'AG l'a expressément décidé (art. 575). |
| RG-B-17 | Le délai d'exercice du DPS est ≥ **20 jours** à compter de l'ouverture de la souscription (art. 577). |
| RG-B-18 | La suppression du DPS n'est valable qu'au profit de bénéficiaires nommément désignés, sur rapport indiquant motifs, attributaires, nombre d'actions par attributaire, taux d'émission et bases de détermination (art. 586, 758, 588). |
| RG-B-19 | L'augmentation doit être réalisée dans les **3 ans** de l'AG qui l'a décidée (art. 571) ; une délégation de compétence est bornée à **24 mois** (art. 567-1). |
| RG-B-20 | Tout rompu produit une ligne explicite (vente, indemnisation ou arrondi inférieur documenté). Aucun arrondi silencieux de quantité n'est autorisé. |
| RG-B-21 | Une libération ne modifie **jamais** une quantité. Elle est enregistrée comme un `movement` de nature `PAID_UP_INCREASE`, **mouvement non quantitatif** au sens de M-01/M-02 : **zéro `movement_line`** — le modèle n'admet aucune ligne de quantité nulle — et exactement une entrée `paid_up_entries (movement_id, lot_id, paid_up_delta_xof)`, chaînée et numérotée au registre comme tout mouvement. Aucun type de compte de suivi de libération n'existe : l'énumération des `securities_account` de M-01 est limitative. |
| RG-B-22 | Imputation FIFO des versements sur les lots les plus anciens du même actionnaire et de la même catégorie. |
| RG-B-23 | Une action devient négociable lorsque `paid_up_xof = nominal_value_xof × quantity` **et** que la société est immatriculée (ou la mention modificative inscrite après augmentation) — art. 759, 761. |
| RG-B-24 | Défaut de libération : suspension des droits **uniquement** après (a) mise en demeure notifiée avec preuve de réception et (b) écoulement d'un mois sans effet (art. 775). Toute suspension anticipée est bloquée. |
| RG-B-25 | Les actions suspendues au titre de l'art. 775 sont déduites du quorum et des majorités, et leurs droits au dividende et DPS sont suspendus jusqu'au paiement, sans rétroactivité sur les assemblées et distributions déjà arrêtées. |

#### 2.4.4 Conditions de validité d'une cession (bloc central)

**RG-B-26** — Une cession est **valide et inscriptible** si et seulement si **toutes** les conditions suivantes sont satisfaites à la date de valeur `d` :

1. `quantity > 0` et entière.
2. Le cédant existe et est vivant à `operation_date` (sinon UC-B-10).
3. Le cessionnaire existe et dispose d'un **domicile renseigné** (art. 746-1 2°), **seule condition d'identification exigée pour l'inscription**. Aucun état du dossier KYC ne bloque jamais l'inscription au registre. Trois cas, tranchés sans ambiguïté :
   - **pièce valide** : inscription nominale, compte-titres à l'état `KYC_OK` ;
   - **pièce expirée** : inscription nominale ; alerte de conformité LBC/FT `KYC_STALE` (RG-A-06) et délai de régularisation de 90 jours ; **jamais de refus** ;
   - **aucune pièce archivée — cessionnaire entrant** : l'inscription est **réalisée** et le compte-titres du cessionnaire est **ouvert à l'état `KYC_PENDING`** ; la **propriété est inscrite et opposable** (art. 744-1) ; la **position est gelée en sortie** (aucune cession, aucun nantissement, aucun paiement de dividende — le montant est **consigné**, non redistribué) jusqu'à régularisation, sous **90 jours** ; le droit de vote n'est **jamais** supprimé. La levée du gel est automatique à l'archivage d'une pièce recevable.
   Le **blocage** de l'inscription elle-même n'est possible que sur **décision LBC/FT motivée, nominative et tracée du `PDG`**, notifiée aux parties. Motif de cette rédaction : l'art. 744-1 fait de l'inscription en compte l'acte qui **opère** le transfert de propriété, et les limitations à la transmission sont énumérées **limitativement** aux art. 764 à 771-3 ; refuser l'inscription pour un motif administratif priverait le cessionnaire de sa propriété et engagerait la responsabilité de la société. La rédaction antérieure était contradictoire : elle écartait le blocage puis le réintroduisait par l'ouverture du compte-titres, alors que dans le cas le plus fréquent — cession au profit d'un **nouvel** actionnaire — l'inscription exige précisément cette ouverture.
4. `available(cédant, classe, d) ≥ quantity`, où :
   - `position(cédant, classe, d)` = **solde du seul compte `HOLDING`** du cédant pour la catégorie et le `right_nature` considérés, à la date de valeur `d` (définition alignée sur RG-B-52). Les actions sous séquestre sont portées sur un compte **`ESCROW`** distinct (UC-B-12) et les actions annulées sur `CANCELLATION` : elles ne sont **déjà plus** dans `position`.
   - `available = solde(HOLDING) − pledged(d) − in_transit(d)`, où `pledged(d)` = quantité grevée par un nantissement actif (`encumbrances`) et `in_transit(d)` = quantité portée sur le compte **`TRANSIT`** du cédant, c'est-à-dire les quantités engagées par un mouvement déjà signé mais dont la date de valeur n'est pas atteinte.
   - Le séquestre n'est **pas** soustrait une seconde fois : le retrancher de `available` sous-évaluerait la quotité cessible et provoquerait le rejet à tort de cessions parfaitement valides (E1 de UC-B-06, CL-B-01).
   - Le terme `pending_transfers`, non défini, est **supprimé** : un mouvement à l'état `DRAFT` n'a aucun effet sur la disponibilité (les contrôles sont de toute façon rejoués à la signature, RG-B-42) ; seul un engagement matérialisé sur `TRANSIT` réduit le disponible.
5. Le contrôle de solde M-03 passe sur **toute** la série chronologique du compte cédant, y compris pour une date d'effet antérieure à des mouvements déjà inscrits.
6. `operation_date ≤ effective_date`.
7. Un acte constatant la cession par écrit est référencé (art. 763-1), avec son empreinte SHA-256.
8. Si les actions ne sont pas entièrement libérées : la cession est qualifiée `CIVIL_TRANSFER` (jamais « négociation »), et l'engagement de libération est transféré avec mention de la solidarité de l'art. 777.
9. Si une clause d'inaliénabilité statutaire ou extrastatutaire est en cours **et** que la mutation n'est pas exclue par l'art. 765 : refus (clause statutaire) ou avertissement bloquant à lever par `PDG` (clause extrastatutaire, RG-B-39).
10. Si une clause d'agrément s'applique : statut du dossier ∈ {`GRANTED`, `DEEMED_GRANTED`} (UC-B-07).
11. Si une clause de préemption s'applique : délai de préemption expiré ou renonciations obtenues (UC-B-08).
12. Les conditions 9, 10 et 11 sont **neutralisées** si la mutation est une succession, une liquidation de communauté entre époux, ou une cession au conjoint, à un ascendant ou à un descendant (art. 765), la qualité étant justifiée par une pièce d'état civil référencée.
13. La formalité d'opposabilité à la société est renseignée ou le mouvement est marqué `ENFORCEABILITY_PENDING` (RG-B-30).
14. L'écriture est signée par le représentant légal ou son délégué (RG-B-40).

| ID | Règle |
|---|---|
| RG-B-27 | Le **transfert de propriété** résulte de l'inscription au compte du cessionnaire (art. 744-1). La date de signature de l'acte n'a aucun effet translatif dans le système. |
| RG-B-28 | Trois dates distinctes sont obligatoires : `operation_date` (acte), `effective_date` (accord des parties notifié à la société = date d'inscription en compte), `recorded_at` (enregistrement système). Deux dates dérivées sont enregistrées : `enforceable_vs_company_date` et `enforceable_vs_third_parties_date`. |
| RG-B-29 | L'opposabilité **à la société** résulte de l'une des trois formalités de l'art. 763-1 ; l'opposabilité **aux tiers** exige en outre la publicité au RCCM. |
| RG-B-30 | Tant que `enforceable_vs_company_date` est nulle, le cessionnaire ne peut exercer ni le droit de vote ni le droit au dividende ; le registre porte la mention correspondante. |
| RG-B-31 | Une position ne peut être cédée au-delà de la quotité libre de tout grèvement. |
| RG-B-32 | Les clauses d'agrément, de préemption et d'inaliénabilité sont **inopposables** aux mutations de l'art. 765 (succession, liquidation de communauté entre époux, cession au conjoint, à un ascendant ou à un descendant). |
| RG-B-33 | L'ancienneté d'inscription nominative (base du vote double) est **réinitialisée** par tout transfert de propriété ou conversion au porteur, **sauf** transfert par succession, liquidation de communauté entre époux ou donation entre vifs au profit d'un conjoint ou d'un parent au degré successible (art. 545, 753). Le drapeau `preserves_seniority` porte cette exception. |
| RG-B-34 | Imputation FIFO des sorties sur les lots. La convention est figée : toute modification ultérieure serait une rupture d'interprétation du vote double et exige une décision documentée. |
| RG-B-35 | Une clause d'inaliénabilité n'est valable que si sa durée est ≤ **10 ans** et qu'elle est justifiée par un motif sérieux et légitime (art. 765-1). Le paramétrage refuse toute durée supérieure. |
| RG-B-36 | La demande d'agrément est recevable si elle mentionne nom, prénoms, qualité et adresse du cessionnaire, le nombre d'actions et le **prix offert** (art. 767). À défaut, le compteur de 3 mois n'est pas armé. |
| RG-B-37 | Trois compteurs automatiques : (a) 3 mois de silence sur la demande = agrément acquis (art. 768) ; (b) 3 mois après refus pour organiser le rachat, à défaut agrément réputé donné (art. 769, 771) ; (c) prorogation maximale de 3 mois en cas d'expertise (art. 771). |
| RG-B-38 | Le cédant est exclu du vote, du quorum et de la majorité de la résolution d'agrément, y compris lorsqu'il est administrateur et que la décision appartient au conseil (art. 766). |
| RG-B-39 | Violation d'une clause **statutaire** de transmission = nullité de plein droit affichée comme telle. Violation d'une clause **extrastatutaire** = nullité subordonnée à la preuve de la connaissance du cessionnaire : le système affiche « cession contestable », jamais « cession nulle ». |

#### 2.4.5 Signature, grèvements, intégrité

| ID | Règle |
|---|---|
| RG-B-40 | Aucune écriture n'entre au registre sans signature nominative du représentant légal ou de son délégué (art. 746-1 in fine). L'horodatage système n'est pas une signature. |
| RG-B-41 | La délégation de signature est bornée dans le temps et par nature de mouvement, révocable, et sa référence figure sur chaque écriture concernée. |
| RG-B-42 | Les contrôles de validité sont rejoués au moment de la signature ; un changement d'état intervenu entre la saisie et la signature invalide la signature. |
| RG-B-43 | Chaque écriture porte `previous_hash` et `hash` ; la chaîne est vérifiée quotidiennement de bout en bout et ancrée à l'extérieur (horodatage RFC 3161). Un écart déclenche une alerte de sécurité de sévérité maximale à `PDG`, `CAC` et `ADMIN_SYS`. |
| RG-B-44 | Un nantissement est un **grèvement** : il ne déplace aucune quantité et ne crée aucune position au nom du créancier. |
| RG-B-45 | Le droit de vote attaché aux actions nanties appartient au propriétaire constituant (art. 540). |
| RG-B-46 | Le silence de la société pendant **3 mois** sur un projet de nantissement vaut consentement (art. 773) ; le consentement emporte agrément du cessionnaire en cas de réalisation forcée (art. 772). |
| RG-B-47 | Le nantissement et le séquestre sont inscrits au registre au même titre que le transfert et la conversion (art. 746-1). |
| RG-B-48 | Aucune écriture n'est modifiable ni supprimable ; toute correction est une contre-passation référencée et motivée, portant la même `effective_date` que l'écriture corrigée. |
| RG-B-49 | Les numéros d'ordre ne sont jamais réutilisés ni réordonnés. |
| RG-B-50 | Toute restitution (position, participation, voix) est une fonction pure et déterministe de (registre, règles versionnées, date de valeur, date de connaissance). Un recalcul à dix ans d'intervalle produit un résultat identique au XOF près. |
| RG-B-51 | L'export annuel certifié du registre inclut : les mentions de l'art. 746-1 pour chaque écriture, l'identité du signataire, l'empreinte de chaîne, le sceau d'horodatage, et un cartouche de vérification. |
| RG-B-54 | **Annulation d'actions et bouclage du plan de comptes.** Toute annulation d'actions (réduction de capital UC-B-15, regroupement UC-B-14 décrit comme « annulation + émission », annulation d'actions propres UC-B-16) DOIT débiter le compte détenteur (`HOLDING` ou `TREASURY`) et **créditer le compte `CANCELLATION`**, sans jamais toucher `ISSUANCE`. Il en résulte l'identité, vérifiée **en transaction** et par le **job nocturne** de réconciliation : `solde(ISSUANCE) + solde(HOLDING) + solde(TREASURY) + solde(CANCELLATION) + solde(ESCROW) + solde(TRANSIT) = 0` à toute date de valeur, par catégorie. Tout écart déclenche une alerte critique `PDG`/`CAC`/`ADMIN_SYS` et le gel des inscriptions (CL-B-10). |
| RG-B-55 | **Démembrement — droit de vote (art. 128 AUSCGIE).** À défaut de clause contraire des statuts, le droit de vote attaché à une action grevée d'usufruit appartient au **nu-propriétaire** pour **toutes** les résolutions, et à l'**usufruitier** pour les seules décisions concernant l'**affectation des bénéfices**. Toute dérogation exige une clause statutaire expresse dont la **référence d'article est obligatoire, enregistrée et affichée** ; à défaut de référence, le défaut légal s'applique et n'est pas modifiable. Le moteur de voix (RG-B-53) et le corps électoral (UC-D-02) routent le droit de vote résolution par résolution selon l'attribut `profit_allocation` de la résolution. Contrôle testable : pour toute résolution non marquée `profit_allocation`, aucune voix issue d'un compte de `right_nature = USUFRUCT` n'entre au numérateur, sauf clause statutaire référencée. Fondement de la sanction : **art. 129-1**, nullité de toute délibération prise en violation des dispositions régissant les droits de vote. |
| RG-B-56 | **Indivision — représentation (art. 127 AUSCGIE).** À défaut de clause contraire des statuts, les copropriétaires d'une action indivise sont représentés par un **mandataire unique choisi parmi les indivisaires** ; en cas de désaccord, le mandataire est **désigné par la juridiction compétente** à la demande de l'indivisaire le plus diligent, et cette décision est enregistrée comme désignation régulière. Le système refuse la désignation d'un mandataire non indivisaire sans clause statutaire référencée. Il n'existe **aucun** état privant l'indivision de son droit de vote : à défaut de mandataire, l'état est `MANDATAIRE_NON_DESIGNE — voie judiciaire ouverte`, avec alerte et blocage du **seul émargement**. Fondements de la sanction : art. 129-1 (nullité) et **art. 891-3** (sanction pénale du fait d'empêcher un actionnaire de participer à une assemblée). |
| RG-B-57 | **Mouvements non quantitatifs.** Les natures `PAID_UP_INCREASE`, `PLEDGE`, `PLEDGE_RELEASE`, `RIGHTS_ROUTING_CHANGE`, **`DISMEMBERMENT` et `DISMEMBERMENT_RELEASE`** produisent un `movement` sans aucune `movement_line` (M-01, M-02), leur effet étant porté par une table dédiée (`paid_up_entries`, `encumbrances`, `rights_routings`, **`dismemberments`**) rattachée au mouvement, chaînée et numérotée au registre. Aucune `movement_line` de quantité nulle n'est jamais créée, et aucun type de compte hors de l'énumération limitative de M-01 n'est jamais référencé. Contrôle testable : `SELECT` sur `movement_line` où `quantity = 0` retourne toujours zéro ligne. |
| RG-B-58 | **Démembrement — modèle de comptes.** Le démembrement **ne crée aucun compte porteur de quantité** : la quotité démembrée demeure sur **un seul** compte `HOLDING` et le démembrement est constaté par un mouvement non quantitatif `DISMEMBERMENT` dont l'effet est porté par `dismemberments (movement_id, account_id, quantity, usufruct_party_id, bare_owner_party_id, start_date, end_date, statutory_clause_ref)`. Le routage du droit de vote de RG-B-55 et le routage du dividende de RG-C-18 s'obtiennent par **lecture de cette table**, jamais par sélection d'un compte. Contrôles testables (pgTAP) : après inscription d'un démembrement, (a) l'identité de bouclage de RG-B-54 reste satisfaite par catégorie, (b) `Σ actions(p) = D_CAPITAL`, (c) aucune ligne de `securities_account` de type hors énumération M-01 n'existe. |

#### 2.4.6 Calcul de la participation

**RG-B-52 — Pourcentage de détention.** Pour un actionnaire `p`, une date de valeur `d` et une date de connaissance `k` :

```
actions(p) = Σ des soldes des comptes HOLDING de p, tous rangs de droit confondus,
             calculés par positions_asof(société, d, k)
             -- un démembrement ne crée AUCUN second compte porteur de quantité
             --    (RG-B-58) : aucune action n'est jamais comptée deux fois.

D_EMIS_HIST = |solde(compte ISSUANCE)|            -- TOTAL HISTORIQUEMENT ÉMIS, indicateur
                                                  -- distinct, jamais un dénominateur

D_CAPITAL  = |solde(compte ISSUANCE)| − solde(compte CANCELLATION)
           = solde(HOLDING) + solde(TREASURY) + solde(ESCROW) + solde(TRANSIT)
           = actions EN CIRCULATION, auto-détention incluse (base du capital social)

D_DISTRIB  = D_CAPITAL − actions du compte TREASURY − actions dont le droit au dividende est suspendu (art. 775)
D_VOTE_AGO = Σ actions dont le coefficient de voix de la catégorie est > 0
             − actions TREASURY (art. 542)
             − actions suspendues art. 775
D_VOTE_AGE = D_CAPITAL − actions TREASURY − actions suspendues art. 775
             (les actions de préférence sans droit de vote y sont INCLUSES : art. 553 vise « les actions »)
```

**Pourquoi `D_CAPITAL` retranche `CANCELLATION`.** RG-B-54 impose que toute annulation d'actions (réduction de capital UC-B-15, regroupement UC-B-14, annulation d'actions propres UC-B-16) débite le détenteur et **crédite `CANCELLATION` sans jamais toucher `ISSUANCE`**. Par l'identité de bouclage de RG-B-54, `|solde(ISSUANCE)|` vaut donc le **total historiquement émis**, actions annulées comprises — exactement ce que M-11 interdit d'employer comme base du capital. Retenir `|solde(ISSUANCE)|` seul surévaluerait, dès la première annulation et du solde de `CANCELLATION` : le capital social publié sur des documents opposables (§6.4.1 mention 3, §6.4.3 pied de document), tout pourcentage de détention et tout franchissement de seuil (M-12), `D_DISTRIB` (assiette de dividende), `D_VOTE_AGE` (dénominateur du quorum AGE — un quorum surévalué au dénominateur fait **échouer à tort** une assemblée), la jauge d'auto-détention et la jauge d'ADP sans droit de vote (RG-B-05). **Test de non-régression obligatoire** : après une réduction de capital de `X` actions, `D_CAPITAL` diminue de `X`, `D_EMIS_HIST` est inchangé, et `capital_social = D_CAPITAL × nominal`.

**Indivision sans mandataire — numérateur seulement.** Les actions indivises dont aucun mandataire n'est désigné (RG-A-15, art. 127) **ne figurent jamais au numérateur** du quorum — personne ne peut émarger pour elles, et `suspendu(L) = 1` dans RG-B-53 met `voix(L) = 0` — mais **demeurent intégralement au dénominateur `D_VOTE_AGO` et `D_VOTE_AGE`**. Le numérateur du quorum est défini comme : *actions des titulaires ayant émargé ou réputés présents ; les actions indivises sans mandataire désigné n'y entrent jamais*. Les retrancher du **dénominateur** abaisserait celui-ci, déclarerait atteint un quorum qui ne l'est pas et ferait délibérer une AGO n'ayant pas réuni le quart des actions ayant droit de vote (art. 549), la délibération étant alors attaquable (art. 129-1). Cette lecture est celle de RG-A-15, CL-D-03 et CL-D-13. **Critère d'acceptation chiffré** — sur un même jeu de données : `D_VOTE_AGO = 1 000 000` actions ayant droit de vote, dont `40 000` indivises sans mandataire, et `260 000` actions ayant émargé (hors indivision). Traitement **correct** : numérateur `260 000`, dénominateur `1 000 000`, `4 × 260 000 = 1 040 000 ≥ 1 000 000` → quorum atteint de justesse. Traitement **fautif** (retrait au dénominateur) : dénominateur `960 000`, quorum déclaré atteint avec seulement `240 000` actions émargées (`4 × 240 000 = 960 000 ≥ 960 000`), alors que le seuil légal exige `250 000`. Un test compare les deux traitements et **échoue** si l'implémentation retient le second.

Le pourcentage de capital n'est jamais persisté ; il est affiché arrondi à 4 décimales et accompagné, à la demande, du rationnel exact `actions(p) / D_CAPITAL`. Tout test de seuil `S` utilise l'entier : `actions(p) × 100 ≥ S × D_CAPITAL`.

**RG-B-53 — Décompte des voix.** Pour un actionnaire `p`, une assemblée de type `T` et une date de référence `d` :

```
Pour chaque lot L détenu par p :
  coef_base(L)   = share_class_version(classe(L), d).voting_coefficient       -- 0 pour ADP sans DV
  double(L)      = 1 si toutes les conditions suivantes sont vraies, sinon 0 :
                     - les statuts prévoient le vote double (art. 544)
                     - la catégorie est éligible (share_class_version.double_vote_eligible)
                     - le lot est entièrement libéré
                     - nominative_entry_date(L) ≤ d − 2 ans, sans interruption
                     - le titulaire à d est le même que celui de l'inscription d'origine
  suspendu(L)    = 1 si art. 775 appliqué, ou compte TREASURY, ou indivision sans mandataire,
                     ou ENFORCEABILITY_PENDING
  voix(L)        = 0 si suspendu(L)
                   sinon quantité(L) × coef_base(L) × (2 si double(L) sinon 1)

voix_brutes(p)   = Σ voix(L)
voix(p)          = si T = AGO et plafond statutaire V défini (art. 543) : min(voix_brutes(p), V)
                   si T ∈ {AGE, SPECIALE} : voix_brutes(p)   -- art. 552 : aucune limitation opposable
```

Le système publie séparément **voix exerçables** (formule ci-dessus) et **voix théoriques** (sans les suspensions), et journalise la composition du calcul lot par lot pour audit.

### 2.5 Écrans du module B

| ID | Écran | Rôle | Données affichées | Actions | États | Règles par profil |
|---|---|---|---|---|---|---|
| EC-B-01 | Paramétrage société & catégories | Configuration légale | Mentions sociales, capital, catégories et leurs versions datées, paramètres statutaires avec référence d'article | Créer version, Publier, Simuler l'impact | vide / brouillon / publié / erreur de conformité | Édition `PDG` seul ; `CAC` lecture ; bandeau rouge listant les paramètres non modifiables (art. 2). |
| EC-B-02 | Registre des titres nominatifs | Restitution légale | Colonnes : n° d'ordre, date de l'opération, nature, ancien titulaire (nom, prénoms, domicile), nouveau titulaire, catégorie, nombre de titres, valeur nominale, numéros d'ordre des titres, signataire, date de signature, empreinte | Filtrer, Choisir date de valeur / de connaissance, Exporter PDF/A certifié, Vérifier la chaîne | chargement / registre / vide (avant reprise) / chaîne corrompue (bandeau critique) | `SHAREHOLDER` : ses écritures uniquement. `CAC` : tout + bouton « Export horodaté » + « Déclaration des dirigeants ». |
| EC-B-03 | Saisie d'un mouvement | Instruction | Formulaire par nature ; panneau de contrôles en temps réel (position brute, grevée, disponible) ; prévisualisation des lignes en partie double | Enregistrer brouillon, Contrôler, Soumettre à signature | vide / saisie / contrôles OK / contrôles en échec (liste des RG violées) / soumis | `SEC_GEN`, `DIR_FIN` selon nature. `CAC` : lecture des brouillons. |
| EC-B-04 | Fiche position actionnaire | Analyse | Position par catégorie, par lot (date d'entrée nominative, jouissance, fraction libérée, éligibilité vote double), grèvements, historique des mouvements, % capital et % voix avec rationnel exact | Éditer certificat, Simuler une cession, Voir l'historique | chargement / complet / actionnaire sans position | `SHAREHOLDER` : sa fiche. |
| EC-B-05 | File de signature | Contrôle légal | Écritures en attente, résumé des six mentions de l'art. 746-1, contrôles rejoués, délégation applicable | **Signer (WebAuthn/TOTP)**, Signer en lot, Rejeter avec motif | vide / en attente / signature en cours / échec de contrôle / **facteur cryptographique non enrôlé (action désactivée)** | `PDG` et délégués uniquement. Aucune action de signature par OTP SMS n'existe à l'écran (RG-T-07). |
| EC-B-06 | Opérations sur capital | Pilotage | Augmentations, réductions, divisions, rachats ; échéanciers légaux ; état des souscriptions ; jauge du plafond d'auto-détention et du plafond d'ADP sans DV | Créer, Ouvrir souscription, Clôturer, Constater | vide / en cours / clôturée / non réalisée | `DIR_FIN`, `PDG`. |
| EC-B-07 | Dossiers d'agrément et de préemption | Suivi des délais | Liste des dossiers, compteurs à rebours des trois délais légaux, pièces, décisions | Enregistrer demande, Notifier décision, Enregistrer expertise, Renoncer | vide / en cours / agréé / refusé / réputé agréé / expiré | `SEC_GEN`, `PDG` ; `SHAREHOLDER` cédant : son dossier. |
| EC-B-08 | Grèvements | Sûretés | Nantissements et séquestres actifs, quantités grevées, créanciers, routage des droits, dates | Inscrire, Mainlevée, Modifier routage | vide / liste / conflit de quotité | `SEC_GEN`, `PDG`. |
| EC-B-09 | Libérations et appels de fonds | Trésorerie | Échéanciers art. 389 et art. 774, fractions libérées par lot, retards, MED en cours et compteurs d'un mois | Créer appel, Enregistrer versement, Émettre MED, Constater suspension | vide / à jour / en retard / en défaut | `DIR_FIN`, `PDG`. |
| EC-B-10 | Contre-passation | Correction | Écriture d'origine, motif, prévisualisation des écritures inverse et rectificative | Préparer, Soumettre à signature | — | `SEC_GEN` prépare, `PDG` signe. |

### 2.6 Cas limites et pièges — module B

| ID | Situation | Comportement attendu |
|---|---|---|
| CL-B-01 | Cession portant sur plus d'actions que détenues | Rejet avant enregistrement, avec ventilation position brute / nantie / séquestrée / en transit / disponible. Jamais de solde négatif toléré, même transitoire. |
| CL-B-02 | Mouvement antidaté rendant un solde négatif à une date intermédiaire alors que le solde final reste positif | Rejet par le contrôle de série chronologique complète (fonction fenêtre), pas seulement du solde courant. |
| CL-B-03 | Actionnaire décédé, cession signée avant le décès mais inscrite après | Inscription possible si l'acte est antérieur au décès et que la date d'effet convenue lui est également antérieure ; sinon voie successorale. Contrôle explicite `operation_date < death_date`. |
| CL-B-04 | Actions nanties, cession du solde libre | Autorisée à concurrence de la quotité libre ; le nantissement demeure inchangé sur les actions grevées. |
| CL-B-05 | Nantissement réalisé (défaut du débiteur) | Le transfert au créancier ou à l'adjudicataire est un mouvement `TRANSFER` ordinaire, soumis à agrément **sauf** si la société avait consenti au nantissement (art. 772). |
| CL-B-06 | Division du nominal avec rompus | Traitement obligatoire déclaré à l'avance ; production de lignes explicites d'indemnisation ; invariant `nominal × quantité` contrôlé avant et après. |
| CL-B-07 | Deux inscriptions concurrentes sur la même position | Sérialisation par le verrou du compteur de registre ; la seconde transaction rejoue ses contrôles et échoue si la position est devenue insuffisante. |
| CL-B-08 | Actionnaire détenant à la fois en pleine propriété et en usufruit | Comptes distincts par `right_nature` ; agrégation au moment du calcul ; la feuille de présence distingue les qualités. |
| CL-B-09 | Auto-détention franchissant 10 % | Blocage transactionnel de l'acquisition ; alertes à 8 % et 9,5 % ; les actions propres restent dans le capital émis mais sortent des voix et du quorum (**art. 542**) et de l'assiette de distribution (**art. 640**). Le **plafond de 10 %** lui-même est une limite **statutaire et prudentielle paramétrable**, non visée par l'art. 640 ni par l'art. 542 — **HYPOTHÈSE À VALIDER (H-22)**, UC-B-16. |
| CL-B-10 | Chaîne de hachage rompue détectée par le contrôle quotidien | Bandeau critique sur EC-B-02, alerte immédiate `PDG`/`CAC`/`ADMIN_SYS`, gel des inscriptions jusqu'à investigation, restauration PITR comparée à l'ancrage externe. |
| CL-B-11 | Actionnaire disparu du registre par cession totale puis revenu par acquisition | Le compte-titres est réutilisé ; l'ancienneté du vote double repart de zéro pour les nouveaux lots ; l'historique reste continu. |
| CL-B-12 | Cession dont la date d'effet est postérieure à la record date d'une AG convoquée | La cession est enregistrable, mais le corps électoral figé prévaut : le cédant vote, le cessionnaire non (voir RG-D-05 et CL-D-04). Le système affiche un avertissement au moment de la saisie. |

---

## 3. Module C — Gestion des dividendes

### 3.1 Objectif et périmètre

Calculer, faire valider, répartir, payer et justifier les distributions de dividendes dans le respect strict des articles 142 à 146, 546 2°, 640, 754 à 756 et 775 de l'AUSCGIE, avec une arithmétique entière exacte et une traçabilité totale.

Périmètre : saisie des agrégats comptables de l'exercice ; calcul du bénéfice distribuable ; dotation à la réserve légale ; proposition d'affectation ; résolution d'AG ; génération des lignes bénéficiaires ; retenue à la source ; bordereaux ; export comptable et bancaire ; rapprochement des paiements ; dividendes non réclamés ; historique.

**Hors périmètre — décision explicite** : l'**acompte sur dividende** n'est pas implémenté. Le terme n'apparaît nulle part dans l'AUSCGIE ; l'art. 144 subordonne toute distribution à l'approbation préalable des états financiers et à la constatation de sommes distribuables ; la doctrine OHADA majoritaire conclut à son impossibilité, et le risque est la qualification de dividende fictif (art. 889, sanction pénale). Toute demande ultérieure d'acompte devra être placée derrière un avertissement juridique explicite et une validation par conseil béninois. **HYPOTHÈSE À VALIDER** si le client insiste.

### 3.2 Acteurs

`DIR_FIN` (préparation, calcul, exports, paiements), `PDG` (validation et soumission à l'AG), `SEC_GEN` (résolution et PV), `CAC` (consultation permanente, rapport), `SHAREHOLDER` (consultation de ses dividendes, bordereaux), `ADMIN_SYS` (aucun accès aux montants nominatifs).

### 3.3 Cas d'usage

---

#### UC-C-01 — Saisir les agrégats comptables de l'exercice

- **Acteur** : `DIR_FIN`. Sprint : **S2**.
- **Scénario nominal** : sélection de l'exercice clos ; saisie ou import (interface SYSCOHADA) des agrégats : résultat de l'exercice, report à nouveau (bénéficiaire ou déficitaire), pertes antérieures, réserve légale existante, réserves statutaires, réserves facultatives, réserves indisponibles, primes, capitaux propres, capital social à la clôture. Tous en entiers XOF.
- **Contrôles** : cohérence `capitaux propres` vs `capital + réserves` ; alerte bloquante si `capitaux propres < capital / 2` déclenchant le compte à rebours de 4 mois de l'art. 664 (voir UC-E-03).
- **RG** : RG-C-01, RG-C-02.
- **Audit** : `FINANCIALS_RECORDED` avec pièce (états financiers signés) et empreinte.

---

#### UC-C-02 — Calculer le bénéfice distribuable et la dotation à la réserve légale

- **Acteur** : `DIR_FIN`. Sprint : **S2**.
- **Scénario nominal** : le système applique la séquence contrôlée RG-C-03 → RG-C-06 et produit une **note de calcul** détaillée, ligne par ligne, avec le visa de chaque article de l'AUSCGIE appliqué.
- **Erreurs** : bénéfice distribuable ≤ 0 → aucune distribution possible, le système propose uniquement l'affectation en report à nouveau.
- **RG** : RG-C-03 à RG-C-08.

```gherkin
Scénario: La réserve légale se calcule après imputation des pertes antérieures
  Etant donné un résultat de l'exercice de 120 000 000 XOF
  Et des pertes antérieures de 20 000 000 XOF
  Et une réserve légale existante de 5 000 000 XOF pour un capital de 200 000 000 XOF
  Quand le système calcule la dotation à la réserve légale
  Alors la dotation minimale est de 10 000 000 XOF, soit un dixième de 100 000 000 XOF
  Et la note de calcul vise l'article 546 2° de l'AUSCGIE

Scénario: La dotation cesse au cinquième du capital
  Etant donné un capital de 200 000 000 XOF et une réserve légale de 38 000 000 XOF
  Et un résultat net de pertes antérieures de 100 000 000 XOF
  Quand le système calcule la dotation
  Alors la dotation retenue est de 2 000 000 XOF, plafonnée pour atteindre exactement 40 000 000 XOF
  Et aucune dotation supplémentaire n'est proposée les exercices suivants tant que le capital est inchangé

Scénario: Blocage d'une distribution portant les capitaux propres sous le capital augmenté des réserves indisponibles
  Etant donné des capitaux propres de 210 000 000 XOF, un capital de 200 000 000 XOF et des réserves non distribuables de 20 000 000 XOF
  Quand je propose une distribution de 5 000 000 XOF
  Alors la proposition est refusée
  Et le message cite l'article 143 dernier alinéa et la nullité de la délibération contraire
```

---

#### UC-C-03 — Élaborer la proposition d'affectation du résultat

- **Acteur** : `DIR_FIN` propose, `PDG` arrête. Sprint : **S2**.
- **Scénario nominal** :
  1. Le système présente la cascade : bénéfice distribuable → réserve légale (obligatoire) → réserves statutaires → premier dividende si les statuts le prévoient (art. 145) → réserves facultatives → dividende ordinaire → report à nouveau.
  2. L'utilisateur choisit le **mode** : `DPA` (dividende par action, mode recommandé et par défaut) ou `ENVELOPE` (enveloppe globale répartie).
  3. Il saisit la **date de référence** (positions retenues), la **date de détachement** le cas échéant et la **date de mise en paiement**, contrôlée ≤ clôture + 9 mois (art. 146).
  4. Simulation : le système calcule intégralement la répartition sans rien persister d'opposable et affiche les 20 premiers bénéficiaires, les totaux, le reliquat et les contrôles.
  5. Validation : l'affectation devient un projet de résolution transmis au module D.
- **Erreurs** : date de mise en paiement > clôture + 9 mois → rejet, avec possibilité d'enregistrer une **prorogation judiciaire** (décision de la juridiction compétente) comme donnée justificative, seule voie de dépassement.
- **RG** : RG-C-05 à RG-C-16.
- **Notifications** : aucune vers les actionnaires avant l'approbation par l'AG.

---

#### UC-C-04 — Faire approuver la distribution par l'assemblée

- **Acteur** : `SEC_GEN` (module D), `PDG`. Sprint : **S2**.
- **Règle centrale RG-C-09** : aucune distribution ne peut être générée sans (a) approbation des états financiers de synthèse par l'AGO et (b) constatation de l'existence de sommes distribuables, toutes deux matérialisées par des résolutions adoptées et un PV clos (art. 144). Toute distribution en violation est un **dividende fictif**, pénalement sanctionné (art. 889).
- Le système lie techniquement `distribution.resolution_id` à une résolution `ADOPTED` d'une assemblée dont le PV est `CLOSED`. Sans ce lien, la génération des lignes est refusée.

---

#### UC-C-05 — Générer les lignes de dividende

- **Acteur** : `DIR_FIN`. Sprint : **S2**. **Cas d'usage critique.**
- **Préconditions** : résolution adoptée, PV clos, date de référence définie.
- **Scénario nominal** :
  1. Le système fige le corps des bénéficiaires par `positions_asof(société, date_référence, now)`.
  2. Il exclut : les actions du compte `TREASURY` (art. 640), les actions dont le droit au dividende est suspendu au titre de l'art. 775, les actions sous séquestre sans routage (consignation).
  3. Il détermine le **bénéficiaire de paiement** par position : plein propriétaire ; usufruitier ou nu-propriétaire selon le routage du démembrement et la nature du dividende (ordinaire vs réserves) ; mandataire de l'indivision ; constituant ou créancier nanti selon la convention de nantissement.
  4. Il applique les tranches par **rang de catégorie** : dividende prioritaire des actions de préférence, arriérés cumulatifs, premier dividende (base = **nominal libéré**, art. 145, prorata temporis), puis dividende ordinaire.
  5. Il calcule le **prorata temporis** pour les actions émises en cours d'exercice à partir de la date de jouissance du lot (`base_i` de RG-C-15). La présence d'au moins un lot à jouissance partielle **bascule automatiquement** le mode `DPA` dans son régime **(b) avec prorata** (RG-C-12), qui a son propre total cible et son propre rang de reliquat ; le régime retenu est affiché sur la note de calcul et n'est pas un paramètre utilisateur.
  6. Il applique l'algorithme de répartition (RG-C-12 (a), RG-C-12 (b) ou RG-C-13 selon le mode et le régime) et calcule la **retenue à la source ligne par ligne**.
  7. Il vérifie l'invariant de bouclage (RG-C-14) et persiste la distribution à l'état `COMPUTED`.
- **Alternatifs** : recalcul possible tant que l'état est `COMPUTED` ; à partir de `APPROVED_FOR_PAYMENT`, tout recalcul est interdit et seule une distribution rectificative est possible.
- **Erreurs** : écart de bouclage non nul → transaction annulée, aucune ligne persistée, message indiquant l'écart exact en XOF.
- **Postconditions** : `dividend_line` figées, bordereaux générables.
- **RG** : RG-C-10 à RG-C-20.
- **Audit** : `DISTRIBUTION_COMPUTED` avec les paramètres d'entrée, le nombre de lignes, les totaux et l'empreinte du jeu de résultats (permet un recalcul contradictoire à dix ans).
- **Notifications** : après passage à `APPROVED_FOR_PAYMENT`, avis de mise en paiement à chaque bénéficiaire (e-mail + SMS), avec lien vers le bordereau.

```gherkin
Scénario: Répartition en mode dividende par action sans perte d'unité
  # Convention de rédaction, commune à tous les scénarios de dénominateur : on énonce d'abord
  # le TOTAL ÉMIS, puis les exclusions, puis le nombre AYANT DROIT, qui est la base du calcul.
  Etant donné une résolution fixant un dividende de 750 XOF par action
  Et 1 020 000 actions émises dont 20 000 auto-détenues, soit 1 000 000 d'actions ayant droit
  Quand je génère les lignes de dividende
  Alors le montant brut total est exactement 750 000 000 XOF
  Et aucun bénéficiaire ne présente d'écart d'arrondi
  Et l'invariant de bouclage RG-C-14 est vérifié : la somme des montants bruts est exactement égale au total cible de 750 000 000 XOF
  Et le solde non distribué du bénéfice distribuable est porté au report à nouveau sur une ligne explicite

Scénario: Répartition en mode enveloppe avec reliquat par plus forts restes
  Etant donné une enveloppe de 1 000 000 XOF à répartir entre 3 actionnaires détenant respectivement 1, 1 et 1 action sur 3
  Quand je génère les lignes de dividende
  Alors les montants bruts sont 333 334, 333 333 et 333 333 XOF
  Et la somme des montants bruts est exactement 1 000 000 XOF
  Et l'attribution de l'unité résiduelle est tracée par le rang de reliquat, ordonné par reste décroissant puis nombre d'actions décroissant puis identifiant de bénéficiaire croissant

Scénario: Les actions auto-détenues ne donnent pas droit au dividende
  Etant donné 20 000 actions inscrites au compte d'auto-détention à la date de référence
  Quand je génère les lignes de dividende
  Alors aucune ligne n'est créée pour la société elle-même
  Et ces 20 000 actions sont exclues du dénominateur de distribution
  Et elles restent comptées dans le capital social affiché au tableau de bord

Scénario: Prorata temporis pour des actions émises en cours d'exercice
  Etant donné un exercice du 01/01/2027 au 31/12/2027, soit 365 jours, et un dividende par action de 1 000 XOF
  Et un actionnaire détenant un unique lot de 10 000 actions à date de jouissance au 01/07/2027, soit 184 jours de droit
  Quand je génère les lignes de dividende, le régime DPA avec prorata temporis étant retenu au titre de RG-C-12 (b)
  Alors sa base est 10 000 x 184 = 1 840 000 actions-jours
  Et son montant brut est FLOOR(1 000 x 1 840 000 / 365) = 5 041 095 XOF
  Et le total cible T de la distribution est FLOOR(1 000 x somme des bases / 365), affiché sur la note de calcul
  Et le reliquat R = T moins la somme des montants bruts est réparti a raison de +1 XOF aux R premiers, selon la clé reste décroissant puis base décroissante puis identifiant de bénéficiaire croissant
  Et le rang de reliquat attribué à chaque ligne est persisté
  Et l'invariant de bouclage RG-C-14 porte sur T, jamais sur dpa multiplié par le nombre d'actions
  Et le calcul détaillé, incluant le nombre de jours retenu, est consultable ligne par ligne

Scénario: Distribution mixte, lots à jouissance pleine et lots à jouissance partielle
  Etant donné un exercice de 365 jours et un dividende par action de 1 000 XOF
  Et un actionnaire A détenant 100 000 actions à jouissance pleine, soit une base de 36 500 000 actions-jours
  Et un actionnaire B détenant 10 000 actions à jouissance au 01/07/2027, soit une base de 1 840 000 actions-jours
  Quand je génère les lignes de dividende
  Alors le total cible T est FLOOR(1 000 x 38 340 000 / 365) = 105 041 095 XOF
  Et la somme des montants bruts est exactement 105 041 095 XOF
  Et aucune ligne n'est annulée par le trigger de bouclage

Scénario: Blocage d'une génération sans approbation des états financiers
  Etant donné une distribution rattachée à une résolution au statut PROPOSEE
  Quand je tente de générer les lignes de dividende
  Alors la génération est refusée
  Et le message qualifie l'opération de dividende fictif au sens des articles 144 et 889 de l'AUSCGIE

Scénario: Suspension du droit au dividende pour défaut de libération
  Etant donné 5 000 actions dont les droits sont suspendus depuis le 04/04/2027 au titre de l'article 775
  Et une date de référence au 15/06/2027
  Quand je génère les lignes de dividende
  Alors ces 5 000 actions sont exclues de l'assiette
  Et le montant correspondant n'est pas redistribué aux autres actionnaires mais reste au report à nouveau en mode DPA
```

---

#### UC-C-06 — Calculer et déclarer la retenue à la source

- **Acteur** : `DIR_FIN`. Sprint : **S3**.
- **Scénario nominal** : détermination du taux par bénéficiaire selon le régime fiscal et le pays de résidence ; calcul et arrondi **ligne par ligne** ; production de l'état de retenue agrégé pour la déclaration à l'administration fiscale béninoise.
- **RG-C-21** : taux par défaut applicable à Ekanbonou SA, société non cotée : **15 %** (IRCM, CGI béninois art. 82 et s.) ; 7 % pour les sociétés cotées sur une bourse agréée UEMOA, 10 % en cas de joint-venture. Déclaration au plus tard le **10 du mois suivant**. **HYPOTHÈSE À VALIDER** : les taux et le calendrier doivent être confirmés par le conseil fiscal de la société à la date de chaque distribution ; ils sont paramétrables par période (`withholding_rate_version`), jamais codés en dur.
- **RG-C-22** : `net = brut − retenue` ligne par ligne ; le total déclaré est `Σ retenue_ligne`, jamais un recalcul sur l'agrégat.

---

#### UC-C-07 — Éditer les bordereaux de dividende

- **Acteur** : `DIR_FIN`, `SEC_GEN` ; consultation `SHAREHOLDER`. Sprint : **S2**.
- **Contenu obligatoire du bordereau** (voir aussi module F) : identification de la société (dénomination, sigle, forme, capital social, siège, numéro RCCM — art. 257-1) ; exercice concerné et date de clôture ; référence du PV d'AG et date de l'assemblée ; identité et référence du bénéficiaire, qualité (plein propriétaire, usufruitier, mandataire d'indivision, créancier nanti) ; nombre d'actions ayant droit par catégorie ; date de jouissance et prorata appliqué ; dividende par action ou quote-part d'enveloppe ; montant brut ; taux et montant de la retenue à la source ; montant net ; mode et date de mise en paiement ; mention de l'art. 146 (délai de 9 mois) ; numéro de bordereau, empreinte et code de vérification.
- **États** : `DRAFT`, `ISSUED`, `PAID`, `RETURNED`, `UNCLAIMED`.

---

#### UC-C-08 — Exporter vers la comptabilité et la banque

- **Acteur** : `DIR_FIN`. Sprint : **S3**.
- **Exports** : (a) écritures comptables SYSCOHADA (débit Report à nouveau / crédit Dividendes à payer ; crédit État – retenues à la source), format CSV et FEC-like ; (b) fichier de virement de masse (format à confirmer avec la banque — **HYPOTHÈSE À VALIDER** : ISO 20022 pain.001 ou format propriétaire UEMOA) ; (c) fichier mobile money.
- **RG-C-23** : la distribution est comptabilisée en partie double dans un ledger monétaire distinct du ledger de titres, avec le même invariant `SUM = 0`, ce qui permet le rapprochement automatique entre montant décidé, montant payé et montant retenu.

---

#### UC-C-09 — Enregistrer les paiements et rapprocher

- **Acteur** : `DIR_FIN`. Sprint : **S3**.
- Import du relevé ou du retour bancaire ; rapprochement par référence de bordereau ; gestion des rejets (IBAN invalide, compte clos) : la ligne passe à `RETURNED` et déclenche une notification à l'actionnaire l'invitant à mettre à jour ses coordonnées (UC-A-02 A3).

---

#### UC-C-10 — Traiter les dividendes non réclamés

- **Acteur** : `DIR_FIN`. Sprint : **S4**.
- Suivi des lignes non payées ; relances automatiques à M+3, M+6, M+12 ; passage en `UNCLAIMED` ; **HYPOTHÈSE À VALIDER** : le délai de prescription des dividendes non réclamés relève du droit national béninois et n'est pas fixé par l'AUSCGIE ; il doit être confirmé par conseil local avant toute prescription automatique. Aucune extinction automatique n'est implémentée sans ce paramètre validé ; le système se limite à alerter.

---

#### UC-C-11 — Consulter l'historique des distributions

- **Acteur** : tous. Sprint : **S2**.
- Vue par exercice : bénéfice distribuable, affectations, DPA, total brut, total retenue, total net, taux de recouvrement, reliquat au report à nouveau, écarts éventuels. `SHAREHOLDER` : ses lignes uniquement, avec bordereaux téléchargeables.

### 3.4 Règles de gestion du module C

| ID | Règle |
|---|---|
| RG-C-01 | Tous les montants sont des entiers XOF. Aucune arithmétique flottante n'est autorisée. Les quotes-parts intermédiaires sont calculées en `numeric(38,18)` exact et conservées pour audit. |
| RG-C-02 | Alerte bloquante et compte à rebours de 4 mois si `capitaux_propres < capital_social / 2` (art. 664) : l'AGE doit être convoquée dans les 4 mois suivant l'approbation des comptes ayant fait apparaître la perte. |
| RG-C-03 | `bénéfice_distribuable = résultat_exercice + report_bénéficiaire − pertes_antérieures − sommes_portées_en_réserve_par_la_loi_ou_les_statuts` — transcription **exacte** de l'énoncé de l'art. 143 (« le résultat de l'exercice, augmenté du report bénéficiaire et diminué des pertes antérieures ainsi que des sommes portées en réserve en application de la loi ou des statuts »). Le terme « − dividendes partiels régulièrement distribués » **ne figure pas** à l'art. 143 et est **supprimé** : il ferait dire au texte ce qu'il ne dit pas, et introduirait dans une formule normative une grandeur que le système ne peut **jamais** produire — l'acompte sur dividende n'est pas implémenté, le terme n'apparaît nulle part dans l'AUSCGIE, et toute distribution hors approbation préalable des comptes est un **dividende fictif** (art. 889) : voir §3.1 et RG-C-24. |
| RG-C-04 | La distribution de réserves est autorisée si elles ne sont pas indisponibles par la loi ou les statuts ; la résolution **doit indiquer expressément les postes de réserve prélevés**, à peine de nullité (art. 143). |
| RG-C-05 | **Dotation à la réserve légale (art. 546 2°), en arithmétique entière stricte, `max(0, …)` appliqué en DERNIER** : `base = max(0, résultat_exercice − pertes_antérieures)` ; `dotation_brute = (base + 9) / 10` (division **entière** = plafond supérieur du dixième, garantissant le « au moins un dixième » sans littéral décimal) ; `plafond = capital_social / 5 − réserve_légale_existante` (division entière) ; `dotation = max(0, min(dotation_brute, plafond))`. L'ordre est normatif : appliquer le `max(0, …)` **avant** le plafonnement produit une dotation **négative** — c'est-à-dire une reprise de réserve — dans le cas décrit par CL-C-07 (réserve déjà au cinquième du capital, puis **réduction** du capital : le plafond devient négatif), alors que CL-C-07 interdit expressément toute reprise automatique. Aucun littéral décimal (`0,10`, `0,20`) ni aucun type flottant n'est autorisé (RG-C-01). Une affectation ne respectant pas le minimum est **bloquée** (délibération nulle). **Test de non-régression obligatoire, cas CL-C-07** : `réserve_légale_existante = 40 000 000`, `capital_social` réduit à `150 000 000`, `base = 100 000 000` → `plafond = 30 000 000 − 40 000 000 = −10 000 000`, `dotation = max(0, min(10 000 000, −10 000 000)) = 0`, **jamais négative**. |
| RG-C-06 | **Interdiction absolue** de distribuer si `capitaux_propres_après_distribution < capital_social + réserves_non_distribuables`, sauf réduction de capital (art. 143 dernier alinéa). Contrôle bloquant. |
| RG-C-07 | Ordre de la cascade d'affectation, non modifiable : réserve légale → réserves statutaires → premier dividende (si statuts) → réserves facultatives → dividende ordinaire → report à nouveau (art. 142, 144, 145, 546). |
| RG-C-08 | Le **premier dividende** (intérêt statutaire) se calcule comme un intérêt sur le **montant libéré** des actions, non sur le nominal (art. 145), prorata temporis. |
| RG-C-09 | Aucune génération de lignes sans résolution `ADOPTED` d'approbation des comptes **et** résolution `ADOPTED` d'affectation, sur une assemblée dont le PV est `CLOSED` (art. 144). |
| RG-C-10 | Les actions **auto-détenues** ne donnent pas droit au dividende (art. 640) ; les actions dont les versements exigibles n'ont pas été effectués voient leur droit au dividende suspendu un mois après MED (art. 775). |
| RG-C-11 | Le droit au dividende est proportionnel à la quotité du capital représentée par l'action (art. 754), sous réserve des droits particuliers des actions de préférence (art. 755, 778-1), appliqués par rang de tranche. |
| RG-C-12 | **Mode `DPA`, deux régimes disjoints et explicitement distingués.** **(a) `DPA` sans prorata temporis** (toutes les actions ayant droit ont une jouissance pleine sur l'exercice) : `brut_i = dpa × actions_ayant_droit_i`, exact, aucun reliquat par bénéficiaire, aucun arrondi. Total cible `T = dpa × Σ actions_ayant_droit`. **(b) `DPA` avec prorata temporis** (au moins un lot à jouissance partielle, cas nominal après toute augmentation de capital) : `base_i = Σ_lots(quantité_lot × jours_droit_lot)` au sens de RG-C-15 ; `brut_i = FLOOR(dpa × base_i / jours_exercice)` ; **total cible** `T = FLOOR(dpa × Σ_i base_i / jours_exercice)` ; reliquat `R = T − Σ_i brut_i` réparti **+1 XOF aux `R` premiers** selon la clé **totalement ordonnée** de RG-C-13 §4 (`reste_i DESC, base_i DESC, beneficiary_id ASC`), `remainder_rank` persisté. Dans les deux régimes, le solde `bénéfice_affecté_au_dividende − Σ brut_i` est porté au **report à nouveau** sur une ligne explicite. Le régime applicable est déterminé par les données, affiché sur la note de calcul, et **n'est pas un paramètre**. |
| RG-C-13 | **Mode `ENVELOPE`** : (1) `quote_exacte_i = enveloppe × base_i / Σ base` en `numeric(38,18)` ; (2) `brut_i = FLOOR(quote_exacte_i)` ; (3) `R = enveloppe − Σ brut_i` ; (4) tri par `(reste_i DESC, base_i DESC, beneficiary_id ASC)` — clé totalement ordonnée et stable ; (5) +1 XOF aux `R` premiers ; (6) `remainder_rank` persisté pour la traçabilité. |
| RG-C-14 | **Invariant de bouclage**, contrôlé par trigger différé : `Σ brut_i = T` **exactement**, où `T` est le **total cible** défini par le mode et le régime — `T = enveloppe` en mode `ENVELOPE` (RG-C-13) ; `T = dpa × Σ actions_ayant_droit` en `DPA` **sans** prorata (RG-C-12 (a)) ; `T = FLOOR(dpa × Σ_i base_i / jours_exercice)` en `DPA` **avec** prorata (RG-C-12 (b)). Le reliquat entre `bénéfice_affecté_au_dividende` et `T` est matérialisé en une ligne `RETAINED_EARNINGS`. Un écart annule la transaction. **Rédaction antérieure corrigée** : l'invariant `Σ brut_i = dpa × Σ actions_ayant_droit` posé sans distinction de régime était **structurellement inatteignable** dès qu'un lot avait une jouissance partielle — `dpa × quantité × jours / jours_exercice` n'est pas entier — et le trigger différé aurait annulé **toute** distribution comportant des actions émises en cours d'exercice, c'est-à-dire le cas nominal après toute augmentation de capital. |
| RG-C-15 | `base_i` en présence de prorata temporis : `Σ_lots(quantité_lot × jours_droit_lot)`, avec `jours_droit = jours entre max(date_jouissance, début_exercice) et fin_exercice`, en jours calendaires, `jours_exercice` = nombre de jours de l'exercice. `base_i` est la base de répartition en mode `ENVELOPE` (RG-C-13) **et** l'entrée du régime `DPA` avec prorata (RG-C-12 (b)), où `brut_i = FLOOR(dpa × base_i / jours_exercice)`. |
| RG-C-16 | `date_mise_en_paiement ≤ date_clôture_exercice + 9 mois` (art. 146). Dépassement possible **uniquement** avec l'enregistrement d'une décision de prorogation de la juridiction compétente (référence + pièce). |
| RG-C-17 | Le corps des bénéficiaires est figé par la **date de référence** ; toute cession postérieure n'a aucun effet sur la distribution en cours. Le paiement suit le titulaire à la date de référence, sauf convention contraire enregistrée entre cédant et cessionnaire. |
| RG-C-18 | Le bénéficiaire de paiement est déterminé par le routage : plein propriétaire par défaut ; **usufruitier pour le dividende ordinaire** (fruit) et **nu-propriétaire pour la distribution de réserves** (produit du capital), par lecture de la table `dismemberments` (**UC-B-20**, **RG-B-55**, **RG-B-58**) — règle **distincte** de la règle de vote de l'art. 128 et sans effet sur elle ; mandataire unique pour l'indivision ; constituant pour les actions nanties sauf convention `fruits_in_collateral`. |
| RG-C-19 | Une distribution `APPROVED_FOR_PAYMENT` est immuable. Toute correction passe par une **distribution rectificative** liée, jamais par recalcul. |
| RG-C-20 | La note de calcul (entrées, formules, articles visés, résultats intermédiaires) est archivée et scellée avec la distribution ; elle est opposable au CAC. |
| RG-C-21 | Le taux de retenue à la source est versionné par période et par régime ; valeur par défaut Bénin société non cotée : 15 % (**HYPOTHÈSE À VALIDER**). |
| RG-C-22 | La retenue est arrondie **ligne par ligne** (arrondi arithmétique à l'unité XOF, demi vers le haut) ; le total déclaré est la somme des retenues individuelles. |
| RG-C-23 | La distribution est reflétée dans un ledger monétaire en partie double distinct du ledger de titres, avec invariant `SUM = 0`. |
| RG-C-24 | Aucune fonctionnalité d'acompte sur dividende n'est livrée (voir §3.1). |

### 3.5 Écrans du module C

| ID | Écran | Rôle | Données | Actions | États | Profils |
|---|---|---|---|---|---|---|
| EC-C-01 | Exercice et agrégats | Saisie comptable | Résultat, report, pertes, réserves, capitaux propres, capital ; contrôles de cohérence ; alerte art. 664 | Saisir, Importer, Joindre états financiers, Verrouiller | vide / saisie / verrouillé / alerte capitaux propres | `DIR_FIN`, lecture `PDG`/`CAC`. |
| EC-C-02 | Cascade d'affectation | Simulation et décision | Bénéfice distribuable détaillé, dotation réserve légale calculée et plafonnée, jauge 20 % du capital, premier dividende, dividende ordinaire, report | Simuler, Modifier, Soumettre à l'AG | vide / simulation / bloqué (art. 143) / soumis | `DIR_FIN` édite, `PDG` arrête. |
| EC-C-03 | Distribution — lignes | Contrôle de masse | Tableau des bénéficiaires : qualité, actions, jours de droit, quote-part exacte, brut, taux et montant de retenue, net, rang de reliquat | Filtrer, Rechercher, Exporter, Recalculer (si `COMPUTED`) | calcul en cours / calculée / approuvée / en paiement / soldée / écart détecté | `DIR_FIN`, `CAC` ; `SHAREHOLDER` voit sa seule ligne via EC-C-05. |
| EC-C-04 | Paiements et rapprochement | Trésorerie | Lots de virement, statuts, rejets, taux de recouvrement, non réclamés | Générer fichier, Importer retour, Relancer, Marquer non réclamé | vide / en cours / partiellement rapproché / soldé | `DIR_FIN`. |
| EC-C-05 | Mes dividendes (espace actionnaire) | Restitution | Historique par exercice : actions ayant droit, brut, retenue, net, date de paiement, statut, bordereau PDF | Télécharger bordereau, Signaler un problème de coordonnées | vide / liste / paiement en attente / rejet bancaire | `SHAREHOLDER`. |
| EC-C-06 | Note de calcul | Preuve | Détail intégral du calcul, articles visés, empreinte, horodatage | Exporter PDF scellé | — | `DIR_FIN`, `PDG`, `CAC`. |

### 3.6 Cas limites et pièges — module C

| ID | Situation | Comportement |
|---|---|---|
| CL-C-01 | Actions émises en cours d'exercice | Prorata temporis à partir de la date de jouissance du lot, jours calendaires ; le détail est affiché ligne par ligne. |
| CL-C-02 | Actionnaire cédant entre la date de référence et la mise en paiement | Le dividende suit le titulaire à la date de référence ; avertissement au moment de la saisie de la cession ; possibilité d'enregistrer une convention de reversement entre parties, sans effet sur le paiement de la société. |
| CL-C-03 | Actionnaire décédé entre la date de référence et le paiement | Paiement à l'indivision successorale via son mandataire ; blocage du paiement si aucun mandataire n'est désigné, avec consignation. |
| CL-C-04 | Actions nanties avec `fruits_in_collateral = TRUE` | Paiement au créancier nanti, mention explicite sur le bordereau du constituant et du créancier. |
| CL-C-05 | Enveloppe non divisible entre bénéficiaires | Plus forts restes avec clé de départage totalement ordonnée ; `remainder_rank` persisté ; recalcul à dix ans identique. |
| CL-C-06 | Bénéfice distribuable positif mais capitaux propres insuffisants | Distribution refusée (art. 143) ; le système propose l'affectation intégrale en report à nouveau. |
| CL-C-07 | Réserve légale déjà au cinquième du capital, puis réduction du capital | La réserve peut dépasser 20 % du nouveau capital : aucune dotation n'est due, aucune reprise n'est automatique. |
| CL-C-08 | Rejet bancaire massif (coordonnées obsolètes) | Les lignes passent à `RETURNED`, une campagne de mise à jour des coordonnées est déclenchée, le total non payé est suivi au tableau de bord. |
| CL-C-09 | Distribution rectificative après erreur détectée par le CAC | Nouvelle distribution liée `CORRECTIVE`, lignes de régularisation positives ou négatives, note de calcul comparative ; la distribution d'origine reste intacte. |
| CL-C-10 | Devise : tentation d'utiliser des centimes | Interdit. `currency = 'XOF'`, `exponent = 0`. Le champ `exponent` existe pour l'internationalisation future et est systématiquement lu, jamais présumé. |

---

## 4. Module D — Assemblées Générales

### 4.1 Objectif et périmètre

Organiser le cycle complet d'une assemblée d'actionnaires conforme à l'AUSCGIE : création et ordre du jour, corps électoral et record date, convocation régulière (y compris du commissaire aux comptes), mise à disposition des documents, procurations, vote par correspondance, participation à distance, feuille de présence, bureau, quorum et majorité par résolution, scrutins, procès-verbal, registre des PV, convocations successives.

**Position juridique structurante — interprétation, non règle de droit établie**. La lecture retenue est que l'AUSCGIE n'organise pas le vote purement électronique en séance : seuls y figurent expressément le vote par correspondance (art. 133-1) et la participation à distance (art. 133-2), tous deux subordonnés à une clause statutaire. Le module D n'implémente donc **pas** de bouton de vote en séance pour les participants à distance ; il implémente une **saisie du vote oral par le bureau**, adossée à l'enregistrement audio et à la journalisation des incidents techniques. Le terme « votes électroniques » du CDC §4.D est couvert par : le vote par correspondance transmis par courrier électronique (art. 133-1), le vote à distance exprimé oralement et consigné (art. 133-2), et la dématérialisation complète de la chaîne de dépouillement et de preuve.

> **HYPOTHÈSE À VALIDER (H-20)** — Ni l'obligation d'un vote **exprimé oralement** pour les participants à distance, ni l'impossibilité d'un vote en séance par interface, ne sont ici établies par la **reproduction du texte** de l'art. 133-2, alors que le présent document reproduit systématiquement le texte des articles sur lesquels il fonde une interdiction (art. 127, 128, 538, 549, 553). L'affirmation « l'AUSCGIE n'organise pas le vote purement électronique » est une **interprétation a contrario**, non une disposition citée. Destinataire : conseil juridique béninois. **Impact si invalidée** : UC-D-08 doit offrir une interface de vote en séance aux participants à distance, RG-D-21 est réécrite, et l'exigence CDC §4.D est réintégrée telle qu'écrite au cahier des charges.
>
> **Cette interprétation emporte la seule réduction fonctionnelle nette du périmètre contractuel du CDC.** Elle ne peut donc **pas** être acquise par la seule mention portée à la matrice §10.6 : l'arbitrage de périmètre DOIT être acté par le client dans `docs/DECISIONS-ACTEES.md` avant la livraison du Sprint 3. Tant que cet arbitrage n'est pas tracé, la réserve de CDC-4.D.4 est une **réserve ouverte**, non une acceptation.

### 4.2 Acteurs

`SEC_GEN` (préparation, convocation, feuille de présence, PV), `PDG` (présidence, convocation, certification des copies), `DIR_FIN` (résolutions financières), `CAC` (convocation obligatoire, présence, rapports), `SHAREHOLDER` (participation, procuration, vote par correspondance, consultation des documents), `ADMIN_SYS` (aucun accès au contenu des votes).

### 4.3 Cas d'usage

---

#### UC-D-01 — Créer une assemblée et arrêter l'ordre du jour

- **Acteur** : `SEC_GEN`, validation `PDG`. Sprint : **S2**.
- **Scénario nominal** :
  1. Choix du type : `AGO`, `AGE`, `AGM` (mixte), `SPECIAL` (assemblée spéciale de catégorie).
  2. Choix de l'auteur de la convocation parmi les auteurs légitimes de l'art. 516 : conseil d'administration / administrateur général ; à défaut le CAC après mise en demeure infructueuse ; mandataire de justice à la demande d'actionnaires représentant ≥ 1/10 du capital ou de tout intéressé en cas d'urgence ; liquidateur.
  3. Saisie de la date, de l'heure, du lieu, du rang de convocation (1re, 2e, 3e).
  4. Construction de l'ordre du jour, résolution par résolution : texte intégral, type (ordinaire / extraordinaire / spéciale), exclusions de vote applicables, majorité requise, documents rattachés.
  5. Contrôle de compétence : une résolution modifiant les statuts ne peut figurer à l'ordre du jour d'une AGO (art. 551) ; une résolution d'incorporation de réserves relève de l'AGE mais statue aux conditions de quorum et de majorité de l'AGO (art. 565).
  6. Contrôle de calendrier : pour l'AGO annuelle, `date_AG ≤ clôture + 6 mois` (art. 548) ; alerte à J-60 et J-30 de l'échéance.
- **Erreurs** : ordre du jour vide ; résolution hors compétence ; date au-delà des 6 mois sans prorogation judiciaire enregistrée.
- **RG** : RG-D-01, RG-D-02, RG-D-03, RG-D-25.
- **Audit** : `MEETING_CREATED`, `AGENDA_LOCKED`.

---

#### UC-D-02 — Arrêter la record date et figer le corps électoral

- **Acteur** : `SEC_GEN`. Sprint : **S2**. **Cas d'usage critique.**
- **Scénario nominal** :
  1. Le système détermine la record date selon RG-D-05 : par défaut, **le jour de l'assemblée** (art. 541) ; si les statuts le prévoient, le **troisième jour ouvré précédant l'assemblée à zéro heure, heure locale**.
  2. À la date retenue, le système calcule le corps électoral : par actionnaire et par qualité, actions détenues, actions ayant droit de vote, voix exerçables (RG-B-53), voix théoriques, exclusions applicables et leur motif.
  3. Il calcule les **quatre dénominateurs** de l'assemblée (RG-B-52) et les fige dans `meeting_electorate`.
  4. Il scelle le corps électoral : `hash_electorate = SHA-256(payload canonique)`, horodaté.
- **Alternatifs** : record date au jour de l'assemblée → le corps électoral n'est définitivement figé qu'à l'ouverture de la séance ; le système produit une projection à J-15 pour la convocation et un arrêté définitif à l'ouverture, les deux étant conservés.
- **Erreurs** : tentative de recalcul après scellement → refusée ; seul un nouveau scellement motivé par `PDG` est possible, l'ancien restant archivé.
- **RG** : RG-D-04 à RG-D-08.

```gherkin
Scénario: Record date à J-3 ouvrés lorsque les statuts le prévoient
  Etant donné que les statuts retiennent l'inscription au troisième jour ouvré précédant l'assemblée à zéro heure
  Et une assemblée fixée au vendredi 18/06/2027
  Quand le système calcule la record date
  Alors elle est fixée au mardi 15/06/2027 à 00h00 heure de Cotonou
  Et les jours fériés béninois sont exclus du décompte des jours ouvrés

Scénario: Actionnaire inscrit après la record date
  Etant donné un corps électoral scellé à la record date du 15/06/2027
  Quand une cession est inscrite avec date d'effet au 16/06/2027
  Alors le cessionnaire ne figure pas au corps électoral de l'assemblée du 18/06/2027
  Et le cédant reste inscrit sur la feuille de présence pour les actions cédées
  Et un avertissement est affiché lors de la saisie de la cession

Scénario: Le corps électoral scellé n'est pas recalculable silencieusement
  Etant donné un corps électoral scellé le 15/06/2027 à 00h05
  Quand un utilisateur relance le calcul
  Alors le système refuse
  Et seul le PDG peut ordonner un nouveau scellement, avec motif, l'ancien restant archivé et consultable
```

---

#### UC-D-03 — Convoquer les actionnaires

- **Acteur** : `SEC_GEN`. Sprint : **S2**. **Cas d'usage critique.**
- **Préconditions** : ordre du jour verrouillé, corps électoral projeté, avis de convocation rédigé.
- **Scénario nominal** :
  1. Rédaction de l'avis avec les **mentions obligatoires de l'art. 519** : dénomination sociale et le cas échéant sigle, forme de la société, **montant du capital social**, adresse du siège social, **numéro d'immatriculation au RCCM**, jour, heure et lieu, **nature** (ordinaire, extraordinaire ou spéciale) et **ordre du jour**. Le système refuse la publication tant qu'une mention est vide.
  2. Affectation du **mode légal** par actionnaire (RG-N-01) : insertion dans un journal habilité à recevoir les annonces légales ; ou, toutes les actions étant nominatives, lettre au porteur contre récépissé, LRAR, télécopie ou courrier électronique — ces deux derniers **uniquement** en présence d'un accord écrit préalable horodaté (art. 518).
  3. Calcul de la date d'envoi au plus tard : l'avis doit **parvenir** aux actionnaires **15 jours au moins** avant l'assemblée sur première convocation, **6 jours au moins** sur convocations suivantes. Le système calcule à partir de la **date de réception estimée** par canal (délais d'acheminement paramétrés), pas de la date d'émission, et déclenche la cascade de repli à **J-20**.
  4. Le workflow ne passe à `CONVENED` que si **chaque** actionnaire du corps électoral est couvert par au moins un mode légal effectivement émis, avec preuve.
  5. Envoi des canaux accessoires (SMS, push, e-mail informatif) sans valeur légale, portant la mention explicite « rappel — la convocation officielle vous a été adressée par [mode légal] ».
  6. Constitution du **dossier de preuve de campagne** (RG-N-06) : snapshot immuable des coordonnées utilisées, template versionné, contenu rendu, empreinte du PDF, canal, mode légal, horodatages d'émission et de livraison, identifiants fournisseur, payloads bruts des webhooks, référence de l'accord écrit pour l'e-mail.
- **Erreurs** :
  - **E1** — Un actionnaire non couvert par un mode légal : blocage du passage à `CONVENED`, avec la liste nominative des actionnaires concernés.
  - **E2** — Délai insuffisant : blocage de la planification, avec la date d'assemblée minimale acceptable.
  - **E3** — E-mail utilisé comme mode légal sans preuve d'accord écrit : blocage.
  - **E4** — Adresse en hard bounce ou numéro invalidé par HLR : bascule automatique en repli postal, avec alerte si le délai devient tendu.
- **Postconditions** : assemblée `CONVENED` ; dossier de preuve scellé ; documents de l'art. 525 ouverts (UC-D-16).
- **RG** : RG-D-09 à RG-D-11, RG-N-01 à RG-N-07.
- **Notifications** : c'est le cas d'usage de notification par excellence — voir module N.

```gherkin
Scénario: Le SMS ne peut pas être un mode de convocation
  Etant donné un actionnaire dont seul le numéro de téléphone est connu
  Quand je prépare la convocation de l'AGO
  Alors le SMS est proposé uniquement comme canal accessoire
  Et le mode légal retenu est LRAR ou insertion au journal d'annonces légales
  Et le workflow refuse de passer à l'état CONVOQUEE si aucun mode légal n'est émis pour cet actionnaire

Scénario: Le délai de quinze jours se calcule sur la réception
  Etant donné une assemblée fixée au 20/06/2027 en première convocation
  Et un canal LRAR dont le délai d'acheminement paramétré est de 7 jours
  Quand je planifie l'envoi au 01/06/2027
  Alors la réception estimée est le 08/06/2027, soit 12 jours avant l'assemblée
  Et la planification est refusée avec indication de la date d'envoi maximale acceptable

Scénario: Mentions obligatoires de l'avis de convocation
  Etant donné un avis de convocation dont le numéro d'immatriculation au RCCM n'est pas renseigné
  Quand je tente de publier la convocation
  Alors la publication est refusée
  Et le message énumère les mentions manquantes au regard de l'article 519 de l'AUSCGIE

Scénario: Convocation par courrier électronique sans accord écrit
  Etant donné un actionnaire ayant communiqué son adresse e-mail sans accord écrit préalable
  Quand je sélectionne le courrier électronique comme mode légal pour cet actionnaire
  Alors la sélection est refusée avec référence à l'article 518 de l'AUSCGIE
```

---

#### UC-D-04 — Convoquer le commissaire aux comptes

- **Acteur** : `SEC_GEN`. Sprint : **S2**.
- **Règle** : le CAC est **obligatoirement** convoqué à **toutes** les assemblées, **au plus tard lors de la convocation des actionnaires eux-mêmes**, par lettre au porteur contre récépissé ou LRAR (art. 721). À défaut, l'assemblée est **NULLE** s'il doit présenter un rapport, annulable dans les autres cas ; l'omission est pénalement sanctionnée (art. 897).
- **Implémentation** : le système génère automatiquement la convocation du CAC **avant** la première convocation d'actionnaire, bloque toute émission de convocation actionnaire tant que celle du CAC n'est pas émise avec preuve, et affiche un indicateur permanent sur l'écran d'assemblée.
- **RG** : RG-D-12.

```gherkin
Scénario: Aucune convocation d'actionnaire avant celle du commissaire aux comptes
  Etant donné une assemblée dont la convocation du commissaire aux comptes n'est pas émise
  Quand je lance la campagne de convocation des actionnaires
  Alors la campagne est bloquée
  Et le message cite l'article 721 de l'AUSCGIE et la nullité encourue
```

---

#### UC-D-05 — Traiter une demande d'inscription de projets de résolution

- **Acteur** : `SHAREHOLDER` (demandeur), `SEC_GEN` (instruction). Sprint : **S3**.
- **Règle RG-D-13** : le seuil de détention requis dépend du capital social : **5 %** si capital < 1 000 000 000 XOF ; **3 %** si capital compris entre 1 000 000 000 et 2 000 000 000 XOF ; **0,50 %** si capital > 2 000 000 000 XOF (art. 520). La demande, accompagnée du projet, d'un bref exposé des motifs, de la justification de la détention et, pour une candidature d'administrateur, des renseignements de l'art. 523, doit parvenir au siège **10 jours au moins** avant l'assemblée (art. 521). **Les délibérations sont nulles si ces projets ne sont pas soumis au vote.**
- Le système calcule le seuil applicable, vérifie la détention à la date de la demande, contrôle le délai, et **impose** l'inscription à l'ordre du jour de tout projet recevable, avec blocage de la clôture de l'ordre du jour tant qu'un projet recevable n'est pas traité.

---

#### UC-D-06 — Déposer et contrôler une procuration

- **Acteur** : `SHAREHOLDER` (mandant), `SEC_GEN` (contrôle). Sprint : **S3**.
- **Scénario nominal** :
  1. Le mandant génère depuis son espace un formulaire pré-rempli comportant les mentions de l'art. 538 : nom, prénoms, domicile, **nombre d'actions et de droits de vote du mandant** ; **nature de l'assemblée** ; **signature précédée de la mention « Bon pour pouvoir »** et **date du mandat**.
  2. Il désigne un mandataire **de son choix** — aucune obligation que ce soit un actionnaire (art. 538).
  3. Dépôt : téléversement du document signé, ou signature électronique dans l'espace (**HYPOTHÈSE À VALIDER** : recevabilité de la signature électronique de la procuration au regard du Code du numérique béninois, Livre II, art. 266 et 288).
  4. Contrôle automatique RG-D-14 : présence littérale de la formule « Bon pour pouvoir », date, cohérence de la nature de l'assemblée, cohérence du nombre d'actions avec le corps électoral, portée temporelle.
  5. Acceptation, rejet motivé, ou mise en attente de régularisation.
- **Erreurs** : mention « Bon pour pouvoir » absente → rejet ; mandat visant une AGE présenté pour une AGO → rejet ; mandat daté postérieurement à l'assemblée → rejet.
- **RG** : RG-D-14 à RG-D-17.
- **Notifications** : accusé de réception au mandant et au mandataire, notification de rejet motivé, notification de révocation.

**RG-D-16 — Limites de cumul des procurations.** L'art. 538 pose qu'un actionnaire **peut recevoir les pouvoirs d'autres actionnaires sans autre limite** que celles résultant des dispositions légales ou des clauses statutaires plafonnant le nombre de voix. Conséquences codables :
1. Le système **n'impose aucune limite** au nombre de mandats reçus par un mandataire.
2. Si les statuts plafonnent le nombre de voix par actionnaire (art. 543), ce plafond s'applique en **AGO** au total `voix propres + voix reçues par mandat` du mandataire, et le système écrête en affichant explicitement la perte de voix ainsi générée.
3. En **AGE** et en assemblée spéciale, aucune limitation statutaire du nombre de voix n'est opposable (art. 552) : aucun écrêtement n'est appliqué.
4. Le mandataire non actionnaire n'a pas de voix propres ; il exerce les voix de ses mandants.

**RG-D-17 — Portée temporelle du mandat.** Le mandat est donné **pour une assemblée**. Il peut être donné pour **deux** assemblées, l'une ordinaire et l'autre extraordinaire, tenues **le même jour** ou dans un **délai de sept jours**. Le mandat donné pour une assemblée vaut pour les **assemblées successives convoquées avec le même ordre du jour** (art. 538). Le système calcule automatiquement la portée et refuse l'usage d'un mandat hors portée.

**RG-D-18 — Révocation d'une procuration.** Le mandant peut révoquer à tout moment jusqu'à l'émargement effectif du mandataire. Modalités acceptées : révocation depuis l'espace personnel (horodatée), écrit déposé au siège, ou **présence physique du mandant** à l'assemblée, qui vaut révocation de plein droit. Une révocation postérieure à l'émargement du mandataire est **sans effet sur les votes déjà exprimés** mais prive le mandataire des votes non encore exprimés ; le PV mentionne l'incident.

```gherkin
Scénario: Rejet d'une procuration sans la mention Bon pour pouvoir
  Etant donné une procuration téléversée dont le corps ne contient pas la formule "Bon pour pouvoir"
  Quand le secrétariat général la contrôle
  Alors elle est rejetée avec le motif de non-conformité à l'article 538 de l'AUSCGIE
  Et le mandant est notifié avec le formulaire conforme en pièce jointe

Scénario: Absence de limite au nombre de mandats
  Etant donné un mandataire ayant reçu 47 procurations
  Quand la feuille de présence est générée
  Alors les 47 mandats sont acceptés
  Et le mandataire exerce la totalité des voix correspondantes

Scénario: Écrêtement statutaire des voix en AGO mais pas en AGE
  Etant donné des statuts plafonnant à 10 000 le nombre de voix par actionnaire
  Et un mandataire cumulant 14 000 voix entre ses voix propres et ses mandats
  Quand le scrutin d'une résolution ordinaire est dépouillé
  Alors ses voix sont écrêtées à 10 000 et l'écart de 4 000 voix est affiché
  Et lorsque la même assemblée statue sur une résolution extraordinaire, ses 14 000 voix sont intégralement comptées

Scénario: La présence du mandant révoque le mandat
  Etant donné un mandataire ayant émargé pour le compte de "EKB-SH-000123"
  Quand "EKB-SH-000123" se présente et émarge personnellement avant le premier scrutin
  Alors le mandat est révoqué
  Et les voix sont réaffectées au mandant
  Et l'incident est consigné dans le procès-verbal

Scénario: Mandat couvrant deux assemblées tenues le même jour
  Etant donné un mandat visant l'AGO et l'AGE du 20/06/2027
  Quand le mandataire émarge aux deux assemblées le 20/06/2027
  Alors le mandat est accepté pour les deux
  Et un mandat visant une AGE tenue le 05/07/2027, soit plus de sept jours après, est refusé
```

---

#### UC-D-07 — Voter par correspondance

- **Acteur** : `SHAREHOLDER`. Sprint : **S3**.
- **Préconditions** : **clause statutaire** activée (art. 133-1) — sans elle, la fonction est indisponible et l'écran affiche l'explication juridique.
- **Scénario nominal** :
  1. L'actionnaire informe le dirigeant social désigné par les statuts de son **absence**, au moins **3 jours** avant l'assemblée.
  2. Il transmet son formulaire de vote par lettre au porteur contre récépissé, LRAR ou **courrier électronique**, résolution par résolution (Pour / Contre / Abstention).
  3. Le système contrôle la **réception au moins 24 heures avant** l'assemblée et rejette tout bulletin hors délai.
  4. Les votants par correspondance sont **réputés présents** pour le calcul du quorum et de la majorité.
- **Erreurs** : déclaration d'absence absente ou tardive → bulletin rejeté ; bulletin reçu à H-20 → rejeté, avec notification et motif.
- **RG** : RG-D-19, RG-D-20.

```gherkin
Scénario: Vote par correspondance indisponible sans clause statutaire
  Etant donné une société dont les statuts ne prévoient pas le vote par correspondance
  Quand un actionnaire ouvre l'écran de vote par correspondance
  Alors la fonction est désactivée
  Et le message cite l'article 133-1 de l'AUSCGIE

Scénario: Double fenêtre temporelle du vote par correspondance
  Etant donné une assemblée fixée au 20/06/2027 à 10h00
  Quand un actionnaire déclare son absence le 18/06/2027
  Alors la déclaration est rejetée pour non-respect du délai de trois jours
  Et lorsqu'un autre actionnaire ayant déclaré son absence le 16/06/2027 transmet son bulletin le 19/06/2027 à 15h00
  Alors le bulletin est rejeté car reçu moins de vingt-quatre heures avant l'assemblée

Scénario: Les votants par correspondance comptent dans le quorum
  Etant donné 200 000 actions représentées par des bulletins de vote par correspondance valides
  Quand le quorum de l'AGO est calculé
  Alors ces 200 000 actions sont incluses au numérateur
  Et elles figurent en quatrième catégorie sur la feuille de présence conformément à l'article 532
```

---

#### UC-D-08 — Participer à distance (visioconférence)

- **Acteur** : `SHAREHOLDER`, bureau. Sprint : **S4**.
- **Préconditions** : **clause statutaire** activée (art. 133-2).
- **Exigences techniques normatives** : transmettre **au moins la voix** des participants ; permettre la **retransmission continue et simultanée** des délibérations ; identifier les participants. Les participants à distance sont **réputés présents** pour le quorum et la majorité.
- **Vote** : les participants à distance **votent oralement** (art. 133-2). Le système ne propose **aucun** bouton de vote en séance pour eux ; le scrutateur ou le secrétaire saisit le sens du vote oral, avec référence à l'horodatage de l'enregistrement audio. La saisie est contradictoirement confirmée à voix haute.
- **Incidents techniques** : tout incident (coupure, perte de voix, expulsion involontaire) est journalisé avec horodatage, durée et actionnaires affectés, et **injecté automatiquement dans le procès-verbal** (art. 535).
- **RG** : RG-D-21, RG-D-22.

```gherkin
Scénario: Absence de vote par clic pour les participants à distance
  Etant donné un actionnaire participant par visioconférence
  Quand une résolution est mise aux voix
  Alors aucune interface de vote ne lui est proposée
  Et son vote est saisi par le bureau à partir de son expression orale, avec référence à l'horodatage de l'enregistrement

Scénario: Journalisation d'un incident technique dans le procès-verbal
  Etant donné une coupure audio de 4 minutes pendant l'examen de la troisième résolution
  Quand le procès-verbal est généré
  Alors il mentionne l'incident, son horodatage, sa durée et les actionnaires affectés
```

---

#### UC-D-09 — Émarger et établir la feuille de présence

- **Acteur** : `SEC_GEN`, scrutateurs. Sprint : **S3**. **Cas d'usage critique.**
- **Scénario nominal** :
  1. À l'entrée en séance, chaque actionnaire présent et chaque mandataire **émarge** (signature manuscrite sur tablette ou signature électronique) — l'émargement a lieu **au moment de l'entrée en séance** (art. 533).
  2. La feuille est générée à partir du corps électoral scellé et comporte, pour chaque ligne, **outre le nombre d'actions et le nombre de voix attachées** : les nom, prénoms et domicile de chaque **actionnaire présent ou représenté** (1°), de chaque **mandataire** (2°), de chaque actionnaire ayant participé par **visioconférence ou télécommunication** (3°), de chaque actionnaire ayant adressé un **formulaire de vote par correspondance** (4°) — art. 532.
  3. À la fin de l'assemblée, les **procurations** et les **bulletins de vote par correspondance** sont **annexés** à la feuille de présence (art. 533).
  4. La feuille est **certifiée sincère et véritable par les scrutateurs** (art. 534) : signature électronique nominative des deux scrutateurs. **Cette certification est bloquante : sans elle, les délibérations sont NULLES.**
- **Erreurs** : tentative d'ouverture d'un scrutin sans feuille certifiée → **blocage absolu**, avec message citant l'art. 534 et la nullité encourue.
- **RG** : RG-D-23, RG-D-24.
- **Audit** : `ATTENDANCE_SIGNED`, `ATTENDANCE_CERTIFIED` (avec identité des scrutateurs), `ATTENDANCE_SEALED`.

```gherkin
Scénario: Blocage du scrutin sans certification par les scrutateurs
  Etant donné une feuille de présence complète mais non certifiée
  Quand le président tente d'ouvrir le scrutin de la première résolution
  Alors l'ouverture est refusée
  Et le message cite l'article 534 de l'AUSCGIE et la nullité de plein droit des délibérations

Scénario: Les quatre catégories de participants figurent sur la feuille
  Etant donné une assemblée réunissant 30 présents, 12 représentés, 5 participants à distance et 8 votants par correspondance
  Quand la feuille de présence est générée
  Alors elle comporte 55 lignes réparties dans les quatre catégories de l'article 532
  Et chaque ligne porte le nombre d'actions et le nombre de voix attachées

Scénario: Annexion des procurations et bulletins à la fin de l'assemblée
  Etant donné une assemblée close
  Quand la feuille de présence est scellée
  Alors les 12 procurations et les 8 bulletins de vote par correspondance y sont annexés
  Et l'empreinte SHA-256 de chaque pièce annexée figure au bordereau d'annexes
```

---

#### UC-D-10 — Constituer le bureau

- **Acteur** : `SEC_GEN`, `PDG`. Sprint : **S3**.
- **Règle RG-D-25** : la présidence revient au PDG, au président du conseil d'administration ou à l'administrateur général ; en cas d'empêchement et sauf clause contraire, à l'actionnaire ayant ou représentant **le plus grand nombre d'actions**, ou en cas d'égalité au **doyen en âge** (art. 529). Les **deux** actionnaires représentant le plus grand nombre d'actions, par eux-mêmes ou comme mandataires, sont nommés **scrutateurs** sous réserve de leur acceptation (art. 530). Un **secrétaire**, éventuellement non actionnaire, est nommé par l'assemblée (art. 531).
- Le système propose automatiquement les candidats calculés depuis la feuille de présence, enregistre les acceptations et les refus, et en cas de refus propose le suivant dans l'ordre.

---

#### UC-D-11 — Calculer le quorum

- **Acteur** : système, sous contrôle du bureau. Sprint : **S3**. **Cas d'usage critique.**
- **Scénario nominal** : à l'ouverture de la séance, puis à chaque résolution comportant des exclusions, le système calcule le quorum selon RG-D-26 et affiche : numérateur, dénominateur, ratio exact en fraction, seuil requis, verdict, et le détail des exclusions appliquées.

**RG-D-26 — Formules de quorum (non paramétrables, art. 2 AUSCGIE)**

| Type | Rang | Seuil | Base (dénominateur) | Test entier |
|---|---|---|---|---|
| AGO | 1re convocation | ≥ 1/4 | `D_VOTE_AGO` = actions **ayant le droit de vote** (art. 549) | `4 × actions_présentes_ou_représentées ≥ D_VOTE_AGO` |
| AGO | 2e convocation | **aucun quorum** | — | toujours vrai (art. 549) |
| AGE | 1re convocation | ≥ 1/2 | `D_VOTE_AGE` = **les actions** (art. 553) | `2 × actions_présentes_ou_représentées ≥ D_VOTE_AGE` |
| AGE | 2e convocation | ≥ 1/4 | `D_VOTE_AGE` | `4 × actions_présentes_ou_représentées ≥ D_VOTE_AGE` |
| AGE | 3e convocation | ≥ 1/4 | `D_VOTE_AGE` | `4 × actions_présentes_ou_représentées ≥ D_VOTE_AGE`, la 3e convocation devant intervenir **dans un délai maximum de deux mois** à compter de la date fixée par la 2e (art. 553) |
| Spéciale | 1re / 2e / suivante | ≥ 1/2 puis ≥ 1/4 puis ≥ 1/4 dans les 2 mois | actions de la **catégorie** concernée | identique à l'AGE (art. 556) |

Précisions normatives :
1. Le quorum se calcule en **actions**, pas en voix (art. 549 et 553 visent les actions). Les voix n'interviennent qu'au stade de la majorité.
2. Sont **exclues du dénominateur** dans tous les cas : les actions auto-détenues (art. 542) et les actions dont les droits sont suspendus au titre de l'art. 775.
3. **Différence structurante** : l'AGO retient les actions **ayant le droit de vote** (les actions de préférence sans droit de vote sont donc **hors** dénominateur) ; l'AGE retient **les actions** (les actions de préférence sans droit de vote sont donc **dans** le dénominateur). Un dénominateur unique produit un quorum faux dès qu'il existe des ADP sans droit de vote. **HYPOTHÈSE À VALIDER** : le traitement au numérateur des ADP sans droit de vote présentes en AGE (comptées comme présentes ou non) doit être confirmé par conseil béninois ; par défaut le système les compte au numérateur si leur titulaire a émargé, et l'affiche explicitement.
4. Sont comptés comme présents pour le quorum : les présents physiques, les représentés, les votants par correspondance (art. 133-1) et les participants à distance (art. 133-2) — les deux derniers **uniquement** en présence de la clause statutaire correspondante.
5. Les exclusions de vote propres à une résolution (art. 547, 587, 766) modifient **numérateur et dénominateur de cette seule résolution** (RG-D-27).

```gherkin
Scénario: Quorum AGO atteint sur première convocation
  Etant donné 1 000 000 d'actions ayant le droit de vote après exclusion de 20 000 actions auto-détenues
  Et 260 000 actions présentes ou représentées
  Quand le quorum de l'AGO en première convocation est calculé
  Alors le quorum est atteint car 4 x 260 000 est supérieur ou égal à 1 000 000
  Et l'écran affiche le ratio exact 26/100 et le seuil requis de 25 %

Scénario: Aucun quorum requis en AGO sur deuxième convocation
  Etant donné une AGO tenue sur deuxième convocation avec 30 000 actions présentes sur 1 000 000
  Quand le quorum est calculé
  Alors l'assemblée délibère valablement
  Et le procès-verbal mentionne le rang de convocation et l'absence de quorum requis au titre de l'article 549

Scénario: Bases de quorum distinctes entre AGO et AGE
  Etant donné 1 000 000 d'actions émises dont 200 000 actions de préférence sans droit de vote et 20 000 auto-détenues
  Quand le quorum d'une assemblée générale mixte est calculé
  Alors le dénominateur retenu pour les résolutions ordinaires est 780 000
  Et le dénominateur retenu pour les résolutions extraordinaires est 980 000

Scénario: Quorum AGE non atteint en première convocation
  Etant donné 980 000 actions au dénominateur AGE et 400 000 actions présentes ou représentées
  Quand le quorum est calculé
  Alors le quorum n'est pas atteint car 2 x 400 000 est inférieur à 980 000
  Et le système propose la seconde convocation avec un ordre du jour verrouillé et identique
  Et le délai minimal de convocation est ramené à six jours

Scénario: Troisième convocation d'AGE dans le délai de deux mois
  Etant donné une deuxième convocation d'AGE fixée au 10/03/2027 dont le quorum n'est pas atteint
  Quand je planifie la troisième convocation au 20/05/2027
  Alors la planification est refusée car le délai de deux mois expire le 10/05/2027
```

---

#### UC-D-12 — Ouvrir, tenir et clôturer un scrutin par résolution

- **Acteur** : bureau (président, scrutateurs, secrétaire). Sprint : **S3**. **Cas d'usage critique.**
- **Préconditions de l'ouverture (RG-D-28)** — toutes cumulatives, chacune bloquante :
  1. L'assemblée est `IN_SESSION` et le bureau est constitué et accepté.
  2. La feuille de présence est complète et **certifiée par les scrutateurs** (art. 534).
  3. Le quorum applicable au type de la résolution et au rang de convocation est atteint.
  4. La résolution figure à l'**ordre du jour** (art. 522) — une résolution hors ordre du jour ne peut être ouverte, à la seule exception de la révocation et du remplacement d'administrateurs ou de l'administrateur général.
  5. L'ordre du jour n'a pas été modifié sur deuxième ou troisième convocation (art. 524).
  6. Les documents et rapports obligatoires liés à la résolution sont présents (rapport du CAC pour une augmentation ou une réduction de capital, rapport spécial, etc.), à peine de nullité.
  7. Les exclusions de vote propres à la résolution sont calculées et affichées.
- **Scénario nominal** : ouverture ; recueil des votes (présents : émargement de vote ; correspondance : bulletins déjà reçus et scellés ; distance : saisie du vote oral) ; contrôles temps réel ; clôture ; dépouillement ; proclamation.
- **Conditions de clôture d'un scrutin (RG-D-29)** — toutes cumulatives :
  1. Le président prononce la clôture, horodatée et journalisée.
  2. `nombre de bulletins = nombre d'émargements effectifs` pour cette résolution (contrôle de cardinalité, sans jointure entre urne et émargement).
  3. `Σ poids_voix des bulletins ≤ voix exerçables du corps électoral pour cette résolution`.
  4. Aucun votant n'a exprimé plus d'un vote pour la résolution (contrainte d'unicité sur `(resolution_id, voting_token)`).
  5. Le scellement de clôture est produit : racine de Merkle des bulletins, nombre de bulletins, horodatage RFC 3161, signature du bureau.
  Après clôture, **aucun bulletin ne peut être ajouté, modifié ou retiré**.
- **Dépouillement** : déterministe et rejouable depuis la racine de Merkle scellée. Résultat par résolution : voix pour, voix contre, abstentions, **bulletins blancs non comptés** dans les voix exprimées.
- **RG-D-30 — Majorités (non paramétrables)** :

| Type de résolution | Majorité | Base | Référence |
|---|---|---|---|
| Ordinaire | > 1/2 des **voix exprimées** | voix pour + voix contre (blancs et abstentions exclus) | art. 550 |
| Extraordinaire | ≥ **2/3** des voix exprimées | idem | art. 554 |
| Assemblée spéciale | ≥ **2/3** des voix exprimées | idem | art. 557 |
| Transfert du siège hors de l'État partie | **unanimité** des membres présents ou représentés | — | art. 554 |
| Augmentation des engagements des actionnaires | **accord de chaque actionnaire** | — | art. 551 |
| Augmentation de capital par incorporation de réserves, bénéfices ou primes | majorité **AGO** malgré la nature statutaire | voix exprimées | art. 565 |

Tests entiers : ordinaire `2 × pour > pour + contre` ; extraordinaire et spéciale `3 × pour ≥ 2 × (pour + contre)`.

- **RG-D-27 — Exclusions de vote par résolution.** Les exclusions se calculent **au niveau de la résolution**, jamais de l'assemblée. Cas expressément prévus : cédant soumis à agrément (art. 766) ; bénéficiaire d'une suppression de DPS (art. 587) ; vendeur d'un bien à la société dans les deux ans de l'immatriculation pour une valeur ≥ 5 000 000 XOF (art. 547). Effet : les actions et voix de l'exclu sortent **du numérateur et du dénominateur** du quorum et de la majorité de cette seule résolution, y compris lorsqu'il agit comme mandataire.
- **Audit** : `SCRUTINY_OPENED`, `BALLOT_CAST` (sans identité, sur l'urne), `ATTENDANCE_MARK` (sur l'émargement), `SCRUTINY_CLOSED`, `SEAL_CREATED`, `RESULT_PROCLAIMED`.

```gherkin
Scénario: Ouverture impossible pour une résolution hors ordre du jour
  Etant donné une résolution proposée en séance et non inscrite à l'ordre du jour
  Quand le président tente d'ouvrir le scrutin
  Alors l'ouverture est refusée avec référence à l'article 522 de l'AUSCGIE
  Et l'exception de révocation et de remplacement d'administrateurs est rappelée à l'écran

Scénario: Un actionnaire ne peut voter deux fois sur la même résolution
  Etant donné un actionnaire ayant voté par correspondance sur la résolution 3
  Quand il se présente physiquement et tente de voter à nouveau sur cette résolution
  Alors le second vote est refusé
  Et le système indique lequel des deux votes est retenu selon la règle RG-D-31

Scénario: Contrôle de cardinalité entre urne et émargement à la clôture
  Etant donné 43 émargements effectifs sur la résolution 2 et 44 bulletins dans l'urne
  Quand le président tente de clôturer le scrutin
  Alors la clôture est refusée
  Et une alerte de sécurité de sévérité maximale est émise vers le PDG et le CAC

Scénario: Majorité des deux tiers en assemblée extraordinaire
  Etant donné une résolution extraordinaire recueillant 640 000 voix pour, 320 000 contre et 15 000 blancs
  Quand le dépouillement est effectué
  Alors les voix exprimées sont 960 000
  Et la résolution est rejetée car 3 x 640 000 est inférieur à 2 x 960 000
  Et les bulletins blancs ne sont pas comptés dans les voix exprimées

Scénario: Exclusion du vendeur d'un bien à la société
  Etant donné une résolution autorisant l'acquisition d'un immeuble appartenant à l'actionnaire "EKB-SH-000077" pour 40 000 000 XOF, la société étant immatriculée depuis 14 mois
  Quand le quorum et la majorité de cette résolution sont calculés
  Alors les actions de "EKB-SH-000077" sont exclues du numérateur et du dénominateur
  Et le rapport du commissaire aux comptes déposé au siège quinze jours au moins avant l'assemblée est exigé sous peine de nullité
```

**RG-D-31 — Concurrence entre modes d'expression du vote.** Un actionnaire ne dispose que d'**une seule** expression par résolution. Ordre de priorité, du plus fort au plus faible : (1) vote exprimé en séance par l'actionnaire présent physiquement ; (2) vote exprimé oralement à distance ; (3) vote par correspondance ; (4) vote du mandataire. L'expression de rang supérieur **annule** les précédentes, l'annulation étant journalisée et mentionnée au PV. Un bulletin de correspondance annulé est retiré de l'urne **avant** l'ouverture du scrutin, jamais après.

---

#### UC-D-13 — Proclamer les résultats

- **Acteur** : président du bureau. Sprint : **S3**.
- Affichage résolution par résolution : voix pour, contre, abstentions, blancs, voix exprimées, seuil, verdict `ADOPTED` / `REJECTED`, exclusions appliquées. Publication du **bulletin board** permettant la vérifiabilité individuelle (chaque votant retrouve son jeton) et universelle (recalcul du résultat par tout tiers à partir des bulletins publiés).

---

#### UC-D-14 — Rédiger et clore le procès-verbal

- **Acteur** : secrétaire, `SEC_GEN` ; signature par les membres du bureau. Sprint : **S3**. **Cas d'usage critique.**
- **Scénario nominal** : le système pré-remplit le PV à partir des données de séance selon le gabarit de l'art. 535 (voir §7.4 pour le contenu exact) ; le secrétaire complète le **résumé des débats** ; le système **refuse la clôture tant qu'une mention obligatoire est vide** ; signature par les membres du bureau ; archivage au siège avec la feuille de présence et ses annexes.
- **Conservation** : registre spécial **coté et paraphé par l'autorité judiciaire compétente**, ou feuilles mobiles numérotées sans discontinuité, paraphées et revêtues du sceau de l'autorité ; toute addition, suppression ou interversion est interdite (art. 135). Le système produit le document destiné à ce registre et gère la numérotation continue, mais **ne se substitue pas** à la formalité de cote et paraphe, qui reste physique. **HYPOTHÈSE À VALIDER** : recevabilité d'un registre de PV tenu sous forme électronique au regard du droit béninois — à confirmer auprès du greffe du Tribunal de Commerce de Cotonou.
- **Copies et extraits** : certifiés par le PDG, le président du conseil, l'administrateur général ou toute personne dûment mandatée (art. 536).
- **RG** : RG-D-32, RG-D-33, RG-F-05.

```gherkin
Scénario: Clôture du procès-verbal refusée si une mention obligatoire est vide
  Etant donné un procès-verbal dont le résumé des débats est vide
  Quand le secrétaire tente de clore le procès-verbal
  Alors la clôture est refusée
  Et le système énumère les mentions manquantes au regard de l'article 535 de l'AUSCGIE

Scénario: Le procès-verbal reprend le résultat des votes pour chaque résolution
  Etant donné une assemblée ayant statué sur 7 résolutions
  Quand le procès-verbal est généré
  Alors il comporte, pour chacune des 7 résolutions, le texte intégral et le résultat détaillé du vote
  Et il mentionne le quorum constaté et la composition du bureau

Scénario: Un procès-verbal clos n'est pas modifiable
  Etant donné un procès-verbal au statut CLOSED et signé par les membres du bureau
  Quand un utilisateur tente d'en modifier une mention
  Alors la modification est refusée
  Et seule l'émission d'un procès-verbal rectificatif, référencé au précédent, est possible
```

---

#### UC-D-15 — Gérer les convocations successives

- **Acteur** : `SEC_GEN`. Sprint : **S3**.
- Sur quorum non atteint : création automatique de l'assemblée de rang suivant avec **ordre du jour identique et verrouillé** (art. 524 : l'ordre du jour ne peut être modifié sur deuxième ni, pour l'AGE, sur troisième convocation, à peine de nullité) ; délai de convocation ramené à **6 jours au moins** (art. 518) ; pour l'AGE, contrôle du délai maximum de **deux mois** pour la troisième convocation (art. 553).

---

#### UC-D-16 — Mettre à disposition les documents de l'art. 525

- **Acteur** : `SEC_GEN` publie, `SHAREHOLDER` consulte. Sprint : **S3**.
- **Ouverture de l'accès exactement 15 jours avant** l'assemblée, et fermeture à la clôture. Documents pour l'AGO annuelle : (1) inventaire, états financiers de synthèse, liste des administrateurs ; (2) rapports du CAC et du conseil d'administration ou de l'administrateur général ; (3) le cas échéant, exposé des motifs, résolutions proposées, renseignements sur les candidats ; (4) **la liste des actionnaires** ; (5) montant global certifié par les CAC des rémunérations versées aux **dix** (ou **cinq** si l'effectif n'excède pas 200 salariés) dirigeants et salariés les mieux rémunérés.
- **Droit de copie** : emporté par le droit de prendre connaissance **sauf pour l'inventaire** ; le système désactive le téléchargement de l'inventaire et n'en autorise que la consultation à l'écran.
- Pour les assemblées autres que l'AGO annuelle : texte des résolutions, rapport du CA/AG, et le cas échéant rapport du CAC ou du liquidateur.
- **Information permanente (art. 526)** : à toute époque, accès et copie des documents de l'art. 525 des **trois derniers exercices**, des PV et feuilles de présence du conseil et des assemblées de ces trois exercices, et des conventions réglementées. Deux questions écrites par exercice au PDG, dont la réponse est communiquée au CAC.
- **Journalisation** : toute consultation et toute copie sont journalisées (utile en cas de contentieux fondé sur l'art. 528, qui permet une injonction sous astreinte).
- **RG** : RG-D-34, RG-D-35.

---

#### UC-D-17 — Tenir le registre des procès-verbaux

- **Acteur** : `SEC_GEN`, `CAC`. Sprint : **S3**.
- Numérotation continue sans discontinuité ; interdiction d'addition, de suppression et d'interversion ; accès permanent du CAC (art. 718 : il peut se faire communiquer notamment les **registres de procès-verbaux**).

### 4.4 Règles de gestion du module D (synthèse des règles non déjà énoncées)

| ID | Règle |
|---|---|
| RG-D-01 | Une résolution modifiant les statuts ne peut être inscrite à l'ordre du jour d'une AGO (art. 551). |
| RG-D-02 | L'AGO annuelle se tient dans les **6 mois** de la clôture de l'exercice (art. 548), sauf prorogation judiciaire enregistrée. Alertes à J-60 et J-30. |
| RG-D-03 | L'auteur de la convocation doit figurer parmi les auteurs légitimes de l'art. 516 ; le choix est enregistré et figure au PV (mode de convocation, art. 535). |
| RG-D-04 | Le droit de participer est subordonné à l'inscription des actions au nom de l'actionnaire dans le registre **au jour de l'assemblée** (art. 541). |
| RG-D-05 | Si les statuts le prévoient, la record date est le **troisième jour ouvré précédant l'assemblée à zéro heure, heure locale** (art. 541). Le calcul des jours ouvrés exclut les samedis, dimanches et jours fériés béninois (calendrier paramétrable, **HYPOTHÈSE À VALIDER** : source officielle du calendrier des jours fériés). |
| RG-D-06 | Le corps électoral est scellé (empreinte + horodatage) ; tout recalcul crée une nouvelle version, l'ancienne restant archivée. |
| RG-D-07 | Les copropriétaires d'actions indivises, les nu-propriétaires et les usufruitiers sont convoqués **dans les mêmes formes** que les actionnaires (art. 519). |
| RG-D-08 | Une assemblée irrégulièrement convoquée est **annulable**, sauf si tous les actionnaires étaient présents ou représentés (art. 519). Le système calcule et affiche en permanence l'indicateur « présence de la totalité des actionnaires », qui conditionne cette purge. |
| RG-D-09 | Délai de convocation : **15 jours au moins** avant l'assemblée sur première convocation, **6 jours au moins** sur convocations suivantes, le délai courant jusqu'à la **réception** ou la prise de connaissance (art. 518). |
| RG-D-10 | Les mentions de l'art. 519 sont toutes obligatoires ; la publication est bloquée si l'une manque. |
| RG-D-11 | L'assemblée ne passe à `CONVENED` que si chaque membre du corps électoral est couvert par au moins un mode légal effectivement émis avec preuve. |
| RG-D-12 | La convocation du CAC est obligatoire, à toutes les assemblées, **au plus tard** en même temps que celle des actionnaires, par lettre au porteur contre récépissé ou LRAR (art. 721). Blocage technique de la campagne actionnaires à défaut. |
| RG-D-13 | Seuils d'inscription de projets de résolution : 5 % / 3 % / 0,50 % selon le capital (art. 520) ; dépôt **10 jours au moins** avant l'assemblée (art. 521) ; nullité des délibérations si un projet recevable n'est pas soumis au vote. |
| RG-D-14 | Une procuration est valide si elle comporte : nom, prénoms, domicile, nombre d'actions **et** de droits de vote du mandant ; nature de l'assemblée ; signature précédée de la mention littérale « Bon pour pouvoir » ; date (art. 538). |
| RG-D-15 | Le mandataire peut être toute personne du choix du mandant, actionnaire ou non (art. 538). |
| RG-D-19 | Le vote par correspondance n'est disponible que si les statuts le prévoient (art. 133-1) ; les votants sont réputés présents pour le quorum et la majorité. |
| RG-D-20 | Double fenêtre : information d'absence **au moins 3 jours** avant l'assemblée ; réception du vote **au moins 24 heures** avant. Tout bulletin hors fenêtre est rejeté avec notification motivée. |
| RG-D-21 | La participation à distance n'est disponible que si les statuts le prévoient (art. 133-2) ; les participants sont réputés présents ; ils **votent oralement** ; aucun dispositif de vote par clic ne leur est proposé. |
| RG-D-22 | Tout incident technique en participation à distance est journalisé et injecté dans le PV (art. 133-2, 535). |
| RG-D-23 | La feuille de présence comporte les quatre catégories de l'art. 532, avec pour chacune nom, prénoms, domicile, nombre d'actions et **nombre de voix**. Elle est émargée à l'entrée en séance et reçoit en annexe, à la fin de l'assemblée, les procurations et les bulletins de vote par correspondance (art. 533). |
| RG-D-24 | La **certification par les scrutateurs** est bloquante : sans elle, les délibérations sont nulles de plein droit (art. 534). Aucun scrutin ne peut être ouvert avant. |
| RG-D-32 | Le PV comporte les onze éléments de l'art. 535 ; la clôture est refusée si l'un manque. |
| RG-D-33 | Un PV clos est immuable ; toute correction passe par un PV rectificatif référencé. |
| RG-D-34 | Les documents de l'art. 525 sont ouverts **exactement** 15 jours avant l'assemblée ; l'inventaire est consultable mais non copiable. |
| RG-D-35 | Toute consultation et toute copie de documents sont journalisées avec identité, horodatage, IP et pièce consultée. |
| RG-D-36 | Rétention minimale des PV, feuilles de présence et annexes : trois exercices au titre de l'art. 526, portée à 10 ans par le système compte tenu de l'archivage au siège (art. 135) et des délais de contestation. |

### 4.5 Écrans du module D

| ID | Écran | Rôle | Données | Actions | États | Profils |
|---|---|---|---|---|---|---|
| EC-D-01 | Assemblées | Pilotage | Liste des AG : type, date, rang, statut, quorum prévisionnel, indicateurs de conformité (CAC convoqué, mentions complètes, délais) | Créer, Dupliquer, Ouvrir | vide / liste / en préparation / convoquée / en séance / close | `SEC_GEN`, `PDG` ; `CAC` lecture ; `SHAREHOLDER` voit ses AG. |
| EC-D-02 | Ordre du jour | Rédaction | Résolutions ordonnées, type, texte, majorité requise, exclusions, documents rattachés, projets d'actionnaires en instance | Ajouter, Réordonner, Verrouiller | brouillon / verrouillé / verrouillé et immuable (2e convocation) | `SEC_GEN` édite, `PDG` valide. |
| EC-D-03 | Corps électoral | Contrôle | Record date, actions par catégorie, voix exerçables et théoriques, quatre dénominateurs, exclusions, empreinte de scellement | Calculer, Sceller, Exporter | non calculé / calculé / scellé / obsolète | `SEC_GEN`, `PDG`, `CAC`. |
| EC-D-04 | Campagne de convocation | Conformité | Par actionnaire : mode légal, canal, date d'envoi, date de réception estimée et constatée, statut de livraison, repli déclenché | Simuler, Lancer, Relancer, Déclencher repli, Exporter le PV de campagne | non lancée / en cours / partielle / complète / bloquée | `SEC_GEN`, `PDG`. |
| EC-D-05 | Procurations | Contrôle | Liste des mandats : mandant, mandataire, actions, voix, portée, statut, motif de rejet | Contrôler, Accepter, Rejeter, Révoquer | vide / en attente / acceptée / rejetée / révoquée | `SEC_GEN` ; `SHAREHOLDER` : ses mandats. |
| EC-D-06 | Votes par correspondance | Contrôle | Bulletins reçus, horodatage de réception, conformité des deux fenêtres, sens par résolution (scellé) | Contrôler, Rejeter avec motif | vide / reçus / hors délai | `SEC_GEN`. |
| EC-D-07 | Séance — émargement | Tenue | Liste d'émargement par catégorie, compteur temps réel actions/voix présentes, jauge de quorum par type de résolution | Émarger (signature), Rechercher, Certifier (scrutateurs) | avant séance / en cours / certifiée / scellée | `SEC_GEN`, scrutateurs, `PDG`. |
| EC-D-08 | Séance — scrutins | Vote | Résolution courante, texte, exclusions, compteur des voix, état de l'urne, incidents techniques | Ouvrir, Saisir vote oral, Clôturer, Dépouiller, Proclamer | non ouvert / ouvert / clos / dépouillé / proclamé | Bureau uniquement. `ADMIN_SYS` : aucun accès au contenu. |
| EC-D-09 | Procès-verbal | Rédaction | Gabarit art. 535 pré-rempli, mentions manquantes surlignées, résumé des débats, incidents | Compléter, Prévisualiser, Clore, Signer, Certifier une copie | brouillon / complet / clos / rectifié | Secrétaire, bureau, `PDG`. |
| EC-D-10 | Espace AG de l'actionnaire | Participation | Convocation, ordre du jour, documents de l'art. 525 (fenêtre de 15 jours), formulaire de procuration, formulaire de vote par correspondance, lien de participation à distance | Télécharger, Donner pouvoir, Révoquer pouvoir, Voter par correspondance, Rejoindre | avant ouverture / ouvert / clos | `SHAREHOLDER`. |
| EC-D-11 | Registre des PV | Archivage | PV numérotés sans discontinuité, feuilles de présence, annexes, empreintes | Consulter, Exporter, Certifier une copie | — | `SEC_GEN`, `PDG`, `CAC`. |

### 4.6 Cas limites et pièges — module D

| ID | Situation | Comportement |
|---|---|---|
| CL-D-01 | Quorum non atteint | L'assemblée ne délibère pas ; PV de carence ; création automatique de la convocation de rang suivant à ordre du jour identique et verrouillé ; délai réduit à 6 jours ; pour l'AGE, contrôle du délai de 2 mois pour la 3e convocation. |
| CL-D-02 | Tous les actionnaires présents ou représentés malgré une convocation irrégulière | L'indicateur de purge de l'art. 519 s'active ; le PV le mentionne expressément ; l'action en nullité pour irrégularité de convocation devient irrecevable. |
| CL-D-03 | Actionnaire décédé entre la record date et l'assemblée | Le corps électoral scellé est maintenu ; le mandataire de l'indivision successorale exerce les droits, sur justification ; à défaut de mandataire, les actions sont retirées du numérateur mais restent au dénominateur. |
| CL-D-04 | Actionnaire ajouté après la date d'arrêté du registre | Il ne vote pas ; le cédant reste inscrit ; avertissement affiché à la saisie de la cession (CL-B-12). Exception : si les statuts retiennent la record date au jour de l'assemblée et que l'inscription est antérieure à l'ouverture. |
| CL-D-05 | Actions nanties | Le constituant vote (art. 540) ; le créancier nanti n'apparaît pas au corps électoral. |
| CL-D-06 | Double vote (correspondance puis présence) | Une seule expression retenue selon RG-D-31 ; l'annulation du bulletin de correspondance intervient **avant** l'ouverture du scrutin ; l'incident est journalisé et mentionné au PV. |
| CL-D-07 | Révocation d'une procuration après émargement du mandataire | Sans effet sur les votes déjà exprimés ; prive le mandataire des votes non exprimés ; incident consigné au PV. |
| CL-D-08 | Actions de préférence sans droit de vote en AGE | Comptées au dénominateur (art. 553 vise « les actions ») ; leur traitement au numérateur est explicité à l'écran (**HYPOTHÈSE À VALIDER**). |
| CL-D-09 | Panne du canal de visioconférence pendant un scrutin | Suspension de séance ; journalisation ; reprise ; mention au PV ; si l'incident a privé un actionnaire de son vote, le président peut rouvrir le scrutin avant clôture — jamais après. |
| CL-D-10 | Résolution proposée en séance hors ordre du jour | Refusée (art. 522), sauf révocation et remplacement d'administrateurs ou de l'administrateur général. |
| CL-D-11 | Assemblée spéciale nécessaire | Une décision d'AG modifiant les droits d'une catégorie n'est **définitive** qu'après approbation par l'assemblée spéciale de cette catégorie (art. 555) ; le système marque la résolution `CONDITIONAL` et bloque sa mise en œuvre jusqu'à l'approbation spéciale. |
| CL-D-12 | Corrélation temporelle entre urne et émargement | L'horodatage des bulletins est tronqué à la minute et les bulletins sont publiés en lot mélangé, afin d'interdire la ré-identification par corrélation. Aucune clé étrangère n'existe entre urne et émargement. |
| CL-D-13 | Actionnaire indivis sans mandataire | Ne vote pas ; ses actions sortent du numérateur du quorum mais restent au dénominateur ; la feuille de présence le mentionne comme non représenté. |

---

## 5. Module E — Tableau de bord

### 5.1 Objectif et périmètre

Restituer, à toute date de valeur, une vue synthétique et exacte du capital, de l'actionnariat, des distributions et des échéances légales, avec des chiffres **dérivés du registre** et jamais saisis. Le tableau de bord est un **consommateur** du module B et du module C : il n'introduit aucune source de vérité nouvelle.

Le tableau de bord v1 est livré en **Sprint 1** avec les indicateurs alimentés par les modules A et B ; les blocs dividendes et AG s'activent aux sprints correspondants et affichent, avant activation, un état « non disponible à ce stade du projet » explicite plutôt qu'un zéro trompeur.

### 5.2 Acteurs et vues

| Profil | Vue |
|---|---|
| `PDG` | Vue direction complète : capital, actionnariat, concentration, dividendes, échéances légales, alertes de seuil, conformité. |
| `DIR_FIN` | Vue financière : capital, libérations, dividendes, retenues, trésorerie de distribution, échéances art. 146 et art. 269. |
| `SEC_GEN` | Vue opérationnelle : file de signature, mouvements en instance, dossiers d'agrément et leurs compteurs, campagnes de convocation, procurations. |
| `CAC` | Vue de contrôle : intégrité de la chaîne, écritures non signées, écarts de réconciliation, échéances de l'art. 140 et de l'art. 746-2, accès aux exports. |
| `SHAREHOLDER` | Vue personnelle : ses actions, sa participation, ses dividendes, ses AG, ses documents. |
| `ADMIN_SYS` | Vue technique : disponibilité, latence, files, erreurs, sans aucun montant ni identité nominative. |

### 5.3 Cas d'usage

#### UC-E-01 — Consulter le tableau de bord direction

- **Acteur** : `PDG`, `DIR_FIN`, `SEC_GEN`. Sprint : **S1** (v1), enrichi S2-S4.
- **Indicateurs (v1, Sprint 1)** :

| Indicateur | Définition exacte | Source |
|---|---|---|
| Nombre total d'actionnaires | `COUNT(DISTINCT titulaire)` des comptes `HOLDING` de solde > 0 à la date de valeur. Les fiches sans position sont exclues. L'auto-détention n'est pas un actionnaire. | Module B |
| Capital social | `Σ(quantité × nominal en vigueur à la date)` en XOF entiers, auto-détention incluse | Module B |
| Nombre d'actions émises | `|solde(ISSUANCE)|` | Module B |
| Répartition des actions | Table + treemap : actionnaire, actions, % capital (rationnel exact), % voix exerçables, catégorie | RG-B-52, RG-B-53 |
| Concentration | Part cumulée des 1, 5, 10 premiers actionnaires ; indice de Herfindahl-Hirschman calculé sur les rationnels exacts | Module B |
| Fraction libérée du capital | `Σ paid_up / Σ(quantité × nominal)` | Module B |
| Auto-détention | Quantité et % du capital, avec jauge vers le plafond statutaire de 10 % | UC-B-16, CL-B-09 (H-22) |
| ADP sans droit de vote | % du capital, jauge vers le plafond de 50 % | art. 778-1 |
| Mouvements du mois | Nombre par nature, volume d'actions transférées | Module B |
| Écritures en attente de signature | Compteur + ancienneté du plus ancien | UC-B-09 |

- **Indicateurs S2-S4** : dividendes distribués par exercice (brut, retenue, net, taux de recouvrement) ; évolution du capital (série temporelle avec facteur d'ajustement pour les divisions et regroupements, UC-B-14) ; taux de participation aux AG ; répartition des voix par mode de participation.
- **États** : `vide` (avant reprise du registre : message « registre non initialisé, exécuter UC-B-02 ») ; `chargement` (squelettes, jamais de zéro affiché) ; `partiel` (un widget en erreur n'invalide pas les autres, il affiche son propre message) ; `obsolète` (mode hors ligne PWA : bandeau avec l'horodatage des données en cache) ; `erreur`.
- **RG-E-01** : aucun indicateur n'est calculé à partir d'un champ mutable ; tous dérivent du registre par `positions_asof`. Les snapshots ne sont qu'un cache, réconcilié quotidiennement (RG-E-04).
- **RG-E-02** : tout indicateur affiche sa **date de valeur** et sa **date de calcul**. Aucun chiffre n'est affiché sans ces deux dates.
- **RG-E-03** : les pourcentages sont arrondis à 4 décimales pour l'affichage ; si une somme d'affichage doit faire 100,00 %, la normalisation par plus forts restes est appliquée **à l'affichage seulement**, avec une mention explicite.
- **RG-E-04** : un job quotidien recalcule les snapshots depuis le registre et compare ; tout écart déclenche une alerte critique et le basculement automatique de l'affichage sur le calcul direct.

```gherkin
Scénario: Le nombre d'actionnaires exclut les fiches sans position
  Etant donné 1 240 fiches actives dont 37 sans aucune position au 30/06/2027
  Quand j'ouvre le tableau de bord à la date de valeur du 30/06/2027
  Alors le nombre total d'actionnaires affiché est 1 203
  Et la définition retenue est consultable au survol de l'indicateur

Scénario: Un écart entre le snapshot et le recalcul déclenche une alerte
  Etant donné un snapshot indiquant 1 000 000 d'actions en circulation
  Et un recalcul depuis le registre indiquant 999 500
  Quand le job de réconciliation quotidien s'exécute
  Alors une alerte critique est émise vers le PDG, le CAC et l'administrateur système
  Et le tableau de bord bascule sur le calcul direct depuis le registre

Scénario: Aucun zéro trompeur pendant le chargement
  Etant donné une latence de 2 secondes sur le calcul du capital social
  Quand j'ouvre le tableau de bord
  Alors le widget affiche un état de chargement
  Et il n'affiche jamais la valeur zéro avant l'obtention du résultat
```

#### UC-E-02 — Consulter le tableau de bord actionnaire

- **Acteur** : `SHAREHOLDER`. Sprint : **S1**.
- Indicateurs : mes actions par catégorie ; ma participation en % du capital et en % des voix exerçables ; l'évolution de ma position ; mes lots avec date d'entrée nominative, éligibilité au vote double et fraction libérée ; mes grèvements ; mes dividendes perçus ; mes prochaines AG et mes documents.
- **RG-E-05** : l'actionnaire ne voit **jamais** la position nominative d'un autre actionnaire, sauf pendant la fenêtre de 15 jours de l'art. 525 où la **liste des actionnaires** lui est ouverte (droit légal, EC-F-04) et via l'information permanente de l'art. 526.

#### UC-E-03 — Surveiller les alertes de seuils légaux

- **Acteur** : `PDG`, `DIR_FIN`, `CAC`. Sprint : **S2**.
- **Seuils surveillés** :

| Alerte | Déclencheur | Référence | Sévérité |
|---|---|---|---|
| Capitaux propres < 1/2 du capital | `capitaux_propres × 2 < capital` | art. 664 | Critique — compte à rebours de 4 mois après approbation des comptes |
| Capital sous le minimum légal | `capital < 10 000 000` (ou `< 100 000 000` si APE) | art. 387, 824 | Bloquante |
| Auto-détention | ≥ 8 % (avertissement), ≥ 9,5 % (critique), > 10 % (blocage) | Plafond **statutaire et prudentiel paramétrable** — **HYPOTHÈSE À VALIDER (H-22)**, UC-B-16. L'art. 640 vise la privation du dividende, l'art. 542 la privation du droit de vote et l'exclusion du quorum : **aucun des deux ne porte le plafond de détention** | Graduée |
| ADP sans droit de vote | ≥ 45 % (avertissement), > 50 % (blocage) | art. 778-1 | Graduée |
| AGO annuelle | J-60, J-30, J-7 avant `clôture + 6 mois` | art. 548 | Croissante |
| Transmission au CAC | J-15 avant `AGO − 45 jours` | art. 140 | Élevée |
| Mise en paiement du dividende | J-60, J-30, J-7 avant `clôture + 9 mois` | art. 146 | Croissante |
| Dépôt des états financiers au RCCM | J-15 avant `approbation + 1 mois` | art. 269, sanction art. 890-1 | Élevée |
| Libération du capital | J-90 avant l'échéance des 3 ans (art. 389 ou art. 774 selon l'origine) | art. 389, 774 | Élevée |
| Compteurs d'agrément | J-15 et J-5 avant chacun des trois délais de 3 mois | art. 768, 769, 771 | Critique |
| Écritures non signées | Ancienneté > 5 jours ouvrés | art. 746-1 | Élevée |
| Chaîne d'intégrité | Toute rupture | — | Maximale |
| Franchissement de seuil de participation | 5 %, 10 %, 20 %, 1/3, 50 %, 2/3, 90 % du capital ou des voix (**HYPOTHÈSE À VALIDER** : seuils statutaires ou de pacte à confirmer, l'AUSCGIE ne posant pas d'obligation générale de déclaration pour une SA non cotée) | — | Information |

- **RG-E-06** : chaque alerte porte l'article de référence, la date d'échéance, le nombre de jours restants et l'action corrective proposée avec lien direct vers le cas d'usage concerné.

#### UC-E-04 — Consulter l'évolution du capital

- **Acteur** : `PDG`, `DIR_FIN`, `CAC`. Sprint : **S2**.
- Série temporelle du capital social, du nombre d'actions et du nombre d'actionnaires, avec marqueurs des opérations (augmentation, réduction, division, regroupement, rachat) et **facteur d'ajustement** appliqué pour rendre les séries homogènes de part et d'autre d'une division ou d'un regroupement. Comparaison entre deux dates avec delta détaillé.

#### UC-E-05 — Exporter un widget ou le tableau de bord

- **Acteur** : tous profils internes. Sprint : **S2**.
- Export PNG/PDF/CSV avec filigrane, date de valeur, date de calcul et référence d'export. Journalisé.

### 5.4 Écrans du module E

| ID | Écran | Rôle | Données | Actions | États | Profils |
|---|---|---|---|---|---|---|
| EC-E-01 | Tableau de bord direction | Pilotage | Grille de widgets (KPI, répartition, concentration, mouvements, alertes, échéancier légal) | Changer la date de valeur, Filtrer par catégorie, Exporter, Épingler | vide / chargement / complet / partiel / obsolète (hors ligne) / erreur | `PDG`, `DIR_FIN`, `SEC_GEN` ; contenu adapté au profil. |
| EC-E-02 | Mon espace (actionnaire) | Restitution personnelle | Position, participation, lots, grèvements, dividendes, AG, documents | Télécharger attestation, Voir mes mouvements, Rejoindre une AG | chargement / complet / sans position | `SHAREHOLDER`. |
| EC-E-03 | Alertes et échéancier légal | Conformité | Liste triée par échéance : alerte, article, échéance, jours restants, responsable, action | Acquitter, Assigner, Ouvrir l'action corrective | vide (aucune alerte) / liste / critique | `PDG`, `DIR_FIN`, `SEC_GEN`, `CAC` (lecture). |
| EC-E-04 | Évolution du capital | Analyse | Séries temporelles ajustées, marqueurs d'opérations, table des variations | Comparer deux dates, Exporter | vide / série / série incomplète (avant reprise) | Internes + `CAC`. |
| EC-E-05 | Supervision technique | Exploitation | Disponibilité, latence P50/P95, files d'attente, taux d'erreur, état des jobs d'intégrité | Relancer un job, Consulter les logs | — | `ADMIN_SYS` uniquement, sans donnée nominative ni montant. |

### 5.5 Cas limites — module E

| ID | Situation | Comportement |
|---|---|---|
| CL-E-01 | Date de valeur antérieure à la reprise du registre | Les widgets affichent « antérieur à l'initialisation du registre », jamais zéro. |
| CL-E-02 | Division du nominal dans la période affichée | Les séries sont ajustées par le facteur ; une note explicite mentionne l'opération et la date. |
| CL-E-03 | Contre-passation postérieure modifiant un passé | La série change lorsqu'on modifie la date de connaissance ; le tableau de bord expose ce paramètre pour permettre la comparaison « tel que connu à la date X ». |
| CL-E-04 | Mode hors ligne PWA | Données servies depuis le cache, bandeau permanent avec l'horodatage, actions d'écriture désactivées. |
| CL-E-05 | Actionnaire unique détenant 100 % | Les graphiques de répartition dégradent proprement ; l'indice de concentration vaut 10 000. |

---

## 6. Module F — Documents

### 6.1 Objectif et périmètre

Produire, signer, sceller, distribuer et vérifier les documents opposables de la société. Tous les documents sont générés **exclusivement** à partir des données du registre et des assemblées, en PDF/A, en **français** (langue de production des documents opposables ; toute autre langue est une traduction de confort non opposable), avec un cartouche de vérification.

### 6.2 Principes transverses

- **RG-F-01** — Tout document opposable porte : un **numéro de document** unique et séquentiel, une **date d'édition**, une **date de valeur** des données, l'identité du signataire, l'empreinte SHA-256 du document, un **QR code de vérification** renvoyant vers une page publique permettant de contrôler l'authenticité par empreinte (sans divulguer de donnée nominative à un tiers non autorisé).
- **RG-F-02** — Toute émission de document est journalisée : demandeur, destinataire, périmètre, empreinte, horodatage.
- **RG-F-03** — Le logiciel produit des **projets** pour tout acte nécessitant la forme notariée ou authentique (modification statutaire, art. 10) ; il ne produit **jamais** l'acte opposable lui-même.
- **RG-F-04** — Les documents sont conservés au minimum 10 ans, et en toute hypothèse pendant toute la durée d'un contentieux ouvert.
- **RG-F-05** — Un document signé est immuable ; toute correction est un document rectificatif référençant le précédent, jamais un remplacement.

### 6.3 Cas d'usage

| ID | Cas d'usage | Acteur | Sprint |
|---|---|---|---|
| UC-F-01 | Éditer une attestation d'actionnaire | `SEC_GEN`, `SHAREHOLDER` (auto-service) | S1 |
| UC-F-02 | Éditer un certificat de détention d'actions | `SEC_GEN`, `SHAREHOLDER` | S1 |
| UC-F-03 | Éditer le registre des actionnaires (registre des titres nominatifs) | `SEC_GEN`, `PDG`, `CAC` | S1 |
| UC-F-04 | Éditer la liste des actionnaires de l'art. 525 | `SEC_GEN` | S2 |
| UC-F-05 | Éditer un procès-verbal d'assemblée | Secrétaire, `SEC_GEN` | S3 |
| UC-F-06 | Éditer la feuille de présence | `SEC_GEN` | S3 |
| UC-F-07 | Éditer le rapport annuel et le dossier de l'AGO | `DIR_FIN`, `SEC_GEN` | S3 |
| UC-F-08 | Éditer les états statistiques | `PDG`, `DIR_FIN` | S2 |
| UC-F-09 | Éditer la déclaration des dirigeants sur la tenue du registre | `PDG` | S2 |
| UC-F-10 | Vérifier l'authenticité d'un document | Public / tiers | S2 |
| UC-F-11 | Éditer une attestation de dépôt d'acte de cession | `PDG` | S2 |
| UC-F-12 | Éditer le bordereau de dividende | `DIR_FIN` | S2 |

**Scénario nominal générique** : sélection du modèle et du périmètre → sélection de la date de valeur et de la date de connaissance → prévisualisation avec contrôle des mentions obligatoires (blocage si une mention est vide) → signature (le cas échéant) → génération PDF/A, calcul d'empreinte, horodatage, scellement → distribution (téléchargement, espace personnel, e-mail avec lien signé) → journalisation.

**Scénarios d'erreur génériques** : donnée obligatoire manquante → blocage avec liste des manques ; date de valeur antérieure à l'initialisation du registre → refus ; signataire non habilité → refus + `SECURITY_EVENT` ; échec de l'horodatage externe → document généré en `PENDING_TIMESTAMP`, non distribuable, avec relance automatique.

### 6.4 Contenu exact des documents

#### 6.4.1 Attestation d'actionnaire (UC-F-01)

L'AUSCGIE ne définit pas ce document, qui relève de la pratique. Son contenu est donc construit à partir des mentions obligatoires de tout avis social (art. 257-1) et des mentions du registre (art. 746-1). **HYPOTHÈSE À VALIDER** : forme et valeur probante à confirmer par conseil béninois.

Mentions obligatoires :
1. Dénomination sociale **Ekanbonou SA** et, le cas échéant, sigle.
2. Forme de la société : société anonyme de droit OHADA.
3. **Montant du capital social** en XOF, à la date de valeur.
4. Adresse du siège social.
5. **Numéro d'immatriculation au RCCM** et greffe de tenue.
6. Identité complète du titulaire : nom, prénoms (ou dénomination et forme), **domicile** (art. 746-1 2°), date de naissance ou numéro d'immatriculation.
7. Référence d'actionnaire (`party_reference`).
8. **Nombre d'actions détenues**, par catégorie, en chiffres et en toutes lettres.
9. **Valeur nominale** unitaire et valeur nominale totale détenue.
10. **Quotité du capital** détenue, exprimée en pourcentage à 4 décimales **et** en fraction exacte.
11. **Nombre de voix** attachées, exerçables et théoriques, avec mention du vote double le cas échéant.
12. Forme des titres : **nominative** (art. 748-1).
13. Fraction libérée et, si les actions ne sont pas entièrement libérées, mention de leur **non-négociabilité** (art. 761).
14. Existence éventuelle de grèvements : nantissement, séquestre, avec quantité grevée.
15. **Date de valeur** des données et date d'édition.
16. Mention : « Extrait des registres de titres nominatifs tenus par la société en application de l'article 746-1 de l'Acte uniforme relatif au droit des sociétés commerciales et du groupement d'intérêt économique. »
17. Lieu, date, qualité, nom et signature du représentant légal ou de son délégué.
18. Numéro de document, empreinte SHA-256, QR code de vérification.
19. Mention : « La présente attestation ne constitue pas un titre négociable et ne vaut pas certificat de propriété opposable aux tiers. »

#### 6.4.2 Certificat de détention d'actions (UC-F-02)

Reprend l'intégralité des mentions 1 à 19 de l'attestation, **plus** :

20. **Numéros d'ordre des titres** détenus (plages `int8range` restituées en intervalles lisibles).
21. Détail **par lot** : quantité, date d'entrée au nominatif, date de jouissance, fraction libérée, éligibilité au droit de vote double et date d'acquisition de ce droit.
22. Historique des **écritures de registre** ayant constitué la position, avec numéro d'ordre, date d'opération, date d'effet et nature.
23. Catégorie et **caractéristiques** des actions (droits particuliers, rang de dividende, coefficient de voix), avec référence à l'article des statuts et à la version applicable à la date de valeur.
24. Mention de la date à laquelle le transfert de propriété a été opéré par l'inscription en compte (art. 744-1) pour chaque lot acquis par cession.

#### 6.4.3 Registre des actionnaires — registre des titres nominatifs (UC-F-03)

Document légal central. En-tête :
- Dénomination, sigle, forme, capital social, siège, numéro RCCM.
- Intitulé : « Registre des titres nominatifs — article 746-1 AUSCGIE ».
- Catégorie(s) de titres couverte(s) ; le pluriel « registres » de l'art. 746-1 autorisant un registre par catégorie ou par nature d'opération, le système produit par défaut un registre unique multi-catégories et propose l'édition par catégorie.
- Période couverte, date de valeur, date de connaissance, date d'édition.
- Nom et qualité de la personne assurant la tenue (la société ou la personne habilitée).

Corps — **une ligne par écriture**, comportant les six mentions limitatives de l'art. 746-1 :
1. **Date de l'opération**.
2. **Nom, prénoms et domicile de l'ancien titulaire** et **du nouveau titulaire**, en cas de transfert. En cas de conversion de titres au porteur en titres nominatifs, nom, prénoms et domicile du titulaire. Le nom de l'ancien titulaire **peut** être remplacé par un numéro d'ordre permettant de le retrouver dans les registres (art. 746-1 al. 3) : option de pseudonymisation activable par la société.
3. **Valeur nominale** et **nombre de titres** transférés ou convertis. Pour les actions, le capital social et le nombre de titres représenté par l'ensemble des actions de la même catégorie **peuvent** remplacer la valeur nominale.
4. **Catégorie et caractéristiques** des actions transférées ou converties, si plusieurs catégories coexistent dans un registre unique.
5. **Numéro d'ordre** affecté à l'opération, continu et sans discontinuité.
6. **Nature de l'opération** parmi les quatre types couverts : **transfert, conversion, nantissement, séquestre**.

Colonnes complémentaires (non exigées par l'art. 746-1 mais nécessaires à la valeur probante et à l'audit) : date d'effet (inscription en compte, art. 744-1), date de notification à la société, formalité d'opposabilité accomplie (art. 763-1), référence de l'acte et empreinte SHA-256, **identité du signataire et date de signature** (art. 746-1 in fine), empreinte de chaînage, référence de la contre-passation le cas échéant.

Pied de document :
- Récapitulatif : nombre d'écritures, première et dernière écriture, total des actions en circulation par catégorie, capital social.
- Attestation de continuité de la numérotation et d'intégrité de la chaîne de hachage, avec la valeur de l'empreinte finale.
- Signature du représentant légal, sceau d'horodatage, QR code.
- Mention : « Les écritures du présent registre sont signées par le représentant légal de la société ou son délégué conformément à l'article 746-1 de l'AUSCGIE. Ce registre est soumis au contrôle annuel du commissaire aux comptes en application de l'article 746-2. »

**Note de conformité** : l'AUSCGIE **n'impose pas** la cote et le paraphe par l'autorité judiciaire pour le registre des titres nominatifs — cette exigence de l'art. 135 vise le registre des **procès-verbaux**. Le système ne doit donc pas imposer cette formalité au registre des titres, sous peine de créer une contrainte inutile ; il l'impose en revanche au registre des PV.

#### 6.4.4 Liste des actionnaires (art. 525 4°) (UC-F-04)

Document distinct du registre, destiné à la communication aux actionnaires pendant les 15 jours précédant l'AGO annuelle et au titre de l'information permanente (art. 526).

Mentions : identification de la société (dénomination, sigle, forme, capital, siège, RCCM) ; date d'arrêté ; pour chaque actionnaire, nom et prénoms ou dénomination, domicile ou siège, nombre d'actions détenues par catégorie, quotité du capital et nombre de voix ; totaux ; mention de l'assemblée à laquelle la liste se rapporte ; date d'édition, signature, empreinte, QR code.

**Règle de diffusion** : la liste est communicable **aux actionnaires** (droit légal, art. 525) et au CAC ; elle n'est pas publique. Chaque consultation et chaque copie sont journalisées (art. 528).

#### 6.4.5 Procès-verbal d'assemblée (UC-F-05)

Contenu obligatoire, art. 535 — **onze éléments**, tous bloquants à la clôture :

1. **Date** et **lieu** de la réunion.
2. **Nature** de l'assemblée : ordinaire, extraordinaire, spéciale, ou mixte.
3. **Mode de convocation** : insertion au journal d'annonces légales, lettre au porteur contre récépissé, LRAR, télécopie, courrier électronique — avec l'auteur de la convocation (art. 516) et la date d'envoi et de réception.
4. **Ordre du jour**, reproduit intégralement.
5. **Composition du bureau** : président, deux scrutateurs, secrétaire, avec leur qualité et le fondement de leur désignation (art. 529-531).
6. **Quorum** : numérateur, dénominateur, base retenue, rang de convocation, verdict.
7. **Texte des résolutions** soumises au vote, résolution par résolution, intégralement.
8. **Résultat des votes pour chaque résolution** : voix pour, voix contre, abstentions, bulletins blancs (non comptés dans les voix exprimées), voix exprimées, seuil applicable, verdict, exclusions de vote appliquées et leur fondement.
9. **Documents et rapports présentés** à l'assemblée, avec leur référence et leur empreinte.
10. **Résumé des débats**.
11. Mention du **vote par correspondance** et du **vote à distance**, ainsi que de tout **incident technique** survenu et ayant perturbé le déroulement (art. 134, 133-2, 535).

Mentions complémentaires imposées par la pratique et par le système : identification complète de la société (art. 257-1) ; nombre d'actionnaires présents, représentés, à distance et votant par correspondance ; nombre total d'actions et de voix représentées ; référence de la feuille de présence et de ses annexes ; numéro d'ordre du PV dans le registre ; **signature des membres du bureau** ; mention d'archivage au siège social avec la feuille de présence conformément à l'art. 135 ; empreinte et QR code.

Pour les **copies et extraits** : cartouche de certification par le PDG, le président du conseil, l'administrateur général ou toute personne dûment mandatée (art. 536).

#### 6.4.6 Feuille de présence (UC-F-06)

Art. 532-534. Mentions : identification de la société et de l'assemblée ; date, heure et lieu ; pour chaque ligne, **outre le nombre d'actions dont dispose le participant et le nombre de voix attachées** :
1. nom, prénoms et domicile de chaque **actionnaire présent ou représenté** ;
2. nom, prénoms et domicile de chaque **mandataire** ;
3. nom, prénoms et domicile de chaque actionnaire ayant participé par **visioconférence ou tout moyen de télécommunication** permettant son identification ;
4. nom, prénoms et domicile de chaque actionnaire ayant adressé un **formulaire de vote par correspondance**.

Plus : emplacement d'**émargement** (signature au moment de l'entrée en séance) ; bordereau des **annexes** (procurations et bulletins de vote par correspondance, annexés à la fin de l'assemblée) avec l'empreinte de chaque pièce ; totaux par catégorie ; **certification « sincère et véritable » par les scrutateurs** avec leurs nom, prénoms et signature, sous leur responsabilité — mention dont l'absence entraîne la nullité des délibérations (art. 534).

#### 6.4.7 Déclaration des dirigeants sur la tenue du registre (UC-F-09)

Art. 746-2. Document annexé au rapport du commissaire aux comptes soumis à l'AGO annuelle. Mentions : identification de la société ; exercice concerné ; déclaration expresse que les registres de titres nominatifs ont été tenus à jour conformément à l'art. 746-1 ; nombre d'écritures de l'exercice, première et dernière écriture, empreinte de la chaîne à la clôture ; mention de la signature de chaque écriture par le représentant légal ou son délégué, avec la liste des délégations en vigueur ; date, qualité, nom et signature des dirigeants.

#### 6.4.8 Attestation de dépôt d'un acte de cession (UC-F-11)

Art. 763-1 3°. Délivrée par le PDG, le DG ou l'administrateur général en contrepartie du dépôt d'un original de l'acte de cession au siège social ; constitue l'une des trois formalités rendant la cession opposable à la société. Mentions : identification de la société ; identité du déposant ; identification de l'acte déposé (parties, nombre d'actions, catégorie, date), empreinte SHA-256 ; date et heure du dépôt ; nom, qualité et signature du délivrant ; numéro d'attestation ; mention de l'art. 763-1 3°.

#### 6.4.9 Rapports annuels et états statistiques (UC-F-07, UC-F-08)

Le rapport annuel n'est pas un document dont l'AUSCGIE fixe la forme dans le détail ; le système produit le **dossier de l'AGO** : états financiers de synthèse (bilan, compte de résultat, TAFIRE, état annexé — SYSCOHADA), rapport de gestion, rapports du CAC, projet d'affectation du résultat, liste des actionnaires, liste des administrateurs, montant global des rémunérations des dix (ou cinq) dirigeants et salariés les mieux rémunérés certifié par les CAC, texte des résolutions, exposé des motifs, renseignements sur les candidats administrateurs (art. 523).

Les états statistiques couvrent : répartition du capital par tranche de détention, par catégorie, par pays de résidence, par sexe et par tranche d'âge (personnes physiques) ; évolution du nombre d'actionnaires ; concentration ; volumes de mouvements par nature et par période ; taux de participation aux AG ; historique des dividendes.

### 6.5 Écrans du module F

| ID | Écran | Rôle | Données | Actions | États | Profils |
|---|---|---|---|---|---|---|
| EC-F-01 | Bibliothèque de documents | Accès unifié | Modèles disponibles, documents émis (numéro, type, destinataire, date, empreinte, statut) | Générer, Rechercher, Télécharger, Révoquer | vide / liste / génération en cours / en attente d'horodatage | Tous internes ; `SHAREHOLDER` : ses documents. |
| EC-F-02 | Assistant de génération | Production | Choix du modèle, périmètre, date de valeur, date de connaissance, prévisualisation avec mentions manquantes surlignées | Prévisualiser, Générer, Signer, Distribuer | brouillon / mentions manquantes / prêt / signé / distribué | Selon le document ; signature réservée aux habilités. |
| EC-F-03 | Registre imprimable | Restitution légale | Rendu paginé du registre avec en-tête, corps, pied, contrôle de continuité | Choisir la période, Exporter PDF/A, Vérifier la chaîne | — | `SEC_GEN`, `PDG`, `CAC`. |
| EC-F-04 | Liste des actionnaires (fenêtre art. 525) | Droit de communication | Liste arrêtée, mention de l'assemblée, compte à rebours de la fenêtre de 15 jours | Consulter, Copier (sauf inventaire) | fermée / ouverte / expirée | `SHAREHOLDER` pendant la fenêtre ; internes et `CAC` en permanence. |
| EC-F-05 | Vérification d'authenticité | Contrôle public | Saisie du numéro de document ou de l'empreinte, ou lecture du QR code ; résultat : authentique / inconnu / révoqué, avec date d'émission et type — **sans donnée nominative** | Vérifier | saisie / authentique / inconnu / révoqué | Public. |

### 6.6 Cas limites — module F

| ID | Situation | Comportement |
|---|---|---|
| CL-F-01 | Attestation demandée pour une date de valeur où l'actionnaire ne détenait rien | Génération d'une attestation de **non-détention**, explicitement intitulée comme telle, jamais une attestation à zéro action. |
| CL-F-02 | Document demandé alors qu'une contre-passation est en cours de préparation | Avertissement affiché : « une rectification est en cours d'instruction » ; la génération reste possible, la date de connaissance figurant au document. |
| CL-F-03 | Actionnaire dont la cession est `ENFORCEABILITY_PENDING` | Le certificat porte la mention « opposabilité à la société non encore constituée au sens de l'article 763-1 ». |
| CL-F-04 | Registre édité avec pseudonymisation de l'ancien titulaire | Le numéro d'ordre de substitution est imprimé ; une table de correspondance à diffusion restreinte est générée séparément (art. 746-1 al. 3). |
| CL-F-05 | Horodatage externe indisponible | Document en `PENDING_TIMESTAMP`, non distribuable, relance automatique toutes les 15 minutes, alerte à H+2. |
| CL-F-06 | Document révoqué (erreur détectée après diffusion) | Statut `REVOKED` ; la page de vérification publique répond « révoqué » ; un document rectificatif est émis et référencé. |

---

## 7. Module N — Notifications (transverse)

### 7.1 Objectif et périmètre

Acheminer, prouver et archiver toutes les communications de la société vers ses actionnaires et ses organes, en distinguant strictement les **modes légaux** (opposables) des **canaux accessoires** (sans valeur juridique).

**Principe fondateur, codé et non contournable** : une convocation d'AG **n'est jamais** satisfaite par SMS. L'art. 516 de l'AUSCGIE énumère limitativement les modes de convocation : insertion dans un journal habilité à recevoir les annonces légales, lettre au porteur contre récépissé, LRAR, télécopie ou courrier électronique, ces deux derniers sous condition d'accord écrit préalable. Le SMS est un canal de rappel, d'accusé ou d'alerte.

### 7.2 Modèle

| Objet | Rôle |
|---|---|
| `notification_event` | Fait métier déclencheur (convocation, mise en paiement, changement de participation, alerte de sécurité). |
| `legal_delivery_mode` | `JAL`, `LRAR`, `LETTER_WITH_RECEIPT`, `EMAIL_WITH_WRITTEN_CONSENT`, `FAX_WITH_WRITTEN_CONSENT`, `BAILIFF_SERVICE`. |
| `accessory_channel` | `SMS`, `PUSH`, `EMAIL_INFORMATIONAL`, `IN_APP`. |
| `notification` | Un message pour un destinataire : `event_id`, `party_id`, `template_version`, snapshot des données de rendu, mode légal ou canal accessoire, `idempotency_key`. |
| `outbox` | État, tentatives, prochaine tentative, dernier code d'erreur. |
| `delivery_events` | Transition de statut, horodatage fournisseur, horodatage serveur, payload brut — **immuable**. |
| `notification_proof` | Bundle scellé et horodaté par destinataire et par événement. |

### 7.3 Cas d'usage

| ID | Cas d'usage | Déclencheur | Modes / canaux | Sprint |
|---|---|---|---|---|
| UC-N-01 | Convoquer à une assemblée | UC-D-03 | Mode légal obligatoire + SMS/push accessoires | S2 |
| UC-N-02 | Notifier la mise en paiement d'un dividende | UC-C-05 (état `APPROVED_FOR_PAYMENT`) | E-mail + SMS ; bordereau par lien signé | S2 |
| UC-N-03 | Notifier une modification de participation | Inscription d'un mouvement affectant l'actionnaire | E-mail + SMS | S1 |
| UC-N-04 | Émettre une alerte de sécurité | Connexion depuis un nouvel appareil, changement de téléphone / e-mail / mot de passe / IBAN, échecs répétés | SMS + e-mail, non désactivable | S1 |
| UC-N-05 | Envoyer un OTP | Authentification, signature, opération sensible | SMS (route prioritaire, secours distinct) | S1 |
| UC-N-06 | Relancer un dividende non réclamé | M+3, M+6, M+12 | E-mail + SMS + courrier | S4 |
| UC-N-07 | Alerter sur une échéance légale | UC-E-03 | E-mail interne + in-app | S2 |
| UC-N-08 | Produire le procès-verbal de campagne de notification | Fin d'une campagne de convocation | Export signé | S2 |

**Scénario nominal de UC-N-01 (le plus contraint)** :
1. Résolution du mode légal par destinataire (RG-N-01).
2. Calcul de la date d'envoi au plus tard à partir de la **date de réception** cible et du délai d'acheminement du canal (RG-N-03).
3. Écriture transactionnelle unique : fait métier + ligne `outbox` (pattern outbox transactionnel). Aucun appel fournisseur à l'intérieur de la transaction métier.
4. Worker de publication : appel fournisseur avec `Idempotency-Key` UUID stable dérivé de `(notification_id, canal, tentative_logique)`, TTL 72 h.
5. Persistance de chaque transition de statut reçue par webhook, avec payload brut.
6. Réconciliation : tout message sans statut final à H+12 est interrogé par appel API au fournisseur (les webhooks ne sont pas fiables et leur rétention est courte).
7. Repli automatique à **J-20** pour tout destinataire non couvert : LRAR ou lettre au porteur contre récépissé, puis remise en main propre contre décharge, et dans tous les cas insertion au journal d'annonces légales comme filet collectif.
8. Scellement du dossier de preuve et génération du PV de campagne.

### 7.4 Règles de gestion du module N

| ID | Règle |
|---|---|
| RG-N-01 | Le mode légal est résolu dans l'ordre : `EMAIL_WITH_WRITTEN_CONSENT` si un consentement écrit valide et non révoqué existe → sinon `LETTER_WITH_RECEIPT` si l'actionnaire est local → sinon `LRAR` → et dans tous les cas `JAL` comme filet collectif. Le SMS n'apparaît **jamais** comme mode légal. |
| RG-N-02 | La convocation par courrier électronique ou télécopie n'est licite que si **toutes** les actions sont nominatives (vrai par construction, art. 748-1) **et** si l'actionnaire a donné un **accord écrit préalable** avec communication de son adresse, révocable à tout moment (art. 518). Le consentement est stocké, horodaté et révocable. |
| RG-N-03 | Le délai de convocation se calcule sur la **réception**, pas sur l'émission (art. 518). Délais d'acheminement paramétrés par canal (**HYPOTHÈSE À VALIDER** : valeurs à calibrer avec La Poste du Bénin et les transporteurs ; valeurs initiales retenues : e-mail 0 jour, lettre locale 5 jours, LRAR locale 7 jours, international 15 jours). |
| RG-N-04 | Une assemblée ne passe à `CONVENED` que si chaque membre du corps électoral est couvert par au moins un mode légal **effectivement émis avec preuve**. |
| RG-N-05 | Unicité structurelle : contrainte `UNIQUE (event_id, party_id, channel)` interdisant le double envoi d'une convocation ou d'un OTP. Un redéploiement au milieu d'un batch ne peut pas produire de doublon. |
| RG-N-06 | Le dossier de preuve par destinataire et par événement contient : snapshot immuable de l'identité et des coordonnées **au moment de l'envoi** (jamais une jointure vers la fiche courante), version du template, contenu exact rendu, empreinte SHA-256 du PDF, canal et mode légal, horodatages d'émission et de livraison, identifiant fournisseur, payloads bruts des webhooks, référence de l'accord écrit. L'ensemble est chaîné par hachage et horodaté. |
| RG-N-07 | `sent` ne vaut pas réception : seul `delivered` atteste d'un accusé opérateur, et même `delivered` n'atteste pas la prise de connaissance. Les documents produits emploient une terminologie exacte. |
| RG-N-08 | Anti-fraude OTP : throttling par actionnaire (1 OTP / 60 s, 5 / heure, 20 / jour) ; pendant la durée de validité, une nouvelle demande **renvoie le même code** au lieu d'en générer un nouveau ; plafond de dépense quotidien par fournisseur avec coupe-circuit ; blocage des préfixes non attendus ; scoring des numéros récemment ajoutés. |
| RG-N-09 | Les templates SMS sont restreints au jeu **GSM 03.38** : les caractères `ê î ô û â ë ï œ ÿ` sont **interdits** (bascule en UCS-2 à 67 caractères par segment, doublement à triplement du coût). Un contrôle automatisé en intégration continue rejette tout template non conforme. |
| RG-N-10 | Le désabonnement un clic (RFC 8058), obligatoire pour la conformité Gmail/Yahoo, ne porte **que** sur les flux de finalité `INFORMATIONAL`. Il ne peut jamais retirer un actionnaire d'une convocation légale ; il déclenche au contraire la bascule vers le mode postal. |
| RG-N-11 | Les numéros sont normalisés en E.164 à 10 chiffres pour le Bénin ; un contrôle HLR est passé sur l'ensemble de la base **avant chaque campagne d'AG**, afin d'identifier les numéros invalides à temps pour le repli postal. |
| RG-N-12 | Retry avec backoff exponentiel plafonné (30 s, 2 min, 8 min, 30 min, 2 h) et jitter ; circuit breaker par fournisseur ; DLQ par canal. En contexte AG, **toute entrée en DLQ déclenche automatiquement le repli postal**, car elle signifie un actionnaire potentiellement non convoqué. |
| RG-N-13 | Stratégie multi-fournisseurs : agrégateur local béninois en route primaire pour le volume, fournisseur international en route de secours pour les OTP et alertes de sécurité, avec bascule automatique sur dégradation du taux de livraison. Métriques par opérateur (MTN, Moov, Celtiis) : taux de `delivered`, latence P50/P95, taux d'échec par code, réévaluées trimestriellement. |
| RG-N-14 | Le PDF de convocation n'est **pas** attaché aux e-mails de masse : un lien signé, valable pendant toute la fenêtre de 15 jours de l'art. 525, pointe vers l'espace actionnaire, qui journalise le téléchargement (horodatage, IP, user-agent). Cette trace de consultation est une preuve plus forte qu'une pièce jointe. La pièce jointe reste possible en envoi unitaire sur demande. |
| RG-N-15 | Conformité e-mail préalable à toute campagne : SPF, DKIM 2048 bits, DMARC (`p=none` puis durcissement), alignement strict du domaine `From:`, en-têtes `List-Unsubscribe` et `List-Unsubscribe-Post` sur les flux informatifs, taux de plainte < 0,1 %, IP dédiée chauffée plusieurs semaines avant le premier pic de 10 000 envois. |
| RG-N-16 | Fenêtre d'envoi : les contenus promotionnels sont limités à 8h00-17h00 GMT+1, hors dimanches et jours fériés. Les OTP, alertes de sécurité et convocations légales sont qualifiés `TRANSACTIONAL`/`CRITICAL` par le template et exemptés — cette qualification est auditable. (**HYPOTHÈSE À VALIDER** : contrainte issue de sources commerciales, à confirmer par saisine de l'ARCEP Bénin et contractuellement auprès des opérateurs.) |
| RG-N-17 | Formalités préalables auprès de l'APDP (déclaration ou autorisation selon la sensibilité, loi n° 2017-20, art. 405 et 407) accomplies et documentées avant tout traitement. Base légale documentée par finalité : obligation légale pour convocations et avis de dividende, intérêt légitime ou exécution du contrat pour les alertes de sécurité, consentement pour le reste. |
| RG-N-18 | Rétention des preuves de notification : 10 ans (les webhooks fournisseurs ne sont conservés que 30 jours côté prestataire ; la preuve doit être capturée et scellée au fil de l'eau, sans quoi elle est définitivement perdue). |

### 7.5 Écrans du module N

| ID | Écran | Rôle | Données | Actions | États | Profils |
|---|---|---|---|---|---|---|
| EC-N-01 | Campagnes | Pilotage | Campagnes par événement : destinataires, modes légaux, taux d'émission, de livraison, d'échec, replis déclenchés, coût estimé | Simuler, Lancer, Mettre en pause, Relancer les échecs, Exporter le PV de campagne | non lancée / en cours / terminée / dégradée | `SEC_GEN`, `PDG`. |
| EC-N-02 | Suivi par destinataire | Preuve | Chronologie des transitions, payloads bruts, empreintes, mode légal, preuve d'accord | Consulter, Télécharger le bundle de preuve, Forcer un repli | — | `SEC_GEN`, `PDG`, `CAC`. |
| EC-N-03 | Templates | Gouvernance | Versions immuables, canal, langue, contrôle GSM 03.38, nombre de segments estimé, qualification transactionnelle | Créer version, Prévisualiser, Tester | brouillon / validé / obsolète | `SEC_GEN`, `ADMIN_SYS` (technique). |
| EC-N-04 | Santé des canaux | Exploitation | Taux de livraison par opérateur, latences, DLQ, coût cumulé, coupe-circuit | Basculer de route, Purger la DLQ (avec motif) | nominal / dégradé / interrompu | `ADMIN_SYS`, `SEC_GEN`. |
| EC-N-05 | Mes notifications | Restitution | Historique reçu par l'actionnaire, canal, date, statut | Consulter, Demander un renvoi | vide / liste | `SHAREHOLDER`. |

### 7.6 Cas limites — module N

| ID | Situation | Comportement |
|---|---|---|
| CL-N-01 | Actionnaire sans e-mail consenti, sans téléphone valide et à l'étranger | Repli LRAR internationale déclenché à J-20 ; si le délai devient insuffisant, alerte bloquante proposant le report de l'assemblée ; le JAL couvre collectivement mais ne dispense pas de l'envoi individuel lorsqu'il a été retenu. |
| CL-N-02 | Hard bounce d'e-mail pendant la campagne | Adresse invalidée immédiatement, repli postal déclenché, actionnaire notifié par SMS de la nécessité de mettre à jour ses coordonnées. |
| CL-N-03 | Double envoi provoqué par un redéploiement | Impossible : contrainte d'unicité `(event_id, party_id, channel)` + `Idempotency-Key`. Toute tentative est journalisée comme `DUPLICATE_SUPPRESSED`. |
| CL-N-04 | Attaque de SMS pumping sur le formulaire OTP | Coupe-circuit sur le plafond de dépense, throttling par IP, compte et préfixe ; alerte de sécurité ; bascule sur route de secours. |
| CL-N-05 | Panne d'un agrégateur pendant la fenêtre de convocation | Bascule automatique de route ; si les deux routes sont indisponibles, escalade immédiate vers `PDG` : c'est un incident **juridique**, le délai de 15 jours ne se rattrape pas. |
| CL-N-06 | Actionnaire réclamant n'avoir jamais reçu sa convocation | Le bundle de preuve est produit en un clic : contenu exact, canal, horodatages, accusés, empreintes ; il est exportable et signé. |

---

## 8. Module R — Rapports

### 8.1 Objectif et périmètre

Produire les cinq familles de rapports du CDC §7, plus les rapports de conformité nécessaires au CAC et aux organes, avec des données dérivées et reproductibles.

### 8.2 Cas d'usage

| ID | Rapport | Contenu | Acteurs | Sprint |
|---|---|---|---|---|
| UC-R-01 | **Répartition du capital** | Par actionnaire, par catégorie, par tranche de détention, par pays, par nature de droit (pleine propriété, usufruit, nue-propriété, indivision) ; % capital et % voix avec rationnels exacts ; concentration ; comparaison entre deux dates | `PDG`, `DIR_FIN`, `SEC_GEN`, `CAC` | S1 |
| UC-R-02 | **Liste des actionnaires** | Voir §6.4.4 (document légal art. 525) | Tous + `SHAREHOLDER` pendant la fenêtre | S1 |
| UC-R-03 | **Historique des transferts** | Toutes les écritures de nature `TRANSFER`, `GIFT`, `INHERITANCE` sur une période : n° d'ordre, dates (opération, effet, notification, inscription), cédant, cessionnaire, catégorie, quantité, prix, formalité d'opposabilité, signataire | `PDG`, `SEC_GEN`, `CAC` | S1 |
| UC-R-04 | **Rapport des dividendes** | Par exercice : bénéfice distribuable, cascade d'affectation, DPA, brut, retenue, net, taux de recouvrement, non réclamés, reliquat au report à nouveau ; détail par bénéficiaire | `DIR_FIN`, `PDG`, `CAC` | S2 |
| UC-R-05 | **Statistiques financières** | Évolution du capital, de la fraction libérée, du nombre d'actionnaires, du rendement (dividende / nominal), du taux de participation aux AG, des volumes de mouvements | `PDG`, `DIR_FIN` | S2 |
| UC-R-06 | **Rapports de conformité** | Écritures non signées, ruptures de chaîne, écarts de réconciliation, échéances légales en retard, exports remis au CAC, accès aux documents de l'art. 525 | `CAC`, `PDG`, `ADMIN_SYS` | S2 |

### 8.3 Règles de gestion

| ID | Règle |
|---|---|
| RG-R-01 | Tout rapport est paramétré par **date de valeur** et **date de connaissance** et affiche les deux. Deux exécutions avec les mêmes paramètres produisent un résultat identique au XOF et à l'action près. |
| RG-R-02 | Tout rapport porte l'identité du demandeur, l'horodatage, l'empreinte, un filigrane, et est journalisé. |
| RG-R-03 | Les rapports lourds (> 5 000 lignes) s'exécutent en asynchrone avec notification et lien signé expirant à 24 h. |
| RG-R-04 | Formats : PDF/A (opposable), XLSX et CSV (exploitation), JSON-OCF (interopérabilité cap table). |
| RG-R-05 | Le `CAC` dispose d'un accès permanent et non restreignable à l'ensemble des rapports (art. 718) ; toute tentative de restriction est un incident de conformité (art. 900 : sanction pénale pour obstacle aux vérifications). |
| RG-R-06 | Les rapports nominatifs sont interdits au profil `ADMIN_SYS` ; seuls les rapports techniques agrégés lui sont ouverts. |

### 8.4 Écrans

| ID | Écran | Rôle | États |
|---|---|---|---|
| EC-R-01 | Catalogue de rapports | Sélection, paramétrage (dates, périmètre, format), aperçu | vide / paramétrage / exécution / prêt / expiré / erreur |
| EC-R-02 | Historique des exécutions | Rapports produits, demandeur, paramètres, empreinte, lien | vide / liste |
| EC-R-03 | Espace du commissaire aux comptes | Accès permanent : registre, PV, feuilles de présence, exports certifiés, déclaration des dirigeants, rapports de conformité | permanent |

---

## 9. Module T — Socle transverse : identité, droits, audit, performance

Ce module n'est pas listé au CDC §4 mais porte les exigences des sections §3, §5, §8 et §9, qui doivent être couvertes par la matrice de traçabilité.

### 9.1 Cas d'usage

| ID | Cas d'usage | Acteur | Sprint |
|---|---|---|---|
| UC-T-01 | S'authentifier par numéro de téléphone et mot de passe | Tous | S1 |
| UC-T-02 | Valider une seconde authentification (OTP SMS) | Tous | S1 |
| UC-T-03 | Réinitialiser un mot de passe oublié | Tous | S1 |
| UC-T-04 | Gérer les profils, rôles et habilitations | `ADMIN_SYS` | S1 |
| UC-T-05 | Consulter le journal des connexions et des opérations | `ADMIN_SYS`, `PDG`, `CAC` | S1 |
| UC-T-06 | Vérifier l'intégrité de la chaîne d'audit et l'ancrage externe | `ADMIN_SYS`, `CAC` | S2 |
| UC-T-07 | Gérer les sessions et les appareils de confiance | Tous | S2 |
| UC-T-08 | Installer et utiliser l'application en mode PWA hors ligne | Tous | S1 |

**UC-T-01 — Scénario nominal** : saisie du numéro E.164 et du mot de passe → vérification → envoi d'un OTP SMS → validation → ouverture de session avec sélection du profil actif si l'utilisateur en porte plusieurs → journalisation.
**Erreurs** : 5 échecs consécutifs → verrouillage temporaire progressif (1 min, 5 min, 15 min, 1 h) et alerte de sécurité ; numéro inconnu → message générique et délai constant (anti-énumération) ; OTP expiré (5 min) → réémission soumise au throttling RG-N-08.

### 9.2 Règles de gestion

| ID | Règle |
|---|---|
| RG-T-04 | Temps de réponse : P95 < 3 secondes pour tout écran et toute API en charge nominale (CDC §9). Les traitements dépassant ce seuil (imports, rapports lourds, calculs de corps électoral) sont **obligatoirement** asynchrones avec retour immédiat et notification. |
| RG-T-05 | L'identifiant de connexion est le **numéro de téléphone** au format E.164 (CDC §5). L'e-mail est un canal, jamais un identifiant. |
| RG-T-06 | Politique de mot de passe : longueur minimale 12 caractères, contrôle contre une liste de mots de passe compromis, aucune expiration forcée, verrouillage progressif, hachage Argon2id. |
| RG-T-07 | MFA obligatoire par OTP SMS pour tous les profils internes et pour toute opération sensible (signature d'écriture, validation de distribution, export fiscal, modification d'habilitation). |
| RG-T-08 | Le cloisonnement des données est appliqué par **RLS Postgres**, la couche applicative n'étant qu'une seconde barrière. Une requête directe en base avec le rôle applicatif ne peut pas franchir le cloisonnement. |
| RG-T-09 | Chiffrement : TLS 1.3 en transit ; chiffrement au repos de la base et du stockage objet ; chiffrement applicatif supplémentaire des pièces d'identité et des coordonnées bancaires, avec clés gérées hors de la base. |
| RG-T-10 | Le journal des connexions enregistre : identité, profil, horodatage, IP, user-agent, résultat, motif d'échec, empreinte de session. Le journal des opérations enregistre toute écriture métier avec avant/après en JSON canonique (RFC 8785), chaînés par HMAC-SHA256. |
| RG-T-11 | `REVOKE UPDATE, DELETE, TRUNCATE` sur les tables immuables pour le rôle applicatif ; propriété des tables par un rôle DDL distinct ; triggers `BEFORE UPDATE/DELETE` levant une exception. |
| RG-T-12 | Ancrage externe quotidien de la racine d'intégrité (horodatage RFC 3161 ou dépôt notarié) : sans ancrage, un chaînage calculé et stocké dans la base ne protège pas contre un administrateur de base de données. |
| RG-T-13 | Disponibilité cible 99,9 % (CDC §9), soit ≤ 8 h 46 min d'indisponibilité annuelle. Sauvegardes WAL en archivage continu, restauration PITR testée trimestriellement. |
| RG-T-14 | Capacité : ≥ 10 000 actionnaires et plusieurs millions d'écritures (CDC §9). Les restitutions reposent sur `positions_asof` + snapshots datés reconstructibles, avec index composites `(company_id, effective_date, recorded_at)` et `(account_id, effective_date)`. Le cache n'est **jamais** source de vérité. |
| RG-T-15 | PWA installable : service worker, mise en cache des écrans de consultation, file d'attente hors ligne pour les brouillons **uniquement** (aucune écriture métier n'est validée hors ligne), responsive desktop / tablette / mobile. |
| RG-T-16 | Aucune donnée de production n'est utilisée en environnement de test sans anonymisation. |

### 9.3 Écrans

| ID | Écran | Rôle | États |
|---|---|---|---|
| EC-T-01 | Connexion | Téléphone + mot de passe, puis OTP | saisie / OTP / verrouillé / erreur |
| EC-T-02 | Gestion des utilisateurs et habilitations | Comptes, profils, délégations, incompatibilités | vide / liste / conflit d'incompatibilité |
| EC-T-03 | Journal d'audit | Recherche multicritère, chronologie, export scellé | vide / résultats / volumineux (asynchrone) |
| EC-T-04 | Intégrité | État de la chaîne, dernier ancrage externe, écarts détectés | nominal / écart / rupture |
| EC-T-05 | Mes sessions et appareils | Sessions actives, appareils de confiance | liste |

---

## 10. Matrice de traçabilité des exigences du cahier des charges

Numérotation : `CDC-<section>.<sous-item>`. Colonne « Sprint » = sprint de première livraison couvrant l'exigence. Aucune exigence n'est laissée sans couverture.

### 10.1 CDC §2 — Objectifs

| ID | Exigence | Couverture | Sprint |
|---|---|---|---|
| CDC-2.1 | Centraliser les informations actionnaires | UC-A-01, UC-A-02, UC-A-03, UC-A-06, UC-A-07, UC-A-10 ; EC-A-01 à EC-A-09 | S1 |
| CDC-2.2 | Gérer le registre des actions | UC-B-02, UC-B-06, UC-B-09, UC-B-17, UC-B-18, UC-B-19, UC-F-03 ; RG-B-07 à RG-B-10, RG-B-40 à RG-B-51 | S1 |
| CDC-2.3 | Calculer automatiquement les participations | RG-B-52, RG-B-53 ; UC-B-18, UC-E-01, UC-E-02, UC-R-01 | S1 |
| CDC-2.4 | Gérer les distributions de dividendes | UC-C-01 à UC-C-11 ; RG-C-01 à RG-C-24 | S2 |
| CDC-2.5 | Organiser les Assemblées Générales | UC-D-01 à UC-D-17 ; RG-D-01 à RG-D-36 | S2/S3 |
| CDC-2.6 | Produire les rapports légaux et financiers | UC-F-01 à UC-F-12, UC-R-01 à UC-R-06 | S1/S2 |
| CDC-2.7 | Garantir confidentialité et sécurité | UC-T-01 à UC-T-08 ; RG-T-01 à RG-T-16 ; RG-A-14, RG-A-18, RG-A-29 | S1 |

### 10.2 CDC §3 — Profils utilisateurs

| ID | Exigence | Couverture | Sprint |
|---|---|---|---|
| CDC-3.1 | Administrateur système | §0.3 ; RG-T-02, RG-T-04 ; UC-T-04, UC-T-05, UC-T-06 ; EC-E-05, EC-T-02 | S1 |
| CDC-3.2 | Président-Directeur Général | §0.3 ; UC-B-09 (signature art. 746-1), UC-D-10, UC-F-09 ; EC-B-05 | S1 |
| CDC-3.3 | Direction Financière | §0.3 ; UC-B-04, UC-B-05, UC-C-01 à UC-C-10 ; EC-C-01 à EC-C-06 | S1 (partiel) / S2 |
| CDC-3.4 | Secrétariat Général | §0.3 ; UC-A-01 à UC-A-12, UC-B-06, UC-D-01 à UC-D-17 | S1 |
| CDC-3.5 | Commissaire aux comptes — consultation seule | §0.3 ; RG-T-02, RG-R-05 ; UC-B-19, UC-D-04, UC-F-09, UC-R-06 ; EC-R-03 | S1 (lecture) / S2 (espace complet) |
| CDC-3.6 | Actionnaires — espace personnel sécurisé | §0.3 ; UC-A-11, UC-E-02, UC-C-05 (consultation), UC-D-06, UC-D-07, UC-D-16 ; EC-A-09, EC-E-02, EC-D-10, EC-C-05 | S1 |

### 10.3 CDC §4.A — Gestion des actionnaires

| ID | Exigence | Couverture | Sprint |
|---|---|---|---|
| CDC-4.A.1 | Création / mise à jour des fiches | UC-A-01, UC-A-02, UC-A-08, UC-A-12 ; RG-A-01 à RG-A-11 | S1 |
| CDC-4.A.2 | Informations personnelles et professionnelles | UC-A-01 (blocs identité, coordonnées, professionnel, bancaire/fiscal) ; RG-A-01, RG-A-02 | S1 |
| CDC-4.A.3 | Historique des modifications | UC-A-05 ; RG-A-12, RG-A-13 ; EC-A-05 | S1 |
| CDC-4.A.4 | Import et export des données | UC-A-06, UC-A-07 ; RG-A-20 à RG-A-29 ; EC-A-06, EC-A-07 ; §1.3 format, codes d'erreur, réversibilité | S1 |
| CDC-4.A.5 | Archivage des documents d'identité | UC-A-04 ; RG-A-06, RG-A-18, RG-A-19 ; EC-A-04 | S1 |

### 10.4 CDC §4.B — Gestion des actions

| ID | Exigence | Couverture | Sprint |
|---|---|---|---|
| CDC-4.B.1 | Nombre d'actions détenues | UC-B-18 ; RG-B-52 ; EC-B-04, EC-E-02 | S1 |
| CDC-4.B.2 | Valeur nominale | UC-B-01 ; RG-B-01, RG-B-02, RG-B-04 ; EC-B-01 | S1 |
| CDC-4.B.3 | Émission de nouvelles actions | UC-B-02, UC-B-03 ; RG-B-11 à RG-B-20 | S1 (reprise) / S3 (augmentation) |
| CDC-4.B.4 | Cession et transfert d'actions | UC-B-06, UC-B-07, UC-B-08, UC-B-10 ; RG-B-26 à RG-B-39 | S1 (cas simple) / S2 (agrément) / S3 (préemption) |
| CDC-4.B.5 | Historique complet des mouvements | UC-B-17, UC-B-18, UC-B-19, UC-R-03 ; M-01 à M-07 ; EC-B-02 | S1 |

### 10.5 CDC §4.C — Gestion des dividendes

| ID | Exigence | Couverture | Sprint |
|---|---|---|---|
| CDC-4.C.1 | Calcul automatique | UC-C-02, UC-C-03, UC-C-05 ; RG-C-03 à RG-C-16 | S2 |
| CDC-4.C.2 | Validation par les administrateurs | UC-C-03, UC-C-04 ; RG-C-09 ; lien technique `distribution.resolution_id` | S2 |
| CDC-4.C.3 | Historique des paiements | UC-C-09, UC-C-11 ; EC-C-04, EC-C-05 | S2 (historique) / S3 (paiements) |
| CDC-4.C.4 | Édition des bordereaux | UC-C-07, UC-F-12 ; §3.3 contenu du bordereau | S2 |
| CDC-4.C.5 | Export comptable | UC-C-08 ; RG-C-23 | S3 |

### 10.6 CDC §4.D — Assemblées Générales

| ID | Exigence | Couverture | Sprint |
|---|---|---|---|
| CDC-4.D.1 | Convocation des actionnaires | UC-D-03, UC-D-04, UC-D-15, UC-N-01 ; RG-D-09 à RG-D-12, RG-N-01 à RG-N-07 | S2 |
| CDC-4.D.2 | Gestion des présences | UC-D-09, UC-D-11 ; RG-D-23, RG-D-24, RG-D-26 ; UC-F-06 | S3 |
| CDC-4.D.3 | Procurations | UC-D-06 ; RG-D-14 à RG-D-18 ; EC-D-05 | S3 |
| CDC-4.D.4 | Votes électroniques | UC-D-07 (vote par correspondance par courrier électronique, art. 133-1), UC-D-08 (participation à distance, vote **oral**, art. 133-2), UC-D-12 (dématérialisation de l'urne, du dépouillement et de la preuve) ; RG-D-19 à RG-D-22, RG-D-28 à RG-D-31. **Réserve juridique explicite** : l'AUSCGIE n'organise pas le vote électronique en séance ; le périmètre livré est celui décrit au §4.1. | S3 (correspondance) / S4 (distance) |
| CDC-4.D.5 | Rédaction automatique des procès-verbaux | UC-D-14, UC-F-05 ; RG-D-32, RG-D-33 ; §6.4.5 contenu art. 535 | S3 |

### 10.7 CDC §4.E — Tableau de bord

| ID | Exigence | Couverture | Sprint |
|---|---|---|---|
| CDC-4.E.1 | Nombre total d'actionnaires | UC-E-01 (définition exacte) ; EC-E-01 | S1 |
| CDC-4.E.2 | Capital social | UC-E-01 ; RG-B-02 | S1 |
| CDC-4.E.3 | Répartition des actions | UC-E-01, UC-R-01 ; RG-B-52, RG-E-03 | S1 |
| CDC-4.E.4 | Dividendes distribués | UC-E-01 (bloc S2), UC-R-04 | S2 |
| CDC-4.E.5 | Évolution du capital | UC-E-04 ; CL-E-02 (facteur d'ajustement) | S2 |

### 10.8 CDC §4.F — Documents

| ID | Exigence | Couverture | Sprint |
|---|---|---|---|
| CDC-4.F.1 | Attestation d'actionnaire | UC-F-01 ; §6.4.1 (19 mentions) | S1 |
| CDC-4.F.2 | Certificat de détention d'actions | UC-F-02 ; §6.4.2 (mentions 1 à 24) | S1 |
| CDC-4.F.3 | Registre des actionnaires | UC-F-03 ; §6.4.3 (art. 746-1) ; UC-F-04 (liste art. 525) | S1 |
| CDC-4.F.4 | Rapports annuels | UC-F-07 ; §6.4.9 ; UC-R-04, UC-R-05 | S3 |
| CDC-4.F.5 | Procès-verbaux | UC-F-05 ; §6.4.5 (art. 535) ; UC-D-17 (registre des PV, art. 135) | S3 |
| CDC-4.F.6 | États statistiques | UC-F-08, UC-R-05 ; §6.4.9 | S2 |

### 10.9 CDC §5 — Sécurité

| ID | Exigence | Couverture | Sprint |
|---|---|---|---|
| CDC-5.1 | Authentification sécurisée | UC-T-01, UC-T-02, UC-T-03 ; RG-T-06, RG-T-07 | S1 |
| CDC-5.2 | Gestion des profils et droits d'accès | UC-T-04 ; RG-T-01, RG-T-02, RG-T-03, RG-T-08 ; EC-T-02 | S1 |
| CDC-5.3 | Identification par numéro de téléphone et mot de passe | UC-T-01 ; RG-T-05 ; RG-A-04, RG-A-05 ; CL-A-04 | S1 |
| CDC-5.4 | Chiffrement des données | RG-T-09 ; RG-A-18 | S1 |
| CDC-5.5 | Journal des connexions et des opérations | UC-T-05, UC-T-06 ; RG-T-10, RG-T-11, RG-T-12 ; M-07 ; EC-T-03, EC-T-04 | S1 |

### 10.10 CDC §6 — Notifications

| ID | Exigence | Couverture | Sprint |
|---|---|---|---|
| CDC-6.1 | Convocations aux AG | UC-N-01, UC-D-03 ; RG-N-01 à RG-N-07, RG-N-14 | S2 |
| CDC-6.2 | Paiement des dividendes | UC-N-02 ; UC-C-05 (déclenchement) | S2 |
| CDC-6.3 | Modification des participations | UC-N-03 ; déclenché par UC-B-06, UC-B-03, UC-B-10 | S1 |
| CDC-6.4 | Alertes de sécurité | UC-N-04 ; UC-A-02 A3, UC-T-01, CL-B-10, RG-B-43 | S1 |
| CDC-6.5 | Par e-mail **et** SMS | §7.1 à §7.6. **Réserve juridique explicite** : le SMS est un canal accessoire et ne peut jamais constituer une convocation valable (art. 516) ; l'e-mail n'est un mode légal qu'avec accord écrit préalable (art. 518). Les deux canaux sont livrés pour l'ensemble des finalités, avec cette qualification. | S1 (SMS/e-mail transactionnels) / S2 (campagnes) |

### 10.11 CDC §7 — Rapports

| ID | Exigence | Couverture | Sprint |
|---|---|---|---|
| CDC-7.1 | Répartition du capital | UC-R-01 | S1 |
| CDC-7.2 | Liste des actionnaires | UC-R-02, UC-F-04 | S1 |
| CDC-7.3 | Historique des transferts | UC-R-03 | S1 |
| CDC-7.4 | Rapport des dividendes | UC-R-04 | S2 |
| CDC-7.5 | Statistiques financières | UC-R-05, UC-F-08 | S2 |

### 10.12 CDC §8 — Exigences techniques

| ID | Exigence | Couverture | Sprint |
|---|---|---|---|
| CDC-8.1 | Application Web sécurisée, PWA, desktop/tablette/smartphone | UC-T-08 ; RG-T-15 ; états `hors ligne` de EC-A-03, EC-E-01 ; `docs/02-architecture.md` | S1 |
| CDC-8.2 | Base de données centralisée | M-01 à M-11 ; RG-T-08, RG-T-11 ; `docs/schemas/` | S1 |
| CDC-8.3 | Architecture évolutive | RG-T-14 ; séparation Supabase (plateforme) / NestJS (moteurs métier) ; `docs/adr/` | S1 |

### 10.13 CDC §9 — Performances

| ID | Exigence | Couverture | Sprint |
|---|---|---|---|
| CDC-9.1 | Disponibilité 99,9 % | RG-T-13 ; EC-E-05 | S1 (socle) / S2 (mesure) |
| CDC-9.2 | Temps de réponse < 3 secondes | RG-T-04 ; règle d'asynchronisme obligatoire au-delà du seuil | S1 |
| CDC-9.3 | Capacité minimale 10 000 actionnaires | RG-T-14 ; UC-A-06 (import 20 000 lignes) ; snapshots reconstructibles | S1 |
| CDC-9.4 | Plusieurs millions de transactions | RG-T-14 ; index composites ; `positions_asof` + cache réconcilié (RG-E-04) | S1 (conception) / S3 (test de charge) |

### 10.14 Exigences non couvertes au Sprint 1 — récapitulatif explicite

| Exigence | Motif | Sprint cible |
|---|---|---|
| CDC-4.C.1 à 4.C.5 (dividendes) | Dépend de la clôture d'un exercice et du module D pour la validation en AG | S2 (calcul, bordereaux, historique), S3 (retenue, exports, paiements) |
| CDC-4.D.1 à 4.D.5 (AG) | Dépend du registre et du corps électoral, livrés en S1 | S2 (convocation), S3 (séance, PV), S4 (participation à distance) |
| CDC-4.E.4 (dividendes distribués) | Dépend du module C | S2 |
| CDC-4.E.5 (évolution du capital) | Nécessite un historique d'opérations sur capital | S2 |
| CDC-4.F.4 (rapports annuels) | Dépend des états financiers et du dossier d'AGO | S3 |
| CDC-4.F.5 (procès-verbaux) | Dépend du module D | S3 |
| CDC-4.F.6 (états statistiques) | Enrichissement du tableau de bord v1 | S2 |
| CDC-6.1, 6.2 (convocations, dividendes) | Dépendent des modules D et C | S2 |
| CDC-7.4, 7.5 (rapports dividendes et statistiques) | Dépendent du module C | S2 |
| CDC-9.4 (millions de transactions) | Conception livrée en S1, validation par test de charge ultérieure | S3 |
| UC-B-03 (augmentation de capital), UC-B-04, UC-B-05 | Non requis pour la reprise du registre existant | S3 |
| UC-B-14, UC-B-15, UC-B-16 (division, réduction, rachat) | Opérations exceptionnelles | S4 |
| UC-C-10 (dividendes non réclamés) | Dépend d'un historique de distributions et d'un délai de prescription à confirmer | S4 |
| UC-D-08 (participation à distance) | Nécessite une clause statutaire, une infrastructure audio et une validation juridique | S4 |

---

## 11. Synthèse des cas limites transverses

| Situation | Module | Règle de résolution |
|---|---|---|
| Cession portant sur plus d'actions que détenues | B | CL-B-01, RG-B-26 §4 : rejet avec ventilation de la position |
| Actionnaire décédé | A, B, C, D | UC-A-09, CL-B-03, CL-C-03, CL-D-03 : positions gelées, droits exercés par le mandataire successoral, ancienneté préservée (art. 545) |
| Actions nanties | B, C, D | CL-B-04, CL-C-04, CL-D-05 : grèvement sans transfert, vote au constituant (art. 540), dividende selon convention |
| AG sans quorum | D | CL-D-01 : PV de carence, convocation de rang suivant à ordre du jour identique et verrouillé, délai réduit à 6 jours, délai de 2 mois pour la 3e convocation d'AGE |
| Dividende sur actions émises en cours d'exercice | C | CL-C-01, RG-C-15 : prorata temporis depuis la date de jouissance du lot |
| Actionnaire ajouté après la date d'arrêté du registre | B, D | CL-B-12, CL-D-04 : corps électoral scellé prévaut, avertissement à la saisie de la cession |
| Double vote | D | CL-D-06, RG-D-31 : une seule expression, ordre de priorité, annulation avant ouverture du scrutin, mention au PV |
| Révocation d'une procuration | D | CL-D-07, RG-D-18 : effet jusqu'à l'émargement, présence du mandant valant révocation |
| Solde négatif à une date intermédiaire | B | CL-B-02, M-03 : contrôle sur la série chronologique complète |
| Rupture de la chaîne d'intégrité | B, T | CL-B-10, RG-B-43, RG-T-12 : gel des inscriptions, alerte maximale, comparaison à l'ancrage externe |
| Reliquat d'arrondi de dividende | C | RG-C-12, RG-C-13, RG-C-14 : DPA sans reliquat par bénéficiaire, ou plus forts restes avec clé de départage totalement ordonnée |
| Actionnaire injoignable pour une convocation | N | CL-N-01, RG-N-12 : repli à J-20, escalade, JAL en filet collectif |

---

## 12. Ordre de construction recommandé (Sprint 1)

1. Socle `T` : authentification téléphone + mot de passe, OTP, profils, RLS, journal d'audit chaîné (UC-T-01, 02, 04, 05).
2. Module `A` : fiches, documents, consentements, historique (UC-A-01 à UC-A-05, UC-A-10, UC-A-11).
3. Module `B` paramétrage : société, capital, catégories versionnées (UC-B-01).
4. Module `B` ledger : reprise du registre (UC-B-02), signature (UC-B-09), consultation bitemporelle (UC-B-18), contre-passation (UC-B-17).
5. Module `A` import/export avec simulation et réversibilité (UC-A-06, UC-A-07).
6. Module `B` cession simple (UC-B-06 hors clauses de transmission).
7. Module `E` tableau de bord v1 (UC-E-01, UC-E-02).
8. Module `F` : attestation, certificat, registre imprimable (UC-F-01, UC-F-02, UC-F-03).
9. Module `N` : notifications transactionnelles et alertes de sécurité (UC-N-03, UC-N-04, UC-N-05).
10. Module `R` : répartition du capital, liste des actionnaires, historique des transferts (UC-R-01, UC-R-02, UC-R-03).

---

## 13. Hypothèses à valider — récapitulatif

| # | Hypothèse | Impact si invalidée | Interlocuteur |
|---|---|---|---|
| H-01 | Validité de la **signature électronique** des écritures du registre au regard de l'art. 746-1 et du Code du numérique béninois (Livre II, art. 266, 288). | Retour à une signature manuscrite scannée ou à un parapheur physique ; refonte de UC-B-09. | Conseil juridique béninois |
| H-02 | Recevabilité d'un **registre des procès-verbaux sous forme électronique** au regard de l'art. 135 (cote et paraphe par l'autorité judiciaire). | Le système ne produit que le document destiné au registre physique ; pas d'impact fonctionnel majeur. | Greffe du Tribunal de Commerce de Cotonou |
| H-03 | **Délai de prescription** des dividendes non réclamés (non fixé par l'AUSCGIE, relève du droit national). | UC-C-10 se limite aux alertes tant que le délai n'est pas confirmé. | Conseil juridique béninois |
| H-04 | **Taux de retenue à la source** applicable (15 % retenu par défaut) et calendrier déclaratif (10 du mois suivant). | Paramétrage versionné à ajuster ; aucun impact structurel. | Conseil fiscal / DGI Bénin |
| H-05 | **Routage des droits en cas de démembrement** (vote AGO à l'usufruitier, vote AGE au nu-propriétaire) : l'AUSCGIE ne comporte pas d'équivalent explicite de l'art. L.225-110 français. | Le paramétrage doit refléter les statuts de Ekanbonou SA ; défauts à revoir. | Conseil juridique béninois + statuts |
| H-06 | Désignation en **justice du mandataire d'une indivision** en cas de désaccord. | Procédure UC-A-09 à ajuster. | Conseil juridique béninois |
| H-07 | Traitement au **numérateur du quorum AGE des actions de préférence sans droit de vote** présentes. | Recalibrage de RG-D-26 §3 ; impact direct sur la validité des délibérations. | Conseil juridique béninois |
| H-08 | Recevabilité de la **procuration signée électroniquement** (art. 538 exigeant la mention manuscrite « Bon pour pouvoir »). | Retour au dépôt de procurations papier scannées. | Conseil juridique béninois |
| H-09 | Recevabilité de la **révocation d'un consentement e-mail depuis l'espace personnel** (l'art. 518 vise la LRAR). | Ajout d'un canal LRAR obligatoire pour la révocation. | Conseil juridique béninois |
| H-10 | **Calendrier officiel des jours fériés béninois** pour le calcul de la record date à J-3 ouvrés. | Source à intégrer et à maintenir annuellement. | Journal officiel / ministère |
| H-11 | Obligations béninoises de **déclaration des bénéficiaires effectifs** (LBC/FT UEMOA), hors AUSCGIE. | Champs et rapport supplémentaires en module A. | APDP / CENTIF Bénin |
| H-12 | **Contraintes SMS** (fenêtre 8h-17h GMT+1, double opt-in, conservation 18 mois, enregistrement du sender ID auprès de l'ARCEP) issues de sources commerciales non officielles. | Ajustement des règles RG-N-16 ; risque de filtrage opérateur. | ARCEP Bénin + opérateurs |
| H-13 | **Délais d'acheminement** postaux retenus pour le calcul de la date d'envoi au plus tard. | Risque juridique direct sur le délai de 15 jours de l'art. 518. | La Poste du Bénin / transporteurs |
| H-14 | **Format du fichier de virement de masse** accepté par la banque de la société. | Adaptation de UC-C-08. | Banque de Ekanbonou SA |
| H-15 | Modalités de **dépôt électronique des états financiers au RCCM** (expressément admis par l'art. 269). | Adaptation du suivi d'échéance de l'art. 269. | Greffe / monentreprise.bj |
| H-16 | Durée du **gel de 5 jours ouvrés** après changement de coordonnées bancaires. | Paramètre à ajuster. | Direction Financière |
| H-17 | Seuils de **franchissement de participation** à surveiller (l'AUSCGIE n'impose pas de déclaration pour une SA non cotée). | Alertes purement informatives à ajuster selon les statuts et pactes. | Statuts / pactes d'actionnaires |
| H-18 | Refus de livrer une fonctionnalité d'**acompte sur dividende** (§3.1). | Si le client l'exige, développement derrière un avertissement juridique et une validation par conseil local. | Direction Financière + conseil juridique |

---

*Fin du document.*



