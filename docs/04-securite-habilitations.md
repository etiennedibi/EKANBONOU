# 04 — Sécurité, habilitations et conformité

**Projet** : Ekanbonou SA — Logiciel de gestion des actionnaires
**Version** : 1.0 — 22 juillet 2026
**Périmètre** : Supabase (Postgres 17, Auth, Storage, Realtime, Edge Functions) + backend NestJS + frontend Next.js 15 PWA
**Cadre juridique** : AUSCGIE révisé du 30 janvier 2014 (OHADA) ; loi béninoise n° 2017-20 du 20 avril 2018 portant code du numérique, Livre V, modifiée par la loi n° 2020-35 du 6 janvier 2021 (APDP)
**Artefact lié** : `infra/supabase/migrations/20260722000002_rls_policies.sql`

> **Nommage** — Ce document et le fichier de policies sont écrits **contre le schéma réellement livré** par `20260722000001_schema_initial.sql` (83 tables, 9 schémas métier : `ref`, `authz`, `core`, `registry`, `dividend`, `assembly`, `docs`, `notify`, `audit`). Toute table, colonne ou permission citée ici existe en base ; le fichier SQL lève une exception au premier nom inconnu (`RLS_UNKNOWN_TABLE`) et son bloc de contrôle final (section 18) échoue si une table ou une partition de schéma métier reste sans RLS forcée ou sans policy de lecture — fail closed plutôt que faux positif.
>
> **Point de départ à retenir** : la migration de schéma active `ENABLE` **et** `FORCE ROW LEVEL SECURITY` sur les 83 tables **sans poser une seule policy**. Le comportement par défaut est donc le **refus total**, y compris pour le propriétaire. Le fichier de policies n'ouvre pas une base ouverte : il ouvre, ligne à ligne, une base fermée.

> **Vocabulaire** — Le schéma ne connaît pas de table « actionnaire ». La table de base est `core.parties` : elle porte **toute personne connue du registre** — actionnaire en pleine propriété, usufruitier, nu-propriétaire, indivisaire, mandataire d'indivision, créancier nanti, représentant légal, et la société elle-même pour l'auto-détention. La détention est portée par `registry.securities_accounts`, dont la colonne `right_nature` vaut `PP`, `NP`, `US` ou `IND`. Une même personne porte donc **plusieurs comptes-titres simultanément** : aucun cloisonnement ne peut reposer sur un identifiant unique d'actionnaire.

---

## 1. Modèle de menaces (STRIDE)

### 1.1 Actifs à protéger, par ordre de valeur décroissante

| # | Actif | Pourquoi il vaut cher | Impact d'une compromission |
|---|---|---|---|
| A1 | Registre des titres nominatifs (`registry.movements`, `registry.movement_lines`, `registry.lots`, `registry.numbered_holdings`) | Vérité légale de la propriété du capital (art. 744-1, 746-1 AUSCGIE) | Contestation de propriété, nullité d'AG, réserve du CAC |
| A2 | Liste nominative des actionnaires + coordonnées | Directement monétisable, cible de démarchage et de fraude | Fuite réputationnelle majeure, sanction APDP |
| A3 | Bulletins de vote et droits de vote scellés | Fondent la validité des résolutions | Annulation judiciaire d'une AG |
| A4 | RIB et pièces d'identité | Fraude au virement de dividendes, usurpation | Détournement de dividendes, sanction APDP |
| A5 | Journal d'audit | Seule preuve de la tenue conforme (art. 746-2) | Le CAC ne peut pas conclure ; réserve au rapport annuel |
| A6 | Procès-verbaux signés | Opposables aux tiers (art. 135) | Faux en écriture sociale |
| A7 | Clés (service_role, KEK KMS, clé de scrutin Ed25519) | Contournent tous les contrôles | Compromission totale |

### 1.2 Acteurs de menace

| Code | Acteur | Motivation | Capacité initiale |
|---|---|---|---|
| T1 | Attaquant externe non authentifié | Revente du registre, rançon | Internet, énumération des numéros +229 |
| T2 | Attaquant ayant recyclé un numéro de téléphone | Prise de contrôle d'un compte actionnaire | Réception des SMS du numéro |
| T3 | Actionnaire légitime malveillant | Voir les positions des autres, voter deux fois | Compte valide AAL1 |
| T4 | Agent du back-office (saisie) | Exfiltration du registre, dividende détourné | Compte AAL2, droits de saisie |
| T5 | **Administrateur système** | Effacement de traces, modification du registre | Accès plateforme Supabase, secrets d'exploitation |
| T6 | Prestataire / sous-traitant (SMS, hébergeur) | Interception, revente | Accès au canal, éventuellement au stockage |
| T7 | Fournisseur cloud compromis ou en litige | — | Accès disque, suppression de projet |

### 1.3 STRIDE

| Catégorie | Menace concrète | Acteur | Contre-mesure primaire | Contre-mesure secondaire |
|---|---|---|---|---|
| **S** Spoofing | Recyclage d'un numéro dormant par un opérateur béninois → OTP reçu par un tiers | T2 | Re-preuve OTP tous les 90 j + gel `self_service_frozen` après 180 j d'inactivité + re-KYC agent | `core.phone_history` + trigger `PHONE_NUMBER_RECYCLED` : réapparition d'un numéro déjà attribué à une autre partie = blocage automatique en base |
| **S** | SIM swap / interception SMS | T2, T6 | TOTP obligatoire pour les 5 profils non-actionnaires et au-delà de 1 % du capital | Step-up sur toute action patrimoniale, notification multicanal |
| **S** | Bruteforce numéro + mot de passe (les quotas Supabase sont **par projet**, pas par compte) | T1 | Password Verification Hook avec compteur par compte + hash(IP), verrouillage progressif | Turnstile, Cloudflare rate limiting, `@nestjs/throttler` Redis |
| **T** Tampering | Réécriture d'une écriture du registre | T4, T5 | Table append-only : aucune policy UPDATE/DELETE + trigger `REGISTRY_APPEND_ONLY` + `REVOKE UPDATE, DELETE, TRUNCATE` | Chaînage de hachage + ancrage externe signé |
| **T** | Modification d'un PV signé | T4, T5 | Trigger `MINUTES_IMMUTABLE` sur `signed_at IS NOT NULL` | Dépôt en coffre WORM avec horodatage RFC 3161 |
| **T** | Injection d'un bulletin après clôture | T3, T4 | `assembly.cast_ballot()` SERIALIZABLE + fenêtre `received_at` entre ouverture et clôture de la résolution + statut d'assemblée `closed` bloquant | Racine de Merkle publiée à la clôture |
| **R** Repudiation | Un actionnaire nie avoir voté | T3 | Step-up AAL2 au moment du vote + conservation de la preuve d'authentification (session, aal, méthode, horodatage, IP, device_id) | Récépissé PDF signé Ed25519 + QR du `ballot_hash` |
| **R** | Un dirigeant nie avoir validé une distribution | T4 | Maker/checker horodaté en base, `validated_by` non nullable au statut validé | Journal d'audit chaîné |
| **I** Information disclosure | Export de masse du registre par un compte légitime | T4 | Export = opération maker/checker, exécution asynchrone, URL signée 15 min à usage unique, archive chiffrée | Marquage canari par export, détection comportementale SIEM, `db-max-rows = 1000` |
| **I** | IDOR sur `/api/shareholders/:id` | T3 | RLS `party_id in (select unnest(app.current_party_ids()))` et, pour la détention, `account_id in (select unnest(app.current_account_scope()))` (pas seulement un guard NestJS) | Test CI obligatoire : requête de A rejouée avec le jeton de B ⇒ 403/404 |
| **I** | Fuite de `service_role` (variable `NEXT_PUBLIC_*`, log, Edge Function publique) | T1, T4 | `service_role` non utilisé comme identité applicative : rôle `app_backend` **soumis à la RLS** | gitleaks bloquant, règle ESLint `no-restricted-imports`, alerte SIEM sur usage hors fenêtre batch |
| **I** | Cache du service worker PWA sur terminal partagé | T1 | `NetworkOnly` pour `/api/*` et `*.supabase.co`, `Cache-Control: no-store` | Purge `caches` + `indexedDB` au logout, verrouillage à 15 min d'inactivité |
| **I** | Reconstitution du lien identité ↔ sens du vote (mode secret) | T4, T5 | `assembly.ballots` ne porte **aucune colonne d'identité** (seulement `voter_token`) ; la correspondance vit dans `assembly.ballot_identities`, table séparée **absente** dès que `resolutions.secret_ballot` est vrai (trigger `SECRET_BALLOT_IDENTITY_FORBIDDEN`) | Revue de code obligatoire sur le module vote, interdiction de logger les payloads de bulletin, troncature de `received_at` en mode secret (anti-corrélation temporelle) |
| **D** Denial of service | Verrouillage volontaire du compte d'un actionnaire via le hook de mot de passe (il s'exécute sur des requêtes non authentifiées) | T1 | Soft lock (CAPTCHA + OTP) et non hard lock ; comptage combiné compte + IP | Canal de déblocage assisté par agent |
| **D** | Suppression du projet Supabase | T5, T7 | Double validation de suppression, MFA sur l'organisation | Sauvegardes logiques chiffrées chez un **autre** fournisseur, WORM Object Lock |
| **E** Elevation of privilege | Auto-attribution d'un rôle | T4, T5 | Trigger `SELF_ROLE_GRANT_FORBIDDEN` sur `authz.user_roles` | Tout changement de rôle sous maker/checker et journalisé en sévérité critique |
| **E** | Fonction `SECURITY DEFINER` détournée par un schéma temporaire | T3 | `SET search_path = ''` + noms pleinement qualifiés sur toutes les fonctions | Revue obligatoire des `SECURITY DEFINER` (liste fermée en ADR) |

### 1.4 Menace interne T5 : l'administrateur système — traitement explicite

C'est la menace la moins couverte par les contrôles habituels et la plus probable en petite structure. Un administrateur dispose du dashboard Supabase, donc potentiellement du rôle `postgres` (superutilisateur) : **il contourne la RLS, il peut désactiver un trigger, recalculer une chaîne de hachage complète et se réattribuer un rôle.** Aucun contrôle interne à la base ne le contraint. Les seules contre-mesures réelles sont externes :

1. **Séparation d'identité** — le rôle `SYSTEM_ADMIN` ne reçoit, dans `authz.role_permissions`, **que** `authz.role.grant`, `authz.matrix.read`, `ops.maintenance` et `notify.security_alert.replay`. Aucune permission métier : ni `shareholder.record.read`, ni `pii.read`, ni `registry.register.read`, ni `dividend.distribution.read`, ni `meeting.read`, ni `audit.log.read`. Il n'est par ailleurs rattaché à aucune `core.parties`, donc `app.current_party_ids()` lui renvoie un tableau vide et **aucune** policy self-service ne s'ouvre. Son compte applicatif est distinct de son accès d'exploitation. Le fait qu'il puisse techniquement contourner ces droits par `postgres` devient alors un **acte détectable** et non un usage normal.
2. **Ancrage externe des journaux** — job `pg_cron` horaire : racine de Merkle des événements de la période, signature Ed25519 avec une clé privée **détenue dans un KMS auquel l'exploitant n'a pas accès**, dépôt de l'empreinte dans un bucket S3 en Object Lock mode Compliance (rétention 10 ans, non désactivable même par le compte root), envoi de l'empreinte horodatée par courriel au commissaire aux comptes et au responsable conformité. Un administrateur peut altérer la base ; il ne peut ni altérer une ancre déjà publiée ni forger la signature.
3. **Export SIEM continu** — Log Drain Supabase vers un compte de destination **géré par une autre personne** que l'exploitant Supabase. Alerte sur : usage de `service_role` hors fenêtre batch, échec de `audit.verify_chain()`, lecture de plus de N dossiers en M minutes, connexion privilégiée depuis une géolocalisation inattendue.
4. **Double validation d'accès superutilisateur** — l'accès `postgres` est un accès de rupture (break-glass) : identifiant scellé dans le coffre, sortie tracée, notification automatique au CAC, post-mortem obligatoire sous 48 h.
5. **Sauvegardes hors périmètre** — voir section 9 : dump chiffré vers un fournisseur différent, clé publique du RSSI, WORM. L'administrateur Supabase ne peut pas détruire ces copies.

> **HYPOTHÈSE A VALIDER** — La séparation « administrateur Supabase ≠ détenteur des clés KMS ≠ destinataire du SIEM » suppose au moins trois personnes distinctes chez Ekanbonou SA ou chez ses prestataires. Si l'organisation ne le permet pas, le contrôle 2 doit être délégué contractuellement au commissaire aux comptes ou à un tiers de confiance, et la limite doit être écrite dans le PAS.

### 1.5 Exfiltration du registre — traitement explicite

Scénario le plus probable et le plus dommageable commercialement : un agent, un prestataire ou un administrateur extrait la liste des actionnaires avec leurs positions et coordonnées.

Chaîne de contrôles, du plus structurant au plus fin :

- **Aucun `SELECT` libre** pour `authenticated` : la Data API n'expose que le schéma `public`, **qui est volontairement vide** (aucune vue) ; `db-max-rows = 1000` ; les fonctions RPC de liste imposent `p_limit <= 200` côté serveur.
- **RLS de portée** : l'actionnaire ne voit que ses lignes ; le back-office ne voit le registre qu'avec `registry.register.read`.
- **L'export est une opération, pas un bouton** : `docs.export_requests` avec `justification` non vide, périmètre (`scope jsonb`), format ; validation par un second profil habilité (`export.mass.approve`) ; contrainte `export_requests_maker_checker` interdisant `approved_by = requested_by`, doublée par un `with check` de policy.
- **Livraison contrôlée** : exécution asynchrone, archive chiffrée (ZIP AES-256 ou PGP vers la clé publique du destinataire), URL signée 15 minutes à usage unique, hash du fichier journalisé.
- **Traçabilité de la fuite** : chaque export porte un identifiant unique et des variations canari indétectables (ordre de lignes, espaces, arrondi d'une colonne non significative) permettant d'identifier la source d'un document retrouvé dans la nature.
- **Détection comportementale** : alerte SIEM si un compte lit plus de X dossiers en Y minutes ; blocage automatique au-delà du seuil ; déblocage par un autre profil.
- **Quotas** : N exports par mois et par utilisateur, 2 exports/heure au throttler.
- **Interdiction** d'envoyer un extrait du registre par courriel non chiffré (règle écrite + filtre DLP si disponible).

---

## 2. Matrice d'habilitations

**Profils applicatifs** : `ADM` Administrateur système · `PDG` Président-Directeur Général · `DAF` Direction Financière · `SG` Secrétariat Général · `CAC` Commissaire aux comptes · `ACT` Actionnaire.

**Codes de rôle en base** (`authz.roles`, tels que seedés par la migration de schéma) : `SYSTEM_ADMIN`, `CEO`, `FINANCE`, `SECRETARY`, `REGISTRY_MANAGER`, `AUDITOR`, `COMPLIANCE`, `SHAREHOLDER`.

Deux rôles n'ont pas de colonne dédiée dans les tableaux parce qu'ils ne correspondent pas à un profil du cahier des charges :
- `REGISTRY_MANAGER` (**responsable du registre**) est le porteur du **checker** des opérations de registre. Partout où la matrice écrit « PDG valide », la permission `registry.movement.validate` est portée par `REGISTRY_MANAGER` ; le PDG conserve `registry.movement.sign` (art. 746-1 in fine). Un même utilisateur peut cumuler les deux rôles, mais alors la contrainte `operations_maker_checker` reste seule à séparer maker et checker : c'est un choix de gouvernance à acter.
- `COMPLIANCE` (**responsable conformité**) porte `audit.log.read` au même titre que le CAC.

### 2.0 Rôles métier de détention

La qualité d'actionnaire n'est pas un booléen. Une même personne (`core.parties`) peut simultanément détenir en pleine propriété, être usufruitière d'un autre bloc, nue-propriétaire d'un troisième et indivisaire d'un quatrième. Ces qualités sont portées par la donnée, jamais par un rôle applicatif :

| Qualité | Support en base | Droit de vote | Dividende | Convocation | Attestation |
|---|---|---|---|---|---|
| Plein propriétaire (`PP`) | `securities_accounts.right_nature = 'PP'` | Tous types d'assemblée | Intégral | Oui | Oui, sur sa position |
| **Usufruitier** (`US`) | `registry.dismemberments.usufructuary_party_id` | Selon `vote_ago_holder` (défaut : AGO) | Selon `dividend_holder` (défaut : bénéfice courant) | Oui, `convocations.recipient_role = 'USUFRUCTUARY'` | Oui, mention « usufruit » |
| **Nu-propriétaire** (`NP`) | `registry.dismemberments.bare_owner_party_id` | Selon `vote_age_holder` (défaut : AGE) | Selon `reserves_holder` (défaut : distribution de réserves) ; DPS selon `preemptive_right_holder` (défaut : nu-propriétaire, art. 581-585) | Oui, `recipient_role = 'BARE_OWNER'` | Oui, mention « nue-propriété » |
| **Indivisaire** | `registry.undivided_shares.party_id` (+ `share_num`/`share_den`) | ❌ jamais individuellement : l'indivision vote **en bloc** | Au prorata de sa quote-part exacte | Oui, `recipient_role = 'UNDIVIDED_CO_OWNER'` | Oui, avec sa quote-part |
| **Mandataire de l'indivision** | `registry.undivided_ownerships.mandatary_party_id` | Exerce **la totalité** des voix de l'indivision, mandat valide requis | Perçoit pour le compte de l'indivision (`dividend_lines.capacity = 'UNDIVIDED_MANDATARY'`) | Oui | Non (il n'est pas titulaire) |
| **Créancier nanti** | `registry.encumbrances.creditor_party_id` | ❌ sauf `vote_exercised_by = 'CREDITOR'` (art. 540 : le vote appartient au propriétaire, sauf convention contraire) | Selon `dividend_paid_to` et `fruits_in_collateral` | ❌ | ❌ ; il lit la seule ligne de grèvement qui le concerne |

Lecture en base : chacune de ces personnes lit **la ligne qui la concerne** et **son compte-titres**, jamais celui d'un tiers. L'usufruitier et le nu-propriétaire lisent tous deux la ligne `registry.dismemberments` qui les lie, parce qu'elle porte le routage des droits : chacun doit pouvoir vérifier ce que l'autre exerce. Chaque indivisaire lit les quotes-parts de **son** indivision, parce qu'elles déterminent le partage du dividende et la désignation du mandataire.

**Légende** : ✅ Autorisé · ❌ Interdit · ⚠️ Autorisé avec restriction (renvoi `Rn`, table des restrictions en 2.13).

### 2.1 Comptes et habilitations

| Opération | ADM | PDG | DAF | SG | CAC | ACT |
|---|---|---|---|---|---|---|
| Créer un compte utilisateur back-office | ⚠️ R1 | ❌ | ❌ | ❌ | ❌ | ❌ |
| Créer un compte espace actionnaire | ⚠️ R1 | ❌ | ❌ | ✅ | ❌ | ❌ |
| Lire la liste des comptes (identifiants techniques, sans PII métier) | ✅ | ✅ | ❌ | ⚠️ R2 | ⚠️ R3 | ❌ |
| Désactiver / suspendre un compte | ⚠️ R1 | ⚠️ R1 | ❌ | ⚠️ R1 | ❌ | ❌ |
| Réinitialiser le facteur TOTP d'un tiers | ⚠️ R4 | ⚠️ R4 | ❌ | ❌ | ❌ | ❌ |
| Attribuer un rôle applicatif | ⚠️ R1 | ⚠️ R1 | ❌ | ❌ | ❌ | ❌ |
| Révoquer un rôle applicatif | ⚠️ R1 | ✅ | ❌ | ❌ | ❌ | ❌ |
| S'attribuer un rôle à soi-même | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Créer une délégation temporaire (intérim borné) | ❌ | ⚠️ R1 | ❌ | ❌ | ❌ | ❌ |
| Lire la matrice rôles × permissions | ✅ | ✅ | ❌ | ❌ | ✅ | ❌ |
| Modifier la matrice rôles × permissions | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |

> La matrice rôles × permissions n'est modifiable que par migration SQL revue et déployée par la CI. Aucune interface d'administration ne l'édite à chaud : c'est une décision de conception, pas une limitation.

### 2.2 Actionnaires (module A)

| Opération | ADM | PDG | DAF | SG | CAC | ACT |
|---|---|---|---|---|---|---|
| Créer une fiche actionnaire | ❌ | ❌ | ❌ | ⚠️ R5 | ❌ | ❌ |
| Lire la liste des actionnaires | ❌ | ✅ | ✅ | ✅ | ✅ | ❌ |
| Lire le détail d'une fiche (état civil, adresse) | ❌ | ✅ | ✅ | ✅ | ✅ | ⚠️ R6 |
| Lire les PII sensibles (n° de pièce, NIF, RIB complet) | ❌ | ⚠️ R7 | ⚠️ R7 | ⚠️ R7 | ⚠️ R8 | ⚠️ R6 |
| Modifier l'état civil (nom, date de naissance) | ❌ | ❌ | ❌ | ⚠️ R5 | ❌ | ❌ |
| Modifier l'adresse postale | ❌ | ❌ | ❌ | ⚠️ R5 | ❌ | ⚠️ R9 |
| Modifier le numéro de téléphone | ❌ | ❌ | ❌ | ⚠️ R10 | ❌ | ⚠️ R10 |
| Modifier le RIB de règlement des dividendes | ❌ | ❌ | ⚠️ R5 | ⚠️ R5 | ❌ | ⚠️ R9 |
| Téléverser une pièce d'identité | ❌ | ❌ | ❌ | ✅ | ❌ | ⚠️ R6 |
| Consulter une pièce d'identité | ❌ | ❌ | ❌ | ⚠️ R11 | ⚠️ R11 | ⚠️ R6 |
| Supprimer une pièce d'identité | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Archiver / anonymiser un actionnaire sans titres | ❌ | ⚠️ R5 | ❌ | ⚠️ R5 | ❌ | ❌ |
| Supprimer physiquement un actionnaire | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Importer un lot d'actionnaires (CSV) | ❌ | ❌ | ❌ | ⚠️ R5 | ❌ | ❌ |
| Exporter la liste des actionnaires (art. 525) | ❌ | ⚠️ R12 | ⚠️ R12 | ⚠️ R12 | ✅ | ⚠️ R13 |
| Lire la ligne de démembrement qui le concerne (usufruit / nue-propriété) | ❌ | ✅ | ✅ | ✅ | ✅ | ⚠️ R42 |
| Lire les quotes-parts de son indivision | ❌ | ✅ | ✅ | ✅ | ✅ | ⚠️ R43 |
| Enregistrer un démembrement ou une indivision | ❌ | ❌ | ❌ | ⚠️ R5 | ❌ | ❌ |
| Valider un démembrement ou une indivision | ❌ | ✅ | ❌ | ❌ | ❌ | ❌ |
| Désigner ou remplacer le mandataire d'une indivision | ❌ | ❌ | ❌ | ⚠️ R44 | ❌ | ❌ |

