# Ekanbonou SA — Dossier d'architecture technique

| Champ | Valeur |
|---|---|
| Produit | Logiciel de gestion des actionnaires de Ekanbonou SA |
| Version du document | **2.0** — révision intégrale du 2026-07-22 après revue adversariale (conformité, technique, sécurité). Identifiants SQL alignés sur le schéma livré (§5.4), règles d'ordre public codées en dur (§10.4), régimes d'audit séparés (§4.1), URL signées supprimées pour le nominatif (§5.1 R4) |
| Date | 2026-07-22 |
| Statut | Socle de référence Sprint 1 |
| Cadre juridique | OHADA — AUSCGIE (société anonyme de droit béninois) |
| Cadre données personnelles | Loi 2017-20 (code du numérique, Livre V), APDP Bénin |
| Décisions actées | Supabase (plateforme) + NestJS (métier lourd), Next.js 15 PWA |
| Registre des décisions | `docs/adr/` (ADR-001 à ADR-013) |

---

## 1. Vision d'ensemble et principes directeurs

### 1.1 Nature du système

Ce logiciel n'est pas une application de gestion : c'est **le registre des titres nominatifs de Ekanbonou SA au sens des articles 744-1 et 746-1 de l'AUSCGIE**, augmenté des processus qui l'alimentent (mouvements, dividendes, assemblées). Sa sortie principale n'est pas un écran, c'est une **preuve opposable** : attestation d'actionnaire, certificat de détention, procès-verbal d'assemblée, feuille de présence, rapport au commissaire aux comptes.

Trois visas distincts, à ne pas confondre — répartition reprise à l'identique dans ADR-003 §Contexte et ADR-009 §7 :

| Article | Objet |
|---|---|
| **744-1** | tenue du registre ; **l'inscription en compte opère le transfert de propriété** |
| **746-1** | mentions obligatoires de l'inscription, numéro d'ordre continu, **signature** par le représentant légal ou son délégué |
| **746-2** | **déclaration des dirigeants** attestant de la bonne tenue du registre, annexée au rapport du commissaire aux comptes |

> **HYPOTHÈSE À VALIDER** — Ce rattachement, article par article. Destinataire : conseil juridique béninois, point **A3** de l'annexe A. Échéance : Sprint 1, bloquant pour le module B. Impact si invalidée : renumérotation des visas dans ces trois occurrences, sans effet sur le modèle. Cette hypothèse est portée explicitement parce que l'art. 746-1 est l'article le plus structurant de l'architecture et qu'il était, dans la version 1.0, le seul point de droit du document cité **sans** marqueur de validation.

Cette qualification commande toute l'architecture. Un bug d'affichage est un incident ; une ligne de registre erronée, non traçable ou non reproductible est un **défaut juridique** susceptible d'entraîner l'annulation d'une résolution d'assemblée ou la mise en cause des dirigeants.

### 1.2 Les six principes directeurs

**P1 — Le registre est la source de vérité légale, et il vit dans Postgres.**
Aucune vérité métier ne réside dans le frontend, dans un cache, dans un tableur exporté ni dans un état applicatif NestJS. Toute donnée affichée est dérivable, à tout instant, du contenu de la base. Corollaire : tout écran qui affiche un chiffre doit pouvoir nommer la requête qui le produit.

**P2 — Immuabilité par construction.**
Le grand livre des mouvements de titres (`registry.movements`, `registry.movement_lines`), les bulletins de vote (`assembly.ballots`) et le journal d'audit (`audit.events`) sont **append-only** : les droits `UPDATE`, `DELETE` et `TRUNCATE` sont révoqués au niveau Postgres et un trigger `BEFORE UPDATE OR DELETE` lève une exception. Une erreur ne se corrige jamais par modification : elle se corrige par un **mouvement de contre-passation** portant une référence explicite au mouvement annulé et un motif. Voir ADR-003.

**P3 — Traçabilité intégrale et infalsifiable, sur un périmètre énoncé.**
Toute mutation métier produit une ligne d'audit **dans la même transaction que le fait** (audit probant, bloquant), et **toute lecture d'un dossier _tiers_** produit une ligne d'audit (audit d'observation, non bloquant). Chaîne de hachage par partition, ancrée hors du fournisseur d'infrastructure par signature Ed25519 déposée en stockage WORM. Le chaînage interne seul ne protège pas contre l'administrateur système ; l'ancrage externe, si. Voir ADR-009.

> **Limite énoncée, plutôt que masquée** : les lectures qu'un actionnaire fait de **son propre** dossier passent en direct par PostgREST (R2) et ne traversent aucun code applicatif — elles ne peuvent donc produire aucune ligne dans `audit.events`. Elles sont couvertes par `audit.login_events` et par `pgaudit`. Prétendre que « tout événement, lecture comprise » produit une ligne d'audit était factuellement faux sur ce chemin. Voir ADR-009 §2.

**P4 — Séparation des pouvoirs (maker / checker) matérialisée en base — et distincte de la signature.**
Celui qui saisit ne valide pas. Ce n'est pas une règle applicative, ce sont des contraintes sur `registry.operations` :

```sql
CHECK (validated_by IS NULL
       OR (validated_by <> submitted_by AND validated_by <> created_by))
CHECK (status NOT IN ('validated','applied') OR validated_by IS NOT NULL)
CHECK (status <> 'applied' OR (applied_at IS NOT NULL AND applied_movement_id IS NOT NULL))
```

Trois corrections par rapport à la version 1.0, chacune fermant un trou exploitable : le statut terminal est `applied` et non `validated` — une opération passant directement de `submitted` à `applied` satisfaisait l'ancienne contrainte **sans validateur** ; la séparation porte aussi sur `created_by`, faute de quoi le saisisseur se fait valider par lui-même en interposant un tiers comme simple soumetteur ; et un statut terminal exige son effet observable.

**Le maker/checker n'est pas une signature.** L'art. 746-1 exige que l'inscription au registre soit **signée par le représentant légal ou son délégué identifié**. Un horodatage système et un checker anonyme — n'importe quel agent porteur de la permission de validation, y compris un employé du secrétariat validant l'écriture d'un autre employé — ne valent pas signature. Une étape `signed` distincte, avec `registry.movement_signatures` (signataire nommé, qualité contrôlée, délégation tracée, step-up AAL2), est **obligatoire avant l'état `applied`**. Voir ADR-003 §3.

**P5 — Reproductibilité des droits à une date d'arrêté, selon le mode retenu par les statuts.**
Les droits de vote et les droits au dividende sont calculés sur un **snapshot scellé** (`registry.position_snapshots`, hash publié avant l'ouverture du scrutin ou l'approbation de la distribution), et non sur une lecture volatile. Un contrôle a posteriori doit pouvoir rejouer le calcul et retrouver le même résultat au franc près.

**La date d'arrêté n'est pas un invariant inconditionnel.** La version 1.0 posait que les droits « ne se calculent jamais sur la position courante » et qu'« aucune modification de position postérieure n'affecte le scrutin en cours ». En droit OHADA, le droit de participer à l'assemblée est attaché à l'**inscription en compte** ; le décalage d'une date de référence antérieure à l'assemblée n'est opposable **que si les statuts le prévoient expressément** (art. 541). Posé sans condition, ce principe prive du droit de vote un cessionnaire régulièrement inscrit avant l'assemblée et fait voter un cédant qui n'est plus actionnaire — un vice affectant la composition du corps électoral, directement invocable en nullité.

| Mode | Condition | Conséquence |
|---|---|---|
| Record date statutaire (J-3 ouvré, 00 h 00 locale) | `core.statutory_parameters.uses_record_date_j3 = true` | snapshot à J-3, scellé, publié avant l'ouverture |
| **Corps électoral arrêté à l'ouverture de la séance** (défaut) | statuts silencieux | snapshot produit à l'ouverture **et gel des inscriptions au registre pendant la séance** |

Pour le dividende, la date d'arrêté (`dividend.distributions.record_date`) reste celle fixée par la résolution d'approbation : la question du mode ne se pose que pour le corps électoral. Voir ADR-011 §1, et le point **A10** de l'annexe A.

**P6 — Défense en profondeur, jamais de barrière unique.**
Chaque contrainte de sécurité existe à deux niveaux au minimum : autorisation applicative NestJS **et** RLS Postgres ; validation Zod en frontière HTTP **et** contrainte `CHECK` en base ; anti-double-vote par **index unique partiel sur la version effective du bulletin** (`where replaced_by_id is null`, ADR-011 §3) **et** par transaction `SERIALIZABLE`. Aucune couche n'est réputée fiable seule. L'autorisation est lue **en base** (`app.has_perm()` interroge `authz.role_permissions`) et **jamais** dans le claim `perms` du jeton : une RLS qui dépendrait d'un jeton signé cesserait d'être une barrière indépendante (ADR-006 §3).

### 1.3 Conséquences assumées

| Conséquence | Ce qu'on accepte de payer |
|---|---|
| Append-only sur le ledger | Pas de correction en place ; volume qui ne décroît jamais ; UX de correction plus lourde (écran de contre-passation dédié) |
| Maker/checker en base | Deux comptes minimum requis en exploitation ; workflow à deux temps sur les dividendes et les mouvements |
| Toutes les écritures via NestJS | Pas de « quick win » PostgREST ; chaque écriture coûte un endpoint, un DTO Zod et un test |
| Positions dérivées du ledger | Une position est une agrégation, pas une ligne : coût de lecture non nul, vue matérialisée périmable, et interdiction d'employer cette vue sur le chemin de vote et de confirmation d'un mouvement (ADR-003 §6) |
| Signature nominative des inscriptions | Une étape humaine supplémentaire, avec step-up, sur le chemin d'une cession. Exigence légale, pas option d'ergonomie |
| Audit sur les lectures sensibles | Volume d'audit supérieur aux données métier elles-mêmes ; `audit.events` déclarée `PARTITION BY RANGE (occurred_at)` **dès la migration initiale**, avec `PRIMARY KEY (occurred_at, seq)` et **aucune clé étrangère entrante** — un partitionnement déclaratif exige que toute clé unique inclue la colonne de partitionnement, et rétro-partitionner une table append-only imposerait de la recopier, donc de rompre la chaîne |
| Audit métier bloquant | Une indisponibilité du chemin d'audit arrête les écritures métier. Comportement voulu sur un registre légal, mode de défaillance à répéter à l'exercice de bascule |
| Snapshots figés | Duplication assumée de données (10 000 lignes par AG et par distribution) |

### 1.4 Non-objectifs explicites du Sprint 1

Multi-société (holding, filiales), multi-devise, multi-classe d'actions au-delà des actions ordinaires, marché secondaire interne, signature électronique qualifiée eIDAS, application mobile native. Ces sujets ne doivent pas être « préparés » par de l'abstraction spéculative ; seul le schéma de base porte les clés qui les rendront possibles (`societe_id`, `categorie_titre_id`, `devise`).

---

## 2. Vue de contexte — C4 niveau 1

```mermaid
flowchart TB
    subgraph acteurs["Acteurs humains"]
        ADM["Administrateur système<br/>comptes, paramétrage, exploitation<br/>aucun accès aux données nominatives"]
        PDG["Président-Directeur Général<br/>représentant légal<br/>SIGNATURE NOMINATIVE des inscriptions<br/>art. 746-1 — ou délégué tracé"]
        DF["Direction Financière<br/>dividendes, états financiers"]
        SG["Secrétariat Général<br/>registre, convocations, PV"]
        CAC["Commissaire aux comptes<br/>consultation seule étendue<br/>+ journaux d'audit"]
        ACT["Actionnaire<br/>espace personnel sécurisé"]
    end

    SYS["<b>Ekanbonou Registre</b><br/>Registre des titres nominatifs,<br/>dividendes, assemblées générales,<br/>documents légaux"]

    subgraph externes["Systèmes externes"]
        SMS["Passerelle SMS<br/>Twilio Verify + Programmable SMS<br/>OTP, alertes, INFORMATION complémentaire<br/>JAMAIS canal de preuve d'une convocation"]
        MAIL["Relais e-mail transactionnel<br/>Amazon SES ou Postmark<br/>notifications ; convocation seulement<br/>sur consentement écrit prouvé (art. 518)"]
        POSTE["Prestataire postal / huissier<br/>LRAR, lettre au porteur contre récépissé<br/><b>canal de preuve par défaut</b> de la convocation"]
        JAL["Journal d'annonces légales<br/>habilité au Bénin<br/>insertion + attestation de parution"]
        KMS["KMS externe<br/>AWS KMS ou HashiCorp Vault Transit<br/>KEK, clé HMAC, clé de scrutin Ed25519"]
        WORM["Coffre WORM<br/>S3 Object Lock mode Compliance<br/>ancres d'audit, sauvegardes, PV scellés"]
        TSA["Autorité d'horodatage RFC 3161<br/>jetons de contre-signature"]
        COMPTA["Comptabilité générale<br/>export SYSCOHADA<br/>écritures de dividendes"]
        SIEM["SIEM externe<br/>Better Stack ou Datadog<br/>compte géré par une équipe distincte"]
        PSP["Prestataire de paiement<br/>virements et mobile money<br/>règlement des dividendes"]
    end

    ADM --> SYS
    PDG --> SYS
    DF --> SYS
    SG --> SYS
    CAC --> SYS
    ACT --> SYS

    SYS -->|"OTP, alertes, rappels d'information"| SMS
    SYS -->|"courriels transactionnels"| MAIL
    SYS -->|"plis de convocation + bordereau d'envoi<br/>récépissé / AR archivé au coffre"| POSTE
    SYS -->|"avis de convocation à insérer"| JAL
    SYS -->|"chiffrement enveloppe, signatures"| KMS
    SYS -->|"ancres horaires, sauvegardes, coffre légal"| WORM
    SYS -->|"contre-signature des lots de bulletins"| TSA
    SYS -->|"fichier d'écritures + bordereaux"| COMPTA
    SYS -->|"journal d'audit et logs applicatifs"| SIEM
    SYS -->|"ordres de paiement idempotents"| PSP
```

### 2.1 Contrats d'interface externes

