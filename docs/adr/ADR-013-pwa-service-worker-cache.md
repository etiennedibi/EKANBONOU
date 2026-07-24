# ADR-013 — PWA : politique de cache du service worker

| | |
|---|---|
| Statut | **Accepté — révisé le 2026-07-22** (révision r2 : file de bulletins exclue de la purge et de la clé de session, clé d'idempotence au niveau bulletin, présentation des identifiants au backend spécifiée, canaux de convocation) |
| Date | 2026-07-22 |
| Décideurs | Architecture Ekanbonou SA |
| Lié à | ADR-002, ADR-005, ADR-008, ADR-011 |

## Contexte

L'exigence 8 impose une PWA installable, compatible ordinateurs, tablettes et smartphones. Le service worker est ce qui rend une PWA installable et résiliente — et c'est simultanément **le principal risque de sécurité spécifique à cette architecture**.

Un service worker peut persister des réponses HTTP sur le terminal, hors de tout contrôle serveur, et les resservir après déconnexion. Sur un registre d'actionnaires consulté depuis un cybercafé de Cotonou, un téléphone familial ou un poste partagé du siège, cela signifie qu'un tiers pourrait lire la position en titres, les montants de dividendes ou l'adresse d'un actionnaire après le départ de celui-ci. Aucune RLS, aucun chiffrement serveur ne protège contre cela : les données sont déjà sorties.

Contrainte inverse : le réseau mobile ouest-africain est instable. Une soumission de bulletin de vote peut échouer en cours de route, et il est inacceptable de perdre un vote ou d'en produire deux.

## Décision

**Le service worker met en cache le shell applicatif et rien d'autre. Le hors ligne se limite à deux cas : afficher la coquille, et mettre en file les bulletins de vote.**

### 1. Matrice de cache

| Ressource | Stratégie | Motif |
|---|---|---|
| HTML de coquille, JS, CSS, polices, icônes | `StaleWhileRevalidate`, précache versionné | statique, non nominatif |
| `/api/*` (NestJS) | **`NetworkOnly`** | données nominatives |
| `*.supabase.co/rest/*`, `/auth/*`, `/storage/*` | **`NetworkOnly`** | idem |
| PDF téléchargés | **`NetworkOnly`**, `Content-Disposition: attachment` | le document quitte la PWA, il n'y entre pas |
| Référentiels `v_ref_*` | `CacheFirst`, TTL 24 h | aucune donnée personnelle |
| Intitulés de résolutions d'une AG | `CacheFirst`, TTL court, purgé à la clôture | permet d'afficher le bulletin hors ligne sans révéler d'identité |

**Jamais mis en cache, sous aucune condition** : nom, prénom, adresse, téléphone, position en titres, mouvements, montants de dividendes, RIB, pièce d'identité, sens d'un vote, liste d'actionnaires, PV non publié.

Doublé côté serveur par `Cache-Control: no-store` sur toutes les réponses nominatives — deux barrières indépendantes, conformément au principe de défense en profondeur.

### 2. Jetons et présentation des identifiants au backend

Cookies `HttpOnly; Secure; SameSite=Lax; Path=/` posés sur le **domaine parent enregistrable**, gérés par `@supabase/ssr`. **Jamais en `localStorage`** : un XSS y accéderait trivialement, et le service worker aussi.

Cette règle n'a de sens que si l'on dit **comment le navigateur présente ses identifiants au backend NestJS** — point que la révision r1 laissait entièrement non spécifié, alors que les éléments donnés ailleurs étaient mutuellement incompatibles : jetons en cookies posés sur le domaine du front (Vercel), backend en conteneur derrière Cloudflare, `CsrfGuard` global (qui n'a de sens qu'en authentification par cookie) et convention d'API imposant `Authorization: Bearer` (qui suppose l'inverse). Si les deux hôtes ne sont pas sur le même site, un cookie `SameSite=Lax` **n'est pas émis** sur les `fetch` cross-site et l'API est structurellement inatteignable authentifiée — ce qui pousse en pratique à l'une des deux régressions classiques : passer en `SameSite=None` (surface CSRF rouverte), ou lire le jeton en JavaScript pour le poser en en-tête (ce qui annule tout le raisonnement `HttpOnly`).

**Option retenue — même site enregistrable, cookie + double-submit :**