### 2.3 Registre des titres et mouvements (module B)

**Distinction structurante.** Le schéma sépare deux objets que la première rédaction de ce document confondait :

- un **MOUVEMENT** (`registry.movements` + `registry.movement_lines`) est un fait juridique daté, numéroté (`registry_no` continu, art. 746-1 6°), chaîné par hachage et **strictement append-only** : ni `UPDATE` ni `DELETE`, art. 135. Une erreur se corrige par une **contre-passation** (`nature = 'CONTREPASSATION'`, `reverses_movement_id`).
- un **GRÈVEMENT** (`registry.encumbrances`) — nantissement, séquestre, saisie — n'est **pas** un mouvement de quantité : il ne déplace jamais les titres vers le créancier, il bloque la cessibilité. Il s'inscrit, puis il se **lève** (`released_on`). Le régime append-only ne peut donc pas s'y appliquer, sinon aucune mainlevée ne serait jamais possible et le registre resterait indéfiniment grevé.

En base : l'`UPDATE` de `registry.encumbrances` est ouvert au seul `app_writer` et borné par le trigger `ENCUMBRANCE_IMMUTABLE_CORE`, qui refuse toute modification du compte, du type, des parties, de la quantité, des numéros de titres, de la date de déclaration et de l'écriture d'inscription. Seuls bougent la mainlevée (`released_on`, `release_movement_id`), le consentement de la société (`project_notified_on`, `company_consent_on`, `deemed_consent_on`) et les conventions de vote et de fruits. Une mainlevée sans écriture au registre est refusée (`ENCUMBRANCE_RELEASE_WITHOUT_ENTRY`), et une mainlevée déjà donnée ne peut pas être rejouée.

| Opération | ADM | PDG | DAF | SG | CAC | ACT |
|---|---|---|---|---|---|---|
| Créer une catégorie d'actions | ❌ | ⚠️ R14 | ❌ | ⚠️ R5 | ❌ | ❌ |
| Lire le registre complet des mouvements | ❌ | ✅ | ✅ | ✅ | ✅ | ❌ |
| Lire ses propres mouvements | — | — | — | — | — | ⚠️ R6 |
| Saisir un mouvement (transfert, conversion, succession, conversion de catégorie) | ❌ | ❌ | ❌ | ⚠️ R5 | ❌ | ❌ |
| Valider un mouvement | ❌ | ✅ | ⚠️ R15 | ❌ | ❌ | ❌ |
| **Signer l'écriture au registre (art. 746-1 in fine)** | ❌ | ✅ | ❌ | ⚠️ R16 | ❌ | ❌ |
| Modifier une écriture existante | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Supprimer une écriture | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Passer une écriture de rectification (contre-passation) | ❌ | ⚠️ R14 | ❌ | ⚠️ R5 | ❌ | ❌ |
| **Inscrire un nantissement, un séquestre ou une saisie** | ❌ | ❌ | ❌ | ⚠️ R5 | ❌ | ❌ |
| **Valider l'inscription d'un grèvement** | ❌ | ✅ | ❌ | ❌ | ❌ | ❌ |
| **Donner mainlevée d'un grèvement** | ❌ | ⚠️ R45 | ❌ | ⚠️ R5 | ❌ | ❌ |
| Enregistrer le consentement de la société au nantissement (art. 773) | ❌ | ⚠️ R14 | ❌ | ⚠️ R5 | ❌ | ❌ |
| Constater le consentement réputé acquis à défaut de réponse dans les trois mois (art. 773) | ❌ | ❌ | ❌ | ⚠️ R46 | ❌ | ❌ |
| Lire le grèvement qui le concerne | ❌ | ✅ | ✅ | ✅ | ✅ | ⚠️ R47 |
| Décider d'un agrément de cession (art. 765-3) | ❌ | ⚠️ R17 | ❌ | ❌ | ❌ | ❌ |
| Déclarer un projet de cession | ❌ | ❌ | ❌ | ⚠️ R5 | ❌ | ⚠️ R9 |
| Consulter le statut de son agrément | — | — | — | — | — | ⚠️ R6 |
| Exporter le registre certifié (art. 746-2) | ❌ | ⚠️ R12 | ❌ | ⚠️ R12 | ✅ | ❌ |
| Lancer le rejeu de position (recalcul depuis les écritures) | ❌ | ✅ | ✅ | ✅ | ✅ | ❌ |

### 2.4 Capital

| Opération | ADM | PDG | DAF | SG | CAC | ACT |
|---|---|---|---|---|---|---|
| Préparer une émission d'actions | ❌ | ❌ | ⚠️ R5 | ⚠️ R5 | ❌ | ❌ |
| Valider une émission d'actions | ❌ | ✅ | ⚠️ R15 | ❌ | ❌ | ❌ |
| Préparer une réduction de capital | ❌ | ❌ | ⚠️ R5 | ⚠️ R5 | ❌ | ❌ |
| Valider une réduction de capital | ❌ | ✅ | ⚠️ R15 | ❌ | ❌ | ❌ |
| Enregistrer une libération (appel de fonds) | ❌ | ❌ | ⚠️ R5 | ❌ | ❌ | ❌ |
| Émettre une mise en demeure de libération (art. 775) | ❌ | ⚠️ R14 | ⚠️ R5 | ⚠️ R5 | ❌ | ❌ |
| Suspendre les droits d'un actionnaire défaillant | ❌ | ⚠️ R18 | ❌ | ❌ | ❌ | ❌ |
| Gérer le droit préférentiel de souscription | ❌ | ⚠️ R14 | ⚠️ R5 | ⚠️ R5 | ❌ | ⚠️ R9 |
| Lire l'évolution du capital | ❌ | ✅ | ✅ | ✅ | ✅ | ✅ |

### 2.5 Dividendes (module C)

**Les conditions de légalité de la distribution sont des contrôles bloquants en base, pas des consignes.** Le contrôle organisationnel (maker/checker + seuil de 5 000 000 FCFA) ne dit rien de la licéité de la distribution ; il ne fait qu'exiger deux signatures sur une décision éventuellement nulle. Les quatre verrous suivants sont posés par la migration de schéma et **doivent être vérifiés avant toute validation** :

| Condition légale | Fondement | Contrôle en base | Message d'échec |
|---|---|---|---|
| Dotation à la **réserve légale** d'un dixième au moins du bénéfice **diminué des pertes antérieures**, tant que la réserve n'atteint pas le cinquième du capital | art. 546 2° AUSCGIE (le code des sociétés OHADA rattache la réserve légale de la SA à l'affectation du résultat ; l'art. 346 porte la règle pour la SARL) | `dividend.check_profit_allocation()` sur `dividend.profit_allocations` : refus si `legal_reserve_charge_xof < min(⌈base/10⌉, plafond)`. La base est `max(net_result_xof − prior_losses_xof, 0)` : **une dotation calculée sur le résultat brut vicie la délibération** | `Reserve legale insuffisante … deliberation NULLE` |
| Plafond du **bénéfice distribuable** : résultat de l'exercice + report bénéficiaire − pertes antérieures − sommes portées en réserve en vertu de la loi ou des statuts | art. 143 | `distributable_profit_xof` calculé et stocké ; butée complémentaire : refus si `equity_after_xof < share_capital_xof + non_distributable_reserves_xof` | `Distribution interdite : capitaux propres apres distribution … deliberation NULLE` |
| Interdiction du **dividende fictif** : approbation préalable des états financiers par l'AG et constatation de sommes distribuables | art. 144, pénalement sanctionné art. 889 | `dividend.distributions.profit_allocation_id` obligatoire et `profit_allocations.status = 'approved_by_ago'` avec `meeting_id` et `resolution_id` renseignés avant passage au statut `validated` | `DIVIDEND_WITHOUT_APPROVED_ACCOUNTS` |
| **Délai de mise en paiement** : neuf mois au plus après la clôture, sauf prorogation judiciaire | art. 146 | `dividend.check_payment_deadline()` : refus si `payment_date > coalesce(judicial_extension_until, dividend_payment_deadline)`. La prorogation exige la référence de l'ordonnance dans `core.fiscal_years.judicial_extension_until` | `Mise en paiement … au-dela du delai legal de 9 mois` |

Chaque refus émet un événement d'audit `dividend.legal_check.failed` en sévérité `critical`, avec le code de la condition violée et les montants en cause. Un échec n'est jamais silencieux : il remonte à la DAF **et** au PDG.

> **HYPOTHÈSE A VALIDER** — La numérotation exacte de l'article portant la réserve légale de la SA (546 2° dans le corps « affectation du résultat », 346 dans le corps SARL) doit être confirmée par un conseil béninois avant impression sur un document opposable. La **règle** (un dixième du bénéfice diminué des pertes antérieures, plafond d'un cinquième du capital) n'est pas contestée ; seule la référence l'est. Destinataire : conseil OHADA. Impact si invalidée : correction d'un libellé, aucun impact sur le calcul.

| Opération | ADM | PDG | DAF | SG | CAC | ACT |
|---|---|---|---|---|---|---|
| Créer un projet d'affectation du résultat (réserve légale incluse) | ❌ | ❌ | ⚠️ R5 | ❌ | ❌ | ❌ |
| Créer un projet de distribution | ❌ | ❌ | ⚠️ R5 | ❌ | ❌ | ❌ |
| Lancer le calcul automatique des droits | ❌ | ❌ | ✅ | ❌ | ❌ | ❌ |
| **Valider une distribution** | ❌ | ✅ | ⚠️ R15 | ❌ | ❌ | ❌ |
| Ordonner la mise en paiement | ❌ | ⚠️ R19 | ⚠️ R19 | ❌ | ❌ | ❌ |
| Marquer un paiement comme exécuté | ❌ | ❌ | ⚠️ R5 | ❌ | ❌ | ❌ |
| Lire l'historique complet des dividendes | ❌ | ✅ | ✅ | ⚠️ R20 | ✅ | ❌ |
| Lire ses propres dividendes | — | — | — | — | — | ⚠️ R6 |
| Éditer un bordereau individuel | ❌ | ✅ | ✅ | ✅ | ✅ | ⚠️ R6 |
| Exporter l'écriture comptable | ❌ | ⚠️ R12 | ⚠️ R12 | ❌ | ✅ | ❌ |
| Modifier une distribution validée | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Annuler une distribution (écriture compensatoire) | ❌ | ⚠️ R14 | ❌ | ❌ | ❌ | ❌ |
| Percevoir le dividende d'un bloc démembré | — | — | — | — | — | ⚠️ R48 |
| Percevoir le dividende d'une indivision | — | — | — | — | — | ⚠️ R49 |
| Percevoir le dividende d'une action nantie | — | — | — | — | — | ⚠️ R50 |

### 2.6 Assemblées générales (module D)

| Opération | ADM | PDG | DAF | SG | CAC | ACT |
|---|---|---|---|---|---|---|
| Créer une assemblée, fixer date et lieu | ❌ | ⚠️ R14 | ❌ | ⚠️ R5 | ❌ | ❌ |
| Arrêter l'ordre du jour | ❌ | ✅ | ❌ | ⚠️ R5 | ⚠️ R21 | ❌ |
| Inscrire un projet de résolution (art. 520) | ❌ | ✅ | ❌ | ✅ | ❌ | ⚠️ R22 |
| **Envoyer les convocations légales** (art. 518) | ❌ | ⚠️ R14 | ❌ | ⚠️ R51 | ❌ | ❌ |
| Enregistrer le consentement écrit préalable à la convocation électronique (art. 518) | ❌ | ❌ | ❌ | ⚠️ R52 | ❌ | ⚠️ R9 |
| Enregistrer la preuve de réception d'une convocation | ❌ | ❌ | ❌ | ✅ | ❌ | ❌ |
| Convoquer le commissaire aux comptes (art. 721) | ❌ | ⚠️ R14 | ❌ | ✅ | ❌ | ❌ |
| Fixer / recalculer la record date (art. 541) | ❌ | ❌ | ❌ | ⚠️ R5 | ❌ | ❌ |
| Sceller les droits de vote avant ouverture | ❌ | ✅ | ❌ | ⚠️ R15 | ❌ | ❌ |
| Enregistrer une présence / un émargement | ❌ | ❌ | ❌ | ✅ | ❌ | ❌ |
| Déposer une procuration | ❌ | ❌ | ❌ | ✅ | ❌ | ⚠️ R9 |
| Valider une procuration | ❌ | ⚠️ R14 | ❌ | ⚠️ R5 | ❌ | ❌ |
| Révoquer une procuration | ❌ | ❌ | ❌ | ⚠️ R23 | ❌ | ⚠️ R23 |
| **Certifier la feuille de présence (scrutateurs, art. 533 et 534)** | ❌ | ❌ | ❌ | ❌ | ❌ | ⚠️ R24 |
| Ouvrir le scrutin | ❌ | ✅ | ❌ | ⚠️ R15 | ❌ | ❌ |
| **Clôturer le scrutin** | ❌ | ✅ | ❌ | ⚠️ R15 | ❌ | ❌ |
| **Lancer le dépouillement officiel** | ❌ | ⚠️ R53 | ❌ | ❌ | ❌ | ⚠️ R53 |
| Relancer un recomptage indépendant (fonction pure, sans écriture) | ❌ | ✅ | ❌ | ✅ | ✅ | ❌ |
| Rédiger le projet de PV | ❌ | ❌ | ❌ | ✅ | ❌ | ❌ |
| **Signer le PV (membres du bureau)** | ❌ | ⚠️ R25 | ❌ | ⚠️ R25 | ❌ | ⚠️ R25 |
| Modifier un PV signé | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Lire les PV **signés** et les feuilles de présence des **3 derniers exercices clos** (art. 526) | ❌ | ✅ | ✅ | ✅ | ✅ | ⚠️ R54 |
| Lire un projet de PV non signé | ❌ | ✅ | ❌ | ✅ | ✅ | ❌ |
| Ouvrir le dossier de communication préalable à l'AGO (art. 525) | ❌ | ✅ | ❌ | ✅ | ❌ | ❌ |

> **Deux délais à ne jamais confondre.**
> — **Délai de convocation, art. 518** : l'avis doit **parvenir** aux actionnaires **quinze (15) jours au moins** avant la date de l'assemblée sur **première** convocation, **six (6) jours au moins** sur les convocations **suivantes**. Il court jusqu'à la **réception**, pas jusqu'à l'envoi. Son non-respect est une irrégularité de convocation, cause classique de contestation des délibérations.
> — **Droit de communication préalable, art. 525** : ouverture du dossier (états financiers, rapports, liste des actionnaires, projets de résolution) pendant les quinze jours qui précèdent l'AGO annuelle. C'est un droit d'accès à des documents, **pas** un délai de convocation.
>
> Traduction en règles bloquantes, toutes deux implémentées :
> - `assembly.enforce_convocation_lead_time()` sur `assembly.meetings` : refus si `scheduled_at::date − convocation_sent_on < 15` (rang 1) ou `< 6` (rangs suivants) ; refus de passer au statut `convened`, `open` ou `closed` sans `convocation_sent_on`. Le rang est enregistré dans `meetings.convocation_rank`.
> - `assembly.check_convocation_notice()` sur `assembly.convocations` : même seuil appliqué à `received_at`, convocation par convocation, plus refus d'un canal `EMAIL`/`FAX` sans consentement écrit préalable valide.
>
> L'opération d'audit `meeting.convocation.sent` est refusée hors délai ; l'événement `meeting.convocation.rejected_out_of_time` est journalisé en sévérité `critical`.

### 2.7 Vote

| Opération | ADM | PDG | DAF | SG | CAC | ACT |
|---|---|---|---|---|---|---|
| Voter en son nom | ❌ | ⚠️ R26 | ⚠️ R26 | ⚠️ R26 | ❌ | ⚠️ R27 |
| Voter comme mandataire | ❌ | ⚠️ R26 | ⚠️ R26 | ⚠️ R26 | ❌ | ⚠️ R27 |
| Voter par correspondance | — | — | — | — | ❌ | ⚠️ R28 |
| Voter en AGO sur un bloc démembré | — | — | — | — | ❌ | ⚠️ R55 |
| Voter en AGE sur un bloc démembré | — | — | — | — | ❌ | ⚠️ R56 |
| Voter pour une indivision | — | — | — | — | ❌ | ⚠️ R57 |
| Voter une action nantie | — | — | — | — | ❌ | ⚠️ R58 |
| Lire le sens d'un bulletin (mode nominatif) | ❌ | ⚠️ R29 | ❌ | ⚠️ R29 | ⚠️ R29 | ❌ |
| Lire le sens d'un bulletin (mode secret) | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Lire les résultats agrégés par résolution | ❌ | ✅ | ✅ | ✅ | ✅ | ✅ |
| Obtenir son récépissé de vote | — | — | — | — | — | ⚠️ R6 |
| Exporter l'urne (huissier / CAC) | ❌ | ⚠️ R12 | ❌ | ⚠️ R12 | ✅ | ❌ |
| Modifier ou supprimer un bulletin | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |

### 2.8 Documents et attestations (module F)

| Opération | ADM | PDG | DAF | SG | CAC | ACT |
|---|---|---|---|---|---|---|
| Générer une attestation d'actionnaire | ❌ | ✅ | ✅ | ✅ | ✅ | ⚠️ R6 |
| Générer un certificat de détention | ❌ | ✅ | ✅ | ✅ | ✅ | ⚠️ R6 |
| Générer le registre des actionnaires (document légal) | ❌ | ✅ | ❌ | ✅ | ✅ | ❌ |
| Générer un rapport annuel | ❌ | ✅ | ✅ | ✅ | ✅ | ❌ |
| Téléverser un document société (statuts, rapport CAC) | ❌ | ✅ | ⚠️ R30 | ✅ | ⚠️ R30 | ❌ |
| Lire les documents société | ❌ | ✅ | ✅ | ✅ | ✅ | ✅ |
| Supprimer un document | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |

### 2.9 Tableau de bord et rapports (modules E et 7)

| Opération | ADM | PDG | DAF | SG | CAC | ACT |
|---|---|---|---|---|---|---|
| Tableau de bord global (capital, répartition, dividendes) | ⚠️ R31 | ✅ | ✅ | ✅ | ✅ | ⚠️ R32 |
| Tableau de bord personnel | — | — | — | — | — | ⚠️ R6 |
| Rapport de répartition du capital | ❌ | ✅ | ✅ | ✅ | ✅ | ⚠️ R32 |
| Rapport d'historique des transferts | ❌ | ✅ | ✅ | ✅ | ✅ | ❌ |
| Statistiques financières | ❌ | ✅ | ✅ | ⚠️ R20 | ✅ | ❌ |
| Export de masse d'un rapport nominatif | ❌ | ⚠️ R12 | ⚠️ R12 | ⚠️ R12 | ⚠️ R12 | ❌ |

### 2.10 Journaux et audit

| Opération | ADM | PDG | DAF | SG | CAC | ACT |
|---|---|---|---|---|---|---|
| Lire le journal d'audit métier | ❌ | ⚠️ R33 | ❌ | ❌ | ✅ | ❌ |
| Lire le journal des connexions | ❌ | ⚠️ R33 | ❌ | ❌ | ✅ | ⚠️ R34 |
| Lire les journaux techniques (Postgres, Edge, HTTP) | ✅ | ❌ | ❌ | ❌ | ⚠️ R35 | ❌ |
| Exécuter `audit.verify_chain()` | ❌ | ✅ | ❌ | ❌ | ✅ | ❌ |
| Lire les ancres publiées | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| Produire l'export d'audit signé | ❌ | ⚠️ R12 | ❌ | ❌ | ✅ | ❌ |
| Modifier ou supprimer un événement d'audit | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Purger les journaux techniques | ⚠️ R36 | ❌ | ❌ | ❌ | ❌ | ❌ |

### 2.11 Notifications

**Deux objets distincts, à ne jamais confondre.**

| | **Convocation légale** | **Notification de courtoisie** |
|---|---|---|
| Support en base | `assembly.convocations` | `notify.messages` + `notify.delivery_events` |
| Canaux admis | **Liste limitative de l'art. 518** : insertion dans un journal d'annonces légales, lettre au porteur contre récépissé, lettre recommandée avec demande d'avis de réception, télécopie ou courrier électronique **sous réserve du consentement écrit préalable** de l'actionnaire et de la communication de son adresse | E-mail, **SMS**, push PWA, notification in-app |
| Consentement | Accord **écrit et préalable**, révocable à tout moment : `core.contact_points.econvocation_consent_at` + `econvocation_consent_document_id` + `consent_revoked_at`. Sans lui, la convocation électronique est irrégulière et les délibérations exposées à contestation | Simple opt-in par type d'événement : `notify.preferences` |
| Preuve exigée | Preuve d'envoi **et** de réception (`sent_at`, `received_at`, `proof_type`, `proof_document_id`) | Accusé du fournisseur, sans valeur probante de convocation |
| Délai | 15 j / 6 j selon le rang (art. 518) | Aucun |
| Portée | **Le SMS n'y figure pas.** Un SMS ne convoque pas | **Ne peut jamais être l'unique support d'une convocation** |

Contrôle bloquant : `assembly.convocations.channel` est contraint à `JAL`, `REGISTERED_MAIL`, `ACKNOWLEDGED_RECEIPT`, `EMAIL`, `FAX`, `HAND_DELIVERY`. Le canal `SMS` n'existe pas dans ce domaine de valeurs — une convocation par SMS est structurellement impossible, pas seulement déconseillée. Le cahier des charges §6 exige bien des notifications SMS : elles sont servies par `notify`, en **doublon** de la convocation légale, jamais à sa place.

| Opération | ADM | PDG | DAF | SG | CAC | ACT |
|---|---|---|---|---|---|---|
| Configurer les canaux (SMTP, passerelle SMS) | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Déclencher un envoi de convocation légale | ❌ | ⚠️ R14 | ❌ | ⚠️ R51 | ❌ | ❌ |
| Déclencher un envoi d'avis de dividende | ❌ | ⚠️ R14 | ✅ | ❌ | ❌ | ❌ |
| **Déclencher / rejouer une notification de modification de participation** | ❌ | ❌ | ❌ | ⚠️ R59 | ❌ | ❌ |
| **Déclencher / rejouer une alerte de sécurité** | ⚠️ R60 | ❌ | ❌ | ❌ | ❌ | ❌ |
| Consulter le journal d'envoi de courtoisie | ❌ | ✅ | ✅ | ✅ | ✅ | ⚠️ R6 |
| Consulter le journal des convocations et leurs preuves de réception (art. 518) | ❌ | ✅ | ✅ | ✅ | ✅ | ⚠️ R6 |
| Gérer ses préférences de notification (e-mail, SMS, push) | — | — | — | — | — | ⚠️ R9 |
| Donner ou révoquer son consentement écrit à la convocation électronique (art. 518) | — | — | — | — | — | ⚠️ R52 |

