# ADR-005 — Authentification par téléphone + mot de passe

| | |
|---|---|
| Statut | **Accepté — révisé le 2026-07-22** (révision r2 : parcours OTP-seul verrouillé en configuration, réinitialisation sans facteur de connaissance, règle AAL2 réécrite, durée de session unique, throttler sans Redis) |
| Date | 2026-07-22 |
| Décideurs | Architecture Ekanbonou SA |
| Lié à | ADR-006, ADR-011, ADR-012 |

## Contexte

Le cahier des charges impose l'identification par **numéro de téléphone et mot de passe** (exigence 5). Ce choix est adapté au contexte béninois : taux de bancarisation modéré, adresse e-mail non universelle, pénétration mobile élevée.

Il pose cependant trois problèmes durs :

1. **Le numéro de téléphone n'est pas une identité stable.** Les opérateurs recyclent les numéros dormants. Sur une base d'actionnaires partiellement inactive, à horizon 3 à 5 ans, la probabilité qu'un numéro soit réattribué à un tiers est élevée. Un tiers héritant du compte hérite d'une position en titres.
2. **Le Bénin est passé de 8 à 10 chiffres le 30 novembre 2024** (ajout du préfixe `01`, tous opérateurs). Tout numéro importé d'un registre papier au format `+2299XXXXXXX` est obsolète et, mal normalisé, peut désigner **le numéro de quelqu'un d'autre**.
3. **Le NIST SP 800-63B-4 classe l'OTP par SMS en authentificateur restreint**, en citant nommément la réattribution de numéros (SIM swap, portabilité, recyclage).

Par ailleurs, GoTrue n'effectue **aucune normalisation pays-consciente** : il valide seulement `^[1-9][0-9]{1,14}$` après suppression du `+`. La normalisation E.164 est entièrement à la charge de l'application.

## Décision

**Le téléphone est un moyen de connexion, jamais un moyen d'identification.**

### 1. Séparation identité / identifiant

La clé d'identité métier est `core.parties.id` (**UUID v4**, `gen_random_uuid()`), rattachée à un dossier KYC. `auth.users.phone` est un **identifiant de connexion révocable**. Le lien entre les deux est porté par `authz.user_accounts (id, auth_user_id, party_id, ...)` et historisé par `core.phone_history (party_id, e164, valid_from, valid_until, reason)`.

**Type d'identifiant : UUID v4, pas v7.** La révision r1 imposait l'UUID v7 sur la clé d'identité, sur `audit.events.id` et sur les identifiants exposés en API, alors que le seul générateur cité partout ailleurs — et employé sur les 60+ tables du schéma livré — est `gen_random_uuid()`, qui produit un **v4**. PostgreSQL 17, version imposée par les décisions actées, **ne fournit aucune fonction `uuidv7()` native** (elle n'apparaît qu'en PostgreSQL 18) et aucun document ne désignait l'extension ou la fonction applicative qui l'aurait remplacée : l'exigence était non implémentable. Elle est **abandonnée**. Corollaire assumé : on perd la localité d'insertion des index sur les tables à fort débit ; la compensation est déjà en place là où elle compte — `audit.events` et `registry.movement_lines` sont ordonnés par une **identité `bigint` monotone**, et les balayages temporels passent par un index **BRIN** sur l'horodatage. Cette décision est répercutée dans ADR-009 §1 et dans `01-architecture.md` §10.5.

### 2. Normalisation E.164 — utilitaire unique

`packages/shared/src/phone.ts`, `libphonenumber-js` épinglé à une version dont les métadonnées sont **postérieures à novembre 2024**. `parsePhoneNumberFromString(input, 'BJ')`, rejet si `getType()` n'est ni `MOBILE` ni `FIXED_LINE_OR_MOBILE`, stockage de `.number` uniquement. Tests unitaires obligatoires sur les cas pièges : ancien format 8 chiffres, `0197XXXXXXX`, `00229…`, espaces, tirets. Migration one-shot des imports existants avec **rapport d'exception traité manuellement** — aucun rattrapage automatique en cas de doute.

### 3. Défense en profondeur contre le recyclage de numéro