| Élément | Valeur |
|---|---|
| Front | `app.ekanbonou.bj` |
| API | `api.ekanbonou.bj` |
| Cookies de session | posés sur `.ekanbonou.bj`, `HttpOnly; Secure; SameSite=Lax; Path=/` — les deux hôtes sont **same-site**, le cookie est donc émis |
| Anti-CSRF | **double-submit** : cookie non-`HttpOnly` `csrf_token` + en-tête `X-CSRF-Token`, comparés côté serveur ; **plus** vérification de `Origin` et de `Sec-Fetch-Site` (`same-site` exigé) |
| CORS | origines **listées explicitement** (`https://app.ekanbonou.bj` et les previews nommées), `credentials: true`, méthodes et en-têtes énumérés — jamais `*` |
| `Authorization: Bearer` | **conservé pour les appels serveur-à-serveur uniquement** (BFF Next.js → API, worker → API). Le navigateur ne pose **jamais** d'en-tête `Authorization` : il n'a pas accès au jeton |

Le `CsrfGuard` global est donc **conservé** et cohérent : il protège le chemin navigateur, qui est authentifié par cookie. La convention `Authorization: Bearer` reste valable sur le seul chemin où elle a un sens.

> **HYPOTHÈSE À VALIDER** — Disponibilité du domaine `ekanbonou.bj` et possibilité d'y rattacher un hôte Vercel et un hôte conteneurisé. Destinataire : Direction + exploitation. Échéance : avant la mise en place de la CI de déploiement. Impact si invalidée : bascule sur l'option de repli — **relais Next.js côté serveur**, où le jeton est obtenu et détenu côté serveur, jamais exposé au JS client ; dans ce cas le `CsrfGuard` de l'API disparaît et la protection CSRF vit dans le relais.

### 3. Purge — la file de bulletins en est **exclue**

Purge complète à la déconnexion **et** à l'expiration de session : `caches.keys()` puis `caches.delete()` pour tous les caches, `indexedDB.deleteDatabase()` pour toutes les bases applicatives. Déclenchée également par `visibilitychange` après 15 minutes d'inactivité pour les profils privilégiés.

> **Exception normative : la file de bulletins de vote n'est jamais purgée automatiquement.**

La révision r1 se contredisait sur le seul cas qui n'admet aucune perte : le §3 imposait « effacement de la file de bulletins » à la déconnexion **et** à l'expiration par inactivité (15 min), tandis que le §5 exigeait que le bulletin survive à la coupure réseau et soit rejoué par Background Sync. S'y ajoutait que la clé de chiffrement était « dérivée de la session » et « détruite au logout » : même si la file avait survécu, son contenu serait devenu **indéchiffrable**. Un actionnaire dont le bulletin attend pendant 15 minutes de réseau dégradé perdait son vote **silencieusement** — ce qui contredit le critère « zéro vote perdu » d'ADR-011 §11 et de `01-architecture.md` §11.6.

Règles retenues :

1. **Conservation** de la file jusqu'à **accusé de réception serveur** ou **clôture du scrutin**, quelle que soit la déconnexion ou l'expiration de session.
2. **Clé de chiffrement indépendante de la session** : `CryptoKey` AES-GCM **non extractible**, persistée dans IndexedDB, dérivée d'un secret de scrutin remis à l'ouverture du bulletin. Elle n'est détruite qu'à l'accusé de réception ou à la clôture.
3. **L'expiration par inactivité est bloquée tant qu'un bulletin est en file**, avec un **état d'interface explicite** : « Un bulletin est en attente d'envoi. Ne fermez pas cette application. » — jamais une déconnexion silencieuse.
4. À la clôture du scrutin ou à l'accusé de réception : effacement de la file **et** destruction de la clé.
5. Cette exception est la **seule** dérogation à la purge, et elle porte sur une donnée qui ne révèle rien tant qu'elle est chiffrée par une clé non extractible.

### 4. Cycle de vie et kill switch

- Service worker **versionné**. `skipWaiting` piloté par l'application (bandeau « nouvelle version disponible »), **jamais automatique** : un rechargement forcé pendant un vote est inacceptable.
- **Kill switch** : endpoint `/api/sw-version` consulté au démarrage. Si la version installée est marquée révoquée, le SW s'auto-désinscrit (`registration.unregister()`) et purge tous les caches. Indispensable en cas de compromission d'une version — sans lui, un SW malveillant survit indéfiniment sur les terminaux.

### 5. File de bulletins hors ligne

Le bulletin est sérialisé dans IndexedDB **en une seule entrée portant les votes sur toutes les résolutions** — l'unité de mise en file est identique à l'unité de transaction (ADR-011 §2) — avec sa clé d'idempotence :

```
idempotency_key = sha256(meeting_id ‖ voter_id ‖ canonical_json(bulletin_complet))
```

La clé `sha256(assemblee_id ‖ resolution_id ‖ actionnaire_id)` de la révision r1 était définie **par résolution** alors que la file et la transaction portent le bulletin complet : une soumission produisait 12 clés pour une seule transaction, le protocole *insert-then-run* d'ADR-008 §4 devenait inapplicable, et un rejeu partiel sur réseau instable pouvait produire plusieurs enregistrements partiels du même bulletin. Le mécanisme présenté comme la garantie « zéro vote perdu, zéro double vote » reposait sur une clé incohérente avec l'unité de transaction retenue.