### 2.12 Exploitation

| Opération | ADM | PDG | DAF | SG | CAC | ACT |
|---|---|---|---|---|---|---|
| Gérer les secrets et la rotation des clés | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Déployer une migration | ⚠️ R37 | ❌ | ❌ | ❌ | ❌ | ❌ |
| Activer le mode maintenance (gel des écritures) | ⚠️ R38 | ✅ | ❌ | ❌ | ❌ | ❌ |
| Restaurer une sauvegarde | ⚠️ R39 | ⚠️ R39 | ❌ | ❌ | ❌ | ❌ |
| Lancer un test de restauration trimestriel | ✅ | ❌ | ❌ | ❌ | ⚠️ R40 | ❌ |
| Accéder directement à la base de production (`psql`) | ⚠️ R41 | ❌ | ❌ | ❌ | ❌ | ❌ |
| Supprimer le projet Supabase | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |

### 2.13 Table des restrictions

| Code | Restriction |
|---|---|
| R1 | Sous maker/checker : la demande est enregistrée puis validée par un second profil habilité (`authz.role.grant` ≠ `authz.role.revoke` porteur). Journalisé en sévérité `critical`. |
| R2 | Uniquement les comptes actionnaires qu'il administre ; aucune visibilité sur les comptes privilégiés. |
| R3 | Lecture seule, dans le cadre de son mandat, sans coordonnées de contact. |
| R4 | Jamais pour soi-même. Exige une preuve d'identité hors bande et une validation par un autre porteur du même droit. |
| R5 | Rôle « maker » : saisie uniquement, l'opération reste en statut `submitted` sans effet sur le registre tant qu'un « checker » ne l'a pas validée. |
| R6 | Uniquement ses propres données. |
| R7 | Nécessite AAL2 (TOTP vérifié) et génère un événement d'audit `shareholder.pii.read`. Affichage masqué par défaut, révélation à la demande, champ par champ. |
| R8 | Lecture seule dans le cadre du mandat, bornée par `authz.user_roles.valid_until`. |
| R9 | Ses propres données, avec step-up (OTP frais < 5 min ou TOTP) ; la modification est soumise à validation du secrétariat avant prise d'effet au registre. |
| R10 | Procédure dédiée (section 4.7) : jamais en self-service simple. |
| R11 | Consultation par proxy NestJS journalisé, jamais par URL signée. Motif obligatoire. |
| R12 | Export de masse : demande motivée + validation par un second profil + livraison par URL signée 15 min à usage unique + marquage canari. |
| R13 | Uniquement son propre dossier (droit d'accès APDP), livré en archive JSON + PDF sous step-up. |
| R14 | Nécessite une décision d'organe préalable enregistrée (délibération du CA ou de l'AG) ; le logiciel refuse l'opération sans référence de délibération. |
| R15 | Peut valider seulement si un autre utilisateur a soumis ; interdiction stricte `validated_by <> submitted_by` en base. |
| R16 | Uniquement sur délégation écrite du représentant légal (art. 746-1), enregistrée, bornée dans le temps et révocable. |
| R17 | Compétence statutaire du conseil d'administration ou de l'AGO ; le cédant est exclu du vote (art. 766). Le logiciel enregistre la décision, il ne la prend pas. |
| R18 | Uniquement après mise en demeure enregistrée et expiration du délai d'un mois (art. 775). Le système bloque toute suspension prématurée. |
| R19 | Deux validations distinctes obligatoires si le montant total dépasse le seuil paramétré (voir 3.2). |
| R20 | Agrégats uniquement, sans détail nominatif des montants. |
| R21 | Uniquement lorsqu'il convoque lui-même après mise en demeure infructueuse (art. 516). |
| R22 | **Seuil unique de 5 % du capital social** (art. 520 AUSCGIE), justifié par une attestation d'inscription en compte, demande adressée au siège par lettre recommandée avec avis de réception ou par communication électronique, **au plus tard dix (10) jours avant l'assemblée** (art. 521). Il n'existe **pas** d'échelle dégressive 5 % / 3 % / 0,50 % en droit OHADA : c'est une règle française (art. R.225-71 du code de commerce). L'implémenter ouvrirait le dépôt de résolutions à des actionnaires qui n'y ont pas droit et exposerait l'ordre du jour à contestation. **ANO-2026-005** : le commentaire de `assembly.agenda_items.origin` porte encore l'échelle dégressive et doit être corrigé par `architecte-donnees`. |
| R23 | Le mandant peut révoquer jusqu'à l'heure limite paramétrée ; le secrétariat révoque sur preuve écrite. |
| R24 | Réservé aux **deux actionnaires désignés scrutateurs** de cette assemblée (art. 533), c'est-à-dire aux parties référencées par `assembly.meetings.scrutineer1_party_id` et `scrutineer2_party_id`. Le secrétaire de séance et le Secrétariat Général en sont **exclus**, contrôle en base (`ATTENDANCE_CERTIFICATION_FORBIDDEN`). Étape **bloquante** : **deux certifications distinctes** sont exigées avant clôture du PV — l'art. 534 sanctionne expressément par la **nullité** des délibérations le défaut de certification de la feuille de présence par les scrutateurs. |
| R25 | Réservé aux membres du bureau désignés pour cette assemblée (président, scrutateurs, secrétaire). |
| R26 | Seulement s'ils sont eux-mêmes actionnaires ou mandataires ; le droit provient du rôle `shareholder`, pas du rôle back-office. |
| R27 | Nécessite un step-up AAL2 au moment du vote. Un vote direct est impossible si une procuration active existe, et réciproquement. |
| R28 | Seulement si les statuts le prévoient (art. 133-1), avec déclaration d'absence J-3 et réception H-24. |
| R29 | **Cumulativement** : (a) résolution en mode **nominatif** (`resolutions.secret_ballot = false`) ; (b) scrutin **clos** (`resolutions.status in ('closed','adopted','rejected')`) ; (c) porteur de `vote.count.official` (bureau), `vote.recount.verify` (CAC, huissier) ou `audit.log.read`. En mode secret, la lecture des bulletins est refusée à **tous** : seuls `assembly.resolution_results` (agrégats) sont lisibles. |
| R30 | Uniquement les documents relevant de sa fonction (états financiers pour la DAF, rapport du CAC pour le CAC). |
| R31 | Uniquement les métriques techniques (volumétrie, latence) ; aucune donnée nominative ni montant. |
| R32 | Agrégats publics de la société (capital social, nombre total d'actionnaires, répartition anonymisée par tranche) ; jamais la position d'un autre actionnaire. |
| R33 | Lecture de l'audit sur alerte ou incident, avec méta-audit : toute consultation de `audit.events` génère elle-même un événement. |
| R34 | Uniquement ses propres événements d'authentification. |
| R35 | Sur demande motivée, périmètre et période bornés, dans le cadre de l'art. 718. |
| R36 | Uniquement les journaux techniques de la plateforme, jamais `audit.*`. |
| R37 | Par la CI uniquement, jamais à la main sur la production ; le compte humain n'a pas le droit `DDL` direct. |
| R38 | En situation d'incident déclaré, avec notification immédiate au PDG. |
| R39 | Décision conjointe : déclenchement par le PDG, exécution par l'ADM, présence d'un tiers, post-mortem obligatoire. |
| R40 | Le CAC est destinataire du rapport de test signé, il ne l'exécute pas. |
| R41 | Accès de rupture (break-glass) : identifiant scellé, sortie tracée, notification automatique au CAC, post-mortem sous 48 h. |
| R42 | Uniquement la ligne `registry.dismemberments` où il est usufruitier **ou** nu-propriétaire. Les deux la lisent : elle porte le routage des droits de vote, de dividende, de réserves et de DPS, et chacun doit pouvoir vérifier ce que l'autre exerce. |
| R43 | Uniquement les quotes-parts de **son** indivision (`registry.undivided_shares` filtré par `app.current_undivided_ids()`), jamais celles d'une autre. |
| R44 | Sur production du mandat : convention unanime des indivisaires (`mandatary_designated_by = 'AGREEMENT'`) ou désignation judiciaire (`= 'COURT'`), avec dates de début et de fin. Maker SG, checker PDG. |
| R45 | Sur **preuve de mainlevée** produite par le créancier. La mainlevée doit être constatée par une écriture au registre (`release_movement_id` obligatoire) ; elle n'est pas rejouable. Écriture d'audit `registry.encumbrance.released` en sévérité `critical`. |
| R46 | Seulement si `project_notified_on` est renseigné et que **trois mois** se sont écoulés sans réponse de la société (art. 773). Le système calcule la date, il ne la saisit pas. |
| R47 | Le constituant (`grantor_party_id`) et le créancier nanti (`creditor_party_id`) lisent la seule ligne de grèvement qui les concerne. Aucun autre actionnaire ne voit qu'un tiers a nanti ses titres. |
| R48 | Selon `registry.dismemberments.dividend_holder` pour le bénéfice courant et `reserves_holder` pour une distribution de réserves. Le moteur écrit `dividend_lines.capacity = 'USUFRUCTUARY'` ou `'BARE_OWNER'` : la qualité du percepteur est une donnée traçable, jamais une déduction. |
| R49 | Versé au mandataire unique (`capacity = 'UNDIVIDED_MANDATARY'`) ou réparti au prorata des quotes-parts exactes de `undivided_shares`. Choix arrêté à la distribution, jamais implicite. |
| R50 | Au constituant, sauf `encumbrances.dividend_paid_to = 'CREDITOR'` **et** `fruits_in_collateral = true` (`capacity = 'PLEDGE_CREDITOR'`). |
| R51 | L'envoi est refusé si `scheduled_at::date − convocation_sent_on` est inférieur à **15 jours** (première convocation) ou **6 jours** (convocations suivantes), art. 518. Refus également si un destinataire est adressé par `EMAIL` ou `FAX` sans consentement écrit préalable valide. |
| R52 | Consentement **écrit et préalable**, horodaté, adossé à un document (`econvocation_consent_document_id`) et à l'adresse déclarée. Révocable à tout moment (`consent_revoked_at`), la révocation prenant effet pour toute convocation postérieure. |
| R53 | Le dépouillement **officiel** est un acte du **bureau de l'assemblée** (président, deux scrutateurs, secrétaire — art. 533) : permission `vote.count.official`, portée par le PDG lorsqu'il préside et par les scrutateurs actionnaires. Le **Commissaire aux comptes en est exclu** : le cahier des charges §3 en fait un profil de **consultation seule**, et lui confier l'exécution de l'opération qu'il est chargé de contrôler détruirait son indépendance. Il conserve `vote.recount.verify`, qui n'écrit aucun résultat officiel. |
| R54 | **Cumulativement** : PV en statut `signed` ou `archived`, et assemblée rattachée à l'un des **trois derniers exercices clos** (`core.fiscal_years.status in ('closed','approved','filed')`, les trois plus récents par `closes_on`). Borne portée par la policy elle-même, art. 526. Les projets de PV ne sont jamais visibles de l'actionnaire. |
| R55 | Droit de vote en assemblée **ordinaire** lu depuis `registry.dismemberments.vote_ago_holder` (défaut : usufruitier). |
| R56 | Droit de vote en assemblée **extraordinaire** lu depuis `registry.dismemberments.vote_age_holder` (défaut : nu-propriétaire). |
| R57 | L'indivision vote **en bloc**, par le seul `undivided_ownerships.mandatary_party_id`, dans les bornes `mandate_starts_on` / `mandate_ends_on`. Le scellement des droits de vote est **refusé** si le mandataire est absent ou si son mandat est expiré à la record date : la position est mise en attente, elle n'est jamais répartie en quotes-parts de voix. |
| R58 | Le droit de vote attaché à l'action nantie appartient au **propriétaire** (art. 540), sauf `encumbrances.vote_exercised_by = 'CREDITOR'` établi par convention écrite enregistrée. |
| R59 | Déclenchement **automatique** sur l'événement `registry.entry.applied`. Le rejeu manuel est réservé au SG sous R5 (maker), après vérification que le destinataire est bien la partie concernée par le mouvement. |
| R60 | Déclenchement **automatique** par la chaîne de détection. Le rejeu manuel est réservé à l'ADM sous R38 (incident déclaré, notification immédiate au PDG). Une alerte de sécurité ne contient jamais de donnée nominative métier. |

---

## 3. Séparation des pouvoirs (maker / checker)

### 3.1 Opérations soumises à double validation

| Opération | Maker | Checker | Seconde validation additionnelle | Fondement |
|---|---|---|---|---|
| Affectation du résultat (réserve légale) | DAF (`dividend.distribution.submit`) | PDG (`dividend.distribution.validate`) | Oui | Art. 546 2°, 143 |
| Distribution de dividendes | DAF (`dividend.distribution.submit`) | PDG (`dividend.distribution.validate`) | Oui si montant > seuil (3.2) | Art. 143, 144, 546 2° |
| Mise en paiement des dividendes | DAF (`dividend.payment.execute`) | PDG | Oui au-delà du seuil | Art. 146 |
| Émission d'actions | DAF ou SG | PDG | Oui | Art. 564, 567-1 |
| Réduction de capital | DAF ou SG | PDG | Oui + rapport CAC obligatoire J-45 | Art. 627-630 |
| Mouvement de titres (transfert, conversion, succession) | SG (`registry.movement.submit`) | Responsable du registre (`registry.movement.validate`) puis **signature** par le PDG (`registry.movement.sign`) | Non | Art. 744-1, 746-1 |
| **Inscription d'un grèvement** (nantissement, séquestre, saisie) | SG (`registry.encumbrance.register`) | PDG ou responsable du registre (`registry.encumbrance.release` n'est pas requise ici) | Non | Art. 746-1, 773 |
| **Mainlevée d'un grèvement** | SG (`registry.encumbrance.register`) | PDG ou responsable du registre (`registry.encumbrance.release`) | Oui + preuve de mainlevée + écriture au registre | Art. 746-1, 773 |
| Enregistrement d'un démembrement ou d'une indivision | SG | PDG | Oui + acte constitutif | Art. 581-585 |
| Écriture de rectification au registre | SG | PDG | Oui (motif obligatoire) | Art. 135 |
| Clôture d'un scrutin | SG (`vote.close` en préparation) | PDG (validation) | Non, mais certification scrutateurs bloquante | Art. 534, 535 |
| Archivage / anonymisation d'un actionnaire | SG | PDG | Oui + contrôle « position en titres = 0 » | Minimisation APDP |
| Export de masse du registre | Tout porteur de `export.request` | Porteur distinct de `export.approve` | Oui si périmètre = registre complet | Sécurité |
| Attribution ou révocation d'un rôle applicatif | ADM ou PDG | L'autre | Oui pour tout rôle privilégié | Sécurité |
| Réinitialisation d'un facteur TOTP | ADM ou PDG | L'autre | Oui | Sécurité |
| Changement de numéro de téléphone d'un actionnaire (voie agent) | SG | PDG | Oui + pièce d'identité | Recyclage de numéro |
| Suspension des droits d'un actionnaire défaillant | DAF | PDG | Oui + preuve de MED et de délai | Art. 775 |
| Restauration d'une sauvegarde en production | ADM | PDG | Oui + présence d'un tiers | PRA |

### 3.2 Seuils de seconde validation

- Dividendes : montant total de la distribution **> 5 000 000 FCFA** ⇒ deux validateurs distincts.
- Mouvements de titres : quantité **> 5 % du capital** en une opération ⇒ deux validateurs distincts.
- Export : périmètre = registre complet ou > 500 lignes nominatives ⇒ deux approbateurs distincts.