| Système | Sens | Protocole | Idempotence | Mode dégradé |
|---|---|---|---|---|
| Twilio Verify | sortant | HTTPS REST | clé = `(user_id, canal, fenêtre 60 s)` | file de reprise ; blocage du parcours d'inscription, pas de la consultation |
| SES / Postmark | sortant | HTTPS REST | `Message-ID` déterministe = `hash(event_id)` | file pgmq avec backoff ; **jamais de repli SMS pour une convocation** — le repli d'un canal électronique est le **canal postal**, pas un autre canal électronique |
| Prestataire postal / huissier | sortant | dépôt de fichier + bordereau, retour de récépissé numérisé | clé = `(meeting_id, party_id, recipient_role)` | pilotage manuel du délai d'acheminement ; le délai légal se compte **à la réception** (art. 518), donc la marge est budgétée à l'ordonnancement de la campagne |
| Journal d'annonces légales | sortant | dépôt de l'avis, retour d'attestation de parution | clé = `(meeting_id, jal_id)` | insertion tardive = convocation irrégulière : contrôle bloquant à J-*n*, pas d'alerte a posteriori |
| KMS | sortant | HTTPS REST | lecture seule des clés | **aucun** : indisponibilité KMS = indisponibilité des écritures chiffrées (RIB, pièce d'identité). Cache mémoire des DEK déchiffrées à TTL 5 min, jamais persisté |
| Coffre WORM | sortant | S3 API | `PUT` avec clé déterministe `ancre/{yyyy}/{mm}/{dd}/{hh}.sig` | file de reprise ; alerte SIEM si l'ancre horaire n'est pas déposée sous 2 h |
| TSA RFC 3161 | sortant | HTTP TSP | lot horaire rejouable | dégradation acceptée : signature Ed25519 seule, jeton TSA rattrapé a posteriori |
| Comptabilité | sortant | fichier CSV/XML déposé, téléchargement manuel | export nommé `{distribution_id}-{version}` | export différé, aucun impact temps réel |
| PSP | sortant | HTTPS REST + webhook entrant | `idempotency_key = sha256(distribution_id ‖ party_id)` (ADR-008 §4) | disjoncteur ; lignes en `A_PAYER`, reprise ultérieure sans double paiement |
| SIEM | sortant | Log Drain Supabase + push applicatif | best-effort | **jamais bloquant** : une écriture d'observabilité ne fait jamais échouer une opération métier |

**HYPOTHÈSE À VALIDER** — Le PSP n'est pas désigné dans le cahier des charges. Deux scénarios sont ouverts : (a) règlement des dividendes hors système, le logiciel produisant uniquement les bordereaux et l'export comptable ; (b) règlement intégré via un PSP béninois (mobile money MTN/Moov, virement bancaire UEMOA). Le Sprint 1 implémente **(a)** ; l'architecture de la phase d'exécution des paiements (machine à états, idempotence) est posée pour rendre **(b)** additif.

**HYPOTHÈSE À VALIDER** — La signature électronique des PV et attestations est traitée en Sprint 1 par une signature détachée Ed25519 de la société, sans prestataire de services de confiance qualifié. Le passage à une signature PAdES avec certificat qualifié (et sa reconnaissance en droit béninois) doit être arbitré avec le conseil juridique.

---

## 3. Vue conteneurs — C4 niveau 2

```mermaid
flowchart TB
    USER(["Utilisateur<br/>navigateur ou PWA installée"])

    subgraph edge["Périphérie"]
        CF["Cloudflare<br/>WAF OWASP, rate limiting,<br/>cache CDN du compteur de quorum"]
    end

    subgraph vercel["Hébergement front"]
        WEB["<b>apps/web</b><br/>Next.js 15 App Router, TypeScript,<br/>Tailwind + shadcn/ui, PWA installable<br/>SSR + Server Actions minimales"]
        SW["Service Worker<br/>Workbox — shell statique uniquement<br/>NetworkOnly sur /api/* et *.supabase.co"]
    end

    subgraph backend["Hébergement backend — conteneurs Docker"]
        API["<b>apps/api</b><br/>NestJS 11, Node 24, TypeScript strict<br/>REST /v1 — logique métier lourde"]
        WORKER["<b>apps/api — mode worker</b><br/>même image, entrypoint distinct<br/>consommateur pgmq : PDF, e-mails,<br/>SMS, exports, réconciliation"]
    end

    subgraph supa["Projet Supabase dédié Ekanbonou"]
        PG[("<b>Postgres 17</b><br/>schémas : public (vues seules),<br/>app, ref, authz, core, registry,<br/>dividend, assembly, docs, notify,<br/>audit, ops<br/>RLS + FORCE RLS — règle par exclusion")]
        AUTH["<b>Auth / GoTrue</b><br/>téléphone + mot de passe,<br/>OTP SMS, TOTP AAL2"]
        STO["<b>Storage</b><br/>buckets privés :<br/>quarantaine, documents, exports"]
        RT["<b>Realtime</b><br/>réservé au bureau de l'AG<br/>~20 connexions"]
        POOL["<b>Supavisor</b><br/>mode transaction, port 6543"]
        CRON["<b>pg_cron + pgmq</b><br/>ordonnanceur et file de jobs"]
    end

    subgraph ext["Services externes"]
        SMSG["Passerelle SMS"]
        MAILG["Relais e-mail"]
        KMSX["KMS externe"]
        WORMX["Coffre WORM S3 Object Lock"]
        SIEMX["SIEM"]
        POSTEX["Prestataire postal / JAL"]
    end

    USER --> CF
    CF --> WEB
    CF -->|"REST /v1 — toutes les écritures"| API
    WEB -.->|"contrôle le cycle de vie"| SW
    WEB -->|"signIn, verifyOtp, MFA<br/>@supabase/ssr"| AUTH
    WEB -->|"SELECT sur vues public.v_*<br/>lecture seule sous RLS"| PG
    WEB -->|"abonnement scrutin<br/>bureau AG uniquement"| RT

    API -->|"Supavisor mode transaction<br/>connexion app_backend, puis SET LOCAL ROLE<br/>authenticated (utilisateur) ou app_writer (écriture)"| POOL
    POOL --> PG
    API -->|"Auth Admin API<br/>service_role, 3 cas tracés"| AUTH
    API -->|"upload quarantaine + lecture proxifiée"| STO
    API -->|"enqueue transactionnel"| CRON
    WORKER -->|"pop / archive"| CRON
    WORKER --> POOL
    WORKER --> SMSG
    WORKER --> MAILG
    WORKER --> STO
    API --> KMSX
    WORKER --> KMSX
    CRON -->|"ancre horaire signée"| WORMX
    PG -->|"Log Drain"| SIEMX
    API -->|"logs JSON + traces OTel"| SIEMX
```

### 3.1 Responsabilité de chaque conteneur

| Conteneur | Responsabilité | Ne fait jamais |
|---|---|---|
| `apps/web` | Rendu, navigation, formulaires, affichage conditionnel selon permissions, file de bulletins hors ligne dans IndexedDB | Décider d'une autorisation ; calculer un dividende ; écrire en base |
| Service Worker | Cache du shell statique, installabilité, reprise réseau | Mettre en cache la moindre donnée nominative |
| `apps/api` (HTTP) | Validation d'entrée Zod, orchestration du workflow maker/checker, appel des fonctions `SECURITY DEFINER`, chiffrement enveloppe, proxy de téléchargement, émission d'audit | Contourner la RLS ; exécuter un batch long dans la boucle d'événements |
| `apps/api` (worker) | Génération PDF, envois SMS/e-mail, exports, réconciliation nocturne, ancrage d'audit | Servir du trafic HTTP utilisateur |
| Postgres | Vérité métier, contraintes d'intégrité, RLS, fonctions `SECURITY DEFINER`, chaînage d'audit, file pgmq | Exécuter un traitement de plusieurs minutes dans pg_cron |
| Auth/GoTrue | Identifiants de connexion, OTP, TOTP, émission des JWT | Porter l'identité métier (`core.parties.id`) autrement qu'en claim `shareholder_id` dérivé |
| Storage | Objets chiffrés côté application | Servir un bucket public ; servir une pièce d'identité par URL signée |
| Realtime | Suivi du dépouillement pour le bureau | Diffuser vers 10 000 actionnaires |

### 3.2 Contrainte de dimensionnement structurante

Le pic d'assemblée générale — 10 000 actionnaires, ~500 000 requêtes sur une heure, 1 000 à 1 200 req/s à la seconde de pointe — est le seul événement qui dimensionne le système. Le volume de données ne l'est pas : 5 M de mouvements représentent ~2,5 Go (heap + index), soit 1 à 2 % du seuil où Postgres commence à souffrir. Trois décisions absorbent ce pic :

1. **Un bulletin = une transaction HTTP**, contenant les votes sur les N résolutions. Un appel par résolution multiplierait le débit d'écriture par 12.
2. **Supavisor en mode transaction**, pool applicatif de 5 à 10 connexions par instance NestJS (loi de Little : à 1 000 req/s et 5 ms de temps de service, 5 connexions suffisent ; le nombre d'utilisateurs ne dimensionne pas le pool).
3. **Compteur de quorum servi par le CDN** (TTL 5 s), sondé par les clients toutes les 15 s ± 5 s de gigue.

   **Le calcul se fait en débit, sur le plan effectivement souscrit.** Une diffusion Realtime d'un changement d'état vers 10 000 abonnés produit **10 000 messages**, ce qui est un **volume** ; le plafond fournisseur est un **débit** (messages/s). La comparaison n'a de sens qu'en précisant la fenêtre de diffusion : pour être perçue comme « temps réel », cette fenêtre est de l'ordre de la seconde, soit **~10 000 msg/s demandés**. Le plan retenu est **Supabase Pro** (ADR-012 §2), dont le plafond de messages est **inférieur** à celui du plan Team auquel la version 1.0 se référait par erreur : le facteur de dépassement est donc **plus défavorable** que le « 4× » annoncé, et il l'est sur un plan qui n'est pas celui qui était cité. Sur un scrutin de 12 résolutions, chaque recomptage rediffusé multiplie encore ce volume.

   La conclusion est inchangée et renforcée : **Realtime est réservé aux ~20 comptes du bureau**, et les 10 000 actionnaires suivent le quorum par sondage d'un endpoint caché CDN. Chiffre de plafond à citer depuis ADR-012 §2, jamais recopié ici — un plafond recopié devient faux au premier changement de plan.

Voir ADR-012 pour l'engagement de disponibilité, qui ne peut pas être de 99,9 % mensuel hors plan Enterprise.

---

## 4. Vue composants du backend NestJS — C4 niveau 3

```mermaid
flowchart TB
    subgraph transport["Couche transport — HTTP"]
        GUARD["Guards globaux<br/>JwtAuthGuard, AalGuard,<br/>PermissionGuard, CsrfGuard,<br/>ThrottlerGuard, MaintenanceGuard"]
        INTERCEPT["Interceptors<br/>CorrelationId, ResponseEnvelope,<br/>AuditTrail onResponse, Timeout 10 s"]
        PIPE["ZodValidationPipe<br/>schémas issus de packages/domain"]
        FILTER["ServiceErrorFilter<br/>catalogue de codes en français"]
    end

    subgraph modules["Modules métier — un dossier par domaine"]
        M_SH["shareholders<br/>fiches, KYC, historique,<br/>import/export"]
        M_SEC["securities<br/>ledger de titres, émissions,<br/>cessions, positions, snapshots"]
        M_DIV["dividends<br/>calcul, approbation,<br/>exécution, bordereaux"]
        M_MTG["meetings<br/>convocations, présences,<br/>procurations, scrutin, PV"]
        M_DOC["documents<br/>gabarits, rendu PDF,<br/>scellement, coffre"]
        M_NOT["notifications<br/>SMS, e-mail, préférences,<br/>modèles"]
        M_AUD["audit<br/>émetteur, chaîne de hachage,<br/>vérification, ancrage"]
        M_REP["reporting<br/>répartition du capital,<br/>états statistiques, tableau de bord"]
        M_AZ["authz<br/>rôles, permissions,<br/>délégations, maker-checker"]
    end

    subgraph couches["Découpage interne de chaque module"]
        CTRL["<b>controller</b><br/>*.controller.ts<br/>DTO Zod, codes HTTP,<br/>aucune logique"]
        APP["<b>service applicatif</b><br/>*.service.ts<br/>orchestration, transaction,<br/>appel SECURITY DEFINER,<br/>émission d'audit"]
        DOM["<b>domaine</b><br/>packages/domain<br/>fonctions pures : quorum,<br/>majorités, répartition du<br/>dividende, arrondis XOF"]
        INFRA["<b>infrastructure</b><br/>*.repository.ts<br/>SQL paramétré, mapping,<br/>aucun métier"]
    end

    subgraph shared["Infrastructure transverse — src/shared"]
        DB["DatabaseService<br/>pool pg via Supavisor<br/>runAsUser: SET LOCAL role +<br/>request.jwt.claims"]
        SUPADM["SupabaseAdminService<br/>service_role, motif obligatoire,<br/>audit systématique,<br/>import interdit ailleurs"]
        CRYPTO["CryptoService<br/>AES-256-GCM enveloppe,<br/>DEK par ligne, AAD,<br/>index aveugle HMAC"]
        QUEUE["QueueService<br/>pgmq — enqueue dans la même<br/>transaction que l'écriture métier"]
        ERR["ServiceError<br/>statusCode, code, details"]
        PHONE["PhoneService<br/>E.164 BJ, libphonenumber-js"]
    end

    GUARD --> INTERCEPT --> PIPE --> modules
    modules --> FILTER
    M_SH --> CTRL
    CTRL --> APP
    APP --> DOM
    APP --> INFRA
    INFRA --> DB
    APP --> QUEUE
    APP --> CRYPTO
    APP --> M_AUD
    M_AZ --> DB
    M_NOT --> QUEUE
    M_DOC --> QUEUE
```

### 4.1 Règles de couche (vérifiables par lint et par revue)

| Règle | Vérification |
|---|---|
| Un controller ne contient ni `if` métier ni requête SQL | revue + règle ESLint `no-restricted-imports` sur `*.repository` depuis `*.controller` |
| Le domaine (`packages/domain`) est **pur** : aucune dépendance à NestJS, à `pg`, à `@supabase/*` | `dependency-cruiser` en CI |
| Une transaction ne s'ouvre que dans le service applicatif | revue ; `DatabaseService.tx()` seul point d'entrée |
| `SupabaseAdminService` (service_role) n'est importable que par `src/shared` et `src/modules/authz` | règle ESLint `no-restricted-imports` bloquante |
| Toute écriture métier produit un événement d'audit **dans la même transaction** | test d'intégration générique par module |
| **Audit probant (a) : bloquant.** Une mutation de `registry.*`, `assembly.*`, `dividend.*`, `docs.*`, `authz.*` dont l'écriture d'audit échoue **fait échouer l'écriture métier** | l'audit est écrit par la fonction `SECURITY DEFINER` qui réalise le fait ; test d'intégration « audit indisponible ⇒ `AUDIT_PROBANT_INDISPONIBLE` et rollback » |
| **Audit d'observation (b) : non bloquant.** Lectures, méta-audit, événements d'exploitation | `try/catch` systématique, appels en `void`, alerte SIEM sur échec |

> **Correction de la règle de couche de la version 1.0.** Elle énonçait « aucune écriture d'audit ne peut faire échouer le métier », doublée d'un `try/catch` TypeScript. Cette règle est **fausse pour l'audit probant** et le `try/catch` applicatif n'a de toute façon **aucun effet sur un trigger**, qui s'exécute dans la transaction métier. Prise au pied de la lettre, elle autorisait à committer une écriture au registre **sans ligne d'audit** — exactement le scénario qu'un initié provoque délibérément : saturer le chemin d'audit, puis écrire. Les deux régimes sont désormais séparés et nommés. Voir ADR-009 §2 et §4, et l'invariant 3 de `CLAUDE.md`.

### 4.2 Enveloppe de réponse et erreurs

Reprise de la convention déjà consommée par les fronts du même auteur :

```
succès : { status: 'ok' | 'created' | 'accepted', generatedAt: <ISO 8601>, message: <FR>, ...payload }
erreur : { status: 'error', generatedAt, message, error: { code, message, details? } }
```

Les codes sont en `MAJUSCULES_SNAKE`, résolus en message français depuis un catalogue versionné (`packages/shared/src/error-codes.ts`). Le message technique du `throw` ne sort jamais de l'application. Les codes internes du framework ne fuient jamais. SQLSTATE `22P02` (UUID malformé) est traduit en `400 INVALID_UUID`, jamais en 500.

---

## 5. Frontière Supabase ↔ NestJS

C'est la décision la plus structurante du projet, et la plus facile à éroder. Elle est formulée en cinq règles fermées, sans exception implicite. Voir ADR-002.

### 5.1 Les cinq règles

**R1 — Toute écriture métier passe par NestJS. Sans exception.**
Les rôles Postgres `authenticated` et `anon` ne disposent d'**aucun** droit `INSERT`, `UPDATE` ou `DELETE` sur **aucune** table de **aucun** schéma métier. Concrètement, un appel PostgREST d'écriture depuis le navigateur retourne systématiquement `42501 permission denied`, même avec un JWT valide.

**Règle formulée par exclusion, jamais par énumération.** La version 1.0 énumérait cinq schémas (`registre`, `vote`, `audit`, `authz`, `jobs`). Une énumération est fausse le jour où elle est écrite et le reste ensuite : celle-là laissait hors couverture les dividendes, les documents, les notifications, l'urne du scrutin secret, la table de suivi des migrations et `storage` — c'est-à-dire qu'une table de dividendes livrée avec un `GRANT` d'écriture à `authenticated` n'aurait déclenché aucun test. Énoncé retenu, identique à ADR-006 §1 :

> Toute table de tout schéma, **hors** `pg_catalog`, `information_schema`, `extensions`, `pgmq`, et **hors une liste blanche explicitement justifiée et versionnée**, porte `ENABLE` + `FORCE ROW LEVEL SECURITY`, au moins une policy, et ne concède aucune écriture à `anon`/`authenticated`.

Vérification bloquante en CI (ADR-006 §1, ADR-010 §8) : `select * from information_schema.role_table_grants where grantee in ('anon','authenticated') and privilege_type in ('INSERT','UPDATE','DELETE')` doit renvoyer **zéro ligne**.

Périmètre effectif au Sprint 1 — schémas réellement créés par le socle : `app`, `ref`, `authz`, `core`, `registry`, `dividend`, `assembly`, `docs`, `notify`, `audit`, `ops`, plus `storage`. **Il n'existe aucun schéma `registre`, `vote` ni `jobs`.**

Opérations couvertes par R1 : création et mise à jour de fiche actionnaire, émission de titres, cession, transfert, contre-passation, signature d'inscription, calcul de dividende, approbation, exécution de paiement, convocation, enregistrement de présence, dépôt et validation de procuration, enregistrement de bulletin, clôture de scrutin, rédaction de PV, attribution de rôle, export de masse.

**R2 — Le navigateur lit en direct, mais uniquement des vues du schéma `public`, sous RLS.**
Seul le schéma `public` est exposé à la Data API Supabase (`db-schema = public`). **Aucun** schéma métier ne l'est. Le schéma `public` ne contient **aucune table** — pas même une table technique : la table de suivi des migrations vit dans `ops._migrations` (ADR-010 §1), et non dans `public` comme le prévoyait la version 1.0. `public` ne porte que des vues préfixées `v_`, créées `WITH (security_invoker = true, security_barrier = true)`, appartenant à un rôle dépourvu de `BYPASSRLS`, qui projettent un sous-ensemble de colonnes et appliquent le masquage dynamique des données sensibles.

Vues autorisées en Sprint 1 : `v_mon_profil`, `v_ma_position`, `v_mes_mouvements`, `v_mes_dividendes`, `v_assemblee_publique`, `v_capital_public`, `v_documents_prealables_ag`, `v_ref_pays`, `v_ref_type_document`.

Contraintes associées : `db-max-rows = 1000` sur PostgREST ; aucune vue ne projette un RIB, un numéro de pièce d'identité ou un NIF en clair ; les quatre derniers caractères seulement, via `CASE WHEN app.has_perm('shareholder.pii.read') THEN ... ELSE '****' || right(...,4) END`.

> **Conséquence à ne pas laisser implicite** : ces quatre derniers caractères sont, par construction, **restitués par l'application**. Ils ne peuvent donc jamais servir de facteur de connaissance dans un parcours de récupération de compte — c'est le motif pour lequel ADR-005 §6 a supprimé le KBA de la réinitialisation de mot de passe.

**R2 bis — Droit de communication des actionnaires : un espace documentaire, pas seulement un risque d'exfiltration.**
L'AUSCGIE impose de mettre à la disposition des actionnaires, **avant** l'assemblée générale ordinaire, les états financiers de synthèse, le rapport de gestion, le rapport du commissaire aux comptes, le texte des projets de résolution et la liste des actionnaires, ainsi qu'un **droit de communication permanent** sur les documents des exercices précédents. La version 1.0 ne prévoyait aucun de ces accès et traitait la lecture de la liste des actionnaires **uniquement** comme le « risque n°1 d'exfiltration », sans ouvrir aucune voie légale d'exercice du droit. Une AGO tenue sans mise à disposition régulière est attaquable.

| Élément | Mécanisme |
|---|---|
| Dépôt des pièces | par le secrétariat, sous maker/checker, dans `docs.pre_meeting_documents (meeting_id, doc_type, document_id, opened_at)` |
| Ouverture | **automatique au corps électoral** à compter du délai légal précédant l'AGO, jamais par action manuelle — un oubli d'ouverture serait un vice de procédure |
| Consultation | vue `public.v_documents_prealables_ag` (métadonnées) + **proxy NestJS en streaming** pour le contenu (R4) ; **chaque consultation est journalisée** dans `audit.events` |
| Accusé | `docs.availability_acknowledgements` — accusé de mise à disposition **opposable**, horodaté, joint au dossier de l'assemblée |
| Liste des actionnaires | mise à disposition **selon le périmètre et les modalités autorisés par l'AUSCGIE**, sous **audit de lecture** et sous quota (R4 bis) — un droit encadré, pas un interdit |

> **HYPOTHÈSE À VALIDER** — Périmètre exact des mentions communicables de la liste des actionnaires (nom et nombre d'actions seuls, ou davantage) et durée du droit de communication permanent. Destinataire : conseil juridique béninois, point **A3** de l'annexe A. Échéance : avant la première AGO. Impact si invalidée : colonnes projetées par la vue de communication, sans effet sur le modèle.

**R3 — L'authentification passe en direct par GoTrue depuis le navigateur.**
`signInWithPassword`, `verifyOtp`, `mfa.enroll`, `mfa.challengeAndVerify`, `signOut`, rafraîchissement de session : ce sont des appels `@supabase/ssr` du navigateur vers `/auth/v1`. NestJS ne proxifie pas l'authentification — le faire dupliquerait la gestion des jetons sans bénéfice et briserait la rotation automatique des refresh tokens. Les jetons sont stockés en cookies `HttpOnly; Secure; SameSite=Lax` gérés par `@supabase/ssr`, **jamais** en `localStorage`.

**R4 — Storage : aucun accès direct du navigateur. Aucune URL signée pour un document nominatif.**
Aucun bucket n'est public. Aucun appel à `getPublicUrl`. Les téléversements passent par `POST /v1/documents/upload` (NestJS → bucket `quarantaine`, validation magic bytes, scan antivirus, désinfection PDF/EXIF, promotion vers `documents`).

La version 1.0 fixait **deux durées incompatibles pour le même mécanisme** : 300 s / 60 s ici, et « 7 à 30 jours » au §9.5 et dans ADR-007 §7 — un facteur 2 000 à 8 640 entre deux règles du même corpus, sans aucun critère pour arbitrer, sur une attestation d'actionnaire qui relevait des deux catégories citées. Elle qualifiait de surcroît l'attestation d'actionnaire de livrable « non nominatif », ce qui est faux : une attestation porte nom, numéro d'actionnaire et nombre d'actions détenues, donnée nominative au sens de la loi 2017-20. Enfin, une URL signée de 30 jours est une **capacité au porteur** — transférable, non révocable, non authentifiée, non journalisée à l'usage, conservée chez les passerelles SMS et e-mail — ce qui vide de sa substance la revérification d'autorisation que R4 prétend imposer. Et le bucket `documents` étant **chiffré côté application**, une URL signée servie directement par Storage ne rendrait que du **chiffré**.

**Tableau normatif unique. Il fait foi ; §9.5 et ADR-007 §7 s'y alignent et ne redéfinissent aucune durée.**

| Classe d'objet | Distribution | Durée |
|---|---|---|
| **Document nominatif** — attestation d'actionnaire, certificat de détention, bordereau de dividende, récépissé de vote, extrait de registre, PV non publié, scan de pièce d'identité, RIB | **proxy NestJS en streaming, obligatoire** : déchiffrement applicatif, revérification d'autorisation, écriture d'audit à chaque accès, `Cache-Control: no-store` | sans objet — **aucune URL signée, jamais** |
| **Objet non personnel** — gabarit public, statuts, ordre du jour, avis de convocation générique, PV publié, rapport agrégé | URL signée admise | **300 s maximum** |
| **Campagne de masse** | **notification renvoyant vers l'espace authentifié** (deep link exigeant une session), jamais un lien porteur ; jamais de lien de document nominatif par SMS | sans objet |

**R4 bis — Quota cumulatif de lecture nominative, appliqué en base.**
Le plafond de 200 lignes par requête du §5.2 est un plafond **par requête** : il n'empêche pas de moissonner 10 000 dossiers en 50 requêtes, sans franchir aucun seuil d'autorisation, sans maker/checker et sans marquage. Une alerte SIEM a posteriori détecte **après** l'exfiltration, et une pagination lente sous le seuil est indétectable. Contrôle ajouté, **dur et en base** :

| Ressource | Quota glissant (24 h, par `user_id`) | Dépassement |
|---|---|---|
| Dossiers actionnaires nominatifs lus | **500** | `403 QUOTA_LECTURE_DEPASSE` |
| Pièces d'identité téléchargées via le proxy | **30** | `403 QUOTA_LECTURE_DEPASSE` |
| Fiches exportées hors chemin d'export approuvé | **0** | l'export de masse n'a qu'un chemin : maker/checker, asynchrone, marqué, hash journalisé |

Compteur matérialisé dans `authz.read_quotas (user_id, resource, window_start, counter)`, **incrémenté par la fonction de lecture elle-même et vérifié par cette même fonction** — un quota tenu en mémoire applicative se contourne en changeant d'instance. Au-delà du quota, l'accès ne s'obtient **que** par le chemin d'export sous maker/checker. Campagne k6 : un scénario d'abus « moisson complète du registre par pagination » est **attendu en échec**.

**R5 — Realtime : abonnement réservé au bureau de l'assemblée.**
Le canal `scrutin:{meeting_id}` est ouvert aux ~20 comptes du bureau et des scrutateurs. Les 10 000 actionnaires suivent le quorum par sondage d'un endpoint mis en cache CDN. Cette règle n'est pas un choix esthétique : le plafond de messages du plan **Pro effectivement souscrit** (ADR-012 §2) rend une diffusion générale techniquement impossible, et le raisonnement se fait **en débit sur une fenêtre de diffusion nommée**, jamais en comparant un volume à un débit (cf. §3.2).

### 5.2 Tableau de décision non ambigu

| Opération | Chemin | Motif |
|---|---|---|
| Connexion, OTP, TOTP | navigateur → GoTrue | R3 |
| Lire ma position en titres | navigateur → PostgREST `v_ma_position` | R2, lecture pure, RLS suffisante |
| Lire l'historique de mes mouvements | navigateur → PostgREST `v_mes_mouvements` | R2 |
| Lire la liste complète des actionnaires | **NestJS** `GET /v1/shareholders` | pagination serveur imposée, audit de lecture, plafond 200 lignes/requête **et quota cumulatif R4 bis** |
| Créer / modifier une fiche actionnaire | **NestJS** | R1, maker/checker, chiffrement enveloppe |
| Émettre, céder, transférer des titres | **NestJS** | R1, ledger append-only en partie double ; **la position est dérivée du ledger, jamais un solde incrémental** (ADR-003 §6) |
| Signer une inscription au registre | **NestJS**, step-up AAL2 | art. 746-1 : signature nominative du représentant légal ou de son délégué, **obligatoire avant `applied`** (ADR-003 §3) |
| Contre-passer un mouvement | **NestJS** | R1, motif obligatoire, double validation, re-signature |
| Calculer un dividende | **NestJS** | R1, fonction pure du domaine ; la **cascade d'affectation du résultat** précède la répartition (§10.3, ADR-004) |
| Approuver un dividende | **NestJS** | R1, checker ≠ maker, seuil de double validation, **refus dur si `total_gross_xof > distributable_profit_xof`** |
| Voter | **NestJS** `POST /v1/meetings/{id}/ballots` | R1, step-up AAL2, transaction `SERIALIZABLE`, bulletin complet en une transaction, signature du bulletin |
| Déposer une procuration | **NestJS** (upload) | R1 + R4 |
| Générer une attestation | **NestJS** → pgmq → worker | R1, scellement et journalisation |
| Télécharger un document nominatif (attestation, certificat, bordereau, pièce d'identité) | **NestJS** proxy streaming | R4, **jamais d'URL signée** |
| Consulter les documents préalables à l'AGO | **NestJS** proxy streaming, métadonnées via `v_documents_prealables_ag` | R2 bis, droit de communication, consultation journalisée + accusé opposable |
| Suivre le quorum (actionnaire) | navigateur → endpoint CDN | R5 |
| Suivre le dépouillement (bureau) | navigateur → Realtime | R5 |
| Exporter le registre | **NestJS**, maker/checker, asynchrone | risque n°1 d'exfiltration ; **seul chemin ouvert au-delà du quota R4 bis** |

**Règle de tranchage en cas de doute** : si l'opération modifie l'état du registre, produit un document opposable, franchit un seuil d'autorisation, ou lit plus de 20 dossiers nominatifs à la fois → NestJS. Sinon → PostgREST sous RLS. En cas d'hésitation persistante, NestJS.

### 5.3 Authentification de NestJS auprès de Supabase et propagation d'identité

Trois canaux distincts, avec trois identités distinctes. Ne jamais les mélanger.

**Canal 1 — Postgres direct (99 % du trafic).**
NestJS ouvre un pool `pg` vers **Supavisor en mode transaction (port 6543)** avec un rôle Postgres dédié `app_backend`, créé `NOINHERIT`, **soumis à la RLS** (`NOBYPASSRLS`). Ce n'est **pas** `service_role`.

Contraintes du mode transaction, à intégrer dès le premier jour : requêtes préparées désactivées (`prepare: false` côté pilote), pas de `LISTEN/NOTIFY`, pas de verrou consultatif de session, pas de table temporaire, pas de `SET` persistant. Les migrations et les traitements longs utilisent la connexion directe (port 5432) ou le mode session.

Propagation d'identité, à chaque transaction :

```ts
// src/shared/database.service.ts (extrait normatif)
async runAsUser<T>(claims: JwtClaims, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return this.pool.tx(async (tx) => {
    await tx.query(`SET LOCAL ROLE authenticated`);
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)]);
    await tx.query(`SET LOCAL statement_timeout = '5s'`);
    return fn(tx);
  });
}
```

Conséquence essentielle : **la RLS s'applique aussi aux requêtes du backend**. `app.uid()`, `app.current_shareholder_id()`, `app.has_perm()` et `app.is_aal2()` fonctionnent identiquement pour un appel PostgREST du navigateur et pour un appel NestJS. Il n'existe donc pas deux modèles d'autorisation à maintenir en parallèle. `SET LOCAL` est borné à la transaction : aucune fuite d'identité entre deux requêtes partageant la même connexion du pooler.

#### 5.3.1 Matrice de privilèges — publiée, parce qu'elle n'est pas déductible

La version 1.0 affirmait simultanément que `app_backend` disposait de « `GRANT` explicites table par table » **et** que `runAsUser()` exécutait `SET LOCAL ROLE authenticated` à chaque transaction. Les deux affirmations sont incompatibles : puisque toute transaction bascule immédiatement sur `authenticated`, **les `GRANT` posés sur `app_backend` ne sont jamais exercés sur ce chemin**, et les droits effectifs de 99 % du trafic backend sont ceux d'`authenticated` — à qui R1 révoque toute écriture. Le document ne disait par ailleurs nulle part quels `GRANT SELECT` `authenticated` détient réellement, condition nécessaire au fonctionnement des vues `public.v_*` en `security_invoker = true`. Et le rôle `app_writer`, créé par la migration RLS livrée, n'était mentionné dans aucun document.

| Rôle | Attributs | `LOGIN` | Rôle de connexion / assumé | Droits |
|---|---|---|---|---|
| `app_backend` | `NOINHERIT`, **`NOBYPASSRLS`** | oui (mot de passe posé hors dépôt par le runbook) | **rôle de connexion** NestJS ; peut endosser `authenticated` et `app_writer` | aucun droit propre sur les schémas métier ; sert exclusivement à ouvrir la session et à endosser |
| `authenticated` | — | non | **rôle assumé par transaction** sur le chemin utilisateur | `GRANT SELECT` sur les tables de `ref`, `core`, `registry`, `dividend`, `assembly`, `docs`, `notify`, filtré par RLS. **Aucun** `INSERT`/`UPDATE`/`DELETE`, sur aucun schéma. **Aucun** `SELECT` sur `audit.*` ni `authz.*` (hors vues dédiées) |
| `app_writer` | `NOLOGIN`, `NOINHERIT`, **`NOBYPASSRLS`** | non | **propriétaire de toutes les fonctions `SECURITY DEFINER` d'écriture** | seul rôle porteur de policies `INSERT`/`UPDATE` (ADR-006 §5). Aucune policy `UPDATE`/`DELETE` sur les tables append-only, pour personne |
| `anon` | — | non | — | rien, sur aucun schéma métier |
| `service_role` | `BYPASSRLS` (imposé par Supabase) | — | **jamais** utilisé comme identité de connexion Postgres | **Auth Admin API uniquement** (canal 3) |

**Cas où `runAsUser()` ne bascule pas sur `authenticated`** — à énoncer, faute de quoi ils seront écrits au jugé :

| Contexte | Rôle assumé | Motif |
|---|---|---|
| Requête HTTP d'un utilisateur | `authenticated` + `request.jwt.claims` | chemin nominal |
| Worker pgmq (PDF, e-mails, SMS, exports) | `app_backend`, puis `app_writer` pour l'écriture via fonction | pas de JWT utilisateur ; la portée est celle du job, pas d'une personne |
| Réconciliation et vérification d'invariants nocturnes | `app_backend` en lecture seule | lecture globale, sous RLS d'un rôle sans droit d'écriture |
| Migrations | rôle propriétaire du schéma, connexion directe port 5432 | DDL, hors pooler mode transaction (ADR-010 §10) |

Un test pgTAP bloquant vérifie que `select rolbypassrls from pg_roles where rolname in ('app_backend','app_writer')` renvoie **`false`**, et qu'aucune fonction `SECURITY DEFINER` n'appartient à un rôle `rolbypassrls`.

#### 5.3.2 Présentation des identifiants du navigateur au backend

Point entièrement non spécifié en version 1.0, alors que les éléments donnés ailleurs étaient **mutuellement incompatibles** : jetons en cookies `HttpOnly` posés par `@supabase/ssr` sur le domaine du front (Vercel), backend en conteneur derrière Cloudflare, `CsrfGuard` global (qui n'a de sens qu'en authentification par cookie) et convention d'API imposant `Authorization: Bearer` (qui suppose l'inverse). Si les deux hôtes ne sont pas sur le même site, un cookie `SameSite=Lax` **n'est pas émis** sur un `fetch` cross-site : l'API devient structurellement inatteignable authentifiée, ce qui pousse à l'une des deux régressions classiques — passer en `SameSite=None` (surface CSRF rouverte) ou lire le jeton en JavaScript (le raisonnement `HttpOnly` s'effondre).

Option retenue, normative, identique à ADR-013 §2 :

| Élément | Valeur |
|---|---|
| Front | `app.ekanbonou.bj` |
| API | `api.ekanbonou.bj` |
| Cookies de session | posés sur `.ekanbonou.bj`, `HttpOnly; Secure; SameSite=Lax; Path=/` — les deux hôtes sont **same-site**, le cookie est donc émis |
| Anti-CSRF | **double-submit** (cookie non-`HttpOnly` `csrf_token` + en-tête `X-CSRF-Token`) **plus** vérification d'`Origin` et de `Sec-Fetch-Site` (`same-site` exigé) |
| CORS | origines **listées explicitement**, `credentials: true`, méthodes et en-têtes énumérés — jamais `*` |
| `Authorization: Bearer` | **serveur-à-serveur uniquement** (BFF Next.js → API, worker → API). Le navigateur ne pose **jamais** d'en-tête `Authorization` : il n'a pas accès au jeton |

Le `CsrfGuard` global est donc **conservé et cohérent**. La convention `Authorization: Bearer` reste valable sur le seul chemin où elle a un sens. Repli documenté si le domaine commun n'est pas obtenu : **relais Next.js côté serveur**, jeton détenu côté serveur, `CsrfGuard` déplacé dans le relais (ADR-013 §2).

#### 5.3.3 Vérification du jeton et source d'autorisation

Le JWT est vérifié par NestJS avant tout accès base : signature validée contre le JWKS du projet Supabase (clés asymétriques, rotation supportée), `aud`, `exp`, `iss` contrôlés, claim `aal` extrait et exposé au `AalGuard`. Un Custom Access Token Hook injecte `shareholder_id`, `perms` et **`session_version`** ; le claim `aal` natif n'est **jamais** falsifié.

> **Règle de préséance, absente de la version 1.0.** `app.has_perm()` interroge **`authz.role_permissions` en base** et **ne lit jamais le claim `perms`**. La base est l'unique source d'autorisation ; le claim `perms` sert exclusivement à l'affichage conditionnel côté front et au refus précoce du `PermissionGuard`. Conséquence : le **retrait d'un rôle est effectif à la requête suivante**, sans attendre l'expiration du jeton. Voir ADR-006 §3.

> **Révocation de session effective, y compris sur le chemin PostgREST direct.** Un jeton d'accès est validé de façon *stateless* contre le JWKS : révoquer la session côté GoTrue n'invalide pas un jeton déjà émis. `app.uid()` retourne donc `NULL` si le claim `session_version` du jeton est inférieur à celui porté par `authz.user_accounts`, ou si le `jti` figure dans `authz.revoked_sessions` — ce qui coupe **aussi** les lectures directes du navigateur. Durée du jeton : **3 600 s, valeur unique du projet**, arbitrée dans ADR-005 §5 (ADR-012 §3 s'y aligne).

**Canal 2 — Fonctions `SECURITY DEFINER` (toutes les écritures sensibles).**
Le rôle `authenticated` ne peut pas écrire (R1). Les écritures passent par des fonctions `SECURITY DEFINER` avec `SET search_path = ''` qui re-vérifient les invariants côté serveur : `registry.apply_operation(p_operation_id)`, `assembly.record_ballot(...)`, `assembly.record_attendance(...)`, `dividend.compute_distribution(p_distribution_id)`, `audit.record_event(...)`. Ces fonctions sont le seul endroit où le maker/checker, la **signature de l'inscription**, les verrous `FOR UPDATE` et les fenêtres temporelles sont appliqués. NestJS orchestre ; il ne réimplémente pas.

> **Le propriétaire de ces fonctions est nommé : `app_writer`, `NOLOGIN`, `NOINHERIT`, `NOBYPASSRLS`.** L'omettre n'était pas un détail. Sous `FORCE ROW LEVEL SECURITY` — exigé par ADR-006 §1 — le propriétaire de la table est lui aussi soumis aux policies : en l'absence de toute policy d'écriture, **les fonctions elles-mêmes auraient été rejetées** et la chaîne d'écriture décrite n'aurait pas été exécutable. Et si, pour la rendre exécutable, les fonctions avaient appartenu à un rôle `BYPASSRLS` (typiquement `postgres` chez Supabase), **aucune écriture du système n'aurait été couverte par la RLS** : la propriété centrale de l'architecture n'aurait tenu qu'en lecture. `app_writer` est donc le **seul** rôle porteur de policies `INSERT`/`UPDATE`, avec un gabarit imposé (ADR-006 §5), et un test pgTAP exécute un `INSERT` **réel** via chaque fonction sous FORCE RLS.

**Canal 3 — `service_role` (trois cas, tracés **et sous contrôle à deux personnes**).**
Réservé à l'Auth Admin API : (1) création d'un compte utilisateur par un agent lors d'un onboarding assisté, (2) réinitialisation TOTP par un autre administrateur, (3) révocation de sessions lors d'un incident de sécurité. Encapsulé dans un unique `SupabaseAdminService` qui exige un `motif` et un `correlation_id` et écrit systématiquement dans `audit.events`. Import interdit ailleurs par règle ESLint bloquante. Clé stockée dans le gestionnaire de secrets, jamais en `.env` versionné, jamais dans une variable `NEXT_PUBLIC_*`.

> **La traçabilité n'est pas une séparation des pouvoirs.** La version 1.0 n'exigeait qu'un `motif` et un `correlation_id`, tous deux **fournis par l'appelant**, plus une écriture d'audit — laquelle était de surcroît déclarée non bloquante. Or l'Auth Admin API permet, sur **n'importe quel compte**, de changer le numéro de téléphone et le mot de passe et de supprimer les facteurs MFA. Un opérateur **unique** prenait donc le contrôle du compte du PDG ou de la Direction Financière en contournant intégralement les parcours durcis d'ADR-005 §6 (double OTP ancien/nouveau numéro, refroidissement 24-48 h, notification annulable) et l'exigence TOTP du §5. Un audit constate après coup ; il n'empêche pas.

Règles fermées :

1. **Chaque appel est adossé à une opération validée en base** : `authz.admin_operations`, portant les mêmes contraintes que `registry.operations` — `CHECK (validated_by IS NULL OR (validated_by <> submitted_by AND validated_by <> created_by))`, `CHECK (status NOT IN ('validated','applied') OR validated_by IS NOT NULL)` — **et** `CHECK (target_user_id <> submitted_by AND target_user_id <> validated_by)` : ni le soumetteur ni le validateur ne peuvent être le compte cible. L'appel Auth Admin n'est émis par le worker **qu'après** validation par un second compte.
2. **Le cas (1) est restreint au seul `createUser`** (numéro + mot de passe temporaire). **`updateUserById` sur un compte existant est interdit** hors des cas (2) et (3), et l'interdiction est portée par le service, pas par une consigne.
3. **Réconciliation quotidienne** de `auth.audit_log_entries` (source GoTrue, non modifiable par l'application) avec `audit.events`. Tout usage de `service_role` non adossé à une opération validée déclenche une alerte SIEM de sévérité **critique**, sans exception de fenêtre de batch.
4. L'écriture d'audit d'un usage de `service_role` relève du **régime probant (bloquant)** d'ADR-009 §2, et déclenche un **ancrage synchrone** (ADR-009 §3c).

### 5.4 Correspondance normative « objet documenté → objet SQL »

La version 1.0 nommait des schémas et des objets qui **n'existent pas** dans le schéma livré (`registre`, `vote`, `jobs`, `registre.mouvement_titre`, `vote.bulletin`, `authz.has_perm`, `documents.document`, `ref_type_assemblee`…), tout en imposant au §6.3 « l'anglais pour tous les identifiants de code et de base de données ». Le document se contredisait donc lui-même, et aucun identifiant cité n'était vérifiable. Table de correspondance faisant foi — **tout identifiant employé dans `docs/` doit figurer dans la colonne de droite** :

| Objet nommé en version 1.0 | Objet SQL réel |
|---|---|
| schémas `registre`, `vote`, `jobs` | **n'existent pas** → `registry`, `assembly`, `ops` (+ `app`, `ref`, `authz`, `core`, `dividend`, `docs`, `notify`, `audit`) |
| `registre.operation` | `registry.operations` |
| `registre.mouvement_titre` | `registry.movements` (en-tête) + `registry.movement_lines` (quotités signées) |
| `registre.position` | **n'existe pas** → `registry.positions_asof()`, `registry.mv_current_positions`, `registry.position_snapshots` (ADR-003 §6) |
| `registre.position_snapshot` | `registry.position_snapshots` |
| `registre.societe` | `core.companies` |
| `registre.telephone_historique` | `core.phone_history` |
| `registre.appliquer_operation()` | `registry.apply_operation()` |
| `vote.bulletin` | `assembly.ballots` |
| `vote.titre_de_vote` | `registry.voting_rights_asof()` → `assembly.voting_entitlements` (une ligne par assemblée, votant **et mandant**, ADR-011 §9c) |
| `vote.procuration` | `assembly.proxies` |
| `vote.emargement` | `assembly.attendance_entries` |
| `vote.enregistrer_bulletin()` | `assembly.record_ballot()` |
| `vote.recompter()` | `assembly.tally()` |
| `dividende.calculer()` | `dividend.compute_distribution()` |
| `dividende.ligne` | `dividend.dividend_lines` |
| `audit.evenement` | `audit.events` |
| `audit.ecrire_evenement()` | `audit.record_event()` |
| `audit.tentative_connexion` | `audit.login_events` |
| `authz.has_perm()` / `authz.uid()` / `authz.current_actionnaire_id()` | `app.has_perm()` / `app.uid()` / `app.current_shareholder_id()` (+ `app.is_aal2()`) |
| `authz.user_actionnaire` | `authz.user_accounts` |
| `authz.mfa_code_secours` | `authz.mfa_backup_codes` |
| `authz.mode_maintenance` | `app.is_maintenance_mode()` |
| `documents.document` | `docs.documents` |
| `jobs.batch_job` | `ops.batch_jobs` |
| `jobs.idempotency_key` | `ops.idempotency_keys` |
| `ref_statut_fiscal` / `ref_type_assemblee` / `ref_type_resolution` | `core.tax_profiles` + `ref.withholding_rates` ; **quorums, majorités et délais de convocation ne sont pas des référentiels** : ils sont codés en dur dans `packages/domain/meetings` (ADR-011 §0) |
| clés d'API `UUID v7` | **UUID v4** (`gen_random_uuid()`) — PostgreSQL 17 ne fournit pas `uuidv7()` (ADR-005 §1) |
| `public._migrations` | `ops._migrations` (ADR-010 §1) |

**Contrôle CI bloquant** (ADR-010 §8) : tout identifiant SQL **employé normativement** dans `docs/` — schéma, table, colonne, fonction — doit exister dans `information_schema` / `pg_proc`. La CI échoue sinon. C'est ce test, et lui seul, qui empêche la documentation de dériver du schéma.

Deux exceptions, et deux seulement : les identifiants figurant dans la **colonne de gauche** du tableau ci-dessus, et ceux cités à l'intérieur d'un bloc de citation `> **… version 1.0 …**` qui documente un défaut corrigé. Ces occurrences sont des **citations d'un état révolu**, jamais des prescriptions ; le linter les exclut par ces deux marqueurs. Supprimer la citation ferait perdre la trace du défaut et rouvrirait la porte à sa réintroduction.

**Objets prescrits mais non encore livrés.** La révision r2 impose des objets que le schéma initial ne porte pas encore : `registry.movement_signatures`, `registry.encumbrances`, `registry.dismemberments`, `registry.undivided_ownerships`, `authz.delegations`, `authz.admin_operations`, `authz.read_quotas`, `authz.revoked_sessions`, `authz.mfa_backup_codes`, `authz.rate_limits`, `core.statutory_parameters`, `dividend.profit_allocations`, `assembly.voting_entitlements`, `assembly.meeting_officers`, `assembly.officer_signatures`, `assembly.quorum_computations`, `docs.pre_meeting_documents`, `docs.availability_acknowledgements`, `ops._migrations`. Le contrôle de cohérence documentaire est donc **rouge tant qu'ils ne sont pas livrés** — c'est le comportement voulu : il rend visible l'écart entre la décision et le code, au lieu de le laisser dormir. Il ne devient vert que lorsque la migration correspondante est appliquée. Leur livraison relève de `architecte-donnees` et `ingenieur-supabase-rls`, hors de la zone de ce document.

### 5.5 Ce qui est explicitement interdit

- Un `NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY` : détection `gitleaks` bloquante en pré-commit et en CI.
- Une Edge Function Supabase non authentifiée touchant aux données métier. Les Edge Functions sont limitées, en Sprint 1, à zéro usage ; leur introduction ultérieure requiert un ADR.
- Un `SELECT *` PostgREST sur une table (par construction : aucune table n'est exposée).
- Un accès NestJS à Postgres avec `service_role` comme identité de connexion par défaut.
- Une fonction `SECURITY DEFINER` appartenant à un rôle `BYPASSRLS`, ou dépourvue de `SET search_path = ''`.
- Une URL signée pour un document nominatif, quelle qu'en soit la durée (R4).
- Un appel `SupabaseAdminService` non adossé à une opération validée par un second compte (canal 3).
- Le parcours `signInWithOtp` / `POST /auth/v1/otp` en connexion : fermé **en configuration** GoTrue et testé en CI (ADR-005 §4 bis).

---

## 6. Structure du monorepo

### 6.1 Choix d'outillage

Le poste dispose de Node 24.16, npm 11.13, Git 2.54, Docker 29.5. **pnpm et yarn ne sont pas installés.** Le corpus de référence du développeur utilise pnpm en mono-package ; le squelette Ekanbonou est un monorepo. La décision retenue est **npm workspaces + Turborepo** (voir ADR-001) :

- npm workspaces est natif, sans installation, sans corepack, et npm 11 gère correctement le hoisting et les `overrides` ;
- Turborepo apporte le graphe de tâches, le cache local de build et de test, et le filtrage `--filter`, pour un coût d'adoption d'un seul fichier `turbo.json` ;
- le `package-lock.json` est committé et la CI installe en `npm ci` (équivalent strict de `--frozen-lockfile`).

**Six workspaces**, conformes à la carte de propriété de `CLAUDE.md` §3 : `apps/web`, `apps/api`, `packages/domain`, `packages/shared`, `packages/ui` (design system + Storybook), `packages/authz` (matrice de droits **générée** depuis le SQL). Les deux derniers ont un propriétaire déclaré et ne peuvent donc pas disparaître de l'arborescence cible.

Alternatives écartées : Nx (puissant mais impose ses générateurs et une courbe d'apprentissage disproportionnée pour 2 applications + 4 packages) ; pnpm workspaces (non installé, contraire à la contrainte d'outillage) ; mono-package aplati (imposerait de dupliquer les types du domaine entre `web` et `api`, ce qui est précisément le défaut à éviter sur un projet où le domaine porte des règles juridiques).

### 6.2 Arborescence

```
C:\Users\upcall\ekanbonou-sa\
├── package.json                    # racine, "workspaces": ["apps/*", "packages/*"], private: true
├── package-lock.json               # committé, source d'installation reproductible (npm ci)
├── turbo.json                      # graphe de tâches : build, lint, typecheck, test, test:e2e
├── tsconfig.base.json              # target ES2022, strict, noUncheckedIndexedAccess, paths @ekanbonou/*
├── .nvmrc                          # 24.16.0
├── .npmrc                          # engine-strict=true, save-exact=true
├── .gitignore                      # .env*, !.env.example, dist/, .turbo/, .next/
├── .gitleaks.toml                  # détection de secrets, pré-commit + CI
├── CLAUDE.md                       # court : conventions, invariants, renvoi vers docs/adr/
│
├── apps/
│   ├── web/                        # Next.js 15 App Router — PWA installable
│   │   ├── app/
│   │   │   ├── (public)/           # accueil, mentions légales, vérification d'empreinte de vote
│   │   │   ├── (actionnaire)/      # espace personnel : position, mouvements, dividendes, vote
│   │   │   ├── (backoffice)/       # registre, titres, dividendes, assemblées, documents
│   │   │   └── api/                # BFF minimal : csp-report, health, proxy quorum caché
│   │   ├── components/             # shadcn/ui + composants métier
│   │   ├── lib/
│   │   │   ├── supabase/           # clients @supabase/ssr : browser, server, middleware
│   │   │   ├── api/                # client typé de l'API NestJS, types issus de @ekanbonou/domain
│   │   │   └── offline/            # file de bulletins IndexedDB, rejeu à la reconnexion
│   │   ├── public/
│   │   │   ├── manifest.webmanifest
│   │   │   └── icons/
│   │   ├── sw.ts                   # service worker Workbox, compilé par next-pwa
│   │   ├── middleware.ts           # nonce CSP, en-têtes de sécurité, refresh de session
│   │   └── next.config.mjs
│   │
│   └── api/                        # NestJS 11 — API HTTP et worker (même image)
│       ├── src/
│       │   ├── main.ts             # entrypoint HTTP
│       │   ├── worker.ts           # entrypoint worker pgmq
│       │   ├── app.module.ts
│       │   ├── config/
│       │   │   └── env.ts          # schéma Zod, fail-closed assertProductionSecurity()
│       │   ├── shared/
│       │   │   ├── database.service.ts      # pool pg via Supavisor, runAsUser()
│       │   │   ├── supabase-admin.service.ts # service_role, motif obligatoire
│       │   │   ├── crypto.service.ts        # AES-256-GCM enveloppe, KMS, index aveugle
│       │   │   ├── queue.service.ts         # pgmq, enqueue transactionnel
│       │   │   ├── service-error.ts
│       │   │   ├── phone.service.ts         # E.164 BJ
│       │   │   └── idempotency.ts           # insert-then-run
│       │   ├── guards/             # jwt, aal, permission, csrf, throttler, maintenance
│       │   ├── interceptors/       # correlation-id, envelope, audit-trail, timeout
│       │   └── modules/
│       │       ├── shareholders/   # *.controller.ts *.service.ts *.repository.ts *.test.ts
│       │       ├── securities/
│       │       ├── dividends/
│       │       ├── meetings/
│       │       ├── documents/
│       │       ├── notifications/
│       │       ├── audit/
│       │       ├── reporting/
│       │       └── authz/
│       ├── test/                   # e2e Supertest, scénarios IDOR générés
│       ├── Dockerfile
│       └── nest-cli.json
│
├── packages/                       # build DUAL ESM+CJS sur domain, shared, authz (ADR-001)
│   ├── domain/                     # PUR — aucune dépendance runtime hors zod
│   │   ├── src/
│   │   │   ├── money/              # XOF entier, arrondi, répartition avec résidu
│   │   │   ├── securities/         # règles de mouvement, invariants du registre
│   │   │   ├── dividends/
│   │   │   │   ├── allocation/     # cascade d'affectation du résultat, réserve légale
│   │   │   │   └── withholding/    # retenue à la source par ligne, barème versionné
│   │   │   ├── meetings/           # quorum, majorités et délais AUSCGIE CODÉS EN DUR
│   │   │   ├── authz/              # ré-export de la matrice générée
│   │   │   └── schemas/            # schémas Zod partagés web ↔ api
│   │   └── src/**/*.test.ts        # tests co-localisés
│   │
│   ├── shared/                     # utilitaires non métier
│   │   ├── src/error-codes.ts      # catalogue MAJUSCULES_SNAKE → message français
│   │   ├── src/phone.ts            # normalisation E.164 BJ, libphonenumber-js
│   │   ├── src/date.ts             # TIMEZONE_METIER = 'Africa/Porto-Novo', formats
│   │   └── src/http.ts             # enveloppe de réponse
│   │
│   ├── ui/                         # design system + Storybook — ESM pur, consommé par web seul
│   └── authz/                      # matrice de droits GÉNÉRÉE depuis le SQL (ADR-006 §3)
│
├── infra/
│   ├── supabase/
│   │   ├── config.toml             # configuration Supabase CLI (local)
│   │   ├── migrations/             # AAAAMMJJHHMMSS_snake_case.sql, idempotentes, en-tête FR
│   │   ├── policies/
│   │   ├── seed/
│   │   │   ├── 00-reference.sql    # référentiels du schéma ref — appliqué partout
│   │   │   └── 10-demo.sql         # jeu de démonstration — jamais en production
│   │   └── tests/pgtap/            # RLS allow/deny par (rôle, table, opération)
│   ├── docker/
│   │   ├── docker-compose.local.yml  # api + worker + supabase CLI stack
│   │   └── docker-compose.prod.yml   # api (2 réplicas) + worker (2 réplicas)
│   └── scripts/
│       ├── migrate.mjs             # runner : ops._migrations, checksum, lock_timeout
│       ├── seed-demo.mjs
│       └── loadtest/               # scénarios k6
│
├── docs/
│   ├── 01-architecture.md          # ce document
│   ├── 02-modele-donnees.md        # dictionnaire de données, ERD
│   ├── 03-specifications-fonctionnelles.md
│   ├── 04-securite-habilitations.md
│   ├── 05-equipe-agents.md
│   ├── 06-ressources-acces.md
│   ├── 07-backlog-et-sprints.md
│   └── adr/                        # ADR-001 … ADR-013
│
└── .github/
    └── workflows/
        ├── ci.yml                  # typecheck → lint → test → pgTAP → build, sur toute PR
        ├── migrate-staging.yml     # sur merge vers develop
        └── migrate-production.yml  # manuel, sur main, avec approbation
```

> **Renvois morts supprimés.** La version 1.0 listait `docs/schemas/`, `docs/CONTEXTE-AGENT.md` et `docs/DECISIONS-ACTEES.md` comme existants, et présentait le dernier comme « mis à jour dans le même commit » : **aucun des trois n'a jamais été créé**. Les renvois sont retirés ; le dictionnaire de données vit dans `docs/02-modele-donnees.md`, seul document manquant qui doit être **produit** — la migration `20260722000001` s'y adosse depuis un commentaire SQL comme justification normative d'un choix de modélisation. Sa production incombe à `architecte-donnees`, hors de la zone de ce document. Un **test CI de liens** échoue sur tout lien relatif mort dans `docs/` et dans les commentaires de migration (ADR-010 §8) : tant que `02-modele-donnees.md` n'existe pas, la CI est rouge, ce qui est le comportement voulu.

### 6.3 Conventions transversales

| Sujet | Convention |
|---|---|
| Nommage fichiers | `kebab-case`, préoccupations séparées par des points : `dividends.service.ts`, `dividends.calcul.service.ts` |
| Tests | Vitest, co-localisés : `idempotency.ts` / `idempotency.test.ts` ; e2e dans `apps/api/test/` |
| Imports | alias TypeScript `@ekanbonou/domain`, `@ekanbonou/shared` ; pas de `../../../` au-delà de deux niveaux |
| Module system | **Build dual imposé.** ESM sur `apps/web` et `packages/ui` ; `apps/api` en CommonJS (décorateurs NestJS, `reflect-metadata`). **`packages/domain`, `packages/shared` et `packages/authz` publient un build dual** avec un champ `exports` portant les conditions `import` et `require` (`types` déclaré en premier), produit par `tsup` ou double invocation `tsc`. Test CI : un `.cjs` fait `require('@ekanbonou/domain')` et un `.mjs` en fait l'`import` ; les deux doivent réussir. Voir ADR-001 |
| Langue | français pour la documentation, les commentaires et les messages utilisateurs ; **anglais pour tous les identifiants de code et de base de données** |
| Lint | ESLint flat config, `@typescript-eslint` recommended + 3 règles en `error` : `no-floating-promises`, `no-misused-promises`, `consistent-type-imports` |
| Format | Prettier : `singleQuote`, `trailingComma: 'all'`, `printWidth: 100`, `semi: true` |
| Versions de dépendances | **épinglées exactement** (`save-exact=true`). Ne pas reproduire les `"latest"` du corpus de référence : c'est une bombe à retardement de reproductibilité |

> **Pourquoi la combinaison de la version 1.0 était non fonctionnelle.** Elle prescrivait « ESM sur `packages/*`, CommonJS sur `apps/api` » et signalait l'arbitrage comme hypothèse à valider — **sans signaler l'incompatibilité elle-même, ni prescrire de build dual**. Or un `apps/api` en CommonJS ne peut pas `require()` un `packages/domain` publié en ESM pur (`"type": "module"`) : la combinaison cassait précisément la raison d'être du monorepo, le domaine juridique consommé par les deux applications. Alternative admise si l'équipe préfère un format unique : **`apps/api` passe en ESM**. Ce qui n'est **pas** admis, c'est de laisser coexister ESM pur et CJS sans build dual. Point **A8** de l'annexe A, tranché et figé dans ADR-001.

---

## 7. Environnements, branches, migrations, données de démonstration

### 7.1 Les trois environnements

| | Local | Staging | Production |
|---|---|---|---|
| Postgres | Supabase CLI (Docker), PG 17 | Projet Supabase dédié `ekanbonou-staging` | Projet Supabase dédié `ekanbonou-prod` |
| Plan | — | Free ou Pro compute Micro | Pro + compute Large + PITR 7 j (voir ADR-012) |
| Données | seed référentiel + seed démo | seed référentiel + seed démo **anonymisé** | données réelles uniquement |
| API | `npm run dev -w apps/api` (watch) | image Docker taguée `sha` | image Docker taguée `sha`, 2 réplicas |
| Front | `npm run dev -w apps/web` | Vercel preview | Vercel production |
| Secrets | `.env` local, jamais committé | GitHub Environments | gestionnaire de secrets + OIDC |
| Auth SMS | provider `mock`, OTP fixe en dev | Twilio compte test | Twilio Verify production |
| KMS | clé locale en fichier, marquée `dev` | KMS clé staging | KMS clé production |
| Accès | développeur | équipe projet | 2 personnes, MFA obligatoire |

**Interdiction technique** : le script de restauration échoue si la base cible n'est pas la production et si `anon.anonymize_database()` n'a pas été exécutée. Aucune restauration de dump de production en clair, jamais, y compris « pour déboguer cinq minutes ».

**HYPOTHÈSE À VALIDER** — Région d'hébergement : `eu-west-3` (Paris), la plus proche de Cotonou parmi les régions Supabase (RTT 90-130 ms ; aucune région africaine n'existe). Ce choix impose un **formulaire de transfert de données hors Bénin auprès de l'APDP**, avec base légale documentée (exécution du contrat + obligation légale OHADA). À faire valider par le conseil juridique béninois avant toute mise en production.

### 7.2 Stratégie de branches

`main` (production, protégée, merge par PR approuvée uniquement) ← `develop` (staging, déploiement automatique) ← `feat/*`, `fix/*`, `chore/*`.

- Toute PR déclenche `ci.yml` : `typecheck → lint → test → pgTAP RLS → build`. Rouge = merge bloqué. La CI est active **dès le premier commit** — c'est précisément le trou identifié sur le projet de référence du développeur.
- `develop` → migration staging automatique.
- `main` → migration production **manuelle avec approbation**, hors heures ouvrées, jamais dans une fenêtre de 72 h autour d'une assemblée générale.
- Gel des déploiements 72 h avant et 24 h après chaque AG.

### 7.3 Migrations

Voir ADR-010. Points fermes :

1. **Runner committé** avec table **`ops._migrations` (filename, checksum_sha256, applied_at, applied_by, duration_ms)** — **hors du schéma `public`**, révoquée à `anon`/`authenticated`, sous RLS forcée. La version 1.0 la plaçait dans `public`, ce qui contredisait frontalement R2 (« `public` ne contient aucune table ») et **publiait l'historique de migration via PostgREST**, `public` étant le seul schéma exposé à la Data API. Un fichier déjà appliqué dont le checksum a changé fait **échouer** le runner (`MIGRATION_CHECKSUM_MISMATCH`) ; corollaire non négociable : **une migration appliquée n'est jamais modifiée**. Le corpus de référence n'avait aucun runner, 14 numéros en doublon et 6 trous : ce défaut n'est pas reproduit.
2. **Nommage horodaté `AAAAMMJJHHMMSS_snake_case_description.sql`**, préfixe sur 14 chiffres, strictement croissant. C'est la convention **réellement pratiquée** par les deux migrations du dépôt (`20260722000001_schema_initial.sql`, `20260722000002_rls_policies.sql`) ; la numérotation `NNNN_` sur 4 chiffres de la version 1.0 était **déjà violée par 100 % des livrables**, et le test CI qu'elle annonçait aurait échoué dès le premier commit. Deux tests CI : **unicité du préfixe** et **monotonie stricte de l'ordre d'application** (ordre lexicographique = ordre chronologique = ordre consigné dans `ops._migrations.applied_at`). La règle « absence de trous » est **supprimée** : intenable en flux de branches, une migration abandonnée dans une PR fermée créerait un trou définitif bloquant la CI pour toujours. Voir ADR-010 §2.
3. **En-tête français obligatoire** exposant le problème, la solution, la mention « idempotente » et la référence de carte.
4. **Idempotence systématique** : `CREATE TABLE IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`, `CREATE OR REPLACE FUNCTION`, `DROP TRIGGER IF EXISTS ... ; CREATE TRIGGER ...`, `INSERT ... ON CONFLICT DO NOTHING`.
5. **`SET lock_timeout = '3s'` en tête de chaque migration.** Un `ALTER TABLE` qui attend derrière une transaction longue fait s'empiler toutes les requêtes suivantes : c'est statistiquement la première cause d'indisponibilité totale d'un système de cette taille, et une seule occurrence consomme la moitié du budget d'erreur mensuel.
6. **Expand / contract** : jamais de changement cassant en un seul déploiement. Ajouter la colonne → double écriture → migrer les données → basculer la lecture → supprimer l'ancienne colonne, sur quatre déploiements distincts.
7. `CREATE INDEX CONCURRENTLY` **jamais** dans un bloc transactionnel (Postgres l'interdit) : fichier de migration dédié, marqué `-- @no-transaction` et exécuté hors transaction par le runner.

### 7.4 Données de démonstration

Deux seeds strictement séparés :

- `00-reference.sql` : référentiels du **schéma `ref`** (`ref.countries`, `ref.document_types`, `ref.withholding_rates`, …) et profils fiscaux de `core.tax_profiles`. Appliqué dans **tous** les environnements, y compris la production. Idempotent, `ON CONFLICT DO NOTHING`. **Ne contient ni quorum, ni majorité, ni délai de convocation** : ces règles sont d'ordre public et vivent dans `packages/domain/meetings`, pas dans un référentiel (ADR-011 §0).
- `10-demo.sql` : 120 actionnaires fictifs, 3 émissions, ~800 mouvements, 1 distribution de dividendes clôturée, 1 AG passée avec PV, 1 AG à venir. Générateur déterministe avec graine fixe (mêmes données à chaque exécution → captures de tests stables). **Un garde-fou refuse son exécution si `app.environment = 'production'`.**

Pour les tests de charge, un générateur distinct produit 10 000 actionnaires et 5 à 20 M de lignes de ledger via `generate_series` + `COPY` (5 M de lignes en 60-90 s). **Règle non négociable : jamais de test de charge sur une base vide, et jamais sur un compute plus petit que la production.**

---

## 8. Stratégie PWA

### 8.1 Le service worker est le principal risque de sécurité spécifique à la PWA

Un registre d'actionnaires consulté depuis un terminal partagé (cybercafé, téléphone familial, poste du siège) ne doit laisser **aucune** trace nominative après déconnexion. La stratégie de cache est donc restrictive par défaut.

| Ressource | Stratégie | Justification |
|---|---|---|
| Shell applicatif : HTML de coquille, JS, CSS, polices, icônes | `StaleWhileRevalidate`, précache versionné | statique, non nominatif |
| `/api/*` (NestJS) | **`NetworkOnly`** | données nominatives, jamais persistées |
| `*.supabase.co/rest/*`, `*/auth/*`, `*/storage/*` | **`NetworkOnly`** | idem |
| Documents PDF téléchargés | **`NetworkOnly`**, `Content-Disposition: attachment` | le document quitte la PWA, il n'y entre pas |
| Référentiels non nominatifs (`v_ref_*`) | `CacheFirst`, TTL 24 h | aucune donnée personnelle |
| Page d'assemblée : intitulés des résolutions | `CacheFirst`, TTL court, purgé à la clôture | permet d'afficher le bulletin hors ligne sans révéler d'identité |

**Ne doit jamais être mis en cache, sous aucune condition** : nom, prénom, adresse, téléphone, position en titres, mouvements, montants de dividendes, RIB, pièce d'identité, sens d'un vote, liste d'actionnaires, PV non publié.

Toutes les réponses d'API nominatives portent `Cache-Control: no-store`, ce qui est doublé par la stratégie SW (deux barrières, principe P6).

### 8.2 Cycle de vie et purge

- Service worker **versionné**, avec `skipWaiting` piloté par l'application (bandeau « nouvelle version disponible ») et non automatique — un rechargement forcé pendant un vote est inacceptable.
- **Kill switch** : un endpoint `/api/sw-version` consulté au démarrage ; si la version déployée est marquée révoquée, le SW s'auto-désinscrit (`registration.unregister()`) et purge tous les caches. Indispensable en cas de compromission d'une version.
- **Purge complète à la déconnexion et à l'expiration de session** : `caches.keys()` puis `caches.delete()`, `indexedDB.deleteDatabase()` pour toutes les bases applicatives. Déclenchée aussi par l'événement `visibilitychange` après 15 min d'inactivité pour les profils privilégiés.

> **Exception normative, unique : la file de bulletins de vote n'est jamais purgée automatiquement.**
> La version 1.0 imposait ici « l'effacement de la file de bulletins » à la déconnexion **et** à l'expiration par inactivité, tout en exigeant au §8.3 que le bulletin survive à la coupure réseau et soit rejoué par Background Sync. Les deux règles se contredisaient sur le seul cas qui n'admet aucune perte. S'y ajoutait que la clé de chiffrement était « dérivée de la session » et détruite au logout : même si la file avait survécu, son contenu serait devenu **indéchiffrable**. Un actionnaire dont le bulletin attend pendant 15 minutes de réseau dégradé perdait son vote **silencieusement**, ce qui contredit le critère « zéro vote perdu » du §11.6 et d'ADR-011 §11.
>
> Règles retenues (ADR-013 §3) : (1) conservation de la file jusqu'à **accusé de réception serveur** ou **clôture du scrutin**, quelle que soit la déconnexion ; (2) clé de chiffrement **indépendante de la session** — `CryptoKey` AES-GCM **non extractible** persistée, dérivée d'un secret de scrutin ; (3) **l'expiration par inactivité est bloquée tant qu'un bulletin est en file**, avec un état d'interface explicite « Un bulletin est en attente d'envoi. Ne fermez pas cette application. », jamais une déconnexion silencieuse ; (4) effacement de la file **et** destruction de la clé à l'accusé de réception ou à la clôture.

- Bandeau explicite à l'installation : « N'installez pas cette application sur un appareil partagé. »

### 8.3 Mode hors ligne

Le hors ligne n'est **pas** un mode de consultation du registre. Il couvre exactement deux cas :

1. **Coquille disponible** : l'application s'ouvre sans réseau et affiche un état explicite « hors ligne », plutôt que l'erreur du navigateur. Aucune donnée n'est montrée.
2. **File de bulletins de vote.** Sur réseau mobile ouest-africain, une soumission de bulletin peut échouer en cours de route. Le bulletin est alors sérialisé dans IndexedDB **en une seule entrée portant les votes sur toutes les résolutions** — l'unité de mise en file est identique à l'unité de transaction — et rejoué à la reconnexion via Background Sync. L'utilisateur voit un état « bulletin en attente d'envoi » explicite, jamais un faux « voté ». La file est effacée **à l'accusé de réception serveur ou à la clôture du scrutin, et à rien d'autre** (§8.2).

**Clé d'idempotence — au niveau du bulletin, jamais de la résolution :**

```
idempotency_key = sha256(meeting_id ‖ voter_id ‖ canonical_json(bulletin_complet))
```

Variante admise : identifiant de bulletin généré côté client (UUID v4) transmis en en-tête `Idempotency-Key` et repris tel quel.

> **Pourquoi la clé de la version 1.0 était incalculable.** Elle était définie `sha256(assemblee_id ‖ resolution_id ‖ actionnaire_id)`, c'est-à-dire **par résolution**, alors que la décision structurante est « un bulletin = une transaction » portant les votes sur les 12 résolutions (§3.2, ADR-011 §2). Une soumission n'a donc pas de `resolution_id` unique : la clé était soit incalculable, soit calculée sur une résolution arbitraire. Le protocole *insert-then-run* d'ADR-008 §4 en devenait inapplicable — « quelle clé insérer avant l'effet ? » n'avait pas de réponse — et un rejeu partiel sur réseau instable pouvait produire **plusieurs enregistrements partiels du même bulletin**. Le mécanisme présenté comme la garantie « zéro vote perdu, zéro double vote » reposait sur une clé incohérente avec l'unité de transaction retenue.

Cette clé unique est propagée **à l'identique** dans trois endroits — file IndexedDB (ADR-013 §5), `ops.idempotency_keys` (ADR-008 §4), contrainte d'unicité de la soumission en base — et un test CI vérifie leur concordance.

**Anti-double-vote en base : index unique *partiel*, compatible avec le versionnement.**

```sql
create unique index ballots_one_effective
  on assembly.ballots (resolution_id, voter_token)
  where replaced_by_id is null;
```

> L'index unique **global** `(assemblee_id, resolution_id, votant_id)` de la version 1.0 était incompatible avec le versionnement du bulletin décrit dans le même corpus : l'insertion d'un bulletin de remplacement échouait en `23505`, rendant inapplicables la règle de préséance vote par correspondance / vote en séance et toute correction avant clôture. L'unicité partielle garantit **une seule version effective à tout instant** sans interdire la chaîne de remplacement. La substitution est atomique, sous `SERIALIZABLE`, exclusivement dans `assembly.record_ballot()` : `SELECT ... FOR UPDATE` sur la version courante, `UPDATE ... SET replaced_by_id`, `INSERT` de la nouvelle version. Voir ADR-011 §3.

Le contenu du bulletin en file est chiffré par une clé **indépendante de la session** (WebCrypto `AES-GCM`, `CryptoKey` non extractible persistée), **jamais détruite au logout** (§8.2).

**Test de chaos obligatoire** : rejouer N fois le même bulletin partiellement transmis, réseau coupé au milieu de la requête, session expirée entre-temps — attendu : **une seule soumission effective, zéro perte**.

### 8.4 Installabilité

`manifest.webmanifest` : `display: standalone`, `start_url: /`, `scope: /`, `theme_color`, icônes 192/512 maskable, `orientation: any`, `lang: fr`, `dir: ltr`. Cible Lighthouse PWA ≥ 90, LCP < 2,5 s, bundle JS initial < 200 Ko compressé — le budget de 3 s est dominé par le réseau (90-130 ms de RTT incompressible) et par le premier chargement mobile (800-2 000 ms), pas par Postgres.

### 8.5 Canaux de notification et de convocation — le SMS et l'e-mail ne sont pas des canaux de preuve

**Web Push : hors périmètre du Sprint 1**, pour trois limites réelles — couverture iOS conditionnée à l'installation effective de la PWA, désinscription silencieuse fréquente, impossibilité de prouver la réception.

> **Correction du raisonnement de la version 1.0.** Elle écartait le Web Push au motif qu'« une convocation d'assemblée est un acte dont la preuve d'envoi est opposable », après avoir posé que « les canaux contractuels sont le SMS et l'e-mail ». Elle n'établissait **jamais** que le SMS ou l'e-mail soient des modes de convocation réguliers en droit OHADA — ils ne le sont pas par défaut. La convocation par voie électronique suppose l'**accord écrit préalable et révocable** de l'actionnaire (art. 518 AUSCGIE) ; à défaut, le mode légal est la **lettre au porteur contre récépissé** ou la **lettre recommandée avec accusé de réception**, complétée le cas échéant d'une **insertion dans un journal habilité à recevoir les annonces légales**. Le raisonnement écartait donc le Web Push par une exigence de preuve que les canaux retenus ne satisfaisaient pas davantage. **Une convocation irrégulière est une cause de nullité de l'assemblée.**

**Classification normative des canaux** — adossée à `assembly.convocations.channel`, reprise à l'identique en §2, §4 (module `notifications`) et dans ADR-013 §7 :

| Canal | Statut juridique | Preuve conservée |
|---|---|---|
| `REGISTERED_MAIL` (LRAR) | **canal de preuve** | référence LRAR + accusé de réception numérisé, déposé au coffre |
| `ACKNOWLEDGED_RECEIPT` (lettre au porteur contre récépissé) | **canal de preuve** | récépissé signé, numérisé, déposé au coffre |
| `HAND_DELIVERY` | **canal de preuve** | décharge signée |
| `LEGAL_GAZETTE` (journal d'annonces légales) | **canal de preuve**, complémentaire | attestation de parution / *tearsheet*, déposée au coffre |
| `EMAIL` | canal de preuve **uniquement sur consentement écrit préalable prouvé** (art. 518) | DSN SMTP **plus** la pièce de consentement signée |
| **`SMS`** | **jamais un canal de preuve** — canal d'**information complémentaire** | sans objet |
| **`WEB_PUSH`** | **jamais un canal de preuve** — canal d'information complémentaire | sans objet |

**Consentement par finalité.** Le module `notifications` porte un modèle de consentement `LEGAL_CONVOCATION`, **distinct** des préférences de confort : il exige une **pièce signée référencée** (`core.contact_points.econvocation_consent_at`, `consent_revoked_at`, document de consentement archivé au coffre). En l'**absence** de consentement ou **en cas de révocation**, le canal bascule **automatiquement en postal**. La contrainte est **en base** — `assembly.check_convocation_notice()` refuse l'émission d'une convocation électronique sans consentement valide — et non dans une consigne d'exploitation.

**Le délai se compte à la réception, jamais à l'envoi** (art. 518 : l'avis doit *parvenir* 15 jours au moins avant sur première convocation, 6 jours sur convocations suivantes). Le canal postal impose donc un pilotage du délai d'acheminement et une **date de réception saisie, pas déduite** — d'où la marge budgétée à l'ordonnancement de la campagne (§2.1). Un contrôle bloquant à J-*n* vérifie l'insertion au journal d'annonces légales : une insertion tardive rend la convocation irrégulière, et ce n'est pas une alerte a posteriori.

**Le repli d'un canal électronique est le canal postal, jamais un autre canal électronique.**

Si le Web Push est ajouté ultérieurement (VAPID, `web-push`), trois règles s'appliqueront : (a) il est **toujours** un canal additionnel, jamais un canal de preuve ; (b) le corps de la notification ne contient **aucune** donnée nominative ni montant — seulement « Une nouvelle information est disponible dans votre espace » ; (c) l'abonnement est révoqué au logout et à la révocation de session.

---

## 9. Génération documentaire

### 9.1 Moteur de rendu

**PDFKit** (bibliothèque de gabarits) pour tous les documents standardisés ; **Chromium headless via Playwright** réservé aux rares documents à mise en page riche. Voir ADR-007.

Justification chiffrée : PDFKit coûte 20-80 ms et ~10 Mo de RAM par document ; Chromium coûte 300-800 ms et 50-150 Mo. Pour une campagne de 10 000 attestations : 2-3 minutes avec 4 workers PDFKit, contre 21 minutes avec Puppeteer. Surtout, la mémoire de Chromium sature la boucle d'événements du processus qui la porte — d'où la séparation stricte du worker et de l'API (§3.1).

### 9.2 Catalogue de documents

| Document | Moteur | Déclencheur | Scellé | Conservation |
|---|---|---|---|---|
| Attestation d'actionnaire | PDFKit | à la demande | oui | régénérable, non conservée |
| Certificat de détention d'actions | PDFKit | à la demande, sous step-up | oui | régénérable, non conservée |
| Registre des actionnaires (extrait officiel) | PDFKit | maker/checker | oui | déposé au coffre |
| Bordereau de dividende | PDFKit | à l'approbation de la distribution | oui | déposé au coffre |
| Convocation à l'assemblée | PDFKit | à la convocation | oui | déposé au coffre, avec la preuve du canal (§8.5) |
| **Feuille de présence** | PDFKit | **ouverte à l'ouverture de séance**, alimentée en continu par les émargements et les procurations validées, **gelée et certifiée à la constatation du quorum** | scellement technique **+ signature nominative de chaque membre du bureau** | déposé au coffre |
| **Procès-verbal d'assemblée** | PDFKit (corps rédigé + gabarit `mentions_pv`) | rédaction par le secrétariat, **signature de chaque membre du bureau** | scellement technique **+ signatures nominatives du bureau** | déposé au coffre |
| **Documents préalables à l'AGO** (états financiers de synthèse, rapport de gestion, rapport du CAC, projets de résolution, liste des actionnaires) | dépôt PDF + PDFKit pour les états produits | dépôt par le secrétariat sous maker/checker ; **ouverture automatique au corps électoral au délai légal** | oui | déposé au coffre ; **chaque consultation journalisée**, accusé de mise à disposition opposable |
| Récépissé de vote | PDFKit | immédiat, synchrone | oui | remis à l'actionnaire |
| Rapport annuel | Chromium | annuel | oui | déposé au coffre |
| États statistiques, exports | PDFKit / CSV | maker/checker | oui | marqué et tracé |

**Feuille de présence et procès-verbal — deux corrections de fond.**

> **(a) La feuille de présence établit le quorum : elle existe *avant* le vote, pas après.** La version 1.0 la déclenchait « à la clôture de séance ». Un document produit en fin de séance ne peut pas fonder le quorum qui a permis de délibérer. Elle est désormais **ouverte à l'ouverture de séance**, renseignée et émargée au fur et à mesure des arrivées, alimentée automatiquement par toute procuration validée, puis **gelée et certifiée exacte à la constatation du quorum**. Les procurations lui sont **annexées**.
>
> **(b) Le bureau existe dans le modèle, et il signe.** La version 1.0 ne connaissait le bureau que comme « ~20 comptes » abonnés au canal Realtime (R5). Or la feuille de présence doit être **certifiée exacte par les membres du bureau**, et le procès-verbal **signé par eux**. Entité ajoutée :
>
> ```sql
> assembly.meeting_officers (
>   meeting_id uuid not null references assembly.meetings(id),
>   role varchar(20) not null check (role in ('PRESIDENT','SCRUTATEUR','SECRETAIRE')),
>   party_id uuid not null references core.parties(id),
>   user_account_id uuid references authz.user_accounts(id),
>   appointed_at timestamptz not null,
>   primary key (meeting_id, role, party_id))
> ```
>
> `assembly.officer_signatures (document_id, meeting_id, officer_party_id, signed_at, signature, aal, session_id)` porte la **signature nominative de chaque membre du bureau**, exigée **en plus** du scellement technique, pour la feuille de présence **comme** pour le PV. La clôture du PV est refusée tant que les signatures requises manquent (`PV_SIGNATURES_BUREAU_MANQUANTES`).
>
> **(c) La signature Ed25519 « de la société » est un scellement d'intégrité, pas une signature juridique.** Elle prouve que les octets n'ont pas changé ; elle ne se substitue **à aucune** signature humaine — ni à celle du bureau sur la feuille de présence et le PV, ni à celle du représentant légal sur une inscription au registre (art. 746-1, ADR-003 §3). Confondre les deux était le défaut de fond du §9.4 de la version 1.0.

### 9.3 Gabarits et versionnement

Les gabarits vivent dans `apps/api/src/modules/documents/templates/`, versionnés en code (`attestation.v1.ts`, `attestation.v2.ts`). Un document produit **enregistre la version de gabarit utilisée** dans `docs.documents.template_version`. Un document légal n'est jamais régénéré avec un gabarit plus récent : régénérer une attestation de 2026 avec le gabarit 2028 produirait une pièce différente de celle remise à l'actionnaire.

**Trois jeux de mentions obligatoires distincts, et non un seul.**

> La version 1.0 énonçait une liste unique — « dénomination, forme, capital social, siège, RCCM, identité du signataire, date » — présentée comme « les mentions obligatoires AUSCGIE » et appliquée uniformément à **tous** les documents, procès-verbal et extrait de registre compris. Cette liste est celle des mentions que doivent porter **les actes et documents émanant de la société**. Elle n'a rien à voir avec les mentions obligatoires d'un **procès-verbal d'assemblée**, ni avec celles d'une **écriture au registre des titres nominatifs**. Le document confondait trois listes et n'énonçait **aucune** des deux qui commandent réellement les pièces opposables du produit — tout en laissant l'annexe A renvoyer les mentions du PV au conseil juridique, c'est-à-dire en affirmant simultanément qu'elles étaient couvertes et qu'elles restaient à définir.

| Composant de gabarit | Contenu | Documents concernés |
|---|---|---|
| `pied_de_page_societe` (**renommé** ; ex-« mentions obligatoires AUSCGIE ») | dénomination, forme, capital social, siège, RCCM, identité du signataire, date | **tous** les documents émanant de la société |
| `mentions_pv` | date et lieu de la réunion ; nature de l'assemblée et **rang de convocation** ; **mode de convocation** ; **ordre du jour** ; **composition du bureau** ; **nombre d'actions participant au vote et quorum atteint** ; documents et rapports soumis ; résumé des débats ; **texte de chaque résolution mise aux voix** ; **résultat des votes par résolution** ; incidents techniques éventuels | procès-verbal d'assemblée |
| `mentions_ecriture_registre` | identité et **domicile** de l'inscrit ; **qualité** (pleine propriété, usufruit, nue-propriété, indivision) ; **numéro d'ordre de l'inscription** ; nature de l'opération ; date de l'opération et **date d'effet** ; nombre de titres et **valeur nominale** ; **grèvements en cours** ; **identité et qualité du signataire de l'inscription** | extrait de registre, certificat de détention |

Les trois composants sont alimentés par la base (`core.companies`, `assembly.minutes` + `assembly.meeting_officers`, `registry.movements` + `core.parties` + `core.addresses`), **jamais recopiés d'un gabarit à l'autre**.

**Test de gabarit obligatoire, un par jeu de mentions** : le rendu est parsé et **chaque mention est recherchée nommément** ; l'absence d'une seule fait échouer le test, donc la CI. Un gabarit qui compile n'est pas un gabarit conforme. Voir ADR-007 §3.

> **HYPOTHÈSE À VALIDER** — Contenu exact de `mentions_pv` et de `mentions_ecriture_registre`, article par article. Destinataire : conseil juridique béninois, point **A3** de l'annexe A. Échéance : Sprint 1, bloquant pour les modules B et D. Impact si invalidée : contenu des deux listes et de leurs tests, sans effet sur la structure.

### 9.4 Scellement, signature, horodatage

Chaîne de production d'un document opposable :

1. Rendu déterministe : mêmes entrées → mêmes octets. Aucune date de génération dans le corps du PDF (elle vit dans les métadonnées et dans le manifeste), aucun identifiant aléatoire non maîtrisé, polices embarquées avec version figée.
2. `document_hash = sha256(octets du PDF)`.
3. **Scellement d'intégrité** : signature détachée **Ed25519** avec la clé de la société, détenue dans le KMS externe — l'exploitant Supabase n'y a pas accès. **Ce scellement n'est une signature juridique de personne** : il atteste que les octets n'ont pas été altérés, rien de plus. Les signatures humaines exigées par la loi lui sont **additionnelles** : membres du bureau pour la feuille de présence et le PV (§9.2), représentant légal ou délégué pour une inscription au registre (art. 746-1, ADR-003 §3).
4. **Signatures juridiques nominatives**, lorsque la pièce en exige : `assembly.officer_signatures` (bureau) ou `registry.movement_signatures` (inscription). Chaque signature porte son signataire nommé, sa qualité contrôlée en base, sa délégation éventuelle, son `aal` et son `session_id`. Un document dont les signatures requises manquent **n'est pas produit**.
5. Pour les documents à forte valeur probante (PV, feuille de présence, extrait de registre, export d'urne) : contre-signature **RFC 3161** auprès d'une autorité d'horodatage, jeton conservé.
6. Dépôt dans le bucket `documents` (**chiffré côté application** — d'où l'impossibilité de servir ces objets par URL signée, cf. R4), et pour les documents légaux dépôt additionnel au **coffre WORM S3 Object Lock mode Compliance, rétention 10 ans**.
7. Ligne `docs.documents` : `id`, `doc_type`, `template_version`, `document_sha256`, `signature`, `tsa_token`, `storage_path`, `worm_key`, `generated_by`, `generated_at`, `context jsonb`. Table append-only.
8. Manifeste annuel signé listant tous les documents déposés, remis au commissaire aux comptes, accompagné de la **clé publique Ed25519** et de sa procédure de vérification (ADR-009 §6).

Le récépissé de vote porte un QR code encodant `bulletin_hash` ; une page publique de vérification confirme la présence du bulletin dans l'urne scellée **sans révéler le sens du vote**.

### 9.5 Distribution

Jamais en pièce jointe pour les campagnes de masse : 10 000 × 150 Ko = 1,5 Go de SMTP, délivrabilité détruite.

**La règle de distribution est celle du tableau normatif de R4 (§5.1). Cette section n'en redéfinit aucune durée.** La mention « URL signée de 7 à 30 jours pour les documents personnels » de la version 1.0 est **supprimée** : elle contredisait R4 d'un facteur 2 000 à 8 640 sur le même mécanisme, qualifiait à tort l'attestation d'actionnaire de livrable non nominatif, et aurait de toute façon servi du contenu **chiffré**, le bucket `documents` étant chiffré côté application.

En pratique :

- **document nominatif** → proxy NestJS en streaming, déchiffrement applicatif, revérification d'autorisation, écriture d'audit, `Cache-Control: no-store`. Aucune URL signée, aucune exception ;
- **campagne de masse** → notification renvoyant vers l'espace authentifié (deep link exigeant une session). Jamais de lien de document nominatif par SMS ;
- **objet non personnel** → URL signée, **300 s maximum**.

Suivi de campagne par la table `ops.batch_jobs (total, processed, failed, status)` sondée toutes les 3 s par l'interface.

---

## 10. Internationalisation, formats, précision monétaire

### 10.1 Langue

Français par défaut et unique langue livrée en Sprint 1. L'infrastructure i18n (`next-intl`, fichiers de messages, `Intl.*`) est en place dès l'origine — la reprendre après coup coûte beaucoup plus cher que de la poser — mais un seul dictionnaire `fr-BJ` est fourni. Aucune chaîne en dur dans les composants. Les messages d'erreur remontés au client sont **toujours** en français, résolus depuis le catalogue de codes (§4.2).

### 10.2 Monnaie : XOF, zéro décimale, entiers uniquement

Le franc CFA UEMOA (ISO 4217 : **XOF, exposant 0**) n'a pas de subdivision. La plus petite unité est le franc.

**Règle absolue : aucune valeur monétaire n'est jamais représentée par un `float`, un `double`, ni un `number` JavaScript, à aucun étage — base, API, front, PDF, export.**

| Étage | Représentation |
|---|---|
| Postgres | `bigint`, colonnes suffixées `_xof` (ex. `gross_amount_xof`, `withholding_xof`, `net_amount_xof`). Contrainte `CHECK (montant_xof >= 0)` là où le signe est déterminé |
| Domaine TypeScript | `bigint` natif, encapsulé dans un type nominal `XofAmount` (branded type) — l'addition d'un `XofAmount` et d'un `number` ne compile pas |
| JSON API | **chaîne de caractères décimale** (`"1250000"`), jamais un nombre. Trois motifs, tous vérifiables : (a) `JSON.parse` reconstruit un `number` et **perd silencieusement** la précision au-delà de 2⁵³, sans erreur ni avertissement ; (b) `JSON.stringify` **ne sérialise pas** nativement un `bigint` — il lève `TypeError` ; (c) la cohérence de type de bout en bout supprime tout point de conversion implicite |
| Affichage | `Intl.NumberFormat('fr-BJ', { style: 'currency', currency: 'XOF', maximumFractionDigits: 0 })` → « 1 250 000 F CFA » |
| Export comptable | entier sans séparateur, sans décimale |

> **Argument de la version 1.0 corrigé.** Elle justifiait la chaîne décimale par le dépassement de `Number.MAX_SAFE_INTEGER`. Ce seuil vaut ≈ 9,007 × 10¹⁵, alors que le capital social visé se compte en 10⁸ à 10¹⁰ FCFA : **six ordres de grandeur en dessous**. Sur 10 000 actionnaires et quelques milliards de FCFA par exercice, aucun agrégat pluriannuel réaliste n'approche cette zone, et l'affirmation contraire n'était étayée par aucun chiffre. La décision reste la bonne — son argument était numériquement faux et aurait été démonté en revue. Cf. ADR-004 §Contexte.

**Les taux ne sont pas des montants.** Un dividende par action, un taux de retenue à la source, un pourcentage de détention sont des ratios : `numeric(20,10)` en base (`numeric(6,4)` pour un taux de retenue, exprimé **en fraction de 1**), `string` décimale en API, jamais `bigint`. La conversion ratio → montant est le seul point où l'arrondi intervient.

### 10.3 Affectation du résultat, arrondi et répartition

**Le montant à répartir est une *sortie* de la cascade d'affectation du résultat, jamais une donnée d'entrée.**

> **Défaut structurel de la version 1.0.** Le moteur partait d'un `total_declare` posé en entrée et ne contrôlait que `Σ montant_i = total_declare`. Ni ce document ni ADR-004 ne mentionnaient le bénéfice distribuable, la dotation à la réserve légale, les pertes antérieures, le report à nouveau ni la cascade d'affectation ; le domaine ne prévoyait que « barème, IRVM, allocation ». **Aucun invariant n'empêchait donc d'approuver une distribution supérieure au bénéfice distribuable** — c'est-à-dire une distribution de **dividendes fictifs** (art. 144 AUSCGIE), pénalement sanctionnée (art. 889) et engageant la responsabilité des dirigeants. Le délai maximum de mise en paiement était par ailleurs absent de tout le corpus, alors qu'il est une échéance légale directement applicable au module C.

**1. Cascade d'affectation** — sous-module `packages/domain/src/dividends/allocation/`, adossé à la table `dividend.profit_allocations` :

```
bénéfice distribuable = résultat de l'exercice
                      − pertes antérieures
                      + report à nouveau bénéficiaire
                      − dotation à la réserve légale
                      − dotations aux réserves statutaires
                      − dividendes partiels régulièrement distribués      (art. 143)
```

**Dotation à la réserve légale (art. 546 2°)** : au moins **un dixième du bénéfice diminué des pertes antérieures** — jamais du résultat brut, une dotation calculée sur le résultat brut vicie la délibération. Le prélèvement **cesse** lorsque la réserve atteint **un cinquième du capital social**.

```
base    = max(résultat de l'exercice − pertes antérieures, 0)
requise = min( ceil(base / 10), max(capital_social / 5 − réserve_légale_antérieure, 0) )
```

**2. Trois invariants bloquants**, portés par `dividend.check_profit_allocation()` et **au même niveau d'exigence que `Σ lignes = total`** — l'approbation est **refusée**, pas signalée :

| Invariant | Code d'erreur |
|---|---|
| `legal_reserve_charge_xof >= requise` | `RESERVE_LEGALE_INSUFFISANTE` |
| `dividend.distributions.total_gross_xof <= dividend.profit_allocations.distributable_profit_xof` | `DIVIDENDE_FICTIF` |
| capitaux propres après distribution ≥ capital social + réserves non distribuables (art. 143) | `DISTRIBUTION_INTERDITE_CAPITAUX_PROPRES` |

**3. Délai de mise en paiement (art. 146)** : `dividend.check_payment_deadline()` refuse `payment_date > date_de_clôture_de_l_exercice + 9 mois`, **sauf prorogation judiciaire explicitement enregistrée** (juridiction, référence de la décision, nouvelle échéance, pièce justificative). La réservation de la prorogation est une **colonne**, pas un commentaire : sans elle, la contrainte serait contournée par la première société ayant obtenu un délai.

**4. Reproductibilité du contrôle du commissaire aux comptes.** Les agrégats ayant servi au calcul sont **conservés en base**, jamais recalculés : `net_result_xof`, `prior_losses_xof`, `retained_earnings_before_xof`, `legal_reserve_before_xof`, `legal_reserve_charge_xof`, `statutory_reserves_xof`, `distributable_profit_xof`, `share_capital_xof`, `non_distributable_reserves_xof`. `dividend.distributions.computation_hash` scelle l'ensemble des paramètres de calcul, ce qui rend le recalcul vérifiable dix ans plus tard au franc près.

**5. Répartition et résidu.** Deux modes, portés par `dividend.distributions.mode` : **`DPA`** (dividende par action fixé par l'AG — exact par construction, aucun résidu par bénéficiaire, reliquat porté en report à nouveau) et **`ENVELOPE`** (enveloppe globale au prorata — seul mode où un résidu existe). Un dividende de 100 000 000 FCFA réparti sur 3 500 000 actions donne 28,571… FCFA par action : un arrondi naïf par actionnaire fait diverger la somme. Algorithme imposé (`packages/domain/src/money/allocate.ts`) :

1. `montant_brut_i = floor(nb_actions_i × taux)` en arithmétique exacte (`bigint` sur numérateur/dénominateur, jamais de division flottante intermédiaire).
2. `residu = enveloppe − Σ montant_brut_i`.
3. Attribution du résidu par la **méthode du plus fort reste**, en ordre déterministe (reste décroissant, puis identifiant de bénéficiaire croissant) — déterminisme obligatoire pour la reproductibilité d'un contrôle.
4. Contrôle final dans la même transaction, en **égalité stricte** : `Σ montant_brut_i = enveloppe`, sinon `ROLLBACK` avec `DIVIDENDE_RESIDU_INCOHERENT`. **Aucune tolérance « à l'unité près ».** Après l'attribution du résidu au point 3, l'égalité est exacte **par construction** ; admettre un écart d'un franc revient à laisser passer précisément l'erreur que ce dispositif existe pour rendre impossible, et à produire un bordereau qui ne se rapproche pas.
5. La **retenue à la source** est calculée **par ligne**, stockée dans sa propre colonne `withholding_xof` selon le profil fiscal du bénéficiaire, et **jamais recalculée à l'affichage** — un taux qui change en 2028 ne doit pas modifier un bordereau de 2026.

**6. Barème de retenue à la source.** Le barème vit dans **`ref.withholding_rates`**, versionné dans le temps par un `daterange` avec contrainte d'exclusion (aucun recouvrement de périodes), rattaché au bénéficiaire par **`core.tax_profiles.withholding_rate_id`**. Taux exprimés en **fraction de 1** sur `numeric(6,4)` (`0.1500`), jamais en pourcentage entier.

> **HYPOTHÈSE À VALIDER** — Dénomination et barème. La version 1.0 nommait l'impôt **IRVM** à **deux** taux (10 % coté / 15 % sinon) et prévoyait une colonne `ref_statut_fiscal.taux_irvm` ; le schéma livré nomme l'impôt **IRCM**, retient **trois** taux (7 % sociétés cotées sur une place UEMOA, 10 % régimes conventionnels, 15 % droit commun) et les modélise dans `ref.withholding_rates`. Trois divergences simultanées — nom de l'impôt, nombre de taux, nom et structure de la table — sur le calcul le plus sensible du produit. Destinataire : conseil fiscal béninois, point **A4** de l'annexe A. Échéance : avant le premier calcul de dividende. Impact si invalidée : **contenu** de `ref.withholding_rates` (données de référence versionnées par date d'effet), aucun changement de modèle.

### 10.4 Temps et dates

| Sujet | Règle |
|---|---|
| Stockage | `timestamptz` **exclusivement**, jamais `timestamp` ; `now()` en base, `clock_timestamp()` pour les horodatages de bulletin |
| Fuseau de référence métier | **`Africa/Porto-Novo`** (UTC+1, **sans heure d'été** — aucune transition à gérer, ce qui élimine toute ambiguïté sur les délais de convocation) |
| Dates juridiques pures | `date` (date d'arrêté, date d'effet d'un mouvement, date de clôture d'exercice) — un jour civil, pas un instant |
| Affichage | `Intl.DateTimeFormat('fr-BJ', { timeZone: TIMEZONE_METIER })`, format `JJ/MM/AAAA` et `JJ/MM/AAAA HH:mm` |
| Échanges API | ISO 8601 avec offset (`2026-07-22T14:30:00+01:00`) |
| Délais légaux | calculés en **jours civils** dans le fuseau `Africa/Porto-Novo`, par des **fonctions pures du domaine**, avec les valeurs **codées en dur** — voir ci-dessous |
| Serveurs | horloge synchronisée NTP ; dérive surveillée et alertée au-delà de 500 ms |

> **Identifiant de fuseau — la forme employée par la version 1.0 était inexistante.** Le document écrivait `Africa/Porto_Novo` avec un **tiret bas** dans les deux règles normatives (stockage et calcul des délais légaux) et `Africa/Porto-Novo` avec un **trait d'union** dans la règle d'affichage et dans ADR-012 §1. L'identifiant IANA valide est **`Africa/Porto-Novo`** : la forme avec tiret bas lève une `RangeError: Invalid time zone specified` sous `Intl.DateTimeFormat` et une erreur `invalid value for parameter TimeZone` sous PostgreSQL (`AT TIME ZONE`, `SET timezone`). La forme fautive était précisément celle retenue pour le **calcul des délais légaux de convocation**, c'est-à-dire pour la seule règle où une erreur de fuseau a une conséquence juridique.
>
> Correctif : **une constante unique exportée**, `TIMEZONE_METIER = 'Africa/Porto-Novo'` dans `packages/shared/src/date.ts`, jamais de littéral recopié. Deux tests unitaires, bloquants : l'identifiant est accepté par `Intl.DateTimeFormat` **et** figure dans `Intl.supportedValuesOf('timeZone')` ; et il est accepté par Postgres (`select now() at time zone $1`).

**Quorums, majorités et délais de convocation : codés en dur, jamais paramétrés.**

> **Contradiction frontale corrigée.** La version 1.0 imposait ici que les délais de convocation soient « paramétrés en base (`ref_type_assemblee.delai_convocation_jours`), jamais codés en dur », et renvoyait leur valeur exacte à une confirmation « article par article ». Ces règles sont **d'ordre public** au sens de l'art. 2 de l'AUSCGIE : toute clause contraire est réputée non écrite. Les rendre modifiables par paramétrage, sans plancher légal contraint en base, permet à un exploitant de faire adopter une résolution sous un quorum ou une majorité inférieurs au minimum légal, **en ne laissant en base aucune anomalie détectable** — c'est-à-dire de fabriquer une résolution annulable en toute discrétion. La règle RG-B-03 de `docs/03-specifications-fonctionnelles.md` énonce exactement l'inverse. L'architecture et la spécification fonctionnelle se contredisaient sur un point d'ordre public ; l'architecture s'aligne.

**Codé en dur dans `packages/domain/meetings/`** — jamais en base, jamais en variable d'environnement :

| Règle | Portée |
|---|---|
| Quorum par type d'assemblée (AGO / AGE / spéciale) **et par rang de convocation** (1re, 2e, 3e) | art. 549, 553, 556 |
| Majorité requise par type de résolution | art. 550, 554 |
| Délai de convocation, **compté à la réception** : 15 jours sur 1re convocation, 6 jours sur convocations suivantes | art. 518 |
| Interdiction de modifier l'ordre du jour sur 2e et 3e convocation | art. 524 |
| Base du quorum : actions ayant le droit de vote, exclusion de l'auto-détention | art. 542, 552 |
| Tenue de l'AGO dans les six mois de la clôture, sauf prorogation judiciaire enregistrée | art. 548 |
| Dotation à la réserve légale et bénéfice distribuable | art. 143, 546 2° (§10.3) |
| Délai de mise en paiement du dividende (9 mois) | art. 146 (§10.3) |

Couvertes par **un test unitaire par type d'assemblée et par rang de convocation**, plus un test de non-régression par article visé. Une valeur ne peut changer que par un commit revu, jamais par un `UPDATE`.

**Paramétrable dans `core.statutory_parameters`** — uniquement ce pour quoi l'AUSCGIE écrit expressément « les statuts peuvent », **avec une contrainte `CHECK` de plancher/plafond légal en base** :

| Paramètre | Article | Contrainte en base |
|---|---|---|
| `uses_record_date_j3` | 541 | booléen ; si vrai, la date d'arrêté est le 3e jour ouvré précédent à 00 h 00 locale, **valeur non modifiable** |
| `allows_postal_vote` | 133-1 | booléen |
| `allows_remote_participation` | 133-2 | booléen ; implique le vote **oral** constaté par le bureau |
| `first_dividend_rate` | 145 | `CHECK (between 0 and 0.25)`, calculé sur le montant **libéré** |
| `vote_cap_per_shareholder` | 543 | `CHECK (> 0)` ; **inopposable en AGE** (art. 552) |
| `double_voting_seniority` | 544 | `CHECK (>= interval '2 years')` — le plancher légal est en base |

Versionnés dans le temps (`exclude using gist (company_id with =, validity with &&)`) ; le calcul lit ceux en vigueur à la date de l'assemblée. Voir ADR-011 §0.

> **Point ouvert bloquant** — Les **valeurs numériques exactes** des quorums et majorités, article par article, doivent être **arrêtées avant tout développement du module D**, et non « confirmées article par article » en parallèle du code. Point **A3** de l'annexe A. Une mention « à confirmer » ne peut pas coexister avec du code livré : soit les valeurs sont arrêtées et codées, soit le module D n'est pas développé.

### 10.5 Autres formats

- **Téléphone** : E.164 uniquement en stockage. Le Bénin est passé à 10 chiffres avec préfixe `01` le 30 novembre 2024 → `+229 01 XX XX XX XX`. Normalisation par un utilitaire unique dans `packages/shared` (`libphonenumber-js`, métadonnées postérieures à novembre 2024), rejet des numéros non mobiles, tests unitaires sur les cas pièges (`97XXXXXX` ancien format, `0197XXXXXXX`, `00229…`, espaces, tirets). Un script de migration one-shot traite tout import de registre existant, avec **rapport d'exception traité manuellement** — aucun rattrapage automatique en cas de doute, sous peine de rattacher un compte au numéro d'un tiers.
- **Nombre d'actions** : `bigint`, entier. Une action est indivisible.
- **Pourcentage de détention** : jamais stocké, toujours calculé — `quantité détenue / nombre d'actions en circulation` (et non « capital », qui est un montant : cf. ADR-003 §7), affiché avec 4 décimales.
- **Numéro d'actionnaire** : `ACT-000123`, séquence dédiée, stable, **attribut et non clé**. Les clés exposées en API sont des **UUID v4 opaques** (`gen_random_uuid()`), cf. prévention IDOR.

  > **L'exigence « UUID v7 » de la version 1.0 est abandonnée.** Trois documents l'imposaient alors que le seul générateur cité partout ailleurs — et employé sur les 60+ tables du schéma livré — est `gen_random_uuid()`, qui produit un **v4**. PostgreSQL 17, version imposée par les décisions actées, **ne fournit aucune fonction `uuidv7()` native** (elle n'apparaît qu'en PostgreSQL 18), et aucun document ne désignait l'extension ou la fonction applicative qui l'aurait remplacée : l'exigence était **non implémentable en l'état**. Corollaire assumé : on perd la localité d'insertion des index. La compensation est déjà en place là où elle compte — `audit.events` et `registry.movement_lines` sont ordonnés par une **identité `bigint` monotone**, et les balayages temporels passent par un index **BRIN** sur l'horodatage. Cf. ADR-005 §1 et ADR-009 §1.

  Le numéro d'actionnaire étant une **séquence prévisible imprimée sur toute attestation**, il ne peut jamais servir de facteur d'authentification (ADR-005 §6).
- **Encodage** : UTF-8 partout ; export CSV en UTF-8 avec BOM (Excel francophone) et **échappement anti-injection de formule** — préfixer d'une apostrophe toute valeur commençant par `=`, `+`, `-` ou `@`.

---

## 11. Observabilité et exploitation

### 11.1 Trois piliers, trois destinations

| Pilier | Source | Destination | Rétention |
|---|---|---|---|
| Métriques infrastructure | endpoint Prometheus Supabase | Grafana Cloud | 14 j (offre gratuite) |
| Métriques applicatives | NestJS `prom-client` | Grafana Cloud | 14 j |
| Logs | NestJS (JSON) + Log Drain Supabase | puits externe (Loki / Axiom / BetterStack) | 12 mois |
| Traces | OpenTelemetry, auto-instrumentation HTTP + `pg` | Grafana Tempo | 7 j |
| **Piste d'audit** | table `audit.events` (partitionnée `RANGE (occurred_at)` dès l'origine, `PRIMARY KEY (occurred_at, seq)`) + `audit.login_events` | **Postgres + coffre WORM** | vie de la société + 10 ans |

Distinction cardinale : **les logs ne sont pas l'audit.** Les logs sont un outil d'exploitation, jetables, échantillonnables. La piste d'audit est un **artefact juridique** : append-only, chaînée, ancrée, jamais échantillonnée, jamais purgée. La rétention Supabase (7 j en Pro, 28 j en Team) est structurellement insuffisante pour un litige d'actionnaire survenant six mois après une AG — d'où l'export externe **et** la table d'audit.

### 11.2 Les métriques qui comptent

Base : (1) saturation des connexions, alerte à 70 % ; (2) ratio de hit cache, alerte sous 95 % — sous 90 %, le jeu de travail ne tient plus en RAM, il faut monter en taille de compute ; (3) transaction la plus longue et compteur `idle_in_transaction`, alerte au-delà de 30 s — détecte les fuites **avant** la panne ; (4) taux de remplissage disque (alerte 80 %) et IOPS face à la base gp3 de 3 000, avec surveillance de l'épuisement du crédit de rafale ; (5) deadlocks et attentes de verrou ; (6) `pg_stat_statements`, top 20 par `total_exec_time`, revue hebdomadaire.

Application : RED (Rate, Errors, Duration) par endpoint, en **histogrammes p50/p95/p99**, jamais en moyennes. Métier : votes/s, taux de quorum, lignes de dividende payées/échouées, et surtout **profondeur de file et âge du plus ancien message pgmq** — l'âge en file est le meilleur indicateur unique de la santé des workers, alerte au-delà de 5 minutes.

### 11.3 Timeouts en couches, posés au niveau du rôle Postgres

```sql
-- Rôle de LOGIN : ces paramètres s'appliquent à l'ouverture de session.
ALTER ROLE app_backend SET statement_timeout = '5s';
ALTER ROLE app_backend SET idle_in_transaction_session_timeout = '10s';
```

> **Correction d'une justification fausse et d'un rôle inexistant.** La version 1.0 écrivait « posés sur le rôle, pas dans le code, pour qu'aucun chemin ne puisse les oublier », puis posait `ALTER ROLE app_vote SET statement_timeout = '2s'`. Deux défauts. **(1) `app_vote` n'existe nulle part** : ni au §5.3, qui ne connaît que `app_backend`, `authenticated`, `app_writer` et `service_role`, ni dans les ADR, ni dans les migrations livrées. **(2) Les paramètres `ALTER ROLE ... SET` ne sont appliqués qu'à l'ouverture de session, pour le rôle de connexion : ils ne prennent pas effet lors d'un `SET ROLE`.** Puisque `runAsUser()` bascule sur `authenticated` à chaque transaction, un timeout posé sur un rôle assumé n'aurait **jamais** été appliqué — le chemin de vote aurait tourné sans son timeout de 2 s, précisément là où il compte.

Règle retenue : les paramètres de rôle ne valent que pour le **rôle de login**, et le durcissement par chemin passe par le `SET LOCAL` de `runAsUser()`, posé **après** le `SET LOCAL ROLE` :

| Chemin | Mécanisme | Valeur |
|---|---|---|
| Tout chemin backend | `ALTER ROLE app_backend SET statement_timeout` (plafond de session) | 5 s |
| Transaction utilisateur nominale | `SET LOCAL statement_timeout` dans `runAsUser()` | 5 s |
| **Chemin de vote** | `SET LOCAL statement_timeout` dans `runAsUser()`, surcharge explicite | **2 s** |
| Worker et batch | `SET LOCAL statement_timeout` par type de job | 30 s à 900 s selon la file |

Si un pool de connexions dédié au scrutin devait être introduit, il faudrait créer `app_vote` comme **rôle de connexion à part entière**, avec son entrée au §5.3.1 et son propre pool — pas un simple `SET ROLE`. Ce n'est pas retenu en Sprint 1.

Complétés côté applicatif : timeout HTTP client 3 s, timeout de requête NestJS 10 s. Reprises **uniquement** sur opérations idempotentes, backoff exponentiel avec gigue totale, 3 tentatives maximum, budget total < 1 s pour rester dans l'objectif de 3 s.

Disjoncteur (`opossum`) à 50 % d'erreurs sur fenêtre glissante de 10 s, ouvert 30 s, semi-ouvert avec une sonde : **autour du PSP, du SMTP et de la passerelle SMS uniquement, jamais autour de la base primaire** — sans repli, un disjoncteur sur la base ne fait que transformer de la lenteur en panne.

### 11.4 Santé et mode dégradé

- `/health/live` : le processus répond. Une base en panne ne doit pas tuer le pod.
- `/health/ready` : `SELECT 1` avec timeout 500 ms + vérification du pooler.
- **Mode lecture seule** : drapeau lu par `app.is_maintenance_mode()`, vérifié par le `MaintenanceGuard` NestJS **et** par toutes les fonctions `SECURITY DEFINER`. Les écritures renvoient `503` + `Retry-After`. Pour un registre d'actionnaires, la disponibilité en lecture porte l'essentiel de la valeur : une panne totale devient une panne partielle.
- **Délestage par drapeau de fonctionnalité** pendant la fenêtre d'AG : désactivation des endpoints non essentiels (tableau de bord analytique, historique long, génération PDF à la demande, exports). Le chemin de vote dispose de son propre budget de connexions et de sa propre priorité.
- **Page de statut hébergée ailleurs** — autre fournisseur **et** autre domaine que l'application, alimentée par des sondes synthétiques automatiques. Sur la même infrastructure, elle tombe avec le système.

### 11.5 SLI, budget d'erreur, alerting

**SLI** : « proportion des requêtes HTTP du chemin critique (authentification, consultation de position, vote) répondant en moins de 3 s avec un statut < 500, **mesurée en périphérie**, sur fenêtre glissante de 30 jours ». Mesure en périphérie et non dans l'application : une application ne peut pas mesurer sa propre indisponibilité.

**Politique de budget d'erreur** : consommation > 50 % → gel des déploiements non critiques ; > 100 % → l'intégralité de l'effort d'ingénierie passe sur la fiabilité au sprint suivant. Réinitialisation mensuelle.

**Alerter sur les symptômes, pas sur les causes.** Burn rate multi-fenêtres : réveil si 2 % du budget mensuel est consommé en 1 h (burn 14,4×), ticket si 5 % en 6 h. Sonde synthétique toutes les 60 s depuis deux localisations sur le chemin critique, alerte après 3 échecs consécutifs.

**Alertes de sécurité**, routées vers le SIEM et non vers l'astreinte technique. Les seuils sont **chiffrés** : un seuil noté « N dossiers en M minutes » n'est pas une alerte, c'est une intention.

| Alerte | Seuil | Sévérité |
|---|---|---|
| Usage de `service_role` non adossé à une opération validée (§5.3, canal 3) | **toute occurrence**, sans exception de fenêtre de batch | critique |
| Échec de `audit.verify_chain()` ou de `registry.verify_hash_chain()` | toute occurrence | critique |
| Lecture de dossiers actionnaires **tiers** | **> 100 dossiers en 15 min**, ou **> 300 en 24 h** (le quota dur R4 bis coupe à 500/24 h) | haute |
| Téléchargement de pièces d'identité | **> 10 en 15 min** (quota dur : 30/24 h) | haute |
| Connexion d'un profil privilégié depuis une géolocalisation inattendue | toute occurrence | haute |
| Échec d'un test de restauration trimestriel | toute occurrence | critique |
| Ancre d'audit non déposée | **> 15 min** au-delà de la période d'ancrage de 5 min (ADR-009 §3c) | critique |
| Écart d'invariant de registre (`registry.assert_registry_invariant()`) | toute occurrence → **bascule en lecture seule** | critique |
| Révisions de bulletin par (résolution, votant) | au-delà du compteur borné d'ADR-011 §3 | haute |

> **Périmètre exact de l'alerte de lecture, énoncé plutôt que supposé.** Ce seuil **ne couvre que le chemin NestJS** — qui est précisément le chemin par lequel passe toute lecture de dossier **tiers** (R1/R2). Les lectures qu'un actionnaire fait de **son propre** dossier passent en direct par PostgREST, ne traversent aucun code applicatif, et ne peuvent donc produire aucune ligne dans `audit.events` : elles sont couvertes par `audit.login_events` et par `pgaudit`. Il n'y a pas d'angle mort sur le risque d'exfiltration, mais il faut cesser de prétendre que P3 couvre 100 % des lectures. Voir ADR-009 §2.

### 11.6 Tests de charge

Outil : **k6**. Scénario dimensionnant : `ramping-arrival-rate` 0 → 50 arrivées/s en 5 min, palier 50/s pendant 15 min, pointe à 150/s pendant 60 s (ruée de clôture du scrutin), décrue ; chaque VU joue connexion → chargement du bulletin → vote des 12 résolutions **en une soumission** → 5 sondages de résultats. Complété par : smoke sur chaque PR, soak 24 h mensuel, chaos (tuer un worker en plein batch et vérifier l'**absence de double paiement**), et **batch de dividendes + 10 000 PDF exécutés simultanément au pic** — le mauvais jour réaliste, c'est un batch qui tourne pendant l'AG.

Seuils go/no-go avant chaque AG, à J-14 : p95 < 1 s et p99 < 3 s à **1,5× le pic attendu** ; taux d'erreur < 0,1 % ; **zéro vote perdu**, vérifié par réconciliation post-run (`count(bulletins) == count(soumissions réussies)`) — la justesse sous charge prime sur la latence pour un scrutin ; CPU base < 70 % et saturation des connexions < 60 % au pic. Documenter le **mode** de défaillance, pas seulement le chiffre de rupture.

Et une **répétition générale avec de vrais utilisateurs** environ une semaine avant l'AG. Aucune charge synthétique ne reproduit 10 000 personnes sur réseau mobile dégradé avec des mots de passe oubliés : la tempête de réinitialisations est l'incident réel le plus fréquent du jour J, et c'est un problème de débit e-mail/SMS, pas de base de données.

### 11.7 Checklist d'exploitation avant chaque assemblée générale (J-14)

1. SMTP personnalisé configuré (le fournisseur intégré Supabase est plafonné à **2 e-mails/heure** au niveau projet).
2. Relèvement demandé au support Supabase des limites Auth (rafraîchissement de jeton : 1 800/h **par IP** — une salle d'AG derrière un NAT unique déclenche la limitation) et du plafond Realtime.
3. Compute pré-dimensionné à 2XL **plusieurs jours avant** (le redimensionnement impose un redémarrage ; le surcoût d'une journée est d'environ 13 $).
4. Gel des déploiements 72 h avant.
5. Test de charge à 1,5× le pic exécuté et vert.
6. Pré-authentification des actionnaires ouverte 24-48 h avant l'ouverture du scrutin, pour étaler la tempête de connexions.
7. Astreinte nommée, page de statut vérifiée, procédure de bascule en lecture seule répétée.
8. Snapshot de positions à la date d'arrêté figé et scellé, hash publié.

---

## 12. Registre des décisions d'architecture (ADR)

Chaque décision structurante fait l'objet d'un fichier dans `docs/adr/`. Format court et fixe : Contexte / Décision / Conséquences / Alternatives écartées. Un ADR n'est jamais modifié après acceptation : il est **remplacé** par un ADR ultérieur qui le déclare `Superseded`.

| ADR | Titre | Statut |
|---|---|---|
| [ADR-001](adr/ADR-001-monorepo-npm-workspaces-turborepo.md) | Monorepo npm workspaces + Turborepo | Accepté — **révisé r2** (six workspaces, build dual ESM/CJS imposé) |
| [ADR-002](adr/ADR-002-frontiere-supabase-nestjs.md) | Frontière Supabase ↔ NestJS | Accepté — **révisé r2** (périmètre par exclusion, `app_writer` nommé, maker/checker sur `service_role`) |
| [ADR-003](adr/ADR-003-ledger-titres-append-only.md) | Ledger de titres événementiel append-only | Accepté — **révisé r2** (positions dérivées, numéro d'ordre, signature, démembrement / indivision / grèvements) |
| [ADR-004](adr/ADR-004-precision-monetaire-xof-entiers.md) | Précision monétaire : entiers XOF, jamais de flottant | Accepté — **révisé r2** (cascade d'affectation, réserve légale, égalité stricte) |
| [ADR-005](adr/ADR-005-auth-telephone-mot-de-passe.md) | Authentification par téléphone + mot de passe | Accepté — **révisé r2** (OTP-seul fermé en configuration, KBA supprimé, AAL2 réécrit, JWT 3 600 s, throttler sans Redis) |
| [ADR-006](adr/ADR-006-rls-filet-de-securite.md) | RLS comme filet de sécurité, pas comme autorisation principale | Accepté — **révisé r2** (couverture par exclusion, policies d'écriture `app_writer`, autorisation lue en base) |
| [ADR-007](adr/ADR-007-moteur-pdf.md) | Moteur de rendu PDF : PDFKit par défaut | Accepté — **révisé r2** (trois jeux de mentions, URL signées longues supprimées) |
| [ADR-008](adr/ADR-008-file-de-jobs-pgmq.md) | File de jobs : pgmq dans Postgres | Accepté |
| [ADR-009](adr/ADR-009-audit-chaine-par-hash.md) | Journal d'audit chaîné par hash et ancré hors fournisseur | Accepté — **révisé r2** (deux régimes séparés, chaînage exécutable et par partition, PK compatible partitionnement, séparation de garde) |
| [ADR-010](adr/ADR-010-strategie-migrations.md) | Stratégie de migration SQL | Accepté — **révisé r2** (`ops._migrations`, convention horodatée, garde-fous par exclusion) |
| [ADR-011](adr/ADR-011-vote-electronique.md) | Vote électronique : corps électoral, intégrité, non-répudiation, recomptage | Accepté — **révisé r2** (corps électoral calculé, quorums codés en dur, unicité partielle, procurations, urne sans quasi-identifiant) |
| [ADR-012](adr/ADR-012-disponibilite-et-plan-supabase.md) | Engagement de disponibilité et plan Supabase | Accepté — **révisé r2** (99,54 % recalculé, assiette d'engagement corrigée, exclusions de sauvegarde) |
| [ADR-013](adr/ADR-013-pwa-service-worker-cache.md) | PWA : politique de cache du service worker | Accepté — **révisé r2** (file de bulletins exclue de la purge, clé au niveau bulletin, cookies/CORS spécifiés, canaux de convocation) |

---

## Annexe A — Points ouverts à arbitrer

| # | Sujet | Détenteur de la décision | Échéance |
|---|---|---|---|
| A1 | Engagement contractuel de disponibilité. **La disponibilité composée en série vaut 99,54 %, soit ≈ 201 min/mois** — et non 99,63 % / 160 min, chiffre de la version 1.0 qui ne correspondait qu'au produit de **cinq** des six facteurs listés et sous-estimait de plus de 40 minutes par mois le résultat invoqué. Le chiffre correct **renforce** la conclusion : 99,9 % n'est pas tenable hors Supabase Enterprise (ADR-012 §Contexte) | Direction + client | **avant signature** |
| A2 | Région d'hébergement `eu-west-3` et formalité de transfert APDP | Conseil juridique béninois | avant mise en production |
| A3 | **Valeurs numériques** des quorums, majorités et délais de convocation, article par article ; contenu de `mentions_pv` et de `mentions_ecriture_registre` (§9.3) ; rattachement des visas 744-1 / 746-1 / 746-2 (§1.1) ; périmètre communicable de la liste des actionnaires (R2 bis). **Ces valeurs sont arrêtées *avant* le développement, puis codées en dur — elles ne sont pas paramétrées** (§10.4) | Conseil juridique | **Sprint 1, bloquant pour les modules B et D** |
| A4 | Dénomination (IRVM ou **IRCM**) et barème de la retenue à la source : le schéma livré modélise **trois** taux (7 / 10 / 15 %) dans `ref.withholding_rates`, l'architecture n'en citait que deux | Conseil fiscal | avant le premier calcul de dividende |
| A5 | Règlement des dividendes intégré (PSP) ou hors système | Direction Financière | Sprint 2 |
| A6 | Signature électronique qualifiée des PV et sa valeur en droit béninois. Le scellement Ed25519 est un contrôle d'intégrité, **jamais** un substitut aux signatures du bureau (§9.4) | Conseil juridique | Sprint 3 |
| A7 | Vote secret par résolution : les statuts l'imposent-ils pour certaines élections ? **Tant que la construction sans persistance de la correspondance jeton ↔ votant n'est pas livrée, le mode secret est absent du code** (ADR-011 §6) | Secrétariat Général + conseil | avant la première AG |
| A8 | Module system de `apps/api` : ESM ou CJS. **Tranché et figé dans ADR-001** : build dual `import`/`require` sur `domain`, `shared`, `authz`, ou passage d'`apps/api` en ESM. La combinaison « ESM pur + CJS sans build dual » est non fonctionnelle | Équipe technique | **premier commit** |
| A9 | Confirmation que `C:\Users\upcall\Documents\upjunoo-backend` est bien le corpus de conventions de référence (le répertoire initialement désigné, `provenbank-site`, est un site statique sans rapport) | Développeur | immédiat |
| **A10** | **Les statuts de Ekanbonou SA prévoient-ils la date de référence de l'art. 541 ?** À défaut, le mode `MEETING_DAY` s'applique : corps électoral arrêté **à l'ouverture de la séance** et **gel des inscriptions au registre pendant toute la séance**. La version 1.0 en faisait un invariant inconditionnel (P5), ce qui privait du droit de vote un cessionnaire régulièrement inscrit avant l'assemblée et faisait voter un cédant qui n'est plus actionnaire — un vice de composition du corps électoral directement invocable en nullité, et qui ne figurait dans aucun point ouvert | Secrétariat Général + conseil juridique | **statuts à vérifier avant la première AG** |
| **A11** | **Domaine `ekanbonou.bj`** : disponibilité et possibilité d'y rattacher un hôte Vercel (`app.`) et un hôte conteneurisé (`api.`) sur le même site enregistrable. Sans domaine commun, le cookie `SameSite=Lax` n'est pas émis vers l'API et le repli « relais Next.js côté serveur » s'applique (§5.3.2, ADR-013 §2) | Direction + exploitation | avant la CI de déploiement |
| **A12** | **Porteurs nommés de la séparation de garde** : rôle propriétaire du projet Supabase, identifiants KMS de la clé d'ancrage, clés d'écriture du coffre WORM — trois personnes distinctes, cumul interdit, revue trimestrielle. Sans cette séparation, la propriété « la falsification exige deux fournisseurs plus le KMS » est fausse et doit être retirée (ADR-009 §6) | Direction + RSSI | avant la mise en production |