| Mécanisme | Règle |
|---|---|
| Re-preuve périodique | `core.contact_points.verified_at` ; OTP obligatoire tous les 90 jours et avant toute action sensible |
| Dormance | aucune connexion réussie depuis 180 jours → statut `self_service_gele` ; la reconnexion exige un **re-KYC agent** sous maker/checker, jamais un simple OTP |
| Historique | si un numéro déjà vu réapparaît pour un autre actionnaire : alerte et blocage automatique |
| Liaison au dispositif | `device_id` persistant + famille de refresh tokens ; nouveau dispositif + OTP seul → step-up |
| Réconciliation | campagne SMS de vie trimestrielle ; injoignable ou non attribué → `phone_stale` |

### 4. Politique de mot de passe et anti-bruteforce

- Longueur minimale 12, classes lettres + chiffres + symboles, **protection contre les mots de passe compromis** (HaveIBeenPwned, plan Pro). Pas de rotation périodique imposée (contre-productif, NIST 800-63B). Blocage applicatif des mots de passe contextuels (nom de la société, numéro de téléphone, numéro d'actionnaire).
- Cloudflare Turnstile sur `signup`, `signin`, `recover`.
- **Password Verification Attempt Hook** en PL/pgSQL alimentant `audit.login_events` : 5 échecs en 15 min → **soft lock** (CAPTCHA + OTP obligatoires), backoff 1/5/15/60 min, 10 échecs en 24 h → intervention agent. Clé de comptage **combinée `user_id` + `hash(IP)`** : le hook s'exécute sur des requêtes non authentifiées, un comptage par compte seul permettrait à un attaquant de verrouiller volontairement un actionnaire.
- **MFA Verification Attempt Hook** : 5 codes TOTP faux → invalidation du challenge et déconnexion.
- Les quotas Supabase étant par projet (1 800 req/h sur `/token`) et non par compte, ils sont inopérants contre un bruteforce ciblé : doublés par Cloudflare Rate Limiting (`/auth/v1/token` 10/min/IP, `/auth/v1/otp` 3/min/IP et 10/jour/numéro) et, côté NestJS, par `@nestjs/throttler` **adossé à Postgres** (compteur glissant dans `authz.rate_limits`, `ON CONFLICT DO UPDATE`, purge par `pg_cron`).

  **Aucun Redis.** La révision r1 adossait le throttler à Redis, c'est-à-dire introduisait sur le chemin critique de l'authentification un second système de persistance — dont l'élimination est précisément l'argument décisif d'ADR-008 pour rejeter BullMQ. Ce Redis n'apparaissait ni dans la vue conteneurs C4 (`01-architecture.md` §3), ni dans le tableau des environnements (§7.1), ni dans le chiffrage d'infrastructure d'ADR-012 §2, ni dans la liste des SPOF, ni dans le calcul de disponibilité composée : un composant ni déployé, ni budgété, ni surveillé, ni pris en compte. Le besoin réel est de quelques centaines d'écritures par minute au pic — Postgres l'absorbe sans discussion, et le compteur bénéficie du PITR, de la RLS et de la même surveillance que le reste.

### 4 bis. Configuration GoTrue verrouillée — le parcours OTP-seul est fermé

Écarter la connexion passwordless **en argumentation** (cf. Alternatives écartées, « Magic link SMS sans mot de passe ») ne l'empêche pas techniquement. GoTrue expose `signInWithOtp` / `POST /auth/v1/otp` **dès que le fournisseur téléphone est activé** : le parcours OTP-seul reste ouvert par défaut, à côté du parcours mot de passe. Or toutes les défenses anti-recyclage du §3 (re-preuve 90 j, gel 180 j, historique, liaison au dispositif) portent sur des mécanismes **applicatifs qui ne sont pas sur ce chemin**. Un attaquant en possession d'un numéro recyclé se connecterait directement par l'endpoint OTP, sans mot de passe — exactement le scénario que cet ADR déclare rédhibitoire — et le durcissement du §6 sur la réinitialisation deviendrait sans objet, puisqu'il n'y aurait plus rien à réinitialiser.

Contraintes de configuration **fermes**, au même rang normatif que les règles applicatives :

| Réglage | Valeur imposée | Motif |
|---|---|---|
| Fournisseur téléphone | activé | exigence 5 du cahier des charges |
| Inscription passwordless (`ENABLE_PHONE_SIGNUP` en libre-service) | **désactivée** — création de compte uniquement par onboarding assisté (canal 3, cf. §6 et `01-architecture.md` §5.3) | un compte d'actionnaire ne se crée pas par auto-inscription |
| `signInWithOtp` / `POST /auth/v1/otp` avec `type` de connexion | **interdit** | c'est le parcours OTP-seul |
| `POST /auth/v1/otp` | autorisé **uniquement** pour `phone_change` et pour la vérification post-authentification (step-up), filtré au niveau Cloudflare | ces deux usages supposent une session déjà authentifiée |
| Facteur MFA `phone` | désactivé (TOTP seul) | authentificateur restreint au sens NIST |
| `JWT expiry` du projet | **3 600 s** (cf. §5) | paramètre **global au projet**, une seule valeur possible |

Deux vérifications automatisées, bloquantes en CI, au même titre que les tests pgTAP :

1. **Test e2e de non-régression** : `signInWithOtp` sur le numéro d'un actionnaire existant doit retourner un **refus**. Un succès casse la CI.
2. **Contrôle de dérive de configuration** : lecture de la configuration effective du projet Supabase (Management API) et comparaison au tableau ci-dessus à chaque exécution du pipeline. Une console modifiée à la main est une dérive, pas un fait accompli.

### 5. Niveaux d'assurance

| Profil | Exigence |
|---|---|
| Administrateur système, PDG, Direction Financière, Secrétariat Général, Commissaire aux comptes | **TOTP obligatoire (AAL2)**. Le facteur MFA de type `phone` (SMS) est **désactivé**. **Accès applicatif ouvert si et seulement si `getAuthenticatorAssuranceLevel()` renvoie `currentLevel === 'aal2'`** ; refusé dans tous les autres cas. Doublé en RLS : `AND (select auth.jwt()->>'aal') = 'aal2'`. Session : inactivité 15 min, time-box 8 h |
| Actionnaire — consultation de sa propre position | téléphone + mot de passe + numéro vérifié + re-preuve périodique : **suffisant** |
| Actionnaire — action à effet patrimonial (vote, procuration, changement de RIB, d'adresse ou de numéro, cession, export du dossier) | **step-up obligatoire** : OTP frais de moins de 5 minutes, ou TOTP si enrôlé |
| Actionnaire détenant plus de 1 % du capital, administrateur, dirigeant | **TOTP obligatoire** |

**Règle AAL2, énoncée sans ambiguïté sur les deux champs retournés par l'API.** La formulation r1 — « accès bloqué tant que `getAuthenticatorAssuranceLevel()` renvoie `aal1`/`aal2` » — bloquait l'accès **dans les deux cas possibles**, c'est-à-dire en permanence et pour les cinq profils privilégiés. Sur une règle d'autorisation normative destinée à être implémentée telle quelle, l'ambiguïté se résout toujours par la lecture la plus permissive. Énoncé retenu :

| `currentLevel` | `nextLevel` | Comportement |
|---|---|---|
| `aal2` | `aal2` | **accès ouvert** |
| `aal1` | `aal2` | facteur enrôlé mais non présenté → **redirection vers le challenge TOTP**, jamais un `403` : c'est un parcours, pas un refus |
| `aal1` | `aal1` | aucun facteur enrôlé sur un profil privilégié → **refus** + parcours d'enrôlement forcé |

Cette formulation est celle qui doit apparaître dans le `AalGuard`, et elle est cohérente avec la policy RLS d'ADR-006 §2 (`(select auth.jwt()->>'aal') = 'aal2'`), qui est correcte.

**Durée de vie du jeton d'accès : 3 600 s, valeur unique.** Le paramètre `JWT expiry` de GoTrue est **global au projet Supabase** : il ne peut pas valoir 900 s ici et 3 600 s ailleurs. La révision r1 posait 900 s tandis qu'ADR-012 §3 posait 1 h, sans règle de préséance. **ADR-005 fait foi : 3 600 s**, valeur choisie pour que les sessions ouvertes survivent à une panne courte de GoTrue le jour de l'AG (SPOF n° 3 d'ADR-012).

Le durcissement des profils privilégiés ne passe donc **pas** par la durée du jeton, mais par un contrôle applicatif indépendant : inactivité 15 min et time-box 8 h vérifiées côté NestJS contre `authz.sessions`, qui est livrée.

**Révocation effective.** Un jeton d'accès est validé de manière *stateless* par PostgREST contre le JWKS : révoquer la session côté GoTrue **n'invalide pas** le jeton déjà émis, qui reste utilisable jusqu'à son expiration. Sans mécanisme complémentaire, la « révocation de sessions lors d'un incident de sécurité » (canal 3) est inopérante sur le chemin le plus exposé. Mécanisme retenu :

1. Le Custom Access Token Hook injecte un claim **`session_version`** (entier monotone par utilisateur) et le `jti` de la session.
2. `authz.revoked_sessions (session_id, user_id, revoked_at, reason)` et `authz.user_accounts.session_version` portent la révocation.
3. `app.uid()` — donc **toutes** les policies RLS, y compris sur le chemin PostgREST direct — retourne `NULL` si le claim `session_version` du jeton est inférieur à celui de la base, ou si le `jti` figure dans `authz.revoked_sessions`.

Conséquence : **la révocation coupe aussi les lectures PostgREST directes**, et son délai de propagation est celui d'une requête, pas celui de l'expiration du jeton. Le coût est une lecture supplémentaire par requête, absorbée par le caractère `STABLE` de la fonction.

Supabase ne fournit pas de codes de secours : table `authz.mfa_backup_codes (user_id, hash_argon2, used_at)`, 10 codes à usage unique remis à l'enrôlement, plus une procédure de réinitialisation TOTP **par un autre administrateur** (jamais par soi-même), sous preuve d'identité **et sous maker/checker** (cf. `01-architecture.md` §5.3, canal 3).

### 6. Parcours à risque, durcis explicitement

- **Changement de numéro** : jamais en self-service simple. Mot de passe + OTP sur l'**ancien** numéro + OTP sur le **nouveau** (`verifyOtp` type `phone_change`) + délai de refroidissement de 24 à 48 h pendant lequel l'ancien numéro et l'e-mail de secours reçoivent une notification annulable. Ancien numéro injoignable → workflow agent avec pièce d'identité et double validation. Journalisé en sévérité `critique`.
- **Réinitialisation de mot de passe** : **interdite par OTP SMS seul** — c'est exactement le vecteur du recyclage. **Et interdite par facteur de connaissance (KBA).**

  La révision r1 exigeait « OTP + un secret partagé hors bande : numéro d'actionnaire + date de naissance + 4 derniers caractères de la pièce d'identité ». **Aucun de ces trois éléments n'est un secret dans ce système** : le numéro d'actionnaire est une séquence prévisible (`ACT-000123`) imprimée sur toute attestation et tout certificat de détention ; les 4 derniers caractères de la pièce d'identité sont exactement ce que les vues `public.v_*` affichent en clair par construction (règle de masquage `'****' || right(...,4)`) et ce qui figure dans les exports ; la date de naissance est une donnée KYC accessible à tout profil back-office. Pour tout opérateur back-office, tout détenteur d'un export, ou toute personne disposant d'une attestation PDF, la réinitialisation se réduisait donc au **seul facteur SMS** — celui que cet ADR qualifie d'authentificateur restreint et de vecteur du recyclage. La contre-mesure annoncée était annulée par la règle de masquage de l'architecture.

  Parcours retenu, sans KBA :

  | Cas | Parcours |
  |---|---|
  | Compte enrôlé en TOTP | OTP SMS **+** code TOTP, ou **code de secours à usage unique** (`authz.mfa_backup_codes`) |
  | Compte non enrôlé | **réinitialisation assistée par agent, sous maker/checker**, avec preuve d'identité présentée et référencée (`core.identity_documents`), les deux agents journalisés nominativement |

  Dans **tous** les cas : délai de refroidissement notifié sur **tous** les canaux connus et **annulable** par le titulaire pendant ce délai, invalidation de toutes les sessions (avec incrément de `session_version`, cf. §5), et re-challenge MFA à la reconnexion.

  Si un facteur de connaissance devait malgré tout être conservé, il devrait reposer sur une donnée **jamais restituée par l'application ni par aucun document généré** — ce que ni le numéro d'actionnaire, ni les 4 derniers caractères de la pièce, ni la date de naissance ne sont.
- **OTP** : expiration ramenée à **300 s** (défaut Supabase : 1 heure), fenêtre anti-renvoi de 60 s conservée, provider **Twilio Verify** plutôt que Messaging brut (anti-SMS-pumping et gestion des retries intégrées).

### 7. Cible à 18 mois

Passkeys WebAuthn, non natifs chez Supabase : implémentation côté NestJS avec `@simplewebauthn/server` et un claim applicatif `app_aal` injecté par le Custom Access Token Hook. Le claim `aal` natif ne doit **jamais** être falsifié.

## Conséquences

**Positives**
- Le parcours d'entrée reste celui exigé par le client, sans e-mail obligatoire.
- Le recyclage de numéro ne suffit jamais, seul, à s'emparer d'un compte : il faut aussi le mot de passe, et il ne donne accès à aucune action patrimoniale sans step-up.
- Le compte n'est jamais durement verrouillable par un tiers : le soft lock préserve la disponibilité tout en cassant l'automatisation.

**Négatives assumées**
- Coût SMS non négligeable : OTP d'inscription, re-preuves à 90 jours, step-up, campagnes trimestrielles. Budget à provisionner explicitement.
- Friction réelle pour l'actionnaire : re-preuve périodique, step-up sur le vote. Justifiée par l'enjeu patrimonial, à expliquer dans l'onboarding.
- Le gel après 180 jours de dormance génèrera des demandes de re-KYC le jour d'une AG. Mitigation : campagne de réactivation à J-45 et pré-authentification ouverte 24-48 h avant le scrutin.
- Dépendance forte à un fournisseur SMS ; sa défaillance bloque l'inscription et le step-up. Mitigation : e-mail de secours fortement recommandé à l'enrôlement, second fournisseur SMS étudié en Sprint 2.

## Alternatives écartées

| Alternative | Motif du rejet |
|---|---|
| **E-mail + mot de passe** | Contraire à l'exigence 5 du cahier des charges et inadapté au taux d'équipement e-mail de la base d'actionnaires. |
| **Magic link SMS sans mot de passe** | Réduit l'authentification au seul facteur le plus faible ; un recyclage de numéro donne un accès total. **Écarté en configuration, pas seulement en argumentation** : cf. §4 bis, `signInWithOtp` bloqué et testé en CI. |
| **Facteur de connaissance (numéro d'actionnaire + date de naissance + 4 derniers caractères de la pièce) à la réinitialisation** (révision r1) | Aucun des trois n'est secret : le numéro est imprimé sur les attestations, les 4 derniers caractères sont exactement ce que les vues masquées affichent, la date de naissance est une donnée KYC de back-office. Le parcours se réduisait au seul facteur SMS. |
| **`@nestjs/throttler` adossé à Redis** (révision r1) | Second système de persistance sur le chemin critique de l'authentification, non déployé, non budgété, non surveillé, absent du calcul de disponibilité — et contraire à l'argument décisif d'ADR-008. Remplacé par un compteur Postgres. |
| **OTP SMS comme second facteur des profils privilégiés** | Authentificateur restreint au sens NIST ; le facteur MFA `phone` est explicitement désactivé au profit du TOTP. |
| **Verrouillage dur après N échecs** | Ouvre un déni de service applicatif trivial : le hook s'exécute sur des requêtes non authentifiées, un attaquant verrouillerait n'importe quel actionnaire connaissant son numéro. |
| **Détection de SIM swap par API opérateur** | Couverture faible sur `+229`. Retenu en complément (Twilio Lookup v2 `line_type_intelligence`), jamais comme contrôle sur lequel s'appuyer. |