Cette clé est **identique** dans les trois occurrences du corpus (ici, ADR-008 §4, ADR-011 §2) et un test CI vérifie leur concordance. Variante admise : identifiant de bulletin généré côté client et transmis en `Idempotency-Key`.

Le contenu est chiffré par une clé **indépendante de la session** (§3, règle 2) : `AES-GCM`, `CryptoKey` **non extractible** persistée, jamais détruite au logout.

Rejeu par Background Sync à la reconnexion. L'**index unique partiel** en base — `unique (resolution_id, voter_token) where replaced_by_id is null`, ADR-011 §3 — rend le rejeu agressif inoffensif **sans interdire le versionnement du bulletin** ; l'index unique global de la révision r1 rendait au contraire le bulletin de remplacement physiquement insérable, donc la règle de préséance inapplicable. L'utilisateur voit un état « bulletin en attente d'envoi » explicite, **jamais un faux "voté"**.

**Test de chaos obligatoire** : rejouer N fois le même bulletin partiellement transmis, réseau coupé au milieu de la requête, session expirée entre-temps — attendu : une seule soumission effective, zéro perte.

### 6. En-têtes et durcissement associés

CSP à nonce généré par le middleware Next.js, sans `unsafe-inline` ni `unsafe-eval`, `object-src 'none'`, `base-uri 'none'`, `frame-ancestors 'none'`, `form-action 'self'`, `report-uri /api/csp-report`, et `require-trusted-types-for 'script'` après une phase en Report-Only. Complété par `Strict-Transport-Security: max-age=63072000; includeSubDomains; preload`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY`, `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()`, `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Resource-Policy: same-origin`.

### 7. Notifications push : hors périmètre du Sprint 1 — et les canaux de preuve ne sont ni le SMS ni l'e-mail

Le Web Push présente trois limites disqualifiantes : couverture iOS conditionnée à l'installation effective de la PWA, désinscription silencieuse fréquente, et **impossibilité de prouver la réception**.

Mais le motif écrit en r1 — « les canaux contractuels sont le SMS et l'e-mail », le Web Push étant écarté parce qu'« une convocation d'assemblée est un acte dont la preuve d'envoi est opposable » — **n'établissait jamais que le SMS ou l'e-mail soient des modes de convocation réguliers en droit OHADA**. Ils ne le sont pas par défaut : la convocation par voie électronique suppose l'**accord écrit préalable et révocable** de l'actionnaire (art. 518 AUSCGIE) ; à défaut, le mode légal est la **lettre au porteur contre récépissé** ou la **lettre recommandée avec accusé de réception**, complétée le cas échéant d'une **insertion dans un journal habilité à recevoir les annonces légales**. Une convocation irrégulière est une cause de nullité de l'assemblée. Le raisonnement écartait donc le Web Push par une exigence de preuve que les canaux retenus ne satisfaisaient pas davantage.

**Classification des canaux, normative** — reprise en `01-architecture.md` §2, §4 et §8.5, et adossée à `assembly.convocations.channel` :

| Canal | Statut juridique | Preuve conservée |
|---|---|---|
| `REGISTERED_MAIL` (LRAR) | **canal de preuve** | référence LRAR, accusé de réception numérisé, déposé au coffre |
| `ACKNOWLEDGED_RECEIPT` (lettre au porteur contre récépissé) | **canal de preuve** | récépissé signé, numérisé, déposé au coffre |
| `HAND_DELIVERY` | **canal de preuve** | décharge signée |
| `JAL` (journal d'annonces légales) | **canal de preuve**, complémentaire | *tearsheet* / attestation de parution, déposée au coffre |
| `EMAIL`, `FAX` | canal de preuve **uniquement sur consentement écrit préalable prouvé** (art. 518) | DSN SMTP / accusé de lecture **plus** la pièce de consentement signée |
| **SMS** | **jamais un canal de preuve** — canal d'**information complémentaire** | sans objet |
| **Web Push** | **jamais un canal de preuve** — canal d'information complémentaire | sans objet |

**Consentement par finalité.** Le module de notifications porte un modèle de consentement `LEGAL_CONVOCATION` distinct des préférences de confort : il exige une **pièce signée référencée** (`core.contact_points.econvocation_consent_at`, `consent_revoked_at`, document de consentement archivé). En **l'absence** de consentement, ou **en cas de révocation**, le canal bascule **automatiquement en postal** — le système ne peut pas émettre une convocation électronique sans consentement valide : la contrainte est en base (`assembly.check_convocation_notice()` lève `check_violation`), pas dans une consigne.

**Le délai se compte à la réception, jamais à l'envoi** (art. 518 : l'avis doit *parvenir* 15 jours au moins avant, 6 jours sur convocations suivantes). Le canal postal impose donc un pilotage du délai d'acheminement et une date de réception saisie, pas déduite.

Si le Web Push est ajouté ultérieurement : (a) toujours un canal **additionnel**, jamais le canal de preuve ; (b) corps de notification **sans aucune donnée nominative ni montant** (« Une nouvelle information est disponible dans votre espace ») ; (c) abonnement révoqué au logout et à la révocation de session.

### 8. Installabilité et budget de performance

`manifest.webmanifest` : `display: standalone`, `scope: /`, icônes 192/512 maskable, `lang: fr`. Bandeau explicite : « N'installez pas cette application sur un appareil partagé. »

Budget : bundle JS initial < 200 Ko compressé, LCP < 2,5 s, Lighthouse PWA ≥ 90. Le budget global de 3 s est dominé par le réseau (90-130 ms de RTT incompressible vers `eu-west-3`, aucune région Supabase en Afrique) et par le premier chargement mobile (800-2 000 ms), **pas par Postgres**. Optimiser la base sans budgéter le frontend fait manquer l'objectif tout en donnant l'illusion d'un système performant côté serveur.

## Conséquences

**Positives**
- Un terminal partagé ne conserve aucune donnée nominative après déconnexion : le risque le plus spécifique à la PWA est neutralisé à la racine.
- La règle est simple à énoncer, donc à faire respecter en revue : « si c'est nominatif, c'est `NetworkOnly` ».
- Le vote résiste aux coupures réseau sans jamais produire de double vote ni de faux positif d'envoi.
- Le kill switch offre une voie de sortie en cas de compromission d'une version du SW — capacité rarement prévue et impossible à ajouter dans l'urgence.

**Négatives assumées**
- **Pas de consultation hors ligne du registre.** Un actionnaire sans réseau ne voit pas sa position. C'est un renoncement fonctionnel délibéré : la confidentialité prime.
- Chaque navigation nécessite le réseau, donc au minimum un RTT de 90-130 ms. Mitigation : rendu serveur agressif, préchargement des routes, squelettes de chargement.
- La purge à la déconnexion supprime aussi les caches statiques : la connexion suivante recharge le shell. Coût acceptable, quelques centaines de kilo-octets.
- La file de bulletins chiffrée en IndexedDB ajoute une complexité réelle (dérivation de clé, cycle de vie, tests). Justifiée par le seul cas où la perte de donnée est inacceptable.

## Alternatives écartées

| Alternative | Motif du rejet |
|---|---|
| **Cache complet du registre pour un mode hors ligne riche** | Expose des données nominatives sur un terminal potentiellement partagé, hors de tout contrôle serveur. Rédhibitoire sur un registre d'actionnaires. |
| **Cache chiffré des données nominatives, clé en session** | Réduit le risque sans le supprimer : la clé transite en mémoire, le chiffrement côté client est contournable par un XSS, et le bénéfice fonctionnel (consultation hors ligne) est marginal face au risque. |
| **Pas de service worker du tout** | Perd l'installabilité (exigence 8) et la file de bulletins, qui est précisément la fonctionnalité la plus utile sur réseau dégradé. |
| **`skipWaiting` automatique** | Rechargement forcé possible pendant une soumission de bulletin. Inacceptable. |
| **Web Push comme canal de convocation** | Aucune preuve de réception, couverture iOS partielle. Une convocation d'AG doit être prouvable — et le SMS ne l'est pas davantage : cf. §7, le canal de preuve est postal ou LRAR, sauf consentement écrit prouvé. |
| **SMS ou e-mail comme canal de convocation par défaut** (révision r1) | La convocation électronique suppose l'accord écrit préalable de l'actionnaire (art. 518). Sans lui, la convocation est irrégulière et l'assemblée annulable. Requalifiés en canaux d'information complémentaires. |
| **Purge de la file de bulletins à l'expiration de session** (révision r1) | Fait perdre silencieusement un vote après 15 min de réseau dégradé, et la clé dérivée de la session rendrait de toute façon la file indéchiffrable. Contredit « zéro vote perdu ». |
| **Clé d'idempotence par résolution** (révision r1) | Incohérente avec l'unité de mise en file et de transaction : 12 clés pour un bulletin, protocole insert-then-run inapplicable, rejeu partiel ininterprétable. |
| **Jetons en `localStorage`** | Accessibles à tout script injecté et au service worker. Les cookies `HttpOnly` sont la seule option défendable. |
| **`SameSite=None` pour joindre une API cross-site** | Rouvre la surface CSRF pour compenser un choix de domaine. Traité à la racine : front et API sur le même site enregistrable (§2). |