> **HYPOTHÈSE A VALIDER** — Ces seuils sont proposés par défaut ; ils relèvent d'une décision de gouvernance d'Ekanbonou SA et doivent être arrêtés par le conseil d'administration.
>
> **ANOMALIE ANO-2026-007 (bloquante, destinataire : `architecte-donnees`)** — Le schéma livré **ne comporte aucune table de paramètres d'exploitation**. Ni les trois seuils ci-dessus, ni le drapeau de mode maintenance n'ont de support : `app.is_maintenance_mode()` lit un GUC de session (`current_setting('app.maintenance_mode')`) et renvoie `false` par défaut, ce qui rend le gel des écritures **impossible à activer durablement** et non vérifiable. Tant que l'anomalie n'est pas traitée, les seuils vivent en configuration NestJS — c'est-à-dire hors de la base, contrairement au principe 5.1.1, et il faut l'écrire plutôt que le laisser croire.
>
> Correctif attendu : table `core.operational_parameters` versionnée et **append-only** (une modification crée une version, elle n'écrase rien), avec `submitted_by` / `validated_by` et la contrainte `validated_by <> submitted_by`, journalisation `ops.parameter.changed` en sévérité `critical`, et `app.is_maintenance_mode()` rebranché dessus. Sans support persistant, **abaisser un seuil de double validation à zéro serait un simple changement de variable d'environnement** : c'est le contournement le plus court de tout le dispositif de séparation des pouvoirs.
>
> En attendant, un garde-fou est déjà posé : `core.statutory_parameters` (paramètres **statutaires**, versionnés par `daterange`) est rendu strictement append-only par le trigger `STATUTORY_PARAMETERS_APPEND_ONLY`, et la policy d'`UPDATE` correspondante a été retirée pour qu'aucune permission n'autorise ce qu'un trigger refuse.

### 3.3 Workflow d'approbation

```
brouillon ──(soumettre)──▶ soumise ──(valider)──▶ validée ──(appliquer)──▶ appliquée
    │                          │                      │
    │                    (rejeter)               (expirer J+30)
    ▼                          ▼                      ▼
 supprimée                  rejetée                caduque
```

Règles d'implémentation :

1. Toute opération sensible est matérialisée dans `registry.operations(id, company_id, operation_type, payload jsonb, status, amount_xof, target_type, target_id, created_by, submitted_by, submitted_at, validated_by, validated_at, rejection_reason, applied_at, applied_movement_id, idempotency_key)`. Aucun effet métier n'est produit tant que `status <> 'applied'`.
2. Contraintes **en base**, jamais seulement en TypeScript :
   - `check (validated_by is null or validated_by <> submitted_by)`
   - `check (status <> 'validated' or validated_by is not null)`
   - `unique (company_id, operation_type, idempotency_key)`
   - trigger `registry.enforce_operation_actors()` (fourni dans le fichier de policies)

   > **Le trou que ces `CHECK` laissaient.** `validated_by <> submitted_by` vaut `NULL`, donc « satisfait », quand `submitted_by` est `NULL`. Une opération créée **sans soumettant identifié** — contexte batch, job `pg_cron`, connexion poolée où le `SET LOCAL` a été oublié — pouvait donc être validée par n'importe qui, y compris par son propre auteur. Le trigger refuse explicitement : statut `submitted`, `validated` ou `applied` sans `submitted_by` ⇒ `MAKER_CHECKER_VIOLATION`. Même logique pour `authz.user_roles` : le trigger `authz.forbid_self_role_grant()` de la migration de schéma ne lève **que si un acteur est identifié** ; le trigger complémentaire `authz.require_actor_on_role_grant()` refuse l'écriture en l'absence de contexte d'appelant. **Un contrôle qui ne s'applique pas dans le seul cas où il servirait n'est pas un contrôle.** Test pgTAP obligatoire : `INSERT` sans `request.jwt.claims` ni `app.user_id` ⇒ exception attendue.
3. Au-delà d'un seuil, la validation devient plurielle : table `registry.operation_validations(operation_id, validator_id, validated_at)` avec `unique (operation_id, validator_id)` et contrôle `count(*) >= 2` avant passage au statut `validated`.
4. L'application effective se fait uniquement par `registry.apply_operation(p_operation_id uuid)` en `SECURITY DEFINER` appartenant à `app_writer`, qui : vérifie `app.is_maintenance_mode() = false`, re-vérifie le statut, pose un `SELECT ... FOR UPDATE` sur les lignes cibles, écrit dans `registry.movements` + `registry.movement_lines` (ou `dividend.*`), puis émet l'événement d'audit. C'est le seul chemin d'écriture. **`app_backend` n'est pas membre de `app_writer`** : seul `GRANT EXECUTE` sur la liste fermée de ces fonctions est accordé, de sorte qu'un `SET ROLE app_writer` depuis la connexion applicative — donc toute injection SQL ou tout process NestJS compromis — ne donne aucun droit d'écriture directe. Le bloc de contrôle final refuse la migration si un rôle capable de `LOGIN` devient membre de `app_writer`.
5. Le rejet exige un motif libre non vide, notifié au maker.
6. Une opération validée non appliquée sous 30 jours devient caduque (recalcul du contexte obligatoire).
7. Chaque transition écrit un événement d'audit `<domaine>.<ressource>.<verbe>` avec `before`/`after`.

---

## 4. Authentification

### 4.1 Répartition Supabase Auth / NestJS

| Responsabilité | Porteur |
|---|---|
| Stockage des identifiants, hachage bcrypt, vérification du mot de passe | Supabase Auth (GoTrue) |
| Émission et rafraîchissement du JWT, claim `aal` | Supabase Auth |
| Envoi et vérification de l'OTP SMS | Supabase Auth + provider Twilio Verify |
| Enrôlement et vérification TOTP | Supabase Auth (`mfa.enroll`, `challengeAndVerify`) |
| **Normalisation E.164** | NestJS + `packages/shared` (GoTrue ne fait aucune normalisation pays-consciente) |
| Verrouillage progressif par compte | NestJS via Password Verification Attempt Hook (les quotas Supabase sont par projet) |
| Politique de mot de passe contextuelle | NestJS avant `signUp` + hook |
| Step-up avant action sensible | NestJS (vérifie fraîcheur OTP / `aal`) |
| Cycle de vie du compte métier, KYC, gel, dormance | NestJS + Postgres |
| Autorisation (rôles, permissions, portée des lignes) | **Postgres (RLS)**, orchestré par NestJS |

Règle structurante : **le numéro de téléphone est un identifiant de connexion révocable, jamais une clé d'identité.** La clé métier est `core.parties.id` (UUID), atteinte par `auth.users.id` → `authz.user_accounts.auth_user_id` → `authz.user_accounts.party_id`. `auth_user_id` porte une contrainte `UNIQUE` : la résolution d'identité est donc **déterministe par construction**, sans `limit 1` arbitraire. `auth.users.phone` peut changer sans que l'identité change ; l'inverse est impossible.

### 4.2 Normalisation E.164 (Bénin, +229)

Le Bénin est passé à 10 chiffres le **30 novembre 2024**, par ajout du préfixe `01` : `+229 01 XX XX XX XX`, soit **12 chiffres après le `+`**.

Implémentation, un seul utilitaire dans `packages/shared/src/phone.ts` :

```ts
import { parsePhoneNumberFromString } from 'libphonenumber-js/max';

export function normalizeBjPhone(input: string): string {
  const parsed = parsePhoneNumberFromString(input, 'BJ');
  if (!parsed || !parsed.isValid()) throw new ServiceError(400, 'PHONE_INVALID');
  const type = parsed.getType();
  if (type !== 'MOBILE' && type !== 'FIXED_LINE_OR_MOBILE') {
    throw new ServiceError(400, 'PHONE_NOT_MOBILE');
  }
  return parsed.number; // forme E.164, seule forme stockée
}
```

- `libphonenumber-js` **épinglé à une version dont les métadonnées sont postérieures à novembre 2024**, sinon les numéros béninois à 10 chiffres sont rejetés. Vérification en test unitaire.
- Cas de test obligatoires : `97XXXXXX` (ancien format 8 chiffres), `0197XXXXXX`, `+2290197XXXXXX`, `00229...`, espaces, tirets, points, préfixes `+229 (0)`.
- **Migration d'un registre existant** : script one-shot `+2299XXXXXXX → +22901 9XXXXXXX` avec rapport de non-conversion traité **manuellement**. Aucun rattrapage automatique en cas de doute : une normalisation erronée envoie un OTP au numéro de quelqu'un d'autre.

### 4.3 Inscription et vérification

1. `signUp({ phone, password })` avec le numéro déjà normalisé côté NestJS.
2. `verifyOtp({ type: 'sms' })`. **Aucun accès au registre tant que `phone_confirmed_at IS NULL`.**
3. Paramètres Auth : expiration OTP **300 s** (défaut d'une heure trop long), fenêtre anti-renvoi 60 s, provider **Twilio Verify** (protection anti-SMS-pumping intégrée) et non Twilio Messaging brut.
4. Cloudflare Turnstile activé sur `signup`, `signin`, `recover`.
5. L'ouverture de l'espace actionnaire reste subordonnée à la **liaison à un dossier KYC validé** par le secrétariat : la création du compte Auth ne crée pas de droit sur le registre.

### 4.4 Politique de mot de passe

| Paramètre | Valeur |
|---|---|
| Longueur minimale | 12 caractères |
| Classes requises | lettres, chiffres et symboles |
| Protection mots de passe compromis | Activée (HaveIBeenPwned, plan Pro) |
| Rotation périodique imposée | **Non** (contre-productif, NIST SP 800-63B) |
| Blocage contextuel | Rejet applicatif si le mot de passe contient le nom de la société, le numéro de téléphone de l'utilisateur, son numéro d'actionnaire ou son nom |
| Hachage | bcrypt (Supabase Auth) — non modifiable, acceptable |

### 4.5 Rate limiting et verrouillage progressif

Trois niveaux cumulatifs, car les quotas Supabase sont **par projet** (1800 req/h sur `/token`) et donc inopérants contre un bruteforce ciblé sur un compte :

| Niveau | Contrôle |
|---|---|
| Cloudflare (devant tout) | `/auth/v1/token` 10/min/IP · `/auth/v1/otp` 3/min/IP et 10/jour/numéro · `/auth/v1/verify` 20/min/IP · WAF OWASP managé · Authenticated Origin Pulls |
| NestJS (`@nestjs/throttler` + Redis) | 100 req/min/IP · 60 req/min/utilisateur · 5/min sur les endpoints d'auth · 2/h sur les exports · 30/h sur les téléchargements |
| Postgres (Password Verification Attempt Hook) | Compteur par compte dans `audit.login_events` (`user_id`, `identifier_hmac`, `ip`, `ip_truncated`, `event_kind`, `failure_reason`, `occurred_at`) — le schéma ne comporte **pas** de table `auth_attempts` distincte : les tentatives échouées sont des `event_kind = 'LOGIN_FAILURE'` du même journal, ce qui évite deux journaux d'authentification à réconcilier |

Verrouillage **progressif et soft**, jamais hard :

| Événement | Réaction |
|---|---|
| 5 échecs en 15 min | `soft_lock` : CAPTCHA + OTP obligatoires à la prochaine tentative |
| Échecs suivants | Backoff exponentiel 1 / 5 / 15 / 60 min |
| 10 échecs en 24 h | Blocage nécessitant une intervention agent (canal assisté) |
| 5 codes TOTP faux | MFA Verification Attempt Hook : invalidation du challenge et déconnexion |

Clé de comptage = `user_id` **combiné à** `hash(IP)`. Sans cette combinaison, le hook — qui s'exécute sur des requêtes non authentifiées, Supabase l'avertit explicitement — devient une arme de déni de service contre un actionnaire légitime.

### 4.6 Réinitialisation du mot de passe

**Interdit** : reset par OTP SMS seul. C'est exactement le vecteur du recyclage de numéro.

**Également interdit : tout facteur fondé sur la connaissance.** La première rédaction proposait « numéro d'actionnaire + date de naissance + 4 derniers caractères de la pièce d'identité ». Ce n'est pas un secret : le numéro d'actionnaire (`core.parties.party_ref`) figure sur les attestations, les certificats de détention, le registre et la feuille de présence, que tout actionnaire peut consulter (art. 526) ; la date de naissance est usuellement connue de l'entourage. Il ne restait donc, contre un actionnaire malveillant (T3) ou le détenteur d'un numéro recyclé (T2), que **quatre caractères énumérables**. La comparaison par index aveugle HMAC protège le **stockage**, jamais la **devinabilité**.

Parcours autorisés, **deux canaux distincts obligatoires** :
1. OTP SMS **plus** un code envoyé à l'**e-mail de secours vérifié** — deux canaux qui ne tombent pas ensemble ;
2. **ou** reset assisté par agent sous maker/checker avec présentation de la pièce d'identité (section 3.1).

Le parcours 1 est **fermé** pour tout actionnaire détenant plus de 1 % du capital et pour les administrateurs et dirigeants : pour eux, seul le parcours 2 existe. Trois tentatives échouées sur le parcours 1 basculent le compte en parcours 2 obligatoire et verrouillent le self-service pendant 24 h.

Après reset : invalidation de **toutes** les sessions (`auth.admin.signOut(user, 'global')`), nouvelle exigence de TOTP, notification sur tous les canaux connus (SMS + e-mail de secours), événement d'audit `auth.password.reset` en sévérité `critical`.

### 4.7 Changement de numéro de téléphone

Jamais en self-service simple. Séquence obligatoire :

1. Mot de passe **et** OTP sur l'**ancien** numéro ;
2. OTP sur le **nouveau** numéro (`verifyOtp({ type: 'phone_change' })`) ;
3. Délai de refroidissement **24 à 48 h** pendant lequel l'ancien numéro et l'e-mail de secours reçoivent une notification annulable en un clic ;
4. Si l'ancien numéro est injoignable : bascule obligatoire vers le workflow agent (pièce d'identité + double validation) ;
5. Écriture dans `core.phone_history(party_id, phone_e164, valid_from, valid_until, reason)` ;
6. Événement d'audit `auth.phone.changed` en sévérité `critical`.

#### 4.7 bis — Fermeture du chemin direct vers GoTrue (décision requise)

Toute la séquence ci-dessus, comme la procédure de réinitialisation renforcée du 4.6, est portée par NestJS. Or le navigateur détient une session Supabase gérée par `@supabase/ssr` : il dispose donc de la clé publiable et d'un jeton valide, et **l'API Auth de GoTrue est exposée par nature** — la restriction « Exposed schemas = `public` » ne concerne que la Data API, pas `/auth/v1/*`. En l'état, un actionnaire — ou un attaquant ayant obtenu sa session — appelle directement :

- `PATCH /auth/v1/user` pour changer téléphone, e-mail ou mot de passe,
- `DELETE /auth/v1/factors/:id` pour désenrôler son TOTP,

**sans jamais traverser NestJS** : donc sans refroidissement 24-48 h, sans notification annulable sur l'ancien numéro, sans écriture dans `core.phone_history` — ce qui neutralise du même coup le contrôle 4.8 c de détection de recyclage — et sans maker/checker.

> **HYPOTHÈSE A VALIDER (bloquante, arbitrage client + ADR)** — Deux options, à trancher explicitement avant la mise en production. Destinataire : architecte-logiciel + client. Impact si non tranchée : la séquence 4.7 est contournable par un appel HTTP.
>
> **Option (a) — Proxy intégral.** Le navigateur ne parle jamais à GoTrue : NestJS proxifie l'intégralité de `/auth/v1/*`, la clé publiable n'est pas servie au client, et le domaine Supabase est bloqué au niveau du WAF pour les origines applicatives. Coût : NestJS devient un point de passage obligé de l'authentification (disponibilité, latence). Bénéfice : un seul chemin, donc un seul jeu de contrôles.
>
> **Option (b) — Durcissement GoTrue.** Activation de `GOTRUE_SECURITY_UPDATE_PASSWORD_REQUIRE_REAUTHENTICATION`, `SECURE_EMAIL_CHANGE` et `SECURE_PHONE_CHANGE` (double confirmation ancienne **et** nouvelle adresse), MFA Verification Hook refusant le désenrôlement hors workflow, et trigger sur `auth.users` refusant toute mutation de `phone` ou `email` non accompagnée d'un jeton d'opération signé posé par NestJS. Coût : plusieurs contrôles à maintenir en cohérence. Bénéfice : pas de point de passage supplémentaire.
>
> Dans les deux cas, **test de non-régression obligatoire en CI** : appel direct `PATCH /auth/v1/user {phone}` avec un jeton d'actionnaire ⇒ doit échouer ; `DELETE /auth/v1/factors/:id` ⇒ doit échouer.

### 4.8 Risque de recyclage du numéro — défense en profondeur

Aucun contrôle unique ne suffit. Six couches :

| # | Contrôle | Déclencheur |
|---|---|---|
| a | `phone_verified_at` : re-preuve OTP obligatoire tous les **90 jours** et avant toute action sensible | Automatique |
| b | Dormance : aucune connexion réussie depuis **180 jours** ⇒ statut `self_service_frozen`. La reconnexion exige un **re-KYC agent**, pas un simple OTP | Job quotidien |
| c | Historique des numéros : si un numéro déjà attribué à une partie réapparaît pour une autre, **alerte et blocage automatique**. Implémenté : trigger `core.detect_phone_recycling()` `BEFORE INSERT` sur `core.phone_history`, exception `PHONE_NUMBER_RECYCLED` ; la reprise n'est possible qu'après re-KYC agent, avec `reason = 'RECYCLED'` explicite | Trigger sur insertion (posé par la migration de policies) |
| d | Liaison au dispositif : `device_id` persistant + famille de refresh tokens. Nouveau dispositif + OTP seul ⇒ step-up obligatoire | À la connexion |
| e | Campagne de réconciliation trimestrielle : SMS de vie à tout le registre ; les numéros injoignables ou non attribués passent en `phone_stale` | Trimestriel |
| f | Twilio Lookup v2 `line_type_intelligence` en complément — **la couverture SIM-swap est faible sur +229, ne pas en dépendre** | À la connexion sensible |

### 4.9 MFA TOTP

- **Obligatoire (AAL2)** pour tous les profils privilégiés, c'est-à-dire tout rôle dont `authz.roles.requires_aal2` est vrai : `SYSTEM_ADMIN`, `CEO`, `FINANCE`, `SECRETARY`, `REGISTRY_MANAGER`, `AUDITOR`, `COMPLIANCE`.
- **Obligatoire** pour tout actionnaire détenant **> 1 % du capital** et pour les administrateurs et dirigeants.
- **Optionnel mais proposé** à tous les autres actionnaires.
- Le facteur MFA de type `phone` (SMS) est **désactivé** : le SMS est un authentificateur restreint au sens NIST SP 800-63B-4.
- Blocage applicatif tant que `getAuthenticatorAssuranceLevel()` renvoie `currentLevel: 'aal1'` / `nextLevel: 'aal2'`, **doublé en RLS** par `app.is_aal2()` dans les policies des tables sensibles : `core.identity_documents`, `core.bank_accounts`, `core.tax_profiles`, `core.phone_history`, `audit.events`, `audit.login_events`, `authz.sessions`, `docs.document_accesses` et le bucket Storage `documents` côté back-office.
- Supabase ne fournit pas de codes de secours : table `authz.mfa_backup_codes(user_id, code_hash, used_at)`, 10 codes à usage unique hachés Argon2id côté applicatif, remis à l'enrôlement. Chaque utilisateur ne lit que ses propres lignes. Réinitialisation TOTP par **un autre** administrateur, jamais par soi-même, sur preuve d'identité.

### 4.10 Sessions et jetons

**Contrainte de plateforme à énoncer avant le tableau.** `JWT expiry`, `Inactivity timeout` et `Time-box user sessions` sont des réglages Supabase Auth **au niveau du projet** : une seule valeur, appliquée à tous les utilisateurs. Il n'existe **aucun mécanisme natif de durée de session par rôle**. Promettre 900 s pour les profils privilégiés et 3600 s pour les actionnaires serait donc intenable en l'état. Deux valeurs coexistent ici, mais elles ne sont pas portées par la même couche :

| Paramètre | Valeur **projet** (GoTrue, identique pour tous) | Durcissement **par rôle** (NestJS + `authz.sessions`) |
|---|---|---|
| Durée de vie du JWT d'accès | **900 s** pour tout le monde | — (un JWT ne se raccourcit pas par rôle) |
| Refresh token | Rotation à chaque usage, détection de réutilisation ⇒ révocation de la famille | — |
| Timeout d'inactivité | **15 min** pour tout le monde | — |
| Time-box de session | **8 h** pour tout le monde | Profils privilégiés : révocation backend à **8 h** ; actionnaire : la valeur projet s'applique déjà |
| Contrôle applicatif à chaque requête | — | NestJS lit `authz.sessions` : si `now() > expires_at`, ou `now() - last_seen_at > timeout du rôle`, ou `revoked_at is not null`, la requête est rejetée (`SESSION_EXPIRED`) et la session Supabase est révoquée |
| Stockage des jetons | Cookies `HttpOnly; Secure; SameSite=Lax; Path=/` via `@supabase/ssr` — **jamais `localStorage`** | Idem |
| Fraîcheur exigée pour un step-up | OTP < 5 min ou TOTP vérifié dans la session courante | Idem |

**Décision retenue : aligner la valeur projet sur la plus stricte (900 s / 15 min / 8 h) pour tous.** L'actionnaire subit donc la même rigueur que le back-office — c'est un coût d'ergonomie assumé, préférable à une différenciation annoncée mais non implémentable. Tout durcissement supplémentaire par rôle passe par `authz.sessions`, qui existe déjà dans le schéma (`device_id`, `aal`, `started_at`, `last_seen_at`, `expires_at`, `revoked_at`, `revoked_reason`) et sert par ailleurs à la non-répudiation des votes.

Déconnexion : révocation côté Supabase **et** purge complète du cache PWA (`caches.keys()` puis `caches.delete`, `indexedDB.deleteDatabase`).

### 4.11 Cible à 18 mois

Passkeys WebAuthn, non natifs chez Supabase aujourd'hui : implémentation côté NestJS avec `@simplewebauthn/server` et un claim applicatif `app_aal` injecté par le Custom Access Token Hook. **Ne jamais falsifier le claim `aal` natif** : les policies RLS s'appuient dessus.

---

## 5. Row Level Security

### 5.1 Principes

1. **La vérité d'autorisation vit dans Postgres.** NestJS orchestre le workflow, valide les entrées et pilote les intégrations ; il n'est jamais la seule barrière.
2. **Deny by default.** `ENABLE ROW LEVEL SECURITY` **et** `FORCE ROW LEVEL SECURITY` sur les **83 tables** des **9** schémas métier : `ref`, `authz`, `core`, `registry`, `dividend`, `assembly`, `docs`, `notify`, `audit`. La liste est déclarée **une seule fois**, dans `app.business_schemas()`, et réutilisée par les `GRANT USAGE`, par `ALTER DEFAULT PRIVILEGES` et par le bloc de contrôle final : une divergence entre ces trois usages est structurellement impossible. Aucune policy permissive par défaut : l'absence de policy = refus. `FORCE` est indispensable car sans lui le propriétaire de la table contourne la RLS.
3. **`authenticated` n'a aucun droit d'écriture.** Seul `SELECT`, filtré par RLS. Toutes les écritures passent par des fonctions `SECURITY DEFINER` appartenant à `app_writer`, qui portent le maker/checker, le contrôle du mode maintenance et l'émission d'audit. **`app_backend` n'est pas membre de `app_writer`** : seul `GRANT EXECUTE` sur ces fonctions lui est accordé.
4. **La Data API n'expose que `public`** (Dashboard > API > Exposed schemas), **et `public` est vide** : aucune vue n'y est créée. Les schémas métier ne sont accessibles que par NestJS en connexion Postgres directe. Les vues et vues matérialisées des schémas métier (`core.v_dashboard_capital`, `core.v_capital_evolution`, `core.v_legal_alerts`, `registry.v_capital_distribution`, `registry.mv_current_positions`) sont **révoquées de `authenticated`** : une vue s'exécute par défaut avec les droits de son propriétaire et court-circuiterait toutes les policies. Le contrôle final refuse la migration si une vue lisible par `authenticated` n'est pas en `security_invoker = true`.
5. **NestJS se connecte avec `app_backend`**, rôle Postgres dédié `NOINHERIT` **soumis à la RLS**, puis exécute par requête, **dans une transaction explicite** :
   ```sql
   BEGIN;
   SET LOCAL ROLE authenticated;
   SELECT set_config('request.jwt.claims', $1, true);   -- $1 = paramètre lié
   -- … requêtes métier …
   COMMIT;
   ```
   Deux points non négociables :
   - **`SET` n'accepte pas de paramètre lié.** Écrire `set local request.jwt.claims = '<json>'` impose de construire un littéral SQL à partir de données d'identité, pour chaque requête : une apostrophe non échappée dans un claim et l'attaquant réécrit son propre `sub`, c'est-à-dire l'identité sur laquelle repose toute la RLS. `set_config(name, value, is_local)` est une **fonction** : sa valeur passe par un paramètre lié, elle n'est jamais interpolée.
   - **`SET LOCAL` hors bloc transactionnel n'émet qu'un `WARNING` et n'a aucun effet.** Sur un pooler en mode transaction, une requête émise hors `BEGIN` s'exécuterait donc **sans identité** : `app.current_user_id()` renverrait `NULL` et toutes les policies se fermeraient — ou, pire, la connexion réutiliserait le contexte du locataire précédent si le `SET` n'était pas `LOCAL`.

   Test d'intégration obligatoire : injecter une apostrophe, un `--`, et un JSON malformé dans un claim ; attendu = échec propre, jamais d'élévation. La RLS s'applique aussi aux appels backend. `service_role` n'est **pas** l'identité applicative.
6. **`service_role` est réservé à trois cas tracés** : appels à l'Auth Admin API, écriture du journal d'audit par le collecteur, batchs planifiés. Encapsulé dans un unique `SupabaseAdminService` NestJS qui **exige un motif et un `correlation_id`** et écrit systématiquement dans `audit.events`. Interdiction d'import ailleurs (règle ESLint `no-restricted-imports` + revue obligatoire). Alerte SIEM sur tout usage hors fenêtre batch.
7. **Les policies n'expriment que la portée des lignes**, jamais de logique métier. Les primitives sont celles de la migration de schéma — `app.current_user_id()`, `app.current_account_id()`, `app.current_shareholder_id()`, `app.has_permission(text)`, `app.is_aal2()` — plus trois ajouts strictement nécessaires : `app.current_party_ids()`, `app.current_account_scope()` et `app.current_undivided_ids()`. **Le fichier de policies ne crée aucune primitive d'identité concurrente** : une seconde définition de `app.uid()` ou de `app.is_aal2()` écraserait silencieusement celle du schéma et ferait diverger deux couches sur la question de savoir qui est l'utilisateur (voir 5.2).
8. **Source unique de la matrice** : la matrice permissions × rôles est définie dans la migration de schéma (`authz.role_permissions`), exportée par codegen vers `@ekanbonou/authz`, consommée par NestJS et par le front pour l'affichage conditionnel. Interdiction de réécrire une règle d'autorisation en TypeScript. Le codegen lit **la table**, jamais un fichier.
9. **Une policy n'accorde aucun privilège.** `GRANT` et `POLICY` sont deux couches distinctes : une policy parfaite sur une table sans `GRANT SELECT` ne rend rien, et un `GRANT` sans policy ne rend rien non plus sous RLS. Le piège s'applique aussi à `storage.objects`, où le pipeline de quarantaine a besoin d'un `GRANT` explicite pour que ses policies servent à quelque chose.

> **Réconciliation de nomenclature — ADR-006 à mettre à jour (destinataire : architecte-logiciel).** L'ADR-006, de statut *Accepté*, prescrit les helpers `authz.uid()`, `authz.current_actionnaire_id()`, `authz.has_perm(p_code text)` et les schémas `registre`, `vote`, `audit`, `authz`, `jobs`. La migration de schéma, qui fait foi, utilise le schéma `app`, les helpers `app.current_user_id()` / `app.current_shareholder_id()` / `app.has_permission()` et des schémas anglais (`ref`, `authz`, `core`, `registry`, `dividend`, `assembly`, `docs`, `notify`, `audit`). Ce document et le fichier de policies s'alignent sur **le schéma réel**. L'ADR-006 doit être amendé ou remplacé pour acter cette nomenclature : tant que trois vocabulaires coexistent dans des artefacts tous réputés actés, la matrice générée (`packages/authz`) ne peut pas être dérivée d'une source unique comme l'exige le principe 8.

### 5.2 Fonctions helper

| Fonction | Origine | Type | Rôle |
|---|---|---|---|
| `app.current_user_id()` | schéma | `STABLE SECURITY DEFINER SET search_path = ''` | `auth.users.id`, lu depuis le GUC `app.user_id` (chemin NestJS direct) **puis** depuis `request.jwt.claims` (chemin PostgREST). `NULL` si aucun contexte |
| `app.current_aal()` | schéma | idem | Claim `aal`, avec repli sur le GUC `app.aal` |
| `app.is_aal2()` | schéma | `STABLE`, SQL **inlinable** | `app.current_aal() = 'aal2'` |
| `app.current_account_id()` | schéma | `STABLE SECURITY DEFINER SET search_path = ''` | `authz.user_accounts.id` |
| `app.current_shareholder_id()` | schéma | idem | `authz.user_accounts.party_id`. Déterministe : `auth_user_id` est `UNIQUE` |
| `app.has_permission(text)` | schéma | idem | Unique point de vérité d'autorisation. Filtre `revoked_at is null` **et** la fenêtre `valid_from` / `valid_until` |
| `app.has_role(text)` | schéma | `STABLE`, SQL inlinable | Raccourci sur `app.current_user_roles()` |
| `app.is_maintenance_mode()` | schéma | `STABLE`, SQL inlinable | Gel des écritures (voir l'anomalie ANO-2026-007 en 3.2) |
| `app.current_party_ids()` | **policies** | `STABLE SECURITY DEFINER SET search_path = ''` | Parties que l'appelant peut lire en propre : la sienne + les personnes morales dont il est représentant légal en cours de validité |
| `app.current_account_scope()` | **policies** | idem | Comptes-titres rattachés, toutes natures de droit (`PP`, `NP`, `US`, `IND`) |
| `app.current_undivided_ids()` | **policies** | idem | Indivisions dont l'appelant est indivisaire |

Trois propriétés à distinguer, parce que la première rédaction les confondait :

1. **Deux canaux d'identité, une seule vérité.** `app.current_user_id()` lit d'abord `app.user_id` (posé par `SET LOCAL` sur la connexion directe NestJS), puis `request.jwt.claims`. Créer dans le fichier de policies un `app.uid()` qui ne connaîtrait que `request.jwt.claims` aurait produit deux couches en désaccord : sur le chemin NestJS direct, `app.uid()` aurait renvoyé `NULL` et **toutes les policies auraient refusé**, tandis que les triggers du schéma (`app.touch_updated_at`, `authz.forbid_self_role_grant`) auraient correctement résolu l'acteur. Aucune primitive concurrente n'est donc créée. Test pgTAP obligatoire : les deux canaux donnent le même résultat.
2. **`SET search_path = ''` s'applique aux helpers `plpgsql` en `SECURITY DEFINER`**, où le détournement par un schéma temporaire est un risque réel. Il ne s'applique **pas** à `app.is_aal2()`, `app.has_role()` ni `app.is_maintenance_mode()` : ce sont des fonctions SQL courtes, non `SECURITY DEFINER`, dont les appels internes sont pleinement qualifiés, et pour lesquelles l'absence de `SET` est **souhaitable** car elle permet l'*inlining* par le planificateur. Contrôle CI correspondant : `select proname from pg_proc where prosecdef and proconfig is null and pronamespace = 'app'::regnamespace` doit renvoyer **zéro ligne** — il est intégré au bloc de contrôle final.
3. **Aucun `EXCEPTION WHEN undefined_table THEN return false`.** Ce garde-fou transformait une erreur de nommage en panne silencieuse : les helpers renvoyaient `false` pour tout le monde, aucun profil back-office n'obtenait jamais aucune permission, **sans le moindre message**. Un nom faux doit faire échouer la migration, pas verrouiller la production. Les blocs `EXCEPTION` ont en outre un coût : ils créent une sous-transaction **à chaque appel**, ce qui est rédhibitoire dans un prédicat de policy.

**Performance des prédicats.** Postgres ne mémoïse pas une fonction `STABLE` : appelée nue dans un prédicat de policy, elle est réévaluée **à chaque ligne examinée**. Sur la volumétrie cible (10 000 actionnaires, plusieurs millions de mouvements, temps de réponse < 3 s), un simple parcours de `registry.movements` déclencherait des millions d'appels. Tous les appels d'helper à argument constant sont donc encapsulés en sous-requête — `(select app.has_permission('registry.register.read'))`, `party_id in (select unnest(app.current_party_ids()))` — ce qui force un **InitPlan évalué une seule fois par requête**.

### 5.3 Couverture

Le fichier `20260722000002_rls_policies.sql` couvre les **83 tables** des **9 schémas métier** (`ref` 6, `authz` 8, `core` 19, `registry` 17, `dividend` 7, `assembly` 16, `docs` 3, `notify` 4, `audit` 3). Le schéma `app` ne porte aucune table. Pour chaque table : `ENABLE` + `FORCE RLS`, `REVOKE ALL` de `public`, `anon`, `authenticated`, `service_role`, `app_backend`, `app_writer`, `app_authz_reader`, puis `GRANT SELECT` ciblé et policies `SELECT` / `INSERT` / `UPDATE` par rôle.

**Aucune policy `DELETE` n'existe, et c'est délibéré** : la suppression est structurellement impossible sur l'ensemble du périmètre. Rien du registre, du journal d'audit, des bulletins ni des procès-verbaux ne peut être effacé (art. 135, 746-1, 746-2) ; l'archivage se fait par anonymisation, la correction par contre-passation ou événement compensatoire.

Le fichier pose en outre :

- **triggers d'immuabilité** — ceux du registre (`registry.movements`, `registry.movement_lines`, `assembly.ballots`, `dividend.dividend_lines`, `audit.*`, `docs.document_accesses`, `notify.delivery_events`) sont déjà posés par la migration de schéma via `app.forbid_mutation()` et **ne sont pas dupliqués** ; le fichier de policies ajoute ceux qui manquaient : PV signé (`assembly.minutes`, statut `signed`/`archived`), paramètres statutaires (`core.statutory_parameters`, append-only), noyau d'un grèvement (`registry.encumbrances`) ;
- **triggers de séparation des pouvoirs** — acteurs obligatoires sur `registry.operations`, refus d'attribution de rôle sans contexte d'appelant sur `authz.user_roles` (en complément du trigger d'auto-attribution du schéma, jamais en doublon) ;
- **triggers de conformité** — délai de convocation art. 518 (`assembly.meetings`), certification par les scrutateurs art. 533/534 et complétude des dix mentions de l'art. 535 (`assembly.minutes`), mandat de représentation art. 538 (`assembly.proxies`), interdiction d'une correspondance bulletin ↔ émargement en scrutin secret (`assembly.ballot_identities`), détection de recyclage de numéro (`core.phone_history`) ;
- **policies Storage** — buckets forcés à `public = false` de façon idempotente, `GRANT` explicites sur `storage.objects` sans lesquels les policies ne débloqueraient rien, portée par premier segment de chemin, et **trois policies distinctes nommées d'après leur bucket réel** (`quarantine`, `documents`, `identity`) au lieu d'une seule policy « quarantaine » qui en couvrait trois. Le bucket `identity` n'a aucune policy pour `authenticated` : accès exclusivement par proxy NestJS journalisé ;
- `ALTER DEFAULT PRIVILEGES ... FOR ROLE ... REVOKE ALL` — avec la clause `FOR ROLE` **explicite** pour chaque rôle susceptible de créer des objets (`postgres`, `supabase_admin`, `app_writer`, `app_authz_reader`). Sans elle, la clause ne s'applique qu'aux objets créés par le rôle courant et une table créée par un autre compte y échapperait. C'est une ceinture, pas la protection principale ;
- **bloc de contrôle final qui lève une exception** si : un schéma métier attendu est vide (liste désynchronisée), une table **ou une partition** (`relkind in ('r','p')`) n'a pas RLS activée **et** forcée, une table n'a aucune policy ou aucune policy de lecture, un rôle capable de `LOGIN` est membre de `app_writer`, un droit résiduel subsiste pour `anon`, une vue lisible par `authenticated` n'est pas en `security_invoker`, ou un `SECURITY DEFINER` du schéma `app` n'a pas de `search_path` fixé.

> Le bloc de contrôle final est **rejoué en CI par un test pgTAP après TOUTES les migrations**, et pas seulement à l'intérieur de celle-ci : une migration ultérieure qui créerait une table non protégée doit faire rougir le pipeline. Une garantie qui ne s'exécute qu'une fois, le jour de sa propre écriture, n'est pas une garantie.

### 5.4 Tests obligatoires en CI

| Test | Critère d'échec |
|---|---|
| pgTAP : pour chaque triplet (rôle, table, opération) issu de la matrice, un cas `allow` et un cas `deny` | Une table sans couverture ⇒ échec |
| Requête `pg_class` / `pg_policies` | Une table métier sans `relrowsecurity` **et** `relforcerowsecurity`, ou sans policy ⇒ échec |
| IDOR : pour chaque endpoint, rejouer la requête de A avec le jeton de B | Tout `200` partiel ⇒ échec (attendu : 403 ou 404) |
| Grants résiduels : `information_schema.role_table_grants where grantee = 'anon'` | Toute ligne ⇒ échec |
| `BYPASSRLS` : `pg_roles where rolbypassrls` | Tout rôle applicatif ⇒ échec |
| e2e NestJS rejouant les mêmes cas depuis le même fichier source que pgTAP | Divergence RLS / NestJS ⇒ échec |
| Vues : `pg_views` × `pg_class.reloptions` — toute vue de `public` ou d'un schéma métier lisible par `authenticated` sans `security_invoker = true` | Toute ligne ⇒ échec |
| `SECURITY DEFINER` sans `search_path` : `pg_proc where prosecdef and proconfig is null and pronamespace = 'app'::regnamespace` | Toute ligne ⇒ échec |
| Buckets Storage : `select id from storage.buckets where public` | Toute ligne ⇒ échec |
| Appartenance à `app_writer` : `pg_auth_members` joint à `pg_roles where rolcanlogin` | Toute ligne ⇒ échec |
| Permission effective : accorder un rôle, vérifier `has_permission` = vrai ; **révoquer** (`revoked_at`), vérifier `has_permission` = faux **dans la même session** | Révocation non immédiate ⇒ échec |
| Identité : les deux canaux (`SET LOCAL app.user_id` et `request.jwt.claims`) donnent le même `app.current_user_id()` | Divergence ⇒ échec |
| Auto-attribution de rôle : `INSERT` réel sur `authz.user_roles` avec `user_id` = soi-même, **et** `INSERT` sans aucun contexte d'appelant | Absence d'exception ⇒ échec |
| Isolation par compte-titres : actionnaire A porteur de pleine propriété + usufruit + quote-part indivise voit ses 3 comptes et **aucun** de B | Toute ligne de B ⇒ échec |
| Art. 526 : un actionnaire ne lit pas un PV ni une feuille de présence du **quatrième** exercice antérieur, ni un PV non signé | Toute ligne ⇒ échec |
| Secret du vote : en `secret_ballot`, aucune ligne de `assembly.ballots` ni de `assembly.ballot_identities` n'est lisible, quel que soit le rôle | Toute ligne ⇒ échec |
| Immuabilité : `UPDATE` sur un PV **signé** ⇒ exception ; `UPDATE` sur un **brouillon** ⇒ succès | L'un des deux faux ⇒ échec |
| Charge : `EXPLAIN ANALYZE` avec seuil sur `registry.movements`, `registry.movement_lines` et `dividend.dividend_lines` au volume de production | Dépassement du seuil ⇒ échec |

---

## 6. Chiffrement

### 6.1 Ce qu'on n'utilise pas, et pourquoi

- **`pgsodium` / Transparent Column Encryption** : en cours de dépréciation chez Supabase, aucun nouvel usage recommandé (complexité opérationnelle, risque de mauvaise configuration). Toute conception fondée dessus devra être refaite pendant le cycle de dépréciation.
- **`Vault`** : conservé, mais pour ce à quoi il sert — stocker des secrets (clé HMAC, clés d'API tierces) lus depuis une fonction `SECURITY DEFINER` via `vault.decrypted_secrets`. Ce n'est pas un mécanisme de chiffrement de colonnes métier.
- **Chiffrement disque du fournisseur (AES-256)** : protège contre le vol de support, pas contre un compte compromis ni contre un `pg_dump`. Il ne dispense d'aucune autre mesure.

### 6.2 Colonnes chiffrées au niveau colonne — liste fermée

État **réel** du schéma livré, et non état souhaité :

| Table | Colonne chiffrée | Mécanisme | Index aveugle | État |
|---|---|---|---|---|
| `core.identity_documents` | `number_ciphertext` | AES-256-GCM enveloppe, `key_version` par ligne | `number_bidx`, **UNIQUE** sur `(document_type_code, number_bidx) where deleted_at is null` | ✅ en place |
| `core.bank_accounts` | `account_ciphertext` | idem | `account_bidx` | ⚠️ **pas d'index UNIQUE** — voir ANO-2026-003 |
| `core.bank_accounts` | `holder_name` | — | — | ❌ **en clair** (`varchar(200)`) — voir ANO-2026-002 |
| `core.tax_profiles` | `tax_id` (NIF) | — | — | ❌ **en clair** (`varchar(40)`), sans index aveugle — voir ANO-2026-002 |
| Objets Storage buckets `identity` et `documents` | contenu binaire complet | AES-256-GCM avant upload | — | ✅ conception |

Seuls `core.bank_accounts.account_last4` et `core.identity_documents.number_last4` sont en clair, par conception (rapprochement de virement, support téléphonique).

> **ANOMALIE ANO-2026-002 (destinataire : `architecte-donnees`)** — `core.bank_accounts.holder_name` et `core.tax_profiles.tax_id` sont stockés en clair alors qu'ils relèvent du périmètre de chiffrement. Ajouter `holder_name_ciphertext` / `tax_id_ciphertext` + `tax_id_bidx`, puis migrer.
>
> **ANOMALIE ANO-2026-003 (destinataire : `architecte-donnees`)** — `core.bank_accounts.account_bidx` n'a **aucun index UNIQUE** ; le seul index unique de la table est `bank_accounts_default_unique on (party_id) where is_default`. La détection de doublon de RIB entre actionnaires, annoncée en 6.4 comme contrôle LBC/FT, **n'est donc pas techniquement en place**. Correctif : `create unique index on core.bank_accounts (account_bidx) where deleted_at is null`.

**Rien d'autre.** Le sur-chiffrement casse la recherche, le tri, les agrégats et les contrôles d'intégrité, et pousse les équipes à contourner le système.

### 6.3 Mécanisme d'enveloppe

- **KEK** dans un KMS externe (AWS KMS, GCP KMS ou HashiCorp Vault Transit), chez un **fournisseur différent de Supabase** : la compromission d'un seul compte ne doit pas suffire.
- **DEK par enregistrement**, AES-256-GCM.
- **AAD = `'table|colonne|row_id'`** : interdit de déplacer un chiffré d'une ligne à l'autre.
- Format stocké en `bytea` : `v1:<key_id>:<iv>:<tag>:<ciphertext>`.
- Colonne `key_version` par ligne, permettant une **rotation annuelle progressive** par job de re-chiffrement sans interruption.
- Chiffrement et déchiffrement exclusivement côté NestJS. Postgres ne voit jamais la clé.
- Le déchiffrement de test est inclus dans l'exercice trimestriel de restauration : une clé perdue rend le registre illisible et met la société en infraction avec l'art. 746-1.

### 6.4 Recherche sur donnée chiffrée

Index aveugle : `col_bidx bytea = HMAC-SHA256(hmac_key, normalize(value))`, index `UNIQUE`.

- **Permet** : contrôle d'unicité et recherche par égalité exacte — détection de doublons de RIB ou de pièce d'identité entre actionnaires, utile en LBC/FT.
- **Ne permet pas** : `LIKE`, `ORDER BY`, intervalles. Acceptable pour ces colonnes.
- La clé HMAC vit dans le KMS ou dans Vault, **jamais en dur dans une migration**.

### 6.5 Ce qui n'est délibérément pas chiffré

`core.parties.id`, `party_ref`, clés étrangères (jointures et index) ; `first_names`, `last_name` (recherche `pg_trgm` sur `search_name`, tri alphabétique, obligation OHADA de tenue lisible) ; quantités, montants `_xof`, dates (agrégats et contrôle « somme des titres = capital social ») ; `auth.users.phone` (GoTrue doit l'utiliser comme identifiant) ; colonnes du journal d'audit (sinon le CAC ne peut plus travailler) ; colonnes de partitionnement.

Protection de ces champs : **RLS de portée**, appliquée directement sur les tables. Le schéma `public` reste **vide** : la Data API n'est pas le chemin d'accès, NestJS interroge les tables métier en connexion directe après `SET LOCAL ROLE authenticated`. Aucune borne légale (art. 526 par exemple) n'est déléguée à une vue : une règle portée par un artefact que le chemin d'accès réel n'emprunte pas n'est pas une règle.

Si une vue devait un jour être exposée, elle porterait **obligatoirement** les deux options ci-dessous — et le contrôle final refuserait la migration sans elles :

```sql
create or replace view public.v_shareholders
  with (security_invoker = on, security_barrier = true) as
select p.id, p.party_ref, np.last_name, np.first_names,
       case when (select app.has_permission('pii.read')) and (select app.is_aal2())
            then b.account_last4 else null end as account_last4
  from core.parties p
  join core.natural_persons np on np.party_id = p.id
  left join core.bank_accounts b on b.party_id = p.id and b.is_default and b.deleted_at is null
 where p.status <> 'anonymised';
```

**Le commentaire ne configure rien.** Écrire `-- vue en security_invoker = on` au-dessus d'un `create view` sans l'option ne change strictement rien : par défaut une vue Postgres s'exécute avec les droits de son **propriétaire**, et sur Supabase le propriétaire des migrations est `BYPASSRLS`. Une telle vue dans `public` — le seul schéma exposé à la Data API — donnerait à **tout compte `authenticated`, y compris un actionnaire d'une action, la liste nominative complète des actionnaires**. C'est exactement l'actif A2 du modèle de menaces, servi par PostgREST. D'où : (1) l'option écrite dans le `create view`, pas en commentaire ; (2) le test pgTAP qui rejoue la vue avec le jeton d'un actionnaire et exige **une seule ligne** ; (3) le contrôle CI qui échoue sur toute vue de `public` sans `security_invoker` dans `pg_class.reloptions`.

**Anonymisation hors production** avec l'extension `anon` (PostgreSQL Anonymizer, `SECURITY LABEL FOR anon ON COLUMN ... IS 'MASKED WITH FUNCTION anon.fake_last_name()'`).

### 6.6 Chiffrement en transit

- TLS 1.2 minimum, cible 1.3, suites AEAD uniquement.
- NestJS → Postgres en **`sslmode=verify-full`** avec le certificat CA téléchargé depuis le dashboard Supabase. `sslmode=require` n'authentifie pas le serveur et n'empêche pas un MITM.
- `Strict-Transport-Security: max-age=63072000; includeSubDomains; preload` côté Next.js et NestJS. HTTPS forcé, redirection 308, aucun contenu mixte.

### 6.7 Storage et URLs signées

| Règle | Détail |
|---|---|
| Buckets | Tous privés (`public = false`). **Zéro appel à `getPublicUrl`.** |
| Limites bucket | `file_size_limit = 10 Mo` ; `allowed_mime_types = application/pdf, image/jpeg, image/png` |
| Chemins | `<shareholder_id>/<uuid>.<ext>` — aucune PII dans le nom de fichier |
| Policies | Sur `storage.objects`, portée par `(storage.foldername(name))[1] = app.current_shareholder_id()::text` |
| Chiffrement | Contenu chiffré côté application **avant** upload : Storage ne détient que du chiffré |
| URL signée — documents courants | 300 s |
| URL signée — documents sensibles | 60 s |
| URL signée — **pièces d'identité** | **Aucune.** Proxy NestJS en streaming qui re-vérifie l'autorisation et journalise chaque téléchargement (qui, quoi, quand, pourquoi) |
| Livraison | `Content-Disposition: attachment` + `X-Content-Type-Options: nosniff` |
| Journalisation | Toute génération d'URL signée est journalisée ; alerte au-delà d'un seuil par utilisateur |

Pipeline d'upload obligatoire (Supabase ne fournit aucun antivirus) : bucket `quarantine` privé invisible → validation par magic bytes (`file-type`) croisée avec l'extension et le MIME déclaré, renommage en UUID → scan ClamAV (conteneur dédié déclenché par Storage Webhook) → désinfection : rejet ou aplatissement Ghostscript des PDF contenant `/JS`, `/JavaScript`, `/OpenAction`, `/Launch`, ré-encodage `sharp` des images pour supprimer EXIF → promotion vers `documents` avec `status = 'clean'`. **Aucun document n'est accessible tant que le statut n'est pas `clean`.** Limites : 10 Mo, 20 fichiers par dossier, 50 uploads/jour/utilisateur.

---

## 7. Journalisation et audit

### 7.1 Deux journaux distincts

Le schéma livré porte **trois** tables d'audit, et trois seulement : `audit.events`, `audit.login_events`, `audit.chain_anchors`. Aucune autre n'existe — en particulier pas de `auth_attempts` séparée.

- **`audit.login_events`** : événements d'authentification, alimenté par les Auth Hooks et par la réplication de `auth.audit_log_entries` — nécessaire car la rétention des logs Supabase est courte (1 jour en Free, 7 jours en Pro). Domaine de valeurs fermé sur `event_kind` (`LOGIN_SUCCESS`, `LOGIN_FAILURE`, `LOGIN_BLOCKED`, `OTP_SENT`, `OTP_VERIFIED`, `MFA_ENROLLED`, `MFA_VERIFIED`, `MFA_REMOVED`, `PASSWORD_CHANGED`, `PASSWORD_RESET`, `PHONE_CHANGED`, `LOGOUT`, `SESSION_REVOKED`, `STEP_UP`). Le numéro n'y figure que sous `identifier_hmac`, et l'IP en double colonne `ip` / `ip_truncated` pour la pseudonymisation à 12 mois.
- **`audit.events`** : toute lecture ou écriture métier significative, chaînée par `seq bigint generated always as identity` + `previous_hash` / `hash`, alimenté par des triggers `AFTER INSERT/UPDATE/DELETE` génériques (approche `supa_audit`) **plus** des appels explicites pour les lectures sensibles.
- **`audit.chain_anchors`** : ancres externes publiées (racine de Merkle signée). Lisible de tout actionnaire, ce qui rend la preuve vérifiable par n'importe qui.
- `pgaudit` activé en **mode objet**, ciblé sur les tables du registre et sur `auth.users` — jamais en mode global (volume).

### 7.2 Liste exhaustive des événements journalisés

**Authentification** — `auth.signup`, `auth.login.success`, `auth.login.failed`, `auth.login.blocked`, `auth.logout`, `auth.otp.sent`, `auth.otp.verified`, `auth.otp.failed`, `auth.mfa.enrolled`, `auth.mfa.verified`, `auth.mfa.failed`, `auth.mfa.removed`, `auth.mfa.reset_by_admin`, `auth.password.changed`, `auth.password.reset`, `auth.phone.change_requested`, `auth.phone.changed`, `auth.phone.change_cancelled`, `auth.session.revoked`, `auth.stepup.success`, `auth.stepup.failed`, `auth.account.frozen`, `auth.account.unfrozen`, `auth.device.new`.

**Habilitations** — `authz.role.granted`, `authz.role.revoked`, `authz.delegation.created`, `authz.delegation.revoked`, `authz.matrix.read`, `ops.parameter.changed` (modification d'un seuil de seconde validation ou du drapeau de maintenance — voir ANO-2026-007 en 3.2 : ce support n'existe pas encore en base).

**Actionnaires** — `shareholder.created`, `shareholder.updated`, `shareholder.read` (détail), `shareholder.pii.read` (par champ), `shareholder.archived`, `shareholder.anonymized`, `shareholder.bank_details.changed`, `shareholder.import.executed`, `shareholder.list.read`.

**Registre** — `registry.entry.submitted`, `registry.entry.validated`, `registry.entry.rejected`, `registry.entry.signed`, `registry.entry.applied`, `registry.entry.rectified`, `registry.position.replayed`, `registry.read`, `registry.exported`, `registry.mutation_attempt_blocked`.

**Capital** — `capital.issuance.submitted|validated|applied`, `capital.reduction.submitted|validated|applied`, `capital.payup.recorded`, `capital.default.notice_sent`, `capital.rights.suspended`, `capital.threshold.alert` (capitaux propres < moitié du capital, auto-détention ≥ 10 %, actions de préférence sans droit de vote ≥ 50 %).

**Dividendes** — `dividend.distribution.created`, `dividend.computed`, `dividend.validated`, `dividend.payment.ordered`, `dividend.payment.executed`, `dividend.exported`, `dividend.cancelled`.

**Assemblées** — `meeting.created`, `meeting.agenda.set`, `meeting.convocation.sent`, `meeting.convocation.delivered`, `meeting.cac.convened`, `meeting.record_date.set`, `meeting.attendance.recorded`, `meeting.proxy.submitted|validated|rejected|revoked`, `meeting.attendance_sheet.certified`, `meeting.minutes.drafted|signed`, `meeting.documents.window_opened`, `meeting.documents.read`.

**Vote** — `vote.rights.sealed`, `vote.opened`, `vote.ballot.cast`, `vote.ballot.rejected` (hors fenêtre, doublon, procuration active), `vote.closed`, `vote.counted`, `vote.recounted`, `vote.urn.exported`, `vote.receipt.issued`.

**Documents** — `document.uploaded`, `document.quarantined`, `document.scan.clean|infected`, `document.read`, `document.signed_url.issued`, `document.identity.read`.

**Exports** — `export.requested`, `export.approved`, `export.rejected`, `export.executed`, `export.downloaded`, `export.quota.exceeded`.

**Audit et exploitation** — `audit.read` (méta-audit), `audit.chain.verified`, `audit.chain.failed`, `audit.anchor.published`, `audit.exported`, `ops.maintenance.enabled|disabled`, `ops.service_role.used`, `ops.backup.restored`, `ops.restore_test.executed`, `ops.breakglass.used`.

### 7.3 Format d'un événement

```json
{
  "id": "0198f2c1-...",            // uuid v7
  "ts": "2026-07-22T09:14:03.512+01:00",
  "actor_user_id": "…", "actor_role": "corporate_secretary",
  "actor_ip": "196.…", "user_agent": "…", "session_id": "…", "aal": "aal2",
  "action": "registry.entry.validated",
  "object_type": "share_movement", "object_id": "…",
  "before": { … }, "after": { … },
  "reason": "Cession Dupont -> Kponou, acte du 12/07/2026",
  "outcome": "success",             // success | failure | denied
  "correlation_id": "…",            // propagé depuis l'en-tête de trace HTTP
  "source": "web",                  // web | api | batch | admin
  "severity": "critical",           // info | notice | warning | critical
  "previous_hash": "\\x…", "hash": "\\x…"
}
```

**Jamais journalisés** : mot de passe, OTP, code TOTP, RIB en clair, jeton, contenu d'un bulletin. Le numéro de téléphone n'apparaît dans les logs applicatifs que sous forme HMAC.

**Deux classes d'audit, deux régimes — la « règle d'or » unique était fausse.** La première rédaction posait que « la journalisation ne doit jamais casser le métier » et que toute écriture d'audit est en `try/catch` fire-and-forget. Cette règle est **incompatible** avec la chaîne de hachage décrite en 7.4 : un événement perdu sans trace détruit exactement l'exhaustivité que le chaînage est censé prouver, et le CAC ne peut alors pas distinguer un événement **jamais écrit** d'un événement **supprimé**. L'actif A5 et l'art. 746-2 exigent l'inverse. La règle applicable est donc celle de l'invariant 3 du dépôt :

| Classe | Périmètre | Régime d'écriture | Défaillance |
|---|---|---|---|
| **(a) Audit à valeur probante** — liste **fermée** | mouvement de registre, application d'une opération maker/checker, bulletin de vote, distribution et paiement de dividende, export de masse, accès PII, usage de `service_role`, attribution ou délégation de rôle, changement d'identifiant de connexion, certification de feuille de présence, signature de PV | **Dans la même transaction** que l'effet métier. `audit.record_event()` est appelée par la fonction `SECURITY DEFINER` qui produit l'effet, avant son `COMMIT`. Aucun `try/catch` | Si l'écriture d'audit échoue, **l'opération métier échoue**. `ROLLBACK`, message `AUDIT_WRITE_FAILED` |
| **(b) Audit de télémétrie et de confort** | tout le reste : lectures de liste, ouverture d'écran, navigation, métriques | `try/catch`, aucun `throw`, fire-and-forget par le plugin NestJS **après** la réponse | Événement perdu, aucun impact métier |

Un événement de classe (a) écrit en fire-and-forget est un constat **bloquant** en revue, au même titre que l'inverse pour la classe (b). L'acteur est lu depuis le contexte de session (`app.current_user_id()`), **jamais reçu en paramètre** : un appelant ne peut pas forger son identité d'auditeur.

### 7.4 Immuabilité et chaînage

Trois couches cumulatives :

1. **Droits** — `REVOKE UPDATE, DELETE, TRUNCATE` sur `audit.events`, `audit.login_events` et `audit.chain_anchors` pour `public`, `anon`, `authenticated`, `app_backend`, `app_writer`, `service_role` + trigger `app.forbid_mutation()` (posé par la migration de schéma sur les trois tables) levant une exception sur `UPDATE`/`DELETE`. Aucune correction possible : une erreur se corrige par un **événement compensatoire**.
2. **Chaînage de hachage** — trigger `BEFORE INSERT` `audit.seal_event()` : `hash = sha256(previous_hash || canonical_payload)` via `extensions.digest`, plus une séquence `seq bigint generated always as identity` qui rend un **trou** détectable indépendamment des empreintes. `audit.verify_chain(p_from bigint, p_to bigint)` renvoie `(seq, valid)` par ligne et est rejouable à volonté.

   > **Le coût du verrou, énoncé plutôt que caché.** L'ordre de la chaîne est aujourd'hui sérialisé par `pg_advisory_xact_lock(hashtext('ekanbonou.audit_chain'))`. Ce verrou est de portée **transaction** : il est détenu jusqu'au `COMMIT` de la transaction **métier** appelante. Toute transaction écrivant un événement de classe (a) sérialise donc l'ensemble du système sur sa propre durée. À l'échelle visée — plusieurs millions de mouvements, pic d'AG, temps de réponse < 3 s — c'est le goulot d'étranglement structurel du socle, et il n'est pas contournable par de l'optimisation applicative.
   >
   > **HYPOTHÈSE A VALIDER (arbitrage architecte-logiciel + `architecte-donnees`)** — Trois conceptions tiennent la propriété « chaîne sans trou ni fourche » ; une seule doit être retenue avant la charge du sprint 2. Destinataire : `architecte-logiciel`. Impact si non tranchée : effondrement du débit d'écriture au pic d'AG.
   > **(i) Statu quo** — verrou consultatif transactionnel. Correct, simple, sérialise tout. Acceptable si le débit d'événements de classe (a) reste sous ~50/s.
   > **(ii) Chaînage différé** — l'`INSERT` métier n'écrit que `seq` et `canonical_payload` (aucun verrou) ; un **job unique** (un seul exécutant, verrou de session, pas de transaction métier derrière) calcule `previous_hash`/`hash` par lot. La transaction métier reste courte ; la fenêtre non chaînée est bornée par la période du job et surveillée.
   > **(iii) File transactionnelle** — l'événement est écrit dans `pgmq` **dans la transaction métier** (ADR-008) et le chaînage est effectué par le consommateur unique. L'accusé de prise en charge est transactionnel, donc aucune perte silencieuse ; l'ordre est celui de la file.
   > Dans les cas (ii) et (iii), un **compteur d'événements attendus** par flux est comparé au nombre d'événements chaînés : c'est ce compteur, et non le seul chaînage, qui permet de détecter une perte. Le fire-and-forget sans compteur reste interdit pour la classe (a).
3. **Ancrage externe** — c'est la **seule** protection réelle contre l'administrateur système, qui peut sinon reconstruire une chaîne complète. Job `pg_cron` horaire : racine de Merkle de la période → signature **Ed25519** avec une clé privée détenue dans le KMS (hors de portée de l'exploitant) → publication de l'empreinte dans un bucket S3 en **Object Lock mode Compliance, rétention 10 ans** → envoi de l'empreinte horodatée par courriel au CAC et au responsable conformité → optionnellement contre-signature **RFC 3161** auprès d'une autorité d'horodatage. Les ancres sont lisibles par tout actionnaire (`audit.chain_anchors`), ce qui rend la preuve vérifiable par n'importe qui.

### 7.5 Procédure de vérification d'intégrité

1. `select count(*) from audit.verify_chain(1, null) where not valid;` → **0** attendu (la fonction est bornée par `seq`, pas par date : une borne temporelle ne prouve rien sur une chaîne, seule la continuité de séquence le fait).
2. Recalculer la racine de Merkle des périodes couvertes et comparer aux valeurs de `audit.chain_anchors`.
3. Vérifier la signature Ed25519 de chaque ancre avec la clé publique de la société (publiée dans les statuts numériques et sur la page de vérification).
4. Vérifier que l'objet correspondant existe bien dans le bucket WORM avec sa date de dépôt.
5. Comparer avec les copies reçues par courriel par le CAC.
6. Toute divergence ⇒ incident de sécurité de niveau 1, notification APDP à évaluer sous 24 h.

Exécution : automatique quotidienne (job + alerte SIEM sur échec) et manuelle par le CAC avant l'AGO annuelle.

### 7.6 Accès du commissaire aux comptes

- **Compte nominatif**, jamais partagé entre les collaborateurs du cabinet. TOTP obligatoire.
- Rôle borné dans le temps par `authz.user_roles.valid_until` aligné sur la durée du mandat, expiration automatique.
- Périmètre **strictement en lecture**, mais étendu : registre, mouvements, PV, feuilles de présence, procurations, journaux (art. 718 : « à toute époque de l'année », le secret professionnel ne lui est pas opposable, art. 720).
- **Livrable annuel dédié** : export d'audit signé (CSV + JSON + manifeste SHA-256 + signature détachée) + résultat de `audit.verify_chain()` sur la période + ancres publiées correspondantes + export certifié du registre + **modèle de déclaration des dirigeants** attestant de la tenue conforme, à annexer à son rapport (art. 746-2).
- Accès en lecture à une **réplique restaurée à date**, pour vérifier un état passé sans toucher la production.
- **Méta-audit** : toute lecture de `audit.events` génère elle-même un événement — la curiosité d'un auditeur est visible.

### 7.7 Rétention des journaux

| Catégorie | En ligne | Puis | Total |
|---|---|---|---|
| `audit.events` (métier) | 24 mois | Archive WORM partitionnée par année (partitionnement déclaratif par RANGE sur `occurred_at`, détachement + export) | Durée de vie de la société + 10 ans |
| `audit.login_events` | 12 mois | Pseudonymisation des IP (`ip_truncated`, /24 ou HMAC) puis archive | 5 ans |
| `audit.chain_anchors` | Illimité | — | Illimité |
| Journaux techniques plateforme | 7 jours (Supabase) | Log Drain vers SIEM / S3 WORM | 12 mois |

> **Le partitionnement est un trou de RLS s'il n'est pas outillé.** Deux pièges, tous deux traités :
> - une table partitionnée a `relkind = 'p'` : un contrôle écrit `relkind = 'r'` ne la voit **pas**. Le bloc de contrôle final et le test pgTAP raisonnent donc sur `relkind in ('r','p')` ;
> - `ALTER TABLE ... ENABLE/FORCE ROW LEVEL SECURITY`, les `REVOKE` et les `GRANT` posés sur le **parent** ne se propagent **pas** aux partitions. Une requête adressée directement à `audit.events_2027` appliquerait la RLS de la partition, qui n'en aurait aucune : le journal d'audit — actif A5, seule preuve de tenue conforme art. 746-2 — deviendrait lisible de tout rôle disposant du moindre droit sur cette partition.
>
> Règle : **aucune partition n'est créée à la main.** La création passe par `audit.create_events_partition(p_year integer)` en `SECURITY DEFINER` (posée par le fichier de policies, `EXECUTE` révoqué de `public`, `anon` et `authenticated`), qui applique systématiquement `ENABLE` + `FORCE RLS`, les `REVOKE`, les `GRANT` ciblés et les policies du parent. Test pgTAP correspondant : « toute partition d'une table d'un schéma métier porte `relrowsecurity` **et** `relforcerowsecurity` ».
>
> **ANOMALIE ANO-2026-008 (destinataire : `architecte-donnees`)** — `audit.events` **n'est pas encore une table partitionnée** dans le schéma livré : c'est une table ordinaire. `audit.create_events_partition()` est donc pour l'instant une utilité **inerte**, qui ne pourra s'exécuter qu'après conversion de `audit.events` en table partitionnée par RANGE sur `occurred_at`. Tant que la conversion n'est pas faite, **la rétention de 24 mois en ligne annoncée dans le tableau ci-dessus n'est pas outillée** : il faut l'écrire plutôt que la laisser croire.

---

## 8. Vote électronique — spécification de sécurité

> **HYPOTHÈSE A VALIDER (bloquante — arbitrage client + conseil béninois)** — *Le vote électronique en séance pour un participant à distance est-il conforme à l'AUSCGIE ?* Destinataire : chef de projet + conseil OHADA. Échéance : avant le développement du moteur de vote (sprint 3). Impact si tranchée dans un sens ou dans l'autre : activation ou retrait d'une **exigence contractuelle explicite** du cahier des charges (§4.D « votes électroniques »).
>
> **Ce que le texte dit, sans extrapolation.**
> - **Art. 133-1** — le vote par correspondance est admis lorsque les statuts le prévoient, **y compris par courrier électronique**. Le vote exprimé par un moyen électronique est donc, en lui-même, connu du texte.
> - **Art. 133-2** — les associés participant à l'assemblée par visioconférence ou par tout autre moyen de télécommunication permettant leur identification sont **réputés présents** pour le calcul du quorum et de la majorité. Le texte ne prescrit **pas** que leur vote soit exprimé oralement.
> - **Art. 535 al. 3** — le procès-verbal mentionne les incidents techniques survenus lors d'une participation à distance ayant perturbé le déroulement de la séance. Cette mention n'aurait pas d'objet si le vote à distance n'était pas envisagé.
>
> **Ce que la première rédaction affirmait à tort.** Elle posait comme un fait établi que « l'AUSCGIE n'organise pas le vote purement électronique » et qu'« un bouton *voter* en séance pour un participant à distance n'est pas conforme », puis **supprimait une fonctionnalité commandée** sur ce fondement — sans marquer l'énoncé comme hypothèse, contrairement à toutes les autres questions juridiques incertaines du document. L'exigence d'un « vote oral saisi par le bureau » est une **restriction ajoutée par le document**, pas une règle de l'Acte uniforme. Un document de sécurité ne tranche pas une question de droit à la place du client.
>
> **Deux options, toutes deux implémentables, paramétrées par la clause statutaire** (`core.statutory_parameters`, versionné par `daterange`) et par les drapeaux d'assemblée `assembly.meetings.postal_vote_enabled` / `remote_participation_enabled` :
>
> | | **Option A — vote électronique en séance** | **Option B — vote oral saisi par le bureau** |
> |---|---|---|
> | Qualification retenue | Vote par correspondance **électronique** de l'art. 133-1, exprimé pendant la séance | Vote du participant réputé présent (art. 133-2), constaté par le bureau |
> | Support en base | `assembly.ballots.channel = 'REMOTE_ELECTRONIC'` (valeur à ajouter au `CHECK`) | `assembly.ballots.channel = 'REMOTE_ORAL'` (**déjà** dans le schéma) |
> | Condition d'activation | Clause statutaire visant expressément le vote par voie électronique | Clause statutaire de participation à distance |
> | Preuve produite | Step-up AAL2 + `ballot_hash` signé + récépissé (8.2, 8.5) | Journal du bureau + enregistrement du canal audio + contreseing des scrutateurs |
> | Risque résiduel | Requalification du vote en séance en vote par correspondance hors délai statutaire | Aucun sur le fondement, mais dépendance à un opérateur humain en séance |
>
> **État du socle** : le schéma livré implémente **l'option B** (`channel in ('IN_SESSION','POSTAL','REMOTE_ORAL','PROXY')`). Passer à l'option A est une migration d'une valeur de `CHECK` et un écran, pas une refonte. **Tant que le client n'a pas tranché, l'option B reste active par défaut** — c'est le choix conservateur, pas le choix démontré.

### 8.1 Scellement des droits de vote

1. Calcul des droits à la **record date** (jour de l'assemblée, ou J-3 ouvrés à 00h00 heure locale si les statuts le prévoient — `meetings.record_date_rule`, art. 541), par `registry.voting_rights_asof(p_company_id, p_as_of)` à partir du rejeu du registre. Il n'existe **pas** de table de droits de vote : la fonction est la source, son résultat figé est l'`electorate_hash`.
2. Exclusions automatiques : actions auto-détenues (art. 542), actions en défaut de libération plus d'un mois après MED (`registry.payment_defaults`, art. 775), actions de préférence sans droit de vote (art. 778-1).
3. Droit de vote double : compteur d'ancienneté d'inscription nominative par lot (2 ans, art. 544/752), réinitialisé sur tout transfert de propriété ou conversion, **sauf** succession, liquidation de communauté et donation au conjoint ou parent au degré successible (art. 545).
4. Bases de quorum **distinctes** : AGO sur les actions **ayant droit de vote** (art. 549) ; AGE et assemblée spéciale sur **les actions** (art. 553, 556). Tracé résolution par résolution dans `assembly.quorum_computations` (`basis in ('VOTING_SHARES','ALL_SHARES')`, `snapshot_sha256` rejouable en contentieux).
5. Exclusions **par résolution** et non par assemblée (`assembly.vote_exclusions`) : cédant en agrément (art. 766), bénéficiaire d'une suppression de DPS (art. 587), vendeur d'un bien à la société dans les deux ans de l'immatriculation (art. 547).

#### 8.1.1 Routage des droits de vote en détention non simple — règle bloquante

La détention n'est pas toujours une pleine propriété. Le schéma modélise explicitement le démembrement, l'indivision et le nantissement ; **sans règle de routage, le scellement est incalculable**, et un droit de vote attribué à la mauvaise personne est un motif de contestation de la délibération. Le corps électoral est donc constitué **par compte-titres** (`registry.securities_accounts.right_nature`), jamais par personne.

| Situation | Source de la règle | Qui exerce la voix | Refus bloquant |
|---|---|---|---|
| Pleine propriété (`right_nature = 'PP'`) | — | Le titulaire du compte | — |
| **Démembrement, assemblée ordinaire** | `registry.dismemberments.vote_ago_holder` (défaut : `USUFRUCTUARY`) | La partie désignée par la colonne : usufruitier par défaut, nu-propriétaire si la convention enregistrée le prévoit | Ligne de démembrement absente ou incohérente avec les comptes `US`/`NP` ⇒ `DISMEMBERMENT_VOTE_UNRESOLVED` |
| **Démembrement, assemblée extraordinaire** | `registry.dismemberments.vote_age_holder` (défaut : `BARE_OWNER`) | Idem, nu-propriétaire par défaut | Idem |
| **Assemblée mixte** (`meeting_type = 'MIXED'`) | Les deux colonnes | Le routage s'applique **résolution par résolution** selon la nature (ordinaire / extraordinaire) de chaque résolution, jamais à l'assemblée entière | Résolution dont la nature n'est pas renseignée ⇒ scellement refusé |
| **Indivision** | `registry.undivided_ownerships.mandatary_party_id`, borné par `mandate_starts_on` / `mandate_ends_on` | Le **mandataire unique**, qui exerce **la totalité** des voix de l'indivision, **en bloc**. Les quotes-parts de `registry.undivided_shares` servent au partage du **dividende**, jamais au fractionnement des voix | Mandataire absent, ou mandat non valide **à la record date** ⇒ `UNDIVIDED_MANDATARY_MISSING` : la position est mise **en attente**, elle n'est **jamais** répartie en quotes-parts de voix ni ignorée |
| **Action nantie** | `registry.encumbrances.vote_exercised_by` (défaut : `GRANTOR`) | Le **propriétaire constituant** (art. 540). Le créancier nanti ne vote que si `vote_exercised_by = 'CREDITOR'` par convention écrite enregistrée | Grèvement actif (`released_on is null`) sans valeur explicite ⇒ défaut `GRANTOR`, jamais d'attribution au créancier par déduction |

Trois propriétés à tenir :

- **Le scellement échoue plutôt que d'inventer un votant.** Toute position dont le titulaire du droit de vote n'est pas résolu par une donnée enregistrée bloque l'opération `vote.rights.sealed` pour l'assemblée entière, avec la liste des comptes en cause. Une assemblée tenue sur un corps électoral partiellement deviné est contestable dans son intégralité.
- **La capacité est une donnée, jamais une déduction.** `assembly.attendance_entries.capacity` (`FULL_OWNER`, `USUFRUCTUARY`, `BARE_OWNER`, `UNDIVIDED_MANDATARY`, `AGENT`, `LEGAL_REPRESENTATIVE`) est écrite au scellement et reportée sur la feuille de présence : le PV dit **à quel titre** chaque voix a été exercée.
- **Un porteur multi-qualités reste un seul utilisateur.** Une même personne peut être plein propriétaire d'un bloc, usufruitière d'un deuxième et indivisaire d'un troisième : elle émet alors **un bulletin par compte de droits de vote**, jamais un bulletin agrégé. C'est la raison pour laquelle la portée RLS est `app.current_account_scope()` (tableau de comptes) et non un identifiant unique d'actionnaire.

6. Le résultat du calcul est validé en maker/checker, puis **scellé** : `assembly.meetings.electorate_hash` est publié **avant l'ouverture du scrutin**. Toute modification ultérieure est impossible sans nouvel événement d'audit et nouveau scellement.

### 8.2 Non-répudiation d'un bulletin

- **Step-up AAL2 obligatoire au moment du vote** : OTP frais < 5 min ou TOTP.
- `ballot_hash = sha256(previous_hash || resolution_id || voter_token || choice || weight_votes || received_at)`, chaîné par `assembly.seal_ballot()` et contre-signé Ed25519 avec la clé de scrutin. Le hash porte le **jeton**, jamais l'identité : il reste vérifiable en mode secret.
- Conservation de la **preuve d'authentification associée**, du côté **émargement** et non du bulletin : `assembly.attendance_entries` porte `session_id`, `aal`, `ip`, `signed_at`, `signature_method`. C'est elle qui fonde la non-répudiation, pas le bulletin seul — et c'est précisément parce qu'elle est ailleurs que le secret tient.
- `received_at` en `timestamptz` avec `clock_timestamp()`, horloge serveur synchronisée NTP, `timestamp_token` RFC 3161 par lot pour la valeur probante. **En mode secret, la précision est tronquée et les bulletins sont publiés par lots mélangés** : une milliseconde suffit à ré-identifier un votant par corrélation temporelle avec l'émargement.
- Heures d'ouverture et de clôture décidées par le bureau, journalisées comme des opérations validées.

### 8.3 Anti-double-vote — l'unicité ne vit pas dans l'urne

La première rédaction posait `UNIQUE (meeting_id, resolution_id, voter_id)` **sur les bulletins**. C'était une contradiction structurelle : cette contrainte **exige l'identité dans l'urne**, donc détruit le mode secret que la section 8.4 prétend offrir. L'unicité est portée là où l'identité a le droit d'exister — l'émargement.

| Objet | Table | Identité | Contrainte d'unicité |
|---|---|---|---|
| **Qui** a le droit de voter et a émargé | `assembly.attendance_entries` | **Oui** : `party_id`, `capacity`, `principal_party_id`, `session_id`, `aal`, `ip` | `unique (meeting_id, party_id, capacity, principal_party_id)` — un émargement par qualité, ce qui gère le multi-comptes et le mandataire porteur de plusieurs procurations |
| **Comment** on a voté | `assembly.ballots` | **Aucune colonne d'identité.** Seulement `voter_token bytea` | `unique (resolution_id, voter_token)` |
| Correspondance des deux (mode **nominatif** seulement) | `assembly.ballot_identities(ballot_id, resolution_id, attendance_id)` | Indirecte, par l'émargement | `unique (resolution_id, attendance_id)` — **c'est elle** qui interdit le double vote en mode nominatif |

- En **mode secret**, `assembly.ballot_identities` n'a aucune ligne : le trigger `SECRET_BALLOT_IDENTITY_FORBIDDEN` refuse l'insertion dès que `resolutions.secret_ballot` est vrai. L'anti-double-vote repose alors sur l'**unicité de l'émargement** plus la remise d'**un seul jeton par électeur et par résolution**, et sur la concordance des cardinaux (`resolution_results.ballots_count = attendance_count`, contrainte en base).
- Écriture exclusivement par `assembly.cast_ballot()` en `SECURITY DEFINER`, transaction `SERIALIZABLE`, `SELECT ... FOR UPDATE` sur la ligne d'émargement.
- Fenêtre temporelle vérifiée dans la fonction (`received_at` entre l'ouverture et la clôture de la résolution) et statut d'assemblée `closed` bloquant toute écriture ultérieure.
- Table `assembly.ballots` immuable (`app.forbid_mutation()` en `BEFORE UPDATE OR DELETE`, posé par la migration de schéma). Un changement de sens est un **bulletin de remplacement versionné**, jamais un `UPDATE`.
- **Procuration et présence ne s'excluent pas.** La présence et l'émargement du mandant **valent révocation** du pouvoir pour les résolutions **non encore votées** ; les votes déjà exprimés par le mandataire restent acquis et l'incident est consigné au PV. Refuser le vote personnel d'un actionnaire présent au motif qu'il avait donné pouvoir serait un **refus de droit de vote**, cause de nullité de la résolution.

> **HYPOTHÈSE A VALIDER** — La règle de préséance entre vote par correspondance et vote en séance n'est pas tranchée par l'AUSCGIE. Elle doit être fixée par le règlement de l'assemblée. Implémentation : une seule expression retenue, l'annulation du bulletin de correspondance intervenant **avant** l'ouverture du scrutin — c'est une règle de **priorité**, pas une interdiction croisée.

### 8.4 Secret du vote et auditabilité

En SA OHADA le vote est normalement **nominatif** (feuille de présence, PV) : c'est le mode par défaut, et il maximise l'auditabilité. Un mode secret est paramétrable **par résolution** (`assembly.resolutions.secret_ballot`, élections d'organes, si les statuts l'exigent). Le secret est alors **structurel**, pas déclaratif :

- `assembly.attendance_entries` prouve **QUI** a voté et avec combien de voix ;
- `assembly.ballots(resolution_id, voter_token, choice | encrypted_choice, weight_votes, channel, received_at, previous_hash, hash)` enregistre **COMMENT** — et **ne porte aucune colonne d'identité**, ni `party_id`, ni `voter_shareholder_id`, ni clé étrangère vers l'émargement ;
- la correspondance entre les deux est un objet **séparé et conditionnel** (`assembly.ballot_identities`), **absent** en mode secret par trigger. Il n'y a donc rien à protéger par une simple permission : la donnée n'existe pas ;
- le jeton `voter_token` est remis au votant et lui permet de **retrouver son propre bulletin** (vérifiabilité individuelle) sans révéler son identité à quiconque d'autre ;
- les deux tables sont scellées dans la **même chaîne de hachage** et leurs cardinaux doivent concorder, ce qui prouve l'exhaustivité sans révéler le lien ;
- interdiction absolue de logger les payloads de bulletin ; revue de code obligatoire sur ce module.

> **Ce que la séparation des rôles ne peut pas faire, et pourquoi ce n'est pas grave ici.** Une relecture demandait deux permissions disjointes — l'une sur l'émargement, l'autre sur le dépouillement — avec une contrainte en base interdisant qu'un même rôle porte les deux. **C'est inapplicable en SA OHADA** : l'art. 533 confie *au même bureau* la tenue de la feuille de présence et le dépouillement ; le président et les scrutateurs sont, par construction légale, compétents sur les deux. Une contrainte les séparant rendrait le bureau incapable de tenir la séance.
>
> La garantie ne repose donc pas sur une séparation de permissions qui serait contra legem, mais sur le fait que **la donnée à protéger n'existe pas** : `assembly.ballots` ne porte aucune colonne d'identité, et `assembly.ballot_identities` est vide par trigger en mode secret. Un dépouilleur disposant de tous les droits de lecture de l'assemblée ne peut pas relier un bulletin à un votant, parce qu'il n'y a aucune ligne à lire. Une séparation de droits sur une table qui contiendrait le lien serait, elle, purement déclarative — c'était précisément le défaut de la première rédaction, qui plaçait `voter_shareholder_id` à côté de `ballot_token`.

**Ce que lisent les policies, précisément** : la lecture des bulletins et de la table de correspondance exige **cumulativement** (a) une résolution **non secrète**, (b) un scrutin **clos** (`status in ('closed','adopted','rejected')`), (c) `vote.count.official`, `vote.recount.verify` ou `audit.log.read`. En mode secret, **aucun profil, sans exception**, ne lit une ligne de `assembly.ballots` : seuls les agrégats de `assembly.resolution_results` sont ouverts.

### 8.5 Preuve remise à l'actionnaire

Récépissé PDF généré immédiatement : assemblée, résolution(s), nombre de voix exprimées, horodatage, `ballot_hash`, QR code encodant ce hash. Signé PAdES si un prestataire de confiance est disponible, sinon signature détachée Ed25519 + certificat de la société publié. Confirmation SMS/e-mail mentionnant **uniquement l'empreinte, jamais le sens du vote**. Page publique de vérification : la saisie d'une empreinte confirme la présence du bulletin dans l'urne scellée, sans divulguer le sens en mode secret.

### 8.6 Dépouillement et recomptage

**Deux actes distincts, deux permissions distinctes, deux profils distincts.**

| Acte | Nature | Permission | Qui |
|---|---|---|---|
| **Dépouillement officiel** | **Écriture** : il produit les résultats opposables, consignés au PV (art. 535) | `vote.count.official` | Le **bureau de l'assemblée** — président, deux scrutateurs, secrétaire (art. 533). **Jamais le CAC** |
| **Recomptage de vérification** | **Lecture** : fonction pure, aucun résultat officiel écrit | `vote.recount.verify` | CAC, huissier, responsable conformité |

Confier au commissaire aux comptes l'exécution de l'opération qu'il est chargé de contrôler détruirait son indépendance et contredirait le cahier des charges §3, qui en fait un profil de **consultation seule**. La première rédaction lui accordait « Lancer le dépouillement » : c'est corrigé, en matrice (§2.6, R53) comme dans le catalogue de permissions.

`assembly.recount(p_meeting_id uuid)` est une **fonction pure et rejouable** : elle recalcule quorum, majorités et résultats à partir des bulletins bruts et renvoie un rapport avec la **racine de Merkle** des bulletins pris en compte. Les résultats officiels sont stockés avec cette racine (`assembly.resolution_results.merkle_root`). Le CAC ou l'huissier relance la fonction et compare les racines : toute divergence est immédiatement détectable, sans qu'aucune écriture n'ait eu lieu.

**Export d'urne** remis à l'huissier : JSON des bulletins + manifeste SHA-256 + ancres horodatées + code source de la fonction de dépouillement, permettant un recomptage **hors du système**.

### 8.7 Feuille de présence et procès-verbal

- Feuille générée depuis le registre à la record date, avec les **quatre catégories** de l'art. 532 (présents, représentés, participants à distance identifiés, votants par correspondance — `attendance_entries.participation_mode`), emplacement d'émargement, annexe automatique des procurations et bulletins de correspondance.
- **Certification par les scrutateurs : étape bloquante.** L'art. 534 sanctionne **expressément par la nullité** des délibérations le défaut de certification de la feuille de présence par les scrutateurs. C'est la seule règle du dispositif dont l'inobservation emporte cette sanction, et il faut s'en tenir à ce qui est écrit : **il n'existe pas, dans l'AUSCGIE, de régime intermédiaire d'« annulabilité » attaché aux art. 532 et 533**. Hors disposition expresse de l'Acte uniforme, la nullité d'une délibération ne peut pas être prononcée (art. 244). La première rédaction affirmait le contraire — c'était une règle de droit inventée, insérée pour justifier une décision de conception. **ANO-2026-006** : le commentaire de `assembly.attendance_certifications` reprend la même erreur en base et doit être corrigé par `architecte-donnees`. Contrôle en base : `assembly.enforce_minutes_completeness()` exige **deux certifications de scrutateurs distincts** (`count(distinct scrutineer_party_id) >= 2`) avant tout passage du PV en `signed` ou `archived`, et `assembly.enforce_scrutineer_certification()` refuse toute certification émanant d'une partie qui n'est pas `meetings.scrutineer1_party_id` ou `scrutineer2_party_id` — le secrétaire de séance et le Secrétariat Général en sont exclus.

#### Les dix mentions de l'art. 535 — liste énumérée et testable

La première rédaction parlait de « onze mentions » sans jamais les énumérer, tout en en faisant un contrôle bloquant. Une règle bloquante dont la liste de référence n'est ni exacte ni écrite n'est pas implémentable par un développeur ni testable par la QA. L'article 535 en énumère **dix** :

| # | Code | Mention | Source de la donnée | Obligatoire |
|---|---|---|---|---|
| 1 | `DATE_LIEU` | Date et lieu de réunion | `meetings.scheduled_at`, `meetings.location` | Oui |
| 2 | `NATURE` | Nature de l'assemblée (ordinaire, extraordinaire, mixte, spéciale) | `meetings.meeting_type` | Oui |
| 3 | `MODE_CONVOCATION` | Mode de convocation | `minutes.convocation_mode`, recoupé avec `convocations.channel` | Oui |
| 4 | `ORDRE_DU_JOUR` | Ordre du jour | `assembly.agenda_items` | Oui |
| 5 | `BUREAU` | Composition du bureau | `minutes.bureau_composition`, recoupé avec `meetings.chair/secretary/scrutineer1/scrutineer2_party_id` | Oui |
| 6 | `QUORUM` | Quorum | `minutes.quorum_statement`, recoupé avec `assembly.quorum_computations` | Oui |
| 7 | `RESOLUTIONS` | Texte des résolutions soumises au vote | `assembly.resolutions` → `minutes.body` | Oui |
| 8 | `RESULTATS` | Résultat des votes **pour chaque résolution** | `assembly.resolution_results` (une ligne par résolution, contrôlée par existence) | Oui |
| 9 | `DOCUMENTS` | Documents et rapports présentés à l'assemblée | `minutes.documents_presented` | Oui |
| 10 | `DEBATS` | Résumé des débats | `minutes.debates_summary` | Oui |
| + | `INCIDENTS` | Incidents techniques d'une participation à distance (art. 535 **al. 3**) | `minutes.incidents_statement` | Oui **si** `assembly.technical_incidents` porte au moins une ligne pour l'assemblée |

Clôture refusée tant qu'une de ces mentions est vide (`MINUTES_INCOMPLETE`, avec la liste nominative des mentions manquantes dans le message). S'y ajoutent deux obligations distinctes de l'art. 135, également contrôlées : **signature par les membres du bureau** (`assembly.minutes_signatures`) et **archivage au siège social** du PV avec la feuille de présence et ses annexes ; le PV est établi **sans blanc ni altération**, d'où l'immuabilité en statut `signed` / `archived` (`MINUTES_IMMUTABLE`), toute correction passant par un **PV rectificatif versionné**.

### 8.8 Procurations

`assembly.proxies(id, meeting_id, second_meeting_id, principal_party_id, agent_party_id, meeting_type_covered, signed_on, document_hash, document_id, valid_from, valid_until, revoked_at, status)`, plus `assembly.proxy_resolutions` pour un mandat à portée partielle.

**Ce qui a été retiré, et pourquoi.** La première rédaction érigeait en **contrôle bloquant** la « présence littérale de la formule *Bon pour pouvoir* », rattachée à l'art. 538. L'article 538 traite de la représentation de l'actionnaire par un mandataire de son choix et du nombre de pouvoirs qu'une même personne peut détenir ; **il n'impose aucune formule sacramentelle**. « Bon pour pouvoir » est une convention de rédaction héritée du droit civil français, pas une mention légale OHADA. Un contrôle bloquant sur cette formule aurait rejeté automatiquement des procurations parfaitement valables — donc faussé le quorum, donc fragilisé la validité même des délibérations qu'il prétendait sécuriser. Si Ekanbonou SA souhaite la formule, elle est traitée en **avertissement non bloquant**, activable par un paramètre statutaire (`core.statutory_parameters`), jamais en motif de rejet.

> **ANOMALIE ANO-2026-004 (destinataire : `architecte-donnees`)** — `assembly.proxies` porte encore la contrainte `proxies_mandate_form check (status <> 'validated' or bon_pour_pouvoir)`. Elle est **hors de ma zone de propriété** : une contrainte de table ne se retire pas depuis un fichier de policies. Tant qu'elle est en base, une procuration valable sans la formule est rejetée au moment de sa validation, et le quorum en est faussé. À convertir en avertissement paramétrable.

Contraintes **réellement** vérifiables, toutes implémentées dans `assembly.enforce_proxy_mandate()` :

| Règle (art. 538) | Contrôle | Code d'erreur |
|---|---|---|
| Le mandat vaut pour **une seule assemblée** | `meeting_id` obligatoire | — |
| ou pour **deux** assemblées, une ordinaire **et** une extraordinaire | `second_meeting_id` ; les deux ne peuvent être de même nature | `PROXY_TWO_MEETINGS_KIND` |
| tenues **le même jour ou dans un délai de sept jours** | écart de dates ≤ 7 jours | `PROXY_TWO_MEETINGS_WINDOW` |
| Cohérence entre la nature d'assemblée visée par le mandat et l'assemblée concernée | `meeting_type_covered` vs `meetings.meeting_type` (sauf mandat `MIXED`) | `PROXY_SCOPE_MISMATCH` |
| Antériorité de la signature | `signed_on <= meetings.scheduled_at::date` | `PROXY_SIGNED_AFTER_MEETING` |
| Le mandataire n'est pas le mandant | `principal_party_id <> agent_party_id`, en `with check` de policy **et** en contrainte | — |
| Reconduction de plein droit pour les assemblées successives convoquées avec le **même ordre du jour** | comparaison des `agenda_items` de l'assemblée suivante ; reconduction proposée, jamais imposée silencieusement | — |

- Identification du mandant et du mandataire, date, mandat signé téléversé, `document_hash` figé, objet stocké chiffré dans le bucket `documents`.
- **Authenticité, pas seulement validité** : la procuration est enregistrée soit en self-service par le mandant sous step-up, soit en opération maker/checker avec pièce justificative signée, soumetteur ≠ validateur, **et ni l'un ni l'autre ne pouvant être le mandataire désigné**. Notification immédiate au mandant sur son canal.
- Validation maker/checker par le secrétariat **avant** l'ouverture du scrutin ; révocation possible jusqu'à une heure limite paramétrable, et de plein droit par l'émargement du mandant (8.3) ; chaque étape journalisée.
- Toute procuration acceptée alimente automatiquement la feuille de présence (`participation_mode = 'REPRESENTED'`, `proxy_id` obligatoire) et le calcul de quorum.

---

## 9. Sauvegarde, PITR et plan de reprise

### 9.1 Cibles

| Indicateur | Cible | Justification |
|---|---|---|
| RPO base de données | **≤ 5 min** | WAL archivé toutes les 2 min (WAL-G) |
| RTO base de données | **≤ 4 h** | Restauration PITR + vérifications métier |
| RTO système d'information complet | **≤ 24 h** | Base → Storage → Auth → API → front |
| Rétention PITR | 28 jours (self-serve, plan Pro) | Détection tardive d'une altération |
| Rétention sauvegardes logiques | 35 quotidiennes, 12 mensuelles, 10 annuelles | Alignement conservation OHADA |

### 9.2 Dispositif

1. **PITR Supabase** activé (add-on, plan Pro minimum), rétention portée à 28 jours.
   **Angle mort à documenter en ADR : le PITR ne couvre PAS Supabase Storage.** Une suppression des scans de pièces d'identité, des procurations et des PV serait irréversible sans le point 3.
2. **Sauvegarde logique indépendante** : `pg_dump --format=custom` quotidien depuis un runner isolé, chiffré avec `age` ou GPG vers la clé publique du RSSI, déposé dans un bucket S3 chez un **autre fournisseur** avec **Object Lock mode Compliance** (WORM non désactivable, même par le compte root). Règle 3-2-1.
3. **Synchronisation séparée de Storage** (`rclone` ou `aws s3 sync`) vers le même coffre.
4. **Coffre-fort documentaire à valeur probante** : statuts, PV, feuilles de présence, procurations, registres signés, rapports du CAC, exports d'urne. Pour chaque document : hash SHA-256, horodatage RFC 3161, signature Ed25519 du manifeste, Object Lock Compliance 10 ans minimum. Manifeste annuel signé remis au CAC.
5. **Les clés de chiffrement ne résident jamais chez le même fournisseur que les données chiffrées.**

### 9.3 Procédure de restauration testée

Exercice **trimestriel obligatoire, chronométré**, dans un projet Supabase vierge :

1. Restauration complète base + Storage à un point dans le temps choisi au hasard dans la fenêtre.
2. **Vérification de la chaîne de hachage d'audit** sur toute la période (`audit.verify_chain`) et comparaison aux ancres publiées.
3. **Contrôles métier automatisés** : somme des titres détenus = capital social ; somme des dividendes versés = montant déclaré ; nombre d'actionnaires ; cohérence des positions par rejeu des mouvements ; **test de déchiffrement** d'un échantillon de colonnes chiffrées (validation de la disponibilité des clés).
4. Anonymisation immédiate de l'environnement de test (`anon.anonymize_database()`).
5. Rapport signé conservé dans le coffre. Tout écart de RTO déclenche une action corrective tracée.

**Un backup non testé est réputé inexistant.**

### 9.4 Runbook de crise

Versionné dans `docs/`. Contenu : qui déclenche, composition de la cellule de crise, ordre de restauration (base → Storage → Auth → API → front), **mode maintenance** bloquant les écritures (`app.is_maintenance_mode()` vérifié par toutes les fonctions `SECURITY DEFINER` — voir la **limite** documentée en ANO-2026-007, §3.2 : sans table de paramètres, le drapeau n'est aujourd'hui qu'un GUC de session et le gel n'est pas activable durablement ; ce runbook n'est exécutable qu'une fois l'anomalie traitée), procédure de rejeu des opérations en attente, communication aux actionnaires, notification APDP si violation. MFA obligatoire sur l'organisation Supabase, SSO si disponible, suppression de projet sous double validation.

### 9.5 Restauration hors production

**Interdiction technique**, pas seulement organisationnelle : le script de restauration échoue si la base cible n'est pas la production et si `anon.anonymize_database()` n'a pas été exécuté. Aucun dump de production en clair ne descend en développement, en recette ou dans une branche Supabase.

---

## 10. Conformité données personnelles

### 10.1 Cadre et base légale

Loi n° 2017-20 du 20 avril 2018 portant code du numérique au Bénin, **Livre V**, modifiée par la loi n° 2020-35 du 6 janvier 2021. Autorité de contrôle : **APDP**.

| Finalité | Base légale |
|---|---|
| Tenue du registre des titres nominatifs, convocations, PV, dividendes | **Obligation légale** (AUSCGIE art. 146, 518, 525, 535, 746-1) |
| Gestion du compte et de l'espace actionnaire | Exécution du contrat / intérêt légitime |
| Sécurité, journalisation, lutte contre la fraude | Intérêt légitime + obligation légale |
| Vérification d'identité (KYC) | Obligation légale (dispositif LBC/FT UEMOA) |

**Formalité** : régime de la **déclaration préalable** (art. 405 et 407). L'APDP dispose de 2 mois pour répondre. Pour rester sur ce régime et éviter le régime d'**autorisation**, le projet **n'implémente ni reconnaissance faciale ni biométrie** pour le KYC. Déclaration déposée et accusée **avant toute mise en production avec des données réelles**.

Obligations associées : désigner et publier un **correspondant à la protection des données**, tenir un **registre des traitements**, publier une politique de confidentialité en français mentionnant l'APDP et les voies de recours.

**Sanctions encourues** (art. 460 et suivants) : traitement sans respect des formalités préalables — 1 à 10 ans d'emprisonnement et 10 à 100 millions FCFA d'amende ; simple négligence — 5 à 50 millions FCFA. Le tribunal peut ordonner l'effacement des données traitées. L'APDP peut mettre en demeure sous 8 jours, prononcer des sanctions pécuniaires, retirer l'autorisation et verrouiller les données.

### 10.2 Minimisation

**Collecté** : identité (nom, prénoms, date et lieu de naissance, nationalité), adresse, téléphone E.164, une pièce d'identité, un RIB de règlement, la position en titres, l'e-mail de secours.

**Non collecté** : profession, situation matrimoniale, photo, données de santé, données biométriques, numéro de carte bancaire, géolocalisation.

**Stocké en clair** : uniquement les 4 derniers caractères du RIB ; le reste chiffré (section 6.2).

**Interdiction du logging des payloads complets** : intercepteur NestJS avec **liste blanche** de champs.

> **HYPOTHÈSE A VALIDER** — L'e-mail de secours n'est pas exigé par le cahier des charges, qui prévoit e-mail *et* SMS. Il est ici jugé nécessaire comme second canal pour la réinitialisation de mot de passe et l'annulation d'un changement de numéro (section 4.6 et 4.7). À arbitrer avec le client.

### 10.3 Durées de conservation par catégorie

| Catégorie | Durée | Fondement |
|---|---|---|
| Registre des titres, mouvements, positions | **Illimitée** (jamais supprimé) | Art. 746-1, 746-2 AUSCGIE |
| PV d'assemblées, feuilles de présence, procurations | **Illimitée** | Art. 135, 526 AUSCGIE |
| Bulletins de vote et récépissés | **Illimitée** | Preuve de la validité des résolutions |
| États financiers, rapports du CAC, bordereaux de dividendes | Vie de la société + 10 ans | Conservation comptable OHADA |
| Scans de pièces d'identité | **5 ans après la fin de la relation**, puis suppression en ne conservant que le hash et les métadonnées de vérification | Minimisation |
| Coordonnées de contact (téléphone, e-mail, adresse) | Durée de la qualité d'actionnaire + 5 ans | Contentieux, dividendes non réclamés |
| Journaux de connexion | 12 mois puis pseudonymisation des IP, archive 5 ans | Sécurité + minimisation |
| Journaux d'audit métier | Vie de la société + 10 ans | Art. 746-2 |
| Comptes sans titres et inactifs | Anonymisation à 3 ans | Minimisation |

Mise en œuvre : colonne `retention_until` par table concernée + job `pg_cron` quotidien `purge.execute()` qui **anonymise et journalise** — jamais de `DELETE` sur une donnée du registre. L'anonymisation remplace nom, adresse, téléphone et pièce par un pseudonyme stable (`ACT-000123`) en préservant les montants pour l'intégrité comptable.

> **HYPOTHÈSE A VALIDER (importante)** — Une limite générale de conservation de **24 mois** est rapportée dans les commentaires du Livre V. Appliquée mécaniquement, elle détruirait des données dont la conservation est imposée par l'OHADA. Cette lecture doit être **confirmée par un conseil béninois** ; elle ne peut en tout état de cause primer sur une obligation légale de conservation. La politique ci-dessus doit être validée avant mise en production.

### 10.4 Droits des personnes

| Droit | Mise en œuvre |
|---|---|
| Accès | Self-service « Mes données » : génération asynchrone d'une archive (JSON + PDF lisible), livrée par URL signée 15 min, sous step-up OTP, journalisée |
| Rectification | Demande en ligne → validation secrétariat (maker/checker) car le registre est opposable |
| Effacement | **Refusé pour les données du registre** : obligation légale opposable. Réponse type prérédigée expliquant le refus motivé et proposant rectification et limitation |
| Opposition / limitation | Back-office « demandes DPO » avec traçage |
| Portabilité | Couvert par l'archive JSON du droit d'accès |
| Délai de réponse | **30 jours**, extensible à **60 jours** motivés ; rappel automatique à J+20 |

### 10.5 Sous-traitants

| Sous-traitant | Rôle | Localisation | Point d'attention |
|---|---|---|---|
| Supabase | Hébergement base, Auth, Storage | Hors Bénin (voir 10.7) | Contrat de sous-traitance, DPA, région à figer en ADR |
| Vercel | Hébergement frontend Next.js | Hors Bénin | Aucune donnée nominative persistée ; SSR en flux |
| Twilio (Verify + SMS) | OTP et notifications SMS | Hors Bénin | Le numéro de téléphone transite ; DPA obligatoire |
| Fournisseur SMTP | Notifications e-mail | Hors Bénin | Aucun contenu nominatif sensible dans les messages |
| AWS KMS (ou équivalent) | Gestion des clés | Hors Bénin | Ne détient aucune donnée personnelle, seulement des clés |
| Cloudflare | WAF, rate limiting | Réseau mondial | Traite des IP (donnée personnelle) |
| Fournisseur S3 WORM | Sauvegardes chiffrées | Hors Bénin | Ne reçoit que du chiffré |

Chaque sous-traitant doit faire l'objet d'un contrat écrit comportant les clauses de sécurité, de confidentialité, de notification de violation et d'interdiction de sous-traitance ultérieure sans accord.

### 10.6 Violation de données

Procédure écrite : détection (alerte SIEM) → **qualification en moins de 24 h** par le DPO et le RSSI → **information des personnes concernées sans délai** et notification à l'APDP → inscription au registre des violations → post-mortem. Modèles de notification prérédigés. Exercice de simulation annuel.

### 10.7 Transfert hors du Bénin — risque juridique à traiter honnêtement

**Fait** : Supabase n'a aucune région en Afrique de l'Ouest. Les données du registre d'Ekanbonou SA — donc l'identité, les coordonnées, les pièces d'identité et les positions en titres de personnes physiques béninoises — seront **hébergées hors du Bénin**, très probablement en Europe (`eu-west-3` Paris est la région la plus proche et la plus défendable) ou aux États-Unis selon le choix retenu. Il en va de même de Vercel, Twilio, Cloudflare et du coffre S3.

**Conséquence** : il s'agit d'un **transfert de données à caractère personnel vers l'étranger** au sens du Livre V. Il ne peut pas être passé sous silence.

Mesures obligatoires, dans l'ordre :

1. **Choisir la région consciemment** et l'inscrire dans une ADR (`docs/adr/`). Recommandation : `eu-west-3` (Paris) — encadrement RGPD, latence acceptable depuis Cotonou, argument défendable devant l'APDP.
2. **Déposer le formulaire de transfert vers l'étranger** auprès de l'APDP, avec la base légale : exécution du contrat **et** obligation légale OHADA de tenue du registre. Ce dépôt est distinct de la déclaration de traitement.
3. **Documenter les garanties** : chiffrement au repos et en transit, chiffrement en enveloppe des colonnes sensibles avec clés détenues hors du fournisseur d'hébergement, RLS, contrat de sous-traitance, engagement de notification de violation.
4. **Informer les actionnaires** dans la politique de confidentialité : mention explicite du pays d'hébergement, de la finalité et des droits.
5. **Préparer une réversibilité** : les migrations SQL versionnées dans `infra/supabase/migrations` et l'usage minimal de fonctionnalités propriétaires (hors Auth et Storage) permettent de reconstruire ailleurs, y compris sur un Supabase self-host hébergé au Bénin, si l'APDP l'exige.

> **HYPOTHÈSE A VALIDER (risque juridique réel)** — Nous n'avons **pas** vérifié si l'APDP publie une liste de pays reconnus comme offrant une protection adéquate, ni si une autorisation explicite (et non une simple déclaration de transfert) est exigée pour un hébergement hors zone. Ce point doit être tranché par un conseil béninois **avant** la mise en production. En cas de position restrictive de l'APDP, la seule alternative conforme est un **Supabase self-host** hébergé au Bénin ou dans un pays accepté — décision qui change l'architecture d'exploitation et doit être anticipée dès maintenant, pas découverte en recette.

---

## 11. Checklist avant mise en production

### Authentification et comptes
- [ ] `libphonenumber-js` épinglé avec métadonnées postérieures à novembre 2024, test unitaire prouvant l'acceptation d'un numéro béninois à 10 chiffres
- [ ] Script de migration des numéros 8 chiffres exécuté, rapport de non-conversion traité manuellement à 100 %
- [ ] Expiration OTP réglée à 300 s, fenêtre anti-renvoi 60 s
- [ ] Provider SMS = Twilio Verify (et non Messaging brut)
- [ ] Cloudflare Turnstile actif sur `signup`, `signin`, `recover`
- [ ] Politique de mot de passe : 12 caractères, 3 classes, HaveIBeenPwned activé
- [ ] Password Verification Attempt Hook déployé, comptage `user_id` + `hash(IP)`, soft lock vérifié
- [ ] MFA Verification Attempt Hook déployé
- [ ] Facteur MFA `phone` (SMS) désactivé
- [ ] TOTP enrôlé et vérifié pour les 6 comptes privilégiés nominatifs
- [ ] Codes de secours MFA générés et remis, table `mfa_backup_codes` alimentée
- [ ] Durées de session **projet** réglées sur la valeur la plus stricte, appliquée à **tous** les utilisateurs (JWT 900 s / inactivité 15 min / time-box 8 h) — il n'existe aucun réglage par rôle chez GoTrue, cf. §4.10
- [ ] Durcissement par rôle porté par NestJS et `authz.sessions` (contrôle `expires_at` / `last_seen_at` / `revoked_at` à chaque requête, `SESSION_EXPIRED`), testé
- [ ] Reset de mot de passe par OTP SMS seul **impossible** (test de non-régression)
- [ ] Reset : **aucun facteur fondé sur la connaissance** (n° d'actionnaire, date de naissance, 4 derniers caractères de pièce) — grep bloquant sur le parcours + test
- [ ] Parcours 1 fermé au-delà de 1 % du capital et pour les dirigeants ; bascule agent après 3 échecs, verrouillage self-service 24 h
- [ ] **Chemin direct vers GoTrue tranché** (option a proxy intégral / option b durcissement, §4.7 bis) et test CI : `PATCH /auth/v1/user {phone}` et `DELETE /auth/v1/factors/:id` avec un jeton actionnaire ⇒ échec
- [ ] Job de dormance (180 j) et de re-preuve (90 j) planifiés et testés
- [ ] Trigger `core.detect_phone_recycling()` actif sur `core.phone_history`, test : réapparition d'un numéro ⇒ `PHONE_NUMBER_RECYCLED`

### Autorisation et RLS
- [ ] `20260722000002_rls_policies.sql` réconcilié avec le schéma réel (83 tables, 9 schémas), bloc de contrôle final passant
- [ ] Garde-fou d'ordonnancement vérifié : appliquer les policies sur une base sans schéma ⇒ `SCHEMA_NOT_MIGRATED`, jamais un vert sur ensemble vide
- [ ] Bloc de contrôle final **rejoué en CI par un test pgTAP après TOUTES les migrations**, pas seulement dans la sienne
- [ ] Toutes les tables métier **et partitions** (`relkind in ('r','p')`) en `relrowsecurity` **et** `relforcerowsecurity`
- [ ] Aucune table métier sans policy, ni sans policy de **lecture**
- [ ] Aucun rôle capable de `LOGIN` membre de `app_writer` (`pg_auth_members` × `pg_roles.rolcanlogin`)
- [ ] Aucun `SECURITY DEFINER` du schéma `app` sans `search_path` fixé (`pg_proc.proconfig`)
- [ ] `set lock_timeout` présent en tête de chaque migration
- [ ] `information_schema.role_table_grants where grantee = 'anon'` renvoie 0 ligne
- [ ] Aucun rôle applicatif en `BYPASSRLS`
- [ ] Exposed schemas Supabase = `public` uniquement
- [ ] `app_backend` créé avec mot de passe hors dépôt, `NOINHERIT`, non superutilisateur
- [ ] Suite pgTAP couvrant chaque triplet (rôle, table, opération) — CI verte
- [ ] Tests IDOR automatisés sur 100 % des endpoints — CI verte
- [ ] `SupabaseAdminService` unique point d'usage de `service_role`, règle ESLint `no-restricted-imports` active
- [ ] Alerte SIEM sur usage de `service_role` hors fenêtre batch

### Séparation des pouvoirs
- [ ] Contraintes `submitted_by is not null`, `validated_by <> submitted_by` et `status <> 'validated' or validated_by is not null` présentes en base
- [ ] Trigger `registry.enforce_operation_actors()` actif : statut `submitted`/`validated`/`applied` **sans soumettant** ⇒ `MAKER_CHECKER_VIOLATION` (test pgTAP sans contexte d'appelant)
- [ ] Trigger d'interdiction d'auto-attribution de rôle actif **et fail-closed** : `INSERT` sur `authz.user_roles` sans `request.jwt.claims` ni `app.user_id` ⇒ exception
- [ ] **ANO-2026-007 close** : `core.operational_parameters` créée, versionnée, append-only, sous maker/checker ; seuils de seconde validation arrêtés par le conseil et **stockés en base**, `app.is_maintenance_mode()` rebranché dessus (aucune table `authz.settings` n'existe — les seuils vivent aujourd'hui en configuration NestJS, hors de la base)
- [ ] Workflow d'export de masse testé de bout en bout (demande → approbation par un tiers → livraison → marquage canari)

### Légalité des distributions (contrôles bloquants, §2.5)
- [ ] Refus si les états financiers de l'exercice ne sont pas approuvés par une AGO enregistrée (`profit_allocations.status = 'approved_by_ago'` avec `meeting_id` et `resolution_id`) — `DIVIDEND_WITHOUT_APPROVED_ACCOUNTS`
- [ ] Refus si `montant_distribué > bénéfice_distribuable` au sens de l'art. 143 (résultat + report bénéficiaire − pertes antérieures − réserves légales et statutaires)
- [ ] Refus si la **dotation à la réserve légale** de l'exercice n'est pas constatée alors que la réserve est inférieure au cinquième du capital — base de calcul = bénéfice **diminué des pertes antérieures**, jamais le résultat brut
- [ ] Refus si les capitaux propres après distribution deviennent inférieurs au capital augmenté des réserves non distribuables
- [ ] Blocage de l'ordonnancement au-delà de **9 mois** après la clôture, sauf référence d'ordonnance de prorogation renseignée (art. 146)
- [ ] Chaque refus émet `dividend.legal_check.failed` en sévérité `critical`, remontée DAF **et** PDG

### Chiffrement
- [ ] KMS externe provisionné chez un fournisseur différent de Supabase, KEK créée, escrow documenté
- [ ] Chiffrement en enveloppe opérationnel sur les colonnes **effectivement chiffrées** listées en 6.2 (`core.identity_documents.number_ciphertext`, `core.bank_accounts.account_ciphertext`, objets Storage), AAD vérifiée
- [ ] **ANO-2026-002 close** : `core.bank_accounts.holder_name` et `core.tax_profiles.tax_id` ne sont plus en clair
- [ ] **ANO-2026-003 close** : `create unique index on core.bank_accounts (account_bidx) where deleted_at is null` — sans lui, la détection de doublon de RIB annoncée en 6.4 n'existe pas
- [ ] Index aveugles HMAC créés avec contrainte `UNIQUE`, clé HMAC dans Vault/KMS
- [ ] Test de déchiffrement inclus dans la procédure de restauration
- [ ] `sslmode=verify-full` avec CA Supabase sur la connexion NestJS → Postgres
- [ ] Aucun bucket public, `getPublicUrl` absent du code (grep bloquant en CI)
- [ ] Pipeline quarantaine + ClamAV + aplatissement PDF + ré-encodage images opérationnel

### Journalisation
- [ ] `audit.events`, `audit.login_events` et `audit.chain_anchors` alimentés, `REVOKE UPDATE/DELETE/TRUNCATE` vérifié
- [ ] Triggers d'immuabilité testés sur les **trois** tables (tentative d'`UPDATE` ⇒ exception)
- [ ] **Régime d'audit tranché et implémenté** (§7.3) : liste fermée de classe (a) écrite **dans la transaction métier**, classe (b) en fire-and-forget — aucun événement de classe (a) en `try/catch`, contrôle de revue
- [ ] **Conception du chaînage arbitrée** (§7.4, options i/ii/iii) et mesurée en charge : le verrou consultatif transactionnel ne doit pas sérialiser le pic d'AG
- [ ] Compteur d'événements attendus par flux en place si le chaînage est différé ou mis en file
- [ ] Chaînage actif, `select count(*) from audit.verify_chain(1, null) where not valid` = 0, et **aucun trou de `seq`**
- [ ] Job `pg_cron` d'ancrage horaire actif, première ancre publiée en S3 Object Lock Compliance
- [ ] Clé Ed25519 de signature détenue dans le KMS, inaccessible à l'exploitant
- [ ] Log Drain vers SIEM configuré, compte de destination géré par une autre personne
- [ ] Méta-audit sur lecture de `audit.events` actif
- [ ] **ANO-2026-008 close** : `audit.events` convertie en table partitionnée par RANGE sur `occurred_at` (elle ne l'est pas dans le schéma livré) ; partitions créées **exclusivement** par `audit.create_events_partition()` ; test pgTAP : toute partition porte `relrowsecurity` **et** `relforcerowsecurity`

### Assemblées et vote
- [ ] Vote par correspondance et participation à distance **désactivés par défaut**, conditionnés au paramètre « clause statutaire présente » (`meetings.postal_vote_enabled`, `remote_participation_enabled`)
- [ ] **Arbitrage client obtenu par écrit sur le vote électronique en séance** (§8, option A ou B) — le module ne livre pas par défaut une restriction qui retire une exigence du cahier des charges
- [ ] Délai de convocation art. 518 **bloquant** : test « assemblée à J-14 sur première convocation ⇒ refus », « J-5 sur convocation suivante ⇒ refus », rang enregistré dans `meetings.convocation_rank`
- [ ] Canal de convocation légale contraint à la liste de l'art. 518 ; **aucune convocation par SMS possible** (test : valeur `SMS` refusée) ; consentement écrit préalable exigé pour `EMAIL`/`FAX`
- [ ] Scellement des droits de vote testé, `electorate_hash` publié avant ouverture
- [ ] **Routage démembrement / indivision / nantissement** testé (§8.1.1) : AGO à l'usufruitier, AGE au nu-propriétaire, indivision en bloc par mandataire, action nantie au constituant ; **mandataire absent ou mandat expiré ⇒ scellement refusé**, jamais de répartition en quotes-parts de voix
- [ ] Anti-double-vote porté par `unique (resolution_id, attendance_id)` sur `assembly.ballot_identities` et l'unicité de l'émargement — **aucune colonne d'identité sur `assembly.ballots`** (contrôle de schéma bloquant)
- [ ] Mode secret : `SECRET_BALLOT_IDENTITY_FORBIDDEN` testé ; aucun profil ne lit une ligne de `assembly.ballots` en scrutin secret
- [ ] `vote.count.official` **non seedée** sur `AUDITOR` et `SYSTEM_ADMIN` (requête sur `authz.role_permissions` en CI) ; `vote.recount.verify` n'ouvre aucune écriture
- [ ] `assembly.cast_ballot()` en `SERIALIZABLE` avec `FOR UPDATE`, test de concurrence passé
- [ ] Certification de la feuille de présence par **deux scrutateurs distincts** bloquante (tests : PV non clôturable sans elle ; certification par le SG ou le secrétaire ⇒ `ATTENDANCE_CERTIFICATION_FORBIDDEN`)
- [ ] Gabarit de PV refusant la clôture si une des **dix** mentions de l'art. 535 est vide, plus l'al. 3 en cas d'incident technique
- [ ] Immuabilité du PV : `UPDATE` sur un PV **signé** ⇒ exception ; `UPDATE` sur un **brouillon** ⇒ succès
- [ ] Procurations : contrôles de l'art. 538 testés (fenêtre de 7 jours, natures distinctes, cohérence de portée) ; **aucun rejet fondé sur la formule « Bon pour pouvoir »**
- [ ] Dépouillement officiel refusé au CAC (`vote.count.official` non seedée sur `AUDITOR`) ; `assembly.recount()` rejouable, racines de Merkle identiques sur deux exécutions
- [ ] Export d'urne testé avec un huissier ou un tiers

### Front et PWA
- [ ] CSP à nonce sans `unsafe-inline` ni `unsafe-eval`, déployée d'abord en Report-Only puis en enforcement
- [ ] HSTS, `nosniff`, `Referrer-Policy`, `X-Frame-Options: DENY`, `Permissions-Policy`, COOP, CORP
- [ ] `Cache-Control: no-store` sur toutes les réponses nominatives
- [ ] Service worker : `NetworkOnly` sur `/api/*` et `*.supabase.co`, précache limité au shell
- [ ] Purge `caches` + `indexedDB` au logout vérifiée manuellement sur terminal partagé
- [ ] Jetons en cookies `HttpOnly` — aucun jeton dans `localStorage` (grep bloquant)
- [ ] Double-submit CSRF + vérification `Origin` et `Sec-Fetch-Site` sur toute mutation
- [ ] `dangerouslySetInnerHTML` interdit par ESLint ; DOMPurify sur tout contenu riche
- [ ] Échappement des formules dans les exports CSV (`=`, `+`, `-`, `@`)
- [ ] Bandeau déconseillant l'installation de la PWA sur un terminal partagé
- [ ] Kill switch de service worker versionné et testé

### Sauvegarde et reprise
- [ ] PITR activé, rétention 28 jours
- [ ] ADR documentant que le PITR ne couvre pas Storage
- [ ] `pg_dump` quotidien chiffré vers un second fournisseur en Object Lock Compliance
- [ ] Synchronisation Storage vers le même coffre
- [ ] **Premier exercice de restauration complet réalisé, chronométré, rapport signé archivé**
- [ ] Contrôles métier post-restauration automatisés (somme des titres = capital social)
- [ ] Restauration de dump en clair hors production **techniquement impossible** (script qui échoue)
- [ ] Runbook de crise versionné et relu par le PDG
- [ ] MFA obligatoire sur tous les comptes de l'organisation Supabase

### Conformité
- [ ] Déclaration APDP déposée **et accusée**
- [ ] Formulaire de transfert vers l'étranger déposé, région d'hébergement figée en ADR
- [ ] Position d'un conseil béninois obtenue par écrit sur : (i) le transfert hors Bénin, (ii) la limite de conservation de 24 mois, (iii) la validité de la signature électronique des écritures du registre (art. 746-1 + droit numérique béninois), (iv) la prescription des dividendes non réclamés
- [ ] Correspondant à la protection des données désigné et publié
- [ ] Registre des traitements tenu
- [ ] Politique de confidentialité publiée en français, mentionnant l'APDP et les voies de recours
- [ ] Contrats de sous-traitance signés avec Supabase, Vercel, Twilio, Cloudflare, fournisseur S3
- [ ] Procédure de violation de données écrite, modèles de notification prêts
- [ ] Anonymisation automatique des environnements dev et recette opérationnelle
- [ ] Aucune PII de production dans les documents du dépôt (contrôle manuel + gitleaks)

### Général
- [ ] gitleaks en pre-commit **et** en CI bloquante, aucun secret dans le dépôt
- [ ] Secrets dans AWS Secrets Manager ou Doppler, GitHub Actions via OIDC (pas de PAT longue durée)
- [ ] Inventaire des secrets dans `docs/adr` avec propriétaire et date de dernière rotation
- [ ] Pipeline CI `typecheck → lint → test → pgTAP → IDOR` actif dès la première branche
- [ ] **Test d'intrusion externe réalisé**, ciblé sur l'espace actionnaire (IDOR, escalade de privilèges, export) et sur les parcours d'authentification et de récupération de compte ; toutes les vulnérabilités critiques et élevées corrigées et re-testées
