# 06 — Ressources, accès, environnements et coûts

**Projet** : Logiciel de gestion des actionnaires — Ekanbonou SA
**Document** : dossier des ressources à fournir par le client
**Version** : 1.0 — 22/07/2026
**Destinataire** : Direction Générale, Direction Financière, Secrétariat Général, DSI Ekanbonou SA
**Auteur** : équipe de conception technique

---

## 0. Comment lire ce document

Ce document liste **tout ce que Ekanbonou SA doit fournir, ouvrir, acheter ou provisionner** pour que le développement avance sans blocage. Il est structuré en sept sections :

| § | Contenu | Action attendue du client |
|---|---|---|
| 1 | Accès techniques (comptes, clés, hébergements) | Créer les comptes, transmettre les identifiants |
| 2 | Données et documents métier | Rassembler et transmettre les pièces |
| 3 | Environnements | Valider les règles d'usage, notamment l'interdiction des données réelles hors production |
| 4 | Gestion des secrets | Valider le coffre-fort retenu et les porteurs |
| 5 | Coûts récurrents | Arbitrer et budgéter |
| 6 | Ressources humaines côté client | Nommer les personnes, réserver leur temps |
| 7 | Risques de blocage | Prendre connaissance des dates limites |

**Convention de dates** : `J0` = date de kick-off technique du Sprint 1. Les échéances de **fourniture** (`J0 + n`) sont exprimées en **jours ouvrés** relatifs à `J0`.

**Exception, sans dérogation possible** : **les délais légaux d'assemblée générale sont exprimés en jours CALENDAIRES**, y compris les échéances notées `AG − n j` dans les § 1.2, § 1.3, § 2.6, § 5 et § 7. Les délais de l'AUSCGIE (quinze jours au moins sur première convocation, six jours sur convocation suivante, quinze jours de mise à disposition des documents) ne connaissent ni jours ouvrés, ni suspension pour jours fériés.

**Règle de computation retenue** (à faire confirmer par le référent juridique avant la première convocation, voir R-15) :
- **point de départ** = date d'insertion au journal d'annonces légales, ou date d'envoi des convocations individuelles lorsque ce mode est retenu (voir J11) ;
- le **jour du départ** (`dies a quo`) n'est **pas** compté ;
- le **jour de l'assemblée** (`dies ad quem`) n'est **pas** compté ;
- les **jours fériés béninois** ne prolongent ni ne suspendent le délai ; ils n'agissent que sur la **fenêtre d'envoi** des SMS non critiques (`SMS_SKIP_SUNDAYS_AND_HOLIDAYS`), jamais sur le calcul de régularité.
- Cette règle est portée par `AG_DELAY_BASIS=calendar` dans `.env.example` (§ 8) et **rendue testable par des cas limites versionnés** : convocation à `J−15` exact (régulière), à `J−14` (irrégulière), veille de jour férié, changement de mois, année bissextile.

**HYPOTHÈSE À VALIDER** : `J0` est fixé au **lundi suivant la signature du présent dossier**. À confirmer par la Direction Générale.

**Convention de sensibilité** :

| Niveau | Signification | Canal de transmission autorisé |
|---|---|---|
| **P0 — Secret critique** | Compromission = accès total au registre, contournement de toute sécurité | Coffre-fort partagé uniquement (1Password / Bitwarden Send / HashiCorp Vault). Jamais lu à voix haute, jamais copié dans un ticket |
| **P1 — Secret** | Compromission = accès partiel, envoi de messages frauduleux, coût financier | Coffre-fort partagé |
| **P2 — Confidentiel** | Données personnelles ou financières nominatives | Espace partagé chiffré à accès nominatif + journalisation |
| **P3 — Interne** | Information de configuration non secrète | E-mail professionnel, ticket Trello/Jira |
| **P4 — Public** | Information publiable | Tout canal |

**Interdiction formelle, sans exception** : aucun secret P0/P1 ne transite par WhatsApp, SMS, e-mail, Slack, Trello, capture d'écran, ni document Word/Excel partagé. Un secret transmis par un canal interdit est réputé **compromis** et doit être **immédiatement révoqué et régénéré**, aux frais de la partie fautive en temps d'ingénierie.

---

## 1. Accès techniques à fournir par le client

### 1.0 Mise en place préalable du canal de transmission — à faire AVANT toute autre ligne

| Ressource | Sert à | Fourni par | Format attendu | Sensibilité | Transmission | Échéance |
|---|---|---|---|---|---|---|
| Coffre-fort de secrets partagé | Recevoir et faire tourner tous les secrets P0/P1 du projet | DSI Ekanbonou | Compte d'équipe **1Password Business** ou **Bitwarden Teams**, coffre `EKANBONOU-SA / PROJET-REGISTRE`, invitation nominative des 4 à 6 porteurs | P3 (l'invitation) | E-mail professionnel nominatif | **J0 − 3** |
| Liste nominative des porteurs de secrets | Savoir qui peut lire quoi, et qui révoquer en cas de départ | DSI + DG | Tableau : nom, fonction, e-mail, téléphone E.164, niveau max autorisé (P0/P1/P2) | P3 | E-mail | J0 − 3 |

> Sans ce coffre, **aucun secret ne peut être transmis légalement ni sûrement**. C'est la toute première action du projet.

---

### 1.1 BLOQUANT SPRINT 1 — sans ces éléments, le développement ne peut pas démarrer

#### 1.1.a Plateforme de données — Supabase

| # | Ressource | Sert à | Fourni par | Format attendu | Sensibilité | Transmission | Échéance |
|---|---|---|---|---|---|---|---|
| S1 | Compte Supabase + **organisation dédiée** `ekanbonou-sa` | Isoler la facturation, les membres et les projets d'Ekanbonou de tout autre produit | DSI (propriétaire = Ekanbonou SA, **pas** le prestataire) | Nom d'organisation + capture de l'écran `Organization settings` | P3 | E-mail | **J0** |
| S2 | **Projet Supabase neuf et dédié** `ekanbonou-registre-prod` | Base Postgres 17, Auth, Storage du registre | DSI | Project ref = **20 caractères alphanumériques minuscules**, ex. `abcdefghijklmnopqrst` | P3 | E-mail | **J0** |
| S3 | **Région d'hébergement** | Latence, conformité APDP sur les transferts hors Bénin | DG + conseil juridique | Une valeur parmi `eu-west-3` (Paris), `eu-west-2` (Londres), `eu-west-1` (Irlande), `eu-central-1` (Francfort) | P3 | E-mail | **J0**, irréversible après création |
| S4 | `SUPABASE_URL` | Point d'entrée API du projet | DSI | `https://<project-ref>.supabase.co` | P3 | E-mail | J0 |
| S5 | **Publishable key** (ex-anon key) | Client navigateur / PWA | DSI | Chaîne préfixée `sb_publishable_...` (nouveau format) | P2 | Coffre-fort | J0 |
| S6 | **Secret key** (ex-service_role) | **Deux usages seulement** : administration Auth et batchs. **L'écriture du journal d'audit en est retirée** — cette clé dispose d'`UPDATE` et de `DELETE` sur toutes les tables, donc sur la table d'audit elle-même ; l'audit est écrit par une fonction `SECURITY DEFINER` dédiée sur une table append-only au niveau des privilèges (§ 3.2 règle 8) | DSI | Chaîne préfixée `sb_secret_...` | **P0** | **Coffre-fort exclusivement** | J0 |
| S7 | **Mot de passe Postgres** du projet | Connexion directe NestJS et exécution des migrations | DSI | 32+ caractères aléatoires, généré par le coffre | **P0** | Coffre-fort | J0 |
| S8 | **Chaînes de connexion** pooler (transaction et session) et directe | Runtime (transaction, port 6543), migrations (session, port 5432) et connexion directe (maintenance, verrous consultatifs) | DSI | Les trois chaînes **copiées telles quelles** depuis `Settings > Database`, **jamais reconstruites par concaténation** : le préfixe d'hôte (`aws-0-`, `aws-1-`, …) dépend de la vague de provisionnement du projet et n'est pas dérivable de la région. Chaîne directe = `db.<ref>.supabase.co:5432` (**IPv6 uniquement** sans add-on IPv4 payant) | **P0** | Coffre-fort | J0 |
| S9 | **Plan tarifaire souscrit + moyen de paiement valide** | Débloquer PITR, quotas Auth, rétention de logs | DAF | `Pro` minimum. Carte bancaire internationale ou facturation annuelle. Voir § 5 | P3 | E-mail (confirmation), coffre (facturation) | **J0** |
| S10 | Rôle `Owner` accordé à 2 personnes Ekanbonou + `Developer` au prestataire | Continuité en cas d'absence, séparation des pouvoirs | DSI | Invitations Supabase nominatives, **MFA obligatoire sur les 3 comptes** | P3 | Interface Supabase | J0 |
| S11 | Certificat CA du projet | Connexion `sslmode=verify-full` depuis NestJS | DSI | Fichier `prod-ca-2021.crt` téléchargé depuis `Settings > Database`. **Déployé par l'hébergeur à un chemin ABSOLU** (`/etc/ssl/supabase/prod-ca-2021.crt`, monté en secret de fichier) et **jamais** référencé par un chemin relatif : le répertoire courant du processus diffère entre `apps/api`, `apps/web` et le `WORKDIR` de l'image | P3 | Coffre-fort ou dépôt (fichier public mais versionné) | J0 + 3 |
| S12 | **Rôle Postgres applicatif dédié** `ekanbonou_app` + son mot de passe | Faire parler l'API NestJS à la base **sous un rôle soumis à la RLS**. Le rôle `postgres` est propriétaire des tables et dispose de `BYPASSRLS` : utilisé en runtime, il rend la RLS **inopérante sur 100 % du chemin métier** | DSI (création par migration versionnée, mot de passe généré par le coffre) | Rôle `NOINHERIT NOBYPASSRLS`, **non propriétaire des tables**, privilèges accordés table par table par `GRANT` explicite, aucun `GRANT ALL`. Chaîne de connexion runtime construite sur ce rôle | **P0** | Coffre-fort | **J0 + 5** |
| S13 | **Point d'entrée JWKS du projet** + `issuer` et `audience` attendus | Vérification **asymétrique** des jetons Supabase par l'API NestJS, sans détenir de secret de signature | DSI | Projet configuré en **clés de signature asymétriques** (ECC P-256 ou RSA) ; URL `https://<ref>.supabase.co/auth/v1/.well-known/jwks.json`, valeurs `iss` et `aud` | P4 (URL) / P3 (valeurs) | E-mail | **J0 + 5** |

> **Point d'attention S2** : le projet Supabase actuellement connecté au poste de développement (`ref zeuwrdegccydepbngvjb`) appartient à un **autre produit** et ne sera **jamais** utilisé pour Ekanbonou. La création d'un projet neuf est une décision actée non négociable.
>
> **Point d'attention S3 — latence et localisation** : le RTT incompressible Cotonou → Paris est de **90 à 130 ms**, à soustraire du budget de 3 s du cahier des charges **avant** toute discussion applicative.
>
> **HYPOTHÈSE À VALIDER — disponibilité d'une région africaine** : les versions antérieures de ce document affirmaient qu'« aucune région Supabase n'existe en Afrique ». Cette affirmation n'est **pas sourcée** et l'API de management Supabase expose un paramètre `continent` dont les valeurs incluent `AF`. **Avant émission de la version signée**, la liste doit être constatée factuellement par `GET /v1/projects/available-regions?organization_slug=<slug>&continent=AF` et **la date de consultation citée ici**. Destinataire : DSI. Échéance : **J0**. Impact si une région africaine existe : le choix de région est rouvert (latence potentiellement meilleure), sans effet sur l'obligation APDP.
>
> **Conséquence APDP, indépendante de ce constat** : le formulaire de transfert hors Bénin (§ 2.7 A3) est requis **dès lors que la région retenue est hors du Bénin** — ce qui reste vrai qu'une région africaine existe ou non, aucune région Supabase n'étant située au Bénin. `eu-west-3` (Paris) reste recommandé par défaut : latence la plus faible parmi les régions constatées, cadre juridique documentable.
>
> **Point d'attention S12 — la RLS n'est pas évaluée pour le propriétaire des tables.** Trois exigences indissociables : (1) `DATABASE_URL` (runtime) utilise `ekanbonou_app`, `DATABASE_DIRECT_URL` / `DATABASE_SESSION_URL` (migrations et maintenance uniquement) utilisent `postgres` ; (2) `ALTER TABLE … ENABLE ROW LEVEL SECURITY` **et** `FORCE ROW LEVEL SECURITY` sur **toutes** les tables métier, le job de CI `rls-coverage` (G4) échouant si une table n'a pas les deux ; (3) l'identité de l'appelant est propagée par `SET LOCAL request.jwt.claims = …` **dans la même transaction** que la requête — jamais par un `SET` de session, incompatible avec le mode transaction de Supavisor.

#### 1.1.b Code source et intégration continue

| # | Ressource | Sert à | Fourni par | Format attendu | Sensibilité | Transmission | Échéance |
|---|---|---|---|---|---|---|---|
| G1 | Organisation Git distante | Héberger le monorepo, la CI et les revues de code | DSI | Organisation **GitHub** (recommandé, aligné avec `.github/workflows` prévu) ou GitLab, nom `ekanbonou-sa`, plan `Team` minimum pour les branches protégées sur dépôt privé | P3 | E-mail | **J0** |
| G2 | Dépôt privé `ekanbonou-registre` | Le code | DSI | **Privé**, propriétaire = organisation Ekanbonou, jamais un compte personnel | P3 | Invitation | **J0** |
| G3 | Droits d'accès | Travailler | DSI | Prestataire = `Write` ou `Maintain`. Admin réservé à Ekanbonou | P3 | Invitation | J0 |
| G4 | **Protection de branche `main`** | Empêcher tout code non revu ni testé d'atteindre la production | DSI | PR obligatoire, 1 approbation minimum, checks `typecheck` + `lint` + `test` + `rls-coverage` + `gitleaks` obligatoires, `force-push` interdit, suppression interdite, historique linéaire | P3 | Configuration GitHub | **J0 + 5** |
| G5 | Secrets d'organisation GitHub Actions | CI/CD | DSI | Secrets de dépôt : clés de préproduction uniquement. **Jamais** de secret de production dans GitHub | P1 | Interface GitHub, saisis par le porteur | J0 + 5 |
| G6 | MFA obligatoire sur l'organisation | Empêcher la compromission d'un compte développeur | DSI | Réglage `Require two-factor authentication` activé au niveau organisation | P3 | Configuration | J0 |

#### 1.1.c Décisions structurantes attendues du client (ne coûtent rien, bloquent tout)

| # | Décision | Fourni par | Format attendu | Échéance |
|---|---|---|---|---|
| D1 | Région d'hébergement retenue (voir S3) | DG + juridique | Une valeur, actée par écrit | J0 |
| D2 | Nom de domaine cible et sous-domaines | DG + Communication | Voir § 1.1.d | J0 + 2 |
| D3 | Périmètre exact des **6 profils du cahier des charges**, **table de correspondance vers les rôles techniques** et matrice des droits | Secrétariat Général + DG | Validation de la table de correspondance ci-dessous, **complétée des règles d'incompatibilité** (voir U2) : aucun profil du cahier des charges ne peut disparaître, fusionner ou être renommé sans **décision écrite du client** | J0 + 10 |
| D4 | Engagement de disponibilité contractuel visé | DG | Voir § 7, R-04. Le 99,9 % du cahier des charges n'est **pas** tenable sur les plans Supabase non-Enterprise | **J0 + 10** |
| D5 | **Engagement contractuel de temps de réponse** | DG | Voir § 7, **R-16**. Le « < 3 secondes » du cahier des charges § 9 doit être assorti d'une métrique (P95 serveur), d'un périmètre et d'une méthode de mesure **avant signature**, faute de quoi il est repris tel quel et intenable | **J0 + 10** |

**Table de correspondance CDC → rôles techniques, à valider en D3.** Le cahier des charges § 3 nomme six profils ; le logiciel en dérive sept rôles techniques, la seule subdivision étant celle du Secrétariat Général en agent (saisie) et responsable (validation), rendue nécessaire par le maker/checker.

| Profil du cahier des charges (§ 3) | Rôle technique | Justification de l'écart |
|---|---|---|
| Administrateur système | `administrateur_systeme` | Identité — **aucun droit métier ni d'approbation** (voir U2) |
| Président-Directeur Général | `president_directeur_general` | Identité |
| Direction Financière | `direction_financiere` | Identité. **Profil rétabli** : c'est lui qui porte le calcul des dividendes, le plan comptable et les bordereaux (CDC § 4.C, F1/F4/F5 § 2.5). Sa fusion avec le PDG rendait la séparation des pouvoirs maker/checker inexprimable |
| Secrétariat Général | `secretariat_general_agent` **et** `secretariat_general_responsable` | Subdivision **technique** d'un profil unique du CDC, imposée par le maker/checker (`validated_by <> submitted_by`) : l'agent saisit, le responsable valide. À acter explicitement en D3 |
| Commissaire aux comptes | `commissaire_aux_comptes` | Identité — consultation seule |
| Actionnaires | `actionnaire` | Identité — espace personnel |

#### 1.1.d Domaine et DNS

| # | Ressource | Sert à | Fourni par | Format attendu | Sensibilité | Transmission | Échéance |
|---|---|---|---|---|---|---|---|
| N1 | Nom de domaine | Adresse de la PWA, domaine d'envoi e-mail, réputation | DG / Communication | Domaine possédé par **Ekanbonou SA** (vérifier le WHOIS : le titulaire ne doit pas être un prestataire ni un salarié) | P3 | E-mail | **J0 + 2** |
| N2 | Accès à la zone DNS | Créer les enregistrements de vérification, SPF/DKIM/DMARC, CNAME d'hébergement | DSI | Accès délégué au registrar ou, **recommandé**, délégation de la zone à **Cloudflare** (compte Ekanbonou, plan `Free` suffisant en Sprint 1, `Pro` 20 USD/mois en production pour le WAF et le rate limiting) | P1 | Coffre-fort (identifiants) ou invitation Cloudflare nominative | **J0 + 2** |
| N3 | Plan de sous-domaines validé | Séparer les environnements | DSI + Communication | Proposition : `app.<domaine>` (PWA prod), `api.<domaine>` (API prod), `staging.<domaine>`, `api-staging.<domaine>`, `status.<domaine>` (page de statut, **hébergée ailleurs**), `mail.<domaine>` (sous-domaine d'envoi e-mail dédié) | P3 | E-mail | J0 + 2 |
| N4 | Certificats TLS | HTTPS | Automatique (Let's Encrypt via Vercel / Cloudflare / hébergeur API) | Aucune action, sauf si la politique interne impose une AC d'entreprise — dans ce cas fournir le certificat et sa clé | P0 si clé privée fournie | Coffre-fort | J0 + 5 |

---

### 1.2 NÉCESSAIRE SPRINT 2-3 — à provisionner pendant le Sprint 1 pour être prêt à temps

#### 1.2.a Hébergement applicatif

| # | Ressource | Sert à | Fourni par | Format attendu | Sensibilité | Transmission | Échéance |
|---|---|---|---|---|---|---|---|
| H1 | Compte **Vercel** (organisation Ekanbonou) | Déployer la PWA Next.js 15 | DSI | Plan `Pro` — le plan `Hobby` **interdit l'usage commercial**. 20 USD/mois/siège | P3 | Invitation nominative | J0 + 10 |
| H2 | Accès de déploiement Vercel | CI/CD | DSI | Rôle `Member` pour le prestataire ; token de déploiement dédié à la CI, **jamais un token personnel** | P1 | Coffre-fort | J0 + 10 |
| H3 | Hébergement de l'API NestJS | Exécuter le backend métier et les workers | DSI | **Recommandé : Fly.io** (région `cdg` Paris, proximité Supabase) ou **Render**. Alternative : VPS Docker (Hostinger/Scaleway) si la politique interne l'impose | P3 | Invitation / identifiants au coffre | **J0 + 10** |
| H4 | Token de déploiement API | CI/CD | DSI | Token de service dédié, portée limitée à l'application, rotation trimestrielle | P1 | Coffre-fort | J0 + 10 |
| H5 | Instance **Redis** managée | Rate limiting applicatif, OTP à durée de vie, verrous distribués | DSI | Upstash Redis (serverless, ~10 USD/mois) ou Redis Fly.io. URL `rediss://...` avec TLS | **P0** | Coffre-fort | J0 + 15 |

> **HYPOTHÈSE À VALIDER** : le déploiement de l'API se fait chez un hébergeur cloud (Fly.io/Render) et non sur une infrastructure interne à Ekanbonou. Si Ekanbonou dispose d'un datacenter ou impose un hébergement au Bénin, cette contrainte doit être remontée **avant J0 + 10** : elle change le dimensionnement, les coûts et le calendrier.

#### 1.2.b Passerelle SMS

| # | Ressource | Sert à | Fourni par | Format attendu | Sensibilité | Transmission | Échéance |
|---|---|---|---|---|---|---|---|
| M1 | **Contrat agrégateur SMS local** (route primaire) | OTP de connexion, rappels d'AG, avis de dividendes | DAF + DSI | Contrat signé avec un agrégateur couvrant **MTN, Moov et Celtiis** : MTN Bénin Corporate Bulk SMS, CC Africa/KyaSMS, FasterMessage. Grille tarifaire par opérateur, taux de DLR contractuel, latence P95 | P3 (contrat) | E-mail | **J0 + 15** |
| M2 | Clé API agrégateur local | Envoyer | DSI | `API key` + `account id` + URL de base + documentation du webhook de statut | **P0** | Coffre-fort | J0 + 20 |
| M3 | **Sender ID du flux NOTIFICATIONS** (convocations, rappels, avis de dividende) → variable `SMS_SENDER_ID_NOTIFICATIONS` | Identifier l'expéditeur, conformité MTN | Communication + DSI | **11 caractères maximum, `[A-Za-z0-9]` uniquement** : sans accent, sans espace, **et sans tiret ni caractère non alphanumérique**, plusieurs opérateurs de la sous-région les rejetant. Proposition : `EKANBONOU`. **Catégorie d'enregistrement opérateur demandée : transactionnel/service**, jamais promotionnel | P4 | E-mail | **J0 + 5 (dépôt du dossier)** |
| M4 | **Sender ID du flux OTP / sécurité** → variable `SMS_SENDER_ID_OTP` | Séparer les flux critiques : un blocage opérateur sur les notifications ne doit pas emporter les OTP | Communication | Proposition : `EKBAUTH` (11 car. max, purement alphanumérique — `EKB-AUTH` est **écarté** à cause du tiret). **Catégorie d'enregistrement opérateur demandée : transactionnel/service** | P4 | E-mail | J0 + 5 |
| M5 | Compte agrégateur international de secours | Basculer si la route primaire tombe pendant la fenêtre de convocation | DSI | Twilio ou Infobip. `ACCOUNT_SID` + `AUTH_TOKEN` (Twilio), ou clé API Infobip | **P0** | Coffre-fort | J0 + 25 |
| M6 | **Crédit initial** | Tester puis produire | DAF | Recharge minimale recommandée : **500 000 XOF** sur l'agrégateur local (≈ 33 000 segments à 15 XOF) + 200 USD sur le compte de secours | P3 | Confirmation e-mail | J0 + 20 |
| M7 | Documents d'entreprise pour l'enregistrement du sender ID | Dossier opérateur | Secrétariat Général | Extrait RCCM, IFU, papier à en-tête signé, 3 messages types par sender ID | P2 | Espace partagé chiffré | **J0 + 3** |

> **Délai critique** : l'enregistrement d'un sender ID alphanumérique prend **3 semaines chez Twilio** et 3 à 7 jours ouvrés chez un agrégateur local, avec des cas d'approbation opérateur allant jusqu'à **4 semaines**. Sur MTN Bénin, un expéditeur numérique international **échoue systématiquement**. Le dossier M7 doit donc être déposé au plus tard **J0 + 3**, avant même la signature du contrat M1.
>
> **Jeu de caractères — à confirmer AVANT le dépôt M7** : la contrainte `[A-Za-z0-9]` retenue en M3/M4 doit être confirmée par écrit auprès de l'agrégateur pour **chacun** des trois opérateurs (MTN, Moov, Celtiis). Un enregistrement est **irréversible à court terme** (3 à 4 semaines pour en déposer un autre) : une valeur refusée après dépôt fait perdre une fenêtre de convocation entière.
>
> **Nomenclature — piège de traduction** : dans ce document comme dans `.env.example`, les sender IDs sont désormais nommés **par le flux** (`OTP`, `NOTIFICATIONS`) et non par la catégorie d'enregistrement opérateur. Les **deux** sont demandés en catégorie « transactionnel/service ». La version précédente nommait une variable `SMS_SENDER_ID_TRANSACTIONAL` pour le flux OTP et `SMS_SENDER_ID_INSTITUTIONAL` pour les notifications, ce qui pouvait faire déposer un dossier M7 inversé.
>
> **Interdiction fonctionnelle** : le SMS n'est **jamais** un mode de convocation valable au sens de l'article 516 AUSCGIE. Il est un canal de rappel et d'alerte. Voir § 2.6.

#### 1.2.c Service e-mail transactionnel

| # | Ressource | Sert à | Fourni par | Format attendu | Sensibilité | Transmission | Échéance |
|---|---|---|---|---|---|---|---|
| E1 | Compte **Amazon SES** (recommandé) | Convocations d'AG par e-mail, attestations, notifications | DSI | Compte AWS Ekanbonou, région `eu-west-3`, **sortie du bac à sable SES demandée explicitement** (procédure de 24 à 48 h, à lancer tôt) | P3 | Invitation IAM | J0 + 15 |
| E2 | Utilisateur IAM dédié + clés | Envoyer via l'API SES | DSI | `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` d'un utilisateur IAM restreint à `ses:SendEmail`, `ses:SendRawEmail` | **P0** | Coffre-fort | J0 + 15 |
| E3 | **Domaine d'envoi vérifié** | Délivrabilité | DSI | Sous-domaine dédié `mail.<domaine>` vérifié dans SES, **jamais le domaine racine** | P3 | Enregistrements DNS | **J0 + 15** |
| E4 | **SPF, DKIM, DMARC** | Franchir les filtres Gmail/Yahoo | DSI (pose des enregistrements) | SPF `v=spf1 include:amazonses.com -all` ; DKIM 2048 bits (3 CNAME fournis par SES) ; DMARC `v=DMARC1; p=none; rua=mailto:dmarc@<domaine>` puis durcissement vers `p=quarantine` | P3 | Zone DNS | **J0 + 15** |
| E5 | Adresse e-mail expéditrice et adresse de réponse | Identité de l'expéditeur | Secrétariat Général | Ex. `registre@<domaine>` (From), `secretariat@<domaine>` (Reply-To), `dmarc@<domaine>` (rapports), `dpo@<domaine>` (droits des personnes) | P4 | E-mail | J0 + 15 |
| E6 | Inscription à **Google Postmaster Tools** | Surveiller le taux de plainte | DSI | Domaine `mail.<domaine>` vérifié | P3 | Interface Google | J0 + 20 |
| E7 | **IP dédiée SES + plan de chauffe** | Envoyer 10 000 convocations en quelques heures sans être filtré | DSI | IP dédiée managée (15 USD/mois) ou standard (24,95 USD/mois), chauffe progressive sur **4 à 6 semaines** avant la première AG | P3 | Configuration SES | **AG − 45 jours** |
| E8 | Compte de secours (Resend ou Postmark) | OTP et alertes de sécurité si SES est indisponible | DSI | Clé API | P0 | Coffre-fort | J0 + 25 |

> **Seuil Gmail/Yahoo** : 10 000 convocations en une journée dépassent les 5 000 messages/jour et classent le domaine « expéditeur de masse » de façon permanente. SPF + DKIM + DMARC, désabonnement en un clic sur les flux informatifs et taux de plainte < 0,3 % (cible < 0,1 %) deviennent obligatoires. **Le lien de désabonnement ne doit jamais permettre de se soustraire à une convocation légale** : il bascule l'actionnaire en notification postale.

#### 1.2.d Outillage projet

| # | Ressource | Sert à | Fourni par | Format attendu | Sensibilité | Transmission | Échéance |
|---|---|---|---|---|---|---|---|
| O1 | **Trello** ou **Jira** | Suivi des tâches, recette, journal des décisions | Chef de projet Ekanbonou | Tableau `EKANBONOU-REGISTRE` avec colonnes `Backlog / Sprint / En cours / Revue / Recette client / Fait`. Invitation du prestataire | P3 | Invitation | J0 + 3 |
| O2 | **Figma** | Maquettes de la PWA, validation UX par le métier | Communication / Chef de projet | Fichier ou équipe Figma, invitation en `Can edit` pour le prestataire, `Can view` pour les valideurs métier | P3 | Invitation | J0 + 10 |
| O3 | **Charte graphique et logo** | Habiller la PWA et les documents PDF | Communication | Logo en **SVG** + PNG 512×512 fond transparent, palette en hexadécimal, polices (fichiers ou licence), gabarit de papier à en-tête | P4 | Espace partagé | **J0 + 5** |
| O4 | **Sentry** | Suivi des erreurs applicatives front et back | DSI | Organisation Ekanbonou, 2 projets (`ekanbonou-web`, `ekanbonou-api`). Plan `Developer` gratuit en Sprint 1, `Team` (26 USD/mois) en production | P1 (DSN) | Coffre-fort | J0 + 15 |
| O5 | **Grafana Cloud** (offre gratuite) | Scraper les métriques Prometheus Supabase, tableaux de bord de charge | DSI | Compte + jeton d'ingestion | P1 | Coffre-fort | J0 + 20 |
| O6 | Puits de logs externe | Rétention des logs au-delà des 7 jours du plan Pro Supabase | DSI | BetterStack, Axiom ou Loki. Rétention **12 mois minimum** | P1 | Coffre-fort | J0 + 25 |
| O7 | Adresse e-mail d'alerte + numéro d'astreinte | Recevoir les alertes de production | DSI | Liste de diffusion `alertes-registre@<domaine>` + 2 numéros E.164 | P2 | E-mail | J0 + 20 |

---

### 1.3 AVANT MISE EN PRODUCTION — bloquant pour la mise en service, pas pour le développement

> **Nomenclature** : les identifiants de cette section sont préfixés `MEP-` et **ne sont pas** des niveaux de sensibilité. L'échelle de sensibilité `P0`…`P4` définie au § 0 conserve son sens exclusif dans la colonne « Sensibilité ». La version précédente numérotait ces lignes `P1`…`P15`, ce qui rendait une ligne comme « `P4` | KMS externe | … | `P0` » illisible. Les renvois de `.env.example` (§ 5, 11 et 12) utilisent la nouvelle nomenclature.

| # | Ressource | Sert à | Fourni par | Format attendu | Sensibilité | Transmission | Échéance |
|---|---|---|---|---|---|---|---|
| MEP-01 | **Add-on PITR Supabase activé** | Revenir en arrière après une corruption logique (migration ou batch fautif) | DAF + DSI | 7 jours = 100 USD/mois minimum. Exige un compute `Small` minimum | P3 | Confirmation | **MEP − 30 j** |
| MEP-02 | **Coffre de sauvegarde indépendant** chez un autre fournisseur | Survivre à la perte du compte Supabase, litige ou suppression de projet | DSI | Bucket **S3 Object Lock mode Compliance**, rétention 10 ans (AWS S3, Backblaze B2, Wasabi). Clés d'accès dédiées à un utilisateur en écriture seule | **P0** | Coffre-fort | **MEP − 30 j** |
| MEP-03 | **Clé publique de chiffrement des sauvegardes** | Chiffrer les dumps avant dépôt | RSSI / DSI | Clé publique `age` ou GPG. La clé privée reste chez Ekanbonou, **jamais chez le prestataire** | P4 (publique) / P0 (privée, non transmise) | E-mail (publique) | MEP − 30 j |
| MEP-04 | **KMS externe** | Chiffrement en enveloppe des colonnes sensibles (pièce d'identité, RIB), clé HMAC des index aveugles, clé de signature Ed25519 des ancres d'audit | DSI | AWS KMS (`eu-west-3`), GCP KMS ou HashiCorp Vault Transit. **Fournisseur différent de Supabase.** Fournir `KMS_KEY_ID` et les identifiants IAM restreints | **P0** | Coffre-fort | **MEP − 45 j** |
| MEP-05 | **Cloudflare plan Pro** + règles WAF | Rate limiting sur `/auth/*`, protection anti-bot, Turnstile | DSI | 20 USD/mois. Zone déjà déléguée (N2). Clés Turnstile (site key + secret key) | P1 (secret key) | Coffre-fort | MEP − 30 j |
| MEP-06 | **Dossier APDP déposé et accusé de réception obtenu** | Légalité du traitement | Conseil juridique + DPO | Récépissé de déclaration APDP + formulaire de transfert hors Bénin si S3 ≠ Bénin | P2 | Espace partagé | **MEP − 60 j — BLOQUANT LÉGAL** |
| MEP-07 | **Correspondant à la protection des données (DPO)** désigné et publié | Obligation légale, point de contact des actionnaires | DG | Nom, fonction, e-mail `dpo@<domaine>`, publié dans la politique de confidentialité | P4 | E-mail | MEP − 60 j |
| MEP-08 | **Politique de confidentialité** en français | Publication obligatoire | Conseil juridique | Document mentionnant l'APDP, les finalités, les durées de conservation, les voies de recours | P4 | Espace partagé | MEP − 30 j |
| MEP-09 | **Solution d'horodatage qualifié RFC 3161** | Valeur probante des PV d'AG, bulletins de vote, ancres d'audit — art. 266 et 288 du Code du numérique béninois | DSI + juridique | URL du service TSA + identifiants. **HYPOTHÈSE À VALIDER** : aucun prestataire de service de confiance qualifié béninois n'a pu être identifié ; un TSA européen (Certigna, Universign, DigiCert) est proposé par défaut, sous réserve d'acceptabilité par le conseil juridique béninois | P1 | Coffre-fort | **MEP − 45 j** |
| MEP-10 | **Solution de signature électronique** (optionnelle mais recommandée) | Signature des PV, des attestations et des procurations | DG + juridique | Prestataire à arbitrer (Yousign, DocuSign, ou signature détachée Ed25519 avec certificat de société publié). **HYPOTHÈSE À VALIDER** : le niveau de signature exigé par les statuts d'Ekanbonou n'est pas connu | P1 | Coffre-fort | MEP − 45 j |
| MEP-11 | **Service antivirus pour les téléversements** | Scanner les pièces d'identité et procurations — Supabase Storage n'offre aucun antivirus | DSI | Conteneur ClamAV déployé chez l'hébergeur API, ou service tiers | P3 | — | MEP − 30 j |
| MEP-12 | **Page de statut hébergée ailleurs** | Communiquer pendant une panne | DSI | Statuspage.io (offre gratuite) ou page statique sur un autre fournisseur **et un autre domaine** | P4 | E-mail | MEP − 15 j |
| MEP-13 | **Test d'intrusion externe** | Valider l'espace actionnaire avant ouverture | DG (commande) | Prestataire indépendant. Périmètre : IDOR sur l'espace actionnaire, escalade de privilèges, parcours d'authentification et de récupération de compte, exports de masse | P2 (rapport) | Espace partagé chiffré | **MEP − 30 j** |
| MEP-14 | **Comptes nominatifs du commissaire aux comptes** | Accès en lecture seule tracé | Secrétariat Général | Nom, e-mail, téléphone E.164 de **chaque** collaborateur du cabinet. **Aucun compte partagé.** Date de fin de mandat pour l'expiration automatique | P2 | Espace partagé chiffré | MEP − 15 j |
| MEP-15 | Contrat de sous-traitance / clause de protection des données avec le prestataire | Conformité APDP | Conseil juridique | Avenant au contrat de prestation | P3 | E-mail | MEP − 60 j |
| MEP-16 | **Copie locale du registre et des documents sociaux, consultable au siège social**, et procédure de consultation sur place | Satisfaire l'obligation OHADA de **tenue du registre des titres nominatifs et de mise à disposition des documents sociaux au siège social**, et le droit de communication des actionnaires et du commissaire aux comptes, **qui s'exerce au siège**. Une infrastructure managée à Paris ne constitue pas, à elle seule, une tenue au siège | DSI + Secrétariat Général | Poste dédié au siège (hors ligne ou en réseau interne) portant un **export périodique scellé** (hash publié, horodatage MEP-09), fréquence au moins mensuelle et à chaque mouvement de titres significatif, **plus** une procédure écrite de consultation sur place : qui accueille, sur quelle pièce d'identité, avec quelle traçabilité, sous quel délai de réponse | P2 | Espace partagé chiffré (procédure) | **MEP − 30 j** |

---

## 2. Données et documents métier à fournir par le client

Ces éléments sont **aussi bloquants que les accès techniques**. Sans les statuts et le registre actuel, le modèle de données ne peut pas être figé ni la reprise préparée.

### 2.1 Documents constitutifs et juridiques

| # | Document | Sert à | Fourni par | Format attendu | Sensibilité | Échéance |
|---|---|---|---|---|---|---|
| J1 | **Statuts à jour** de Ekanbonou SA | Voir la liste détaillée ci-dessous : c'est l'item qui commande le plus grand nombre de règles paramétrées | Secrétariat Général | PDF signé, version en vigueur, avec l'historique des modifications | P2 | **J0 + 3 — BLOQUANT** |
| J2 | **Extrait RCCM** de moins de 3 mois | Identité légale, dossiers sender ID et APDP, mentions des documents générés | Secrétariat Général | PDF | P2 | **J0 + 3** |
| J3 | **IFU / NIF** de la société | Mentions fiscales des bordereaux de dividendes | DAF | Numéro | P2 | J0 + 5 |
| J4 | **Capital social** : montant, nombre d'actions, **valeur nominale unitaire** | Cœur du modèle : contrôle d'intégrité `somme des titres × valeur nominale = capital social` | DAF | Tableau : montant en XOF, nombre d'actions, valeur nominale en XOF. **Le montant fourni doit être supérieur ou égal au capital minimum légal d'une SA de droit OHADA (dix millions de francs CFA)** et strictement positif. **Toute divergence avec le produit `nombre d'actions × valeur nominale` doit être expliquée par écrit avant reprise** — elle révèle soit un registre faux, soit une opération sur le capital non enregistrée (J5). Le nominal doit également respecter le montant minimum légal des actions | P2 | **J0 + 3 — BLOQUANT** |
| J5 | **Historique des opérations sur le capital** | Reconstituer l'évolution du capital (module E du cahier des charges) | DAF + Secrétariat Général | Tableau daté : augmentations, réductions, incorporations de réserves, avec les PV et actes correspondants | P2 | J0 + 15 |
| J6 | **Catégories d'actions existantes** | Modéliser les classes de titres | Secrétariat Général | Liste : dénomination, droits de vote attachés, droits au dividende, privilèges, restrictions de cession. Si une seule catégorie, le confirmer explicitement | P2 | **J0 + 3 — BLOQUANT** |
| J7 | **Dates de l'exercice social** et **date de clôture retenue comme paramètre d'alerte** | Calendrier des AG et **alerte système de tenue de l'AGO** : l'assemblée générale ordinaire est réunie **au moins une fois par an, dans les six mois de la clôture de l'exercice, sauf prorogation accordée par décision de justice** (art. 548 AUSCGIE — **numéro à faire confirmer par le référent juridique avant diffusion**). Base du calcul des dividendes et du délai de mise en paiement (voir F1) | DAF | Date de début et de clôture, ex. `01/01 – 31/12`. La clôture pilote deux échéances dérivées calculées par le système : **AGO au plus tard clôture + 6 mois**, **paiement des dividendes au plus tard clôture + 9 mois** | P2 | J0 + 3 |
| J8 | **PV des 3 derniers exercices** (AGO et AGE) | **Double usage** : (a) gabarit de rédaction automatique, mentions obligatoires, structure des résolutions ; (b) **pièces à publier dans l'espace actionnaire au titre du droit de communication permanent** — ce ne sont pas seulement des modèles. Voir J12 | Secrétariat Général | PDF ou Word, **plus** la version numérisée destinée à la publication | P2 | J0 + 10 |
| J9 | **Rapport du commissaire aux comptes** du dernier exercice | Format des états attendus, périmètre de contrôle | DAF | PDF | P2 | J0 + 15 |
| J10 | **Règlement intérieur des AG**, s'il existe | **Modalités pratiques d'organisation uniquement** : accueil et émargement, police de séance, ordre des interventions, bureau de l'assemblée, modalités de dépouillement. **Un règlement intérieur ne peut ni fixer ni assouplir un quorum, une majorité, ni ouvrir le vote par correspondance** : ces points relèvent de la loi puis des statuts et sont demandés en J1 | Secrétariat Général | Document | P2 | J0 + 15 |
| J11 | **Forme des actions et mode de convocation retenu** — confirmation écrite | Commande **tout** l'arbitrage de convocation, le budget § 5.4 et le paramétrage du routage. Sous l'AUSCGIE, l'insertion dans un **journal d'annonces légales** habilité est le mode de **principe** ; la convocation individuelle (lettre au porteur contre récépissé, LRAR, télécopie, courrier électronique) n'est qu'une **faculté de substitution, ouverte uniquement si toutes les actions de la société sont nominatives** | Secrétariat Général + référent juridique | Deux réponses écrites : (1) **la totalité des actions est-elle nominative ?** (condition légale de la substitution) ; (2) **mode retenu** : insertion JAL seule, convocation individuelle seule, ou les deux cumulativement — et, si les deux, lequel fonde la régularité | P2 | **J0 + 3 — BLOQUANT** |
| J12 | **Archives destinées à la mise à disposition permanente** : feuilles de présence, états financiers et rapports des **trois derniers exercices** | L'AUSCGIE ouvre à tout actionnaire un **droit de communication permanent**, exerçable **à toute époque** et non seulement pendant la fenêtre de quinze jours précédant une assemblée : documents sociaux, procès-verbaux **et feuilles de présence des trois derniers exercices. Un espace actionnaire qui ne publierait ces pièces que 15 jours avant chaque AG ne satisferait pas l'obligation.** Paramètre correspondant : `PERMANENT_DISCLOSURE_FISCAL_YEARS`, distinct de `AG_DOCUMENT_AVAILABILITY_DAYS` | Secrétariat Général | Numérisation complète, indexée par exercice et par assemblée. **L'article exact fondant l'étendue de ce droit doit être vérifié et cité par le référent juridique avant publication de l'espace actionnaire** | P2 | **J0 + 15** |
| J13 | **Rapport de gestion et états financiers du dernier exercice**, plus le **PV et la résolution d'AGO** d'approbation des comptes et d'affectation du résultat | Fait générateur juridique de toute distribution (voir F8) et référentiel des rapports légaux du module F | DAF + Secrétariat Général | PDF signés | P2 | **J0 + 15** |

#### Contenu attendu des statuts (J1) — liste exhaustive

Chaque point ci-dessous alimente un paramètre ou une règle de validation. **Si les statuts sont muets sur un point, le dire explicitement par écrit** : le silence n'est pas une réponse, il déclenche l'application de la règle légale supplétive et, dans deux cas, il rend un module inexploitable.

1. Régime des actions, **forme (nominative ou non — recoupe J11)**, clauses d'agrément et de préemption.
2. **Quorums et majorités statutaires**, assemblée par assemblée. **Les valeurs statutaires ne peuvent être inférieures aux planchers légaux** (quart des actions à droit de vote sur première convocation en AGO, aucun quorum sur deuxième convocation ; moitié puis quart en AGE, avec majorité des deux tiers) : **en cas d'écart vers le bas, la valeur légale s'applique** et la valeur statutaire est rejetée par le paramétrage.
3. Règles de convocation : auteur, mode, délais statutaires s'ils sont **plus longs** que le minimum légal.
4. Procurations : qui peut être mandataire, forme du pouvoir, plafond éventuel de mandats.
5. **BLOQUANT — clause autorisant la participation et le vote aux assemblées par visioconférence ou autres moyens de télécommunication, et clause autorisant le vote par correspondance ; à défaut, indiquer si une modification statutaire est envisagée.** Sous l'AUSCGIE, ces modalités ne sont ouvertes **que si les statuts les prévoient**. Le vote électronique étant une fonctionnalité contractuelle (cahier des charges § 4.D), des statuts muets rendent **tout scrutin tenu via le logiciel irrégulier** et le module D inexploitable tant qu'une AGE modificative n'a pas été tenue — convocation 15 jours, quorum AGE renforcé, majorité des deux tiers, soit **3 à 6 mois de calendrier non prévus au plan de sprints**. Voir H-11 et R-15. **Échéance J0 + 3, même criticité que J1.**
6. **Répartition du droit de vote en cas de démembrement** : clause statutaire éventuelle attribuant le vote entre usufruitier et nu-propriétaire. À défaut de clause, **acter par écrit l'application de la règle légale supplétive** — vote à l'usufruitier en assemblée ordinaire, au nu-propriétaire en assemblée extraordinaire. Le paramétrage doit porter la trace de la source retenue (statutaire ou supplétive).
7. Mode d'administration (conseil d'administration ou administrateur général), organe compétent pour convoquer.
8. **Dotation de la réserve légale** si les statuts prévoient une dotation **supérieure** au minimum légal (voir F2).
9. Niveau de signature exigé pour les PV et les attestations (recoupe MEP-10).

### 2.2 Registre et mouvements — reprise de données

| # | Donnée | Sert à | Fourni par | Format attendu | Sensibilité | Échéance |
|---|---|---|---|---|---|---|
| R1 | **Registre actuel des actionnaires** | Reprise de données, initialisation du ledger | Secrétariat Général | **Fichier Excel/CSV demandé explicitement.** Si le registre est papier ou manuscrit, une phase de saisie doit être budgétée séparément (voir R-08 § 7). Colonnes minimales : identifiant interne actuel, nom, prénoms, raison sociale si personne morale, date et lieu de naissance, nationalité, adresse postale complète, téléphone, e-mail, type et numéro de pièce d'identité, nombre d'actions, catégorie d'actions, date d'entrée au capital, forme (nominatif), coordonnées bancaires | **P2 (données personnelles + financières)** | **J0 + 10 — BLOQUANT** |
| R2 | **Historique complet des mouvements de titres** | Alimenter le ledger append-only, reconstituer les positions à toute date | Secrétariat Général | Excel/CSV : date d'effet, date d'inscription, cédant, cessionnaire, nombre de titres, catégorie, prix unitaire, nature (souscription, cession, transmission, donation, réduction), référence de l'acte, référence de l'agrément | P2 | **J0 + 15 — BLOQUANT** |
| R3 | **Scans des pièces d'identité** actuellement détenues | Archivage documentaire (fonctionnalité A du cahier des charges) | Secrétariat Général | PDF/JPEG, **nommés par l'identifiant actionnaire**, sans PII dans le nom de fichier. Livraison par lot chiffré, jamais par e-mail | **P2 — sensibilité maximale** | J0 + 25 |
| R4 | **Coordonnées bancaires de règlement des dividendes** | Exécution des paiements | DAF | Excel séparé du R1, transmis distinctement, chiffré | **P2** | Sprint 3 |
| R5 | **Situations particulières sur les titres** : actions non entièrement libérées, nantissements, **usufruit / nue-propriété**, **indivisions et successions en cours**, **actionnaires mineurs ou sous mesure de protection** | Modéliser les démembrements, les indivisions et les restrictions de droit de vote — ces cas commandent **directement** le calcul du quorum, la feuille de présence et l'attribution d'un compte d'espace actionnaire | Secrétariat Général | Tableau, **ou confirmation écrite qu'il n'en existe aucun, catégorie par catégorie**. Pour les **indivisions** (fréquentes sur un registre familial ancien, notamment successions non liquidées) : liste des indivisaires, **mandataire commun désigné** et acte de désignation — l'AUSCGIE impose que les copropriétaires d'actions indivises soient représentés par **un mandataire unique**, désigné entre eux ou en justice ; sans lui, l'indivision ne vote pas et ne compte pas au quorum comme un actionnaire ordinaire. Pour les **démembrements** : indiquer la règle de vote applicable (statutaire ou légale supplétive, voir J1 point 6). Pour les **mineurs et protégés** : représentant légal, qualité, pièce justificative, **le compte d'espace actionnaire étant ouvert au représentant et non à l'incapable** | P2 | J0 + 15 |
| R6 | **Actionnaires personnes morales** : représentants légaux | Rattacher un compte utilisateur à une personne morale | Secrétariat Général | Liste : personne morale, RCCM, représentant, pouvoir | P2 | J0 + 20 |

> **Qualité des données — traitement en deux temps, à ne pas confondre.** Le Bénin est passé d'une numérotation à 8 chiffres à **10 chiffres avec préfixe `01`** le 30 novembre 2024, obligatoire depuis le 1er janvier 2025.
>
> **Temps 1 — conversion de format : automatique, déterministe, journalisée.** La renumérotation est une transformation **mécanique** : les 8 chiffres existants sont préfixés par `01` (`+229 9X XX XX XX` → `+229 01 9X XX XX XX`). Un numéro historique à 8 chiffres n'est donc **pas** « inexploitable » : il est **convertible sans ambiguïté**. La migration est appliquée automatiquement, la **valeur d'origine est conservée** dans une colonne dédiée, et chaque conversion est tracée. Ce temps ne requiert aucune intervention humaine.
>
> **Temps 2 — validité et attribution : c'est là qu'est le vrai risque.** Ce que la conversion ne dit pas, c'est si le numéro **converti** est toujours valide, joignable et attribué à la même personne. Sur un registre ancien, le taux de numéros obsolètes, réattribués ou erronés dépasse couramment **20 à 30 %**, et le fait n'est découvert qu'au moment de la première campagne — trop tard pour organiser le repli postal dans le délai légal de quinze jours **calendaires**. Une **vérification HLR** de l'ensemble du fichier converti (≈ 50 EUR pour 10 000 numéros) est donc exécutée dès la reprise.
>
> **Traitement manuel réservé au seul lot d'exceptions HLR** : numéros non joignables, non attribués, formats hors norme (longueur aberrante, préfixe inconnu, indicatif étranger non déclaré), doublons entre deux actionnaires. **C'est sur ce lot, et sur lui seul, que s'applique la règle « aucune correction automatique en cas de doute »** — attribuer par erreur le compte d'un actionnaire à un tiers est irréversible. Le dimensionnement de la charge du Secrétariat Général se fait donc sur le volume d'exceptions, non sur 100 % du fichier.

### 2.3 Modèles de documents et identité visuelle

| # | Élément | Sert à | Fourni par | Format attendu | Échéance |
|---|---|---|---|---|---|
| T1 | Modèle actuel d'**attestation d'actionnaire** | Gabarit PDF généré | Secrétariat Général | Word/PDF, avec les mentions obligatoires et les signataires | J0 + 10 |
| T2 | Modèle de **certificat de détention d'actions** | Gabarit PDF | Secrétariat Général | Word/PDF | J0 + 10 |
| T3 | Modèle de **lettre de convocation** et d'**avis de convocation** à l'AG | Gabarit portant les **mentions obligatoires de l'avis de convocation**, énumérées ci-dessous | Secrétariat Général | Word/PDF | J0 + 10 |
| T4 | Modèle de **procès-verbal** d'AGO et d'AGE | Rédaction automatique (fonctionnalité D) | Secrétariat Général | Word | J0 + 10 |
| T5 | Modèle de **feuille de présence** et de **formulaire de procuration** | Conformité AUSCGIE, calcul du quorum | Secrétariat Général | Word/PDF | J0 + 10 |
| T6 | Modèle de **bordereau de dividende** | Édition (fonctionnalité C) | DAF | Word/Excel | J0 + 15 |
| T7 | **Logo, charte graphique, polices** | Habillage PWA et PDF | Communication | Voir O3 § 1.2.d | **J0 + 5** |
| T8 | **Signatures et cachets scannés** des dirigeants habilités | Apposition sur les documents générés | Secrétariat Général | PNG fond transparent, 600 dpi. **Décision à acter** : signature scannée ou signature électronique (MEP-10). Sensibilité **P2** | J0 + 20 |

> **Renvois d'articles — correction et mise en garde.** La version précédente rattachait les mentions obligatoires de la convocation aux « art. 516/518 AUSCGIE ». Ce renvoi est **incohérent avec l'usage que ce document fait lui-même de ces articles** : l'**art. 516** y désigne partout l'auteur et le **mode** de convocation, l'**art. 518** le **délai**. **Aucun de ces deux articles n'énumère les mentions obligatoires de l'avis de convocation**, qui relèvent d'un article distinct. **Le numéro exact doit être établi et cité par le référent juridique avant diffusion du gabarit** (échéance J0 + 20) ; aucun numéro n'est avancé ici plutôt que d'en avancer un faux.
>
> **Mentions que le gabarit T3 doit produire, quelle que soit la numérotation retenue** : dénomination sociale ; forme de la société ; montant du capital social ; adresse du siège social ; **numéro d'immatriculation au RCCM** ; jour, heure et lieu de l'assemblée ; **nature de l'assemblée** (ordinaire, extraordinaire, mixte) ; **ordre du jour** ; **texte des projets de résolutions** soumis au vote ; modalités de participation, de représentation et, le cas échéant, de vote à distance ; lieu et conditions d'exercice du droit de communication.

### 2.4 Utilisateurs internes

| # | Élément | Sert à | Fourni par | Format attendu | Sensibilité | Échéance |
|---|---|---|---|---|---|---|
| U1 | **Liste nominative des utilisateurs des profils internes** — les **6 profils du cahier des charges**, projetés sur les rôles techniques de la table D3 | Créer les comptes, appliquer le RBAC et le maker/checker | DG + DSI | Tableau : nom, prénom, **personne physique de rattachement**, fonction, rôle technique parmi `administrateur_systeme`, `president_directeur_general`, `direction_financiere`, `secretariat_general_agent`, `secretariat_general_responsable`, `commissaire_aux_comptes` (le profil `actionnaire` n'est pas créé nominativement ici : il découle du registre), e-mail professionnel, **numéro de téléphone au format `+22901XXXXXXXX`** | P2 | **J0 + 10** |
| U2 | **Désignation des binômes maker/checker et règles d'incompatibilité** | Séparation des pouvoirs **réelle**, imposée en base | DG | Pour chaque type d'opération sensible : qui saisit, qui valide, qui valide en second au-delà du seuil. **Quatre règles à valider explicitement, voir l'encadré ci-dessous** | P3 | J0 + 15 |
| U3 | **Seuil de double validation** | Paramétrage du contrôle renforcé | DAF + DG | Montant en XOF (proposition : 5 000 000 XOF de dividendes) et pourcentage du capital (proposition : 5 %). **HYPOTHÈSE À VALIDER** | P3 | J0 + 15 |
| U4 | **Suppléants et procédure d'intérim** | Continuité pendant les congés | DG | Liste des délégations bornées dans le temps | P3 | J0 + 20 |

> **La séparation des pouvoirs porte sur des PERSONNES, pas sur des comptes.** La contrainte `validated_by <> submitted_by` seule est satisfaite par **une seule personne physique disposant de deux comptes** — situation garantie ici, puisque les comptes sont créés par la DSI. Quatre règles rendent le contrôle effectif ; elles sont à valider en U2 et à reporter dans la matrice D3 :
>
> 1. **Rattachement à une personne physique.** Une table `personne` distincte de `utilisateur` ; un compte appartient à exactement une personne. La contrainte de base porte sur la personne : `validated_by_person <> submitted_by_person`. `DUAL_APPROVAL_MIN_VALIDATORS=2` compte des **personnes distinctes**, jamais des comptes.
> 2. **Incompatibilité de l'administrateur système.** Le rôle `administrateur_systeme` est **incompatible en base** (contrainte d'exclusion) avec tout rôle métier, et **dépourvu par construction de tout droit d'approbation métier**. Sans cette règle, l'administrateur s'attribue `direction_financiere`, valide en second sa propre opération soumise sous une autre identité, puis reprend son profil initial : le contrôle censé protéger les mouvements de titres et les distributions au-delà de 5 000 000 XOF est intégralement contourné.
> 3. **Les changements de rôle sont eux-mêmes sous maker/checker.** Création de compte, changement de rôle et délégation d'intérim (U4) suivent le même dispositif que les opérations métier, avec **interdiction explicite de l'auto-attribution** (`granted_by <> grantee_person`) et **audit obligatoire non désactivable**.
> 4. **Les délégations d'intérim sont bornées** dans le temps, tracées, et ne peuvent pas franchir une incompatibilité (un suppléant ne cumule jamais les deux côtés d'un binôme).

### 2.5 Finance, fiscalité et comptabilité

| # | Élément | Sert à | Fourni par | Format attendu | Sensibilité | Échéance |
|---|---|---|---|---|---|---|
| F1 | **Politique de dividendes** | Moteur de calcul | DG + DAF | Document : base de calcul, arrondis, traitement des rompus, date d'arrêté des droits (record date), **délai de mise en paiement — dans la limite légale de neuf mois après la clôture de l'exercice, toute prolongation supposant une décision de justice** (plafond d'ordre public : une politique à 12 mois est illégale et sera refusée par le paramétrage, voir `DIVIDEND_PAYMENT_MAX_DAYS_AFTER_FY_END`), sort des dividendes non réclamés. **Deux règles métier non négociables, testables et imposées en base** : (a) *aucune campagne de dividende ne peut être créée sans référence à une résolution d'AGO enregistrée* (voir F8) ; (b) *le total distribué ne peut excéder le bénéfice distribuable arrêté* | P2 | **J0 + 15** |
| F2 | **Règles de la réserve légale** applicables | Conformité AUSCGIE | DAF + juridique | **Confirmation que les statuts ne prévoient pas de dotation supérieure au minimum légal.** Le minimum est d'ordre public : prélèvement d'**un dixième au moins du bénéfice net diminué des pertes antérieures**, jusqu'à ce que la réserve atteigne **le cinquième du capital social**. **Les statuts ne peuvent qu'être plus exigeants, jamais moins** : ce n'est pas un paramètre arbitrable, et une validation client à 5 % produirait des affectations de résultat illégales et des dividendes surévalués | P2 | J0 + 15 |
| F3 | **Cadre de la retenue à la source sur dividendes au Bénin (IRVM)** | Calcul net à payer, bordereaux, déclaration fiscale | DAF + conseil fiscal | **HYPOTHÈSE À VALIDER** : taux, assiette, cas d'exonération, traitement différencié résident / non-résident, conventions fiscales applicables à la diaspora. Ce point **doit être confirmé par le conseil fiscal d'Ekanbonou**, non par l'équipe technique | P2 | **J0 + 20 — BLOQUANT SPRINT DIVIDENDES** |
| F4 | **Plan comptable** et **format d'export attendu par le comptable** | Export comptable (fonctionnalité C) | DAF + expert-comptable | Nom du logiciel comptable cible, format exact (`CSV`, `TXT` positionnel, `FEC`, format Sage/Odoo…), un **fichier d'exemple réel** avec ses colonnes et ses comptes | P2 | **J0 + 20** |
| F5 | **Comptes comptables à mouvementer** | Écritures de dividendes | DAF | Numéros SYSCOHADA : compte d'actionnaires, dividendes à payer, retenue à la source | P2 | J0 + 20 |
| F6 | **Prestataire de paiement (PSP)** pour la mise en paiement | Exécution des versements | DAF | Nom, API disponible ou virement bancaire manuel, limite de débit, format de fichier de virement. **HYPOTHÈSE À VALIDER** : si aucun PSP n'est retenu, le système produit un fichier de virement et l'exécution reste manuelle | P2 | J0 + 25 |
| F7 | **Devise et unité d'arrondi** | Intégrité des calculs | DAF | XOF, arrondi à l'unité indivisible (1 XOF), résidu d'arrondi porté sur une ligne dédiée. À confirmer | P3 | J0 + 10 |
| F8 | **Résolution d'AGO autorisant la distribution** — pour **chaque** campagne de dividende | **Fait générateur juridique de toute distribution.** En droit OHADA, seule la résolution de l'**assemblée générale ordinaire statuant sur les comptes et décidant l'affectation du résultat** autorise une distribution. Le cahier des charges § 4.C parle de « validation par les administrateurs » : **cette formulation est juridiquement inexacte** et ne peut pas fonder le paramétrage. Sans ce verrou, le moteur peut être exécuté sans référence à aucune résolution, ce qui expose la société à une **distribution de dividendes fictifs, infraction pénalement sanctionnée par l'AUSCGIE** | DAF + Secrétariat Général | Pour chaque exercice distribué : **PV et résolution d'AGO** d'approbation des comptes et d'affectation du résultat ; **états financiers approuvés** ; **montant du bénéfice distribuable arrêté** — bénéfice de l'exercice, **diminué des pertes antérieures et du prélèvement pour la réserve légale, augmenté du report à nouveau bénéficiaire** ; **montant du dividende unitaire voté** ; date de mise en paiement décidée | P2 | **J0 + 20 — BLOQUANT SPRINT DIVIDENDES** |

### 2.6 Convocation et notification — éléments juridiques indispensables

| # | Élément | Sert à | Fourni par | Format attendu | Sensibilité | Échéance |
|---|---|---|---|---|---|---|
| C1a | **Stock existant d'accords écrits** de convocation par e-mail — remise et inventaire | L'e-mail n'est un mode de convocation individuelle recevable **que** si l'actionnaire a donné son accord écrit préalable et communiqué son adresse (et **que** si la convocation individuelle est elle-même ouverte, voir J11) | Secrétariat Général | **Remise des accords déjà détenus**, avec inventaire et **taux de couverture du registre** exprimé en pourcentage. Un item coché « fourni » avec zéro accord doit rester visible comme tel | P2 | **J0 + 25** |
| C1b | **Campagne de collecte des accords manquants** | Faire converger le registre vers la convocation électronique — **chantier à part entière**, distinct de C1a, qui ne peut pas être bouclé en 25 jours ouvrés sur 10 000 actionnaires | Secrétariat Général (porteur) | Plan de campagne : objectif de **taux de couverture**, jalons intermédiaires, canal de collecte, modèle de formulaire, **indicateur de suivi mensuel** reporté au comité de projet. Adossement recommandé à un paiement de dividendes ou à l'AG précédente | P2 | **AG − 90 j (calendaires)** |
| C2 | **Journal d'annonces légales habilité** du lieu du siège | **Mode de convocation de droit commun** sous l'AUSCGIE : l'insertion au JAL est le mode de **principe**, la convocation individuelle n'en est qu'une **faculté de substitution** conditionnée par J11 | Secrétariat Général | Nom du journal, contact, grille tarifaire, délai de dépôt | P3 | J0 + 25 |
| C3 | **Convention avec La Poste du Bénin** ou un prestataire de courrier | Repli LRAR / lettre au porteur contre récépissé | Secrétariat Général | Tarifs domestiques et internationaux, délais d'acheminement, format d'import du fichier destinataires | P3 | **AG − 60 j** |
| C4 | **Coordonnées de l'huissier** habituel de la société | Constat d'AG, signification en cas de contestation | Secrétariat Général | Étude, contact, tarifs | P3 | AG − 45 j |
| C5 | **Calendrier prévisionnel des AG** sur 24 mois | Dimensionner les campagnes, planifier les gels de déploiement et les montées en charge | Secrétariat Général | Dates prévisionnelles | P3 | J0 + 20 |
| C6 | **Droits politiques des minoritaires sur l'ordre du jour** | L'AUSCGIE ouvre à un ou plusieurs actionnaires représentant une **fraction du capital** le droit de **requérir l'inscription de projets de résolution à l'ordre du jour**, ainsi qu'un droit de **poser des questions écrites** auxquelles il doit être répondu au cours de l'assemblée. Le module D doit donc gérer un ordre du jour **susceptible d'être complété après convocation**, ce qui affecte le contenu du PV et la règle selon laquelle **l'assemblée ne peut délibérer sur une question non inscrite à l'ordre du jour** | Secrétariat Général, **validé par le référent juridique** | **Seuil de capital** (statutaire ou légal) et **délai** propre à ces demandes, exprimé en jours **calendaires** avant l'assemblée ; procédure interne de réception, d'instruction, d'acceptation ou de rejet motivé, et de réponse ; qui signe la réponse ; forme de la publication de l'ordre du jour complété. Paramètres correspondants : `AGENDA_ITEM_REQUEST_CAPITAL_PCT_BPS` et `AGENDA_ITEM_REQUEST_DEADLINE_DAYS` (§ 8 de `.env.example`) | P2 | **J0 + 20** |

### 2.7 Conformité APDP

| # | Élément | Sert à | Fourni par | Échéance |
|---|---|---|---|---|
| A1 | **Registre des traitements** de la société | Obligation légale (loi 2017-20, Livre V) | DPO + juridique | MEP − 60 j |
| A2 | **Déclaration préalable APDP** déposée et accusée | Légalité du traitement. Art. 405 et 407. L'APDP dispose de 2 mois pour répondre | Conseil juridique | **MEP − 60 j** |
| A3 | **Formulaire de transfert hors Bénin** | **Obligatoire dès lors que la région d'hébergement retenue est hors du Bénin** — critère de fait, constaté après le choix de région (S3/D1). Cette obligation ne dépend **pas** de l'existence ou non d'une région Supabase africaine : aucune région Supabase n'est située au Bénin | Conseil juridique | MEP − 60 j |
| A4 | **Politique de conservation par catégorie de données, validée par un conseil béninois** | Arbitrer le conflit entre la limite de 24 mois évoquée au Livre V et l'obligation OHADA de conservation illimitée du registre. **La distinction à faire porter au conseil est celle entre le REGISTRE lui-même (titres, mouvements, PV — conservation illimitée OHADA) et les PIÈCES JUSTIFICATIVES ACCESSOIRES (scans de pièces d'identité, coordonnées bancaires, journaux de connexion, OTP — durée bornée).** À défaut d'arbitrage, le comportement par défaut est la conservation illimitée des scans d'identité et des RIB, ce qui est exactement le risque APDP à éviter. **Le job `CRON_RETENTION_PURGE` n'est activé qu'une fois ces valeurs arbitrées** ; les variables `RETENTION_*` de `.env.example` (§ 10) portent la décision une fois prise | Conseil juridique | **MEP − 45 j** |

> **Sanction encourue** en cas de mise en production sans formalité préalable : **1 à 10 ans d'emprisonnement et 10 à 100 millions XOF d'amende** (art. 460 et suivants de la loi 2017-20 modifiée). Ce point n'est pas négociable et ne relève pas de l'équipe technique.

---

## 3. Environnements

### 3.1 Tableau des environnements

| Caractéristique | **LOCAL** | **STAGING (recette)** | **PRODUCTION** |
|---|---|---|---|
| **URL PWA** | `http://localhost:3000` | `https://staging.<domaine>` | `https://app.<domaine>` |
| **URL API** | `http://localhost:8080` | `https://api-staging.<domaine>` | `https://api.<domaine>` |
| **Projet Supabase** | Supabase CLI local (Docker) — **aucun projet distant** | `ekanbonou-registre-staging` (projet distinct) ou **branche Supabase** du projet de production | `ekanbonou-registre-prod` |
| **Base de données** | Postgres 17 en conteneur, port 54322 | Postgres managé, compute `Small` | Postgres managé, compute `Large` (→ `2XL` en fenêtre d'AG) |
| **Jeu de données** | Seeds synthétiques déterministes, 50 actionnaires fictifs | **Données synthétiques volumineuses** : 10 000 actionnaires fictifs, 5 M de mouvements générés (`generate_series` + `COPY`) | Données réelles |
| **Origine des données** | Script `seed:dev` versionné | Script `seed:load` versionné. **Jamais un dump de production** | Reprise contrôlée (§ 2.2) |
| **PITR** | Non | Non | **Oui, 7 jours minimum** |
| **Sauvegarde externe WORM** | Non | Non | **Oui, quotidienne** |
| **Qui y a accès** | Chaque développeur, sur son poste | Prestataire (écriture), référents métier Ekanbonou (lecture + recette), DSI | **Uniquement** les comptes nominatifs Ekanbonou + 1 compte prestataire d'exploitation, tous en MFA obligatoire |
| **Comptes de test** | Fictifs, mot de passe faible toléré | Fictifs, mot de passe fort | Aucun compte de test. Aucun compte partagé |
| **MFA** | Désactivable | **Obligatoire** (même parcours qu'en production) | **Obligatoire** |
| **SMS / e-mail** | Simulateur local, aucun envoi réel | **Bac à sable fournisseur**, ou numéros et adresses d'une liste blanche stricte | Envois réels |
| **Journal d'audit** | Actif, **transactionnel**, chaîne de hachage locale | Actif, **transactionnel**, chaîne vérifiée en CI, **ancrage obligatoire dès la recette** (sinon la vérification de chaîne n'est jamais exercée avant la MEP) | Actif, **transactionnel**, chaîne ancrée hors fournisseur et signée Ed25519 |
| **Kill switch dev** (`ENABLE_DEV_SANDBOX`, `DEV_OTP_CODE`, `DEV_SEED_PASSWORD`, `DEV_SKIP_CAPTCHA`, `DEV_SKIP_MFA` — § 17 de `.env.example`) | Autorisés | Autorisés en recette, désactivés en pré-MEP | **Interdits.** Le processus refuse de démarrer si un booléen de la § 17 vaut `true` ou si `DEV_OTP_CODE`/`DEV_SEED_PASSWORD` est non vide. Les valeurs sûres (`false` / chaîne vide) ou l'absence de la variable sont acceptées |
| **Drapeaux de sécurité** (§ 16 de `.env.example`) | Libres | `AUDIT_ANCHOR_ENABLED=true` exigé | **Refus de démarrage** si `KMS_PROVIDER=none`, `PII_ENCRYPTION_ENABLED≠true`, `AUDIT_ANCHOR_ENABLED≠true`, `CLAMAV_ENABLED≠true`, `BACKUP_ENABLED≠true`, `TSA_ENABLED≠true`, `SMS_PRIMARY_PROVIDER=mock`, `EMAIL_PROVIDER=mock`, ou `LOG_LEVEL ∈ {debug, trace}`. Sans cette assertion, un déploiement issu de la copie de `.env.example` part **sans chiffrement de PII, sans antivirus, sans ancrage d'audit, sans sauvegarde, sans horodatage et sans envoi réel** — en échouant silencieusement |
| **Déploiement** | Manuel | Automatique sur `main` après CI verte | **Manuel et approuvé**, jamais en heures ouvrées, jamais dans les 72 h autour d'une AG |
| **Rétention des logs** | — | 7 jours | 12 mois via puits externe |

### 3.2 Règles d'usage — non négociables

1. **Interdiction absolue de données réelles d'actionnaires hors production.** Aucun nom, aucune adresse, aucun numéro de téléphone, aucun RIB, aucun scan de pièce d'identité réel ne quitte l'environnement de production.
2. **Interdiction technique, pas seulement organisationnelle — et l'anonymisation ne tourne PAS sur l'instance managée.** L'extension **PostgreSQL Anonymizer (`anon`) n'est pas disponible sur un Postgres 17 managé Supabase** : `CREATE EXTENSION anon` y échoue. Toute règle qui reposerait sur `anon.anonymize_database()` exécutée sur la base cible serait un engagement non tenable. Le pipeline retenu est donc **hors instance managée** :
   1. le dump de production chiffré est restauré dans un **Postgres jetable en conteneur Docker**, image construite avec `anon` installé ;
   2. `anon.anonymize_database()` y est exécutée, puis un **marqueur d'anonymisation** (table `_anonymization_receipt` : horodatage, version des règles, hash du dump source) est écrit ;
   3. la base anonymisée est re-dumpée, et **seul ce second dump** peut être chargé en recette ;
   4. **le script de chargement refuse par construction** tout dump destiné à une base non-production dont le marqueur est absent, périmé ou incohérent avec la version des règles. Il n'existe aucun chemin manuel de contournement, et le conteneur jetable est détruit à la fin du pipeline.
   *Alternative acceptable si le conteneur n'est pas praticable* : masquage écrit **en SQL/pgcrypto maison**, exécutable sur Supabase, au prix d'une couverture à maintenir manuellement — dans ce cas le marqueur et le refus de chargement restent obligatoires.
3. Si un jeu de données de recette dérivé du réel devient indispensable, il est **anonymisé par le pipeline ci-dessus** : noms et adresses remplacés par des valeurs générées, téléphones remplacés par des numéros d'une plage de test non attribuée, RIB et pièces d'identité supprimés, montants et dates conservés pour préserver la cohérence des contrôles d'intégrité.
4. **Le compute de staging doit être de la même taille que celui de production** lors des campagnes de test de charge. Une base vide sur un compute `Micro` soutiendra joyeusement 10 000 transactions par seconde et n'apprendra rien.
5. **Aucun secret de production dans un environnement non-production**, et réciproquement. Les jeux de clés sont strictement disjoints.
6. Toute personne quittant le projet voit ses accès révoqués **le jour même**, sur tous les environnements et tous les fournisseurs, et déclenche la rotation des secrets partagés qu'elle a pu consulter.
7. **Répétition générale d'AG : l'objet « AG blanche », et rien d'autre.** La règle 1 interdit les données réelles hors production et le § 3.1 interdit tout compte de test en production ; une « répétition générale avec 500 actionnaires réels » (§ 6) n'est donc réalisable ni en recette ni en production sans trancher. **Arbitrage retenu** : la répétition se tient **en production**, sur un objet `assemblee` portant `is_blank = true`, **drapeau posé à la création et non modifiable ensuite** (aucun `UPDATE` de cette colonne, contrainte en base et absence de droit d'écriture). Une AG blanche est, **par construction** :
   - **exclue du registre légal** et de tout rapport légal (module F) ;
   - **exclue du calcul de quorum, de la feuille de présence et des positions arrêtées** de toute AG réelle ;
   - **inéligible à la génération de PV** — le moteur refuse d'émettre un procès-verbal pour une AG blanche ;
   - **exclue des ancres d'audit à valeur probante** : ses événements sont journalisés dans une classe distincte, jamais mêlée à la chaîne ancrée de l'assemblée réelle.

   **Interdiction complémentaire** : aucune AG blanche ne peut être ouverte **pendant la fenêtre de convocation d'une AG réelle** (de l'insertion/envoi jusqu'à la clôture du scrutin). Une répétition à `AG − 7 j` tombe dans cette fenêtre : elle doit donc être **replanifiée avant l'ouverture de la fenêtre de convocation**, ou, à défaut, **tenue en recette avec des comptes de test et des actionnaires volontaires utilisant des identités fictives** — jamais leurs données réelles.
8. **Le journal d'audit est transactionnel, pas fire-and-forget.** Une chaîne de hachage n'admet ni entrée perdue ni entrée hors ordre : une écriture perdue la rend invérifiable sans qu'on puisse distinguer une perte bénigne d'une falsification, et un adversaire capable de faire échouer le chemin d'audit opérerait sans trace. Trois conséquences, non négociables :
   - **écriture dans la même transaction que l'écriture métier** (trigger Postgres ou outbox transactionnel, cohérent avec le choix `pgmq`), l'échec de l'audit provoquant le **rollback de l'opération métier** pour les classes sensibles : mouvement de titres, vote, changement de RIB, export, changement de rôle ou de droits ;
   - **sérialisation explicite de la tête de chaîne** — séquence dédiée plus `pg_advisory_xact_lock` pris **sur la connexion directe/session**, ou writer unique consommant une file `pgmq` ordonnée. Le mode transaction de Supavisor **interdit les verrous consultatifs de session** : le mécanisme doit être choisi en conséquence et écrit dans l'ADR ;
   - **table d'audit append-only au niveau des privilèges** : `REVOKE UPDATE, DELETE, TRUNCATE` pour `PUBLIC`, `authenticated`, la clé de service et le rôle applicatif `ekanbonou_app`, propriétaire distinct, insertion par fonction `SECURITY DEFINER`. **L'écriture du journal d'audit ne fait plus partie des usages de `SUPABASE_SECRET_KEY`.**

   **Il n'existe aucun interrupteur d'audit.** L'ancienne variable `AUDIT_TRAIL_ENABLED` est remplacée par `AUDIT_VERBOSITY` (`normal` | `verbose`), qui ne règle que le niveau de détail des classes **non** sensibles et **ne peut pas désactiver l'audit**. Un interrupteur piloté par variable d'environnement permettrait à quiconque détient le déploiement — porteur DSI, compte d'exploitation prestataire — de couper la trace **avant** d'agir. `AUDIT_WRITE_MODE=transactional` et `AUDIT_ROLLBACK_ON_FAILURE=true` ne sont pas modifiables en production.

---

## 4. Gestion des secrets

### 4.1 Où vivent les secrets

| Environnement | Emplacement des secrets | Qui peut les lire | Qui peut les écrire |
|---|---|---|---|
| **Local** | Fichier `.env` non versionné sur le poste du développeur, copié depuis `.env.example` | Le développeur | Le développeur |
| **CI (GitHub Actions)** | `Repository secrets` / `Environment secrets` GitHub | **Personne** — opaques après saisie, y compris pour l'administrateur | DSI Ekanbonou uniquement |
| **Staging** | Variables d'environnement de l'hébergeur | **Fly.io : personne** (secrets en écriture seule). **Vercel : les membres du projet**, sauf variable déclarée `Sensitive` — **ce marquage est obligatoire sur toute variable non `NEXT_PUBLIC_*`**. H2 accordant le rôle `Member` au prestataire, l'assurance « personne » était fausse pour le front | DSI + prestataire |
| **Production** | **Gestionnaire de secrets dédié** : AWS Secrets Manager ou Doppler, injecté au démarrage du conteneur. Variables d'environnement de l'hébergeur en repli | **Fly.io : personne. Vercel : membres du projet sauf marquage `Sensitive` obligatoire** | **DSI Ekanbonou uniquement** |
| **Secrets de longue durée hors runtime** (clés de sauvegarde, KMS, TSA) | Coffre-fort d'équipe (1Password / Bitwarden), coffre `EKANBONOU-SA / PROJET-REGISTRE` | Porteurs nommés (§ 1.0) | DSI |
| **Secrets utilisables depuis Postgres** (clé HMAC des index aveugles) | **Supabase Vault**, lus par des fonctions `SECURITY DEFINER` | Aucun rôle applicatif | DSI |

> **Cloisonnement web / api — les secrets de l'API ne vont JAMAIS sur l'hébergement du front.** `.env.example` est un fichier unique couvrant les deux applications du monorepo ; suivi littéralement (« copier ce fichier en `.env` »), il conduirait à provisionner le projet Vercel avec `SUPABASE_SECRET_KEY`, `KMS_SECRET_ACCESS_KEY`, `BACKUP_S3_SECRET_ACCESS_KEY`, `TWILIO_AUTH_TOKEN` et les chaînes Postgres — lisibles par les membres du projet et atteignables depuis n'importe quel route handler. Trois règles :
> 1. **Chaque bloc de `.env.example` porte une mention de cible** : `# CIBLE : api` ou `# CIBLE : web` ou `# CIBLE : api + web`.
> 2. **Le projet Vercel ne reçoit que les variables `NEXT_PUBLIC_*` et le strict nécessaire au rendu serveur**, chacune marquée `Sensitive` si elle n'est pas publique par nature.
> 3. **Un contrôle de CI échoue** si une variable de cible `api` apparaît dans la configuration du projet Vercel. Aucune clé P0 n'est provisionnée sur l'hébergement du front, **y compris en staging**.

### 4.2 Ce qui n'entre jamais dans le dépôt Git

- Tout fichier `.env`, `.env.*` sauf `.env.example`.
- Toute clé privée : `*.pem`, `*.key`, `*.p12`, clés `age`/GPG privées.
- Toute clé de service : `sb_secret_*`, `service_role`, `AWS_SECRET_ACCESS_KEY`, `TWILIO_AUTH_TOKEN`, tokens de déploiement.
- Tout dump de base, toute extraction du registre, tout scan de pièce d'identité.
- Toute donnée personnelle réelle : numéro de téléphone, adresse, e-mail d'un actionnaire — **y compris dans la documentation, les tickets, les commentaires de code et les jeux de tests**.
- Le fichier `.claude/launch.json`, les configurations MCP locales, les clés d'API d'outils personnels.

**Contrôle automatique bloquant — À LIVRER, N'EXISTE PAS ENCORE.**

> **Constat au 22/07/2026, à corriger avant tout `git add` de secret.** Le dépôt ne contient **aucun `.gitignore`** à la racine, **aucun `.gitleaks.toml`**, **aucun hook `pre-commit`**, **aucun `package.json` racine**, et `.github/workflows/` est un **répertoire vide**. Un développeur qui suit littéralement l'instruction « copier ce fichier en `.env` à la racine, puis renseigner les valeurs réelles » obtient un `.env` contenant `SUPABASE_SECRET_KEY` (P0), le mot de passe Postgres, `TWILIO_AUTH_TOKEN`, `KMS_SECRET_ACCESS_KEY` et `BACKUP_S3_SECRET_ACCESS_KEY` — **non ignoré et non détecté, committé au premier `git add .`**, ce que le § 0 qualifie de secret réputé compromis.

Le dispositif ci-dessous est un **livrable du lot socle (`ingenieur-devops`), à fournir dans le même commit que le premier `.env` réel**, et **avant** toute transmission de secret :

1. **`.gitignore` racine** contenant au minimum : `.env`, `.env.*`, `!.env.example`, `*.pem`, `*.key`, `*.p12`, `*.crt`, `*.dump`, `*.sql.gz`, `.claude/launch.json`.
2. **`.gitleaks.toml`** + un hook `pre-commit` **réellement installé** (husky ou lefthook, déclaré dans le `package.json` racine).
3. **`.github/workflows/ci.yml`** portant le job `gitleaks` que G4 impose comme check obligatoire sur `main`.

Une fois ces trois éléments livrés : un secret détecté fait échouer le pipeline ; un secret déjà poussé est considéré comme compromis — révocation immédiate, régénération, puis réécriture d'historique si nécessaire. **Tant qu'ils ne sont pas livrés, aucune valeur réelle ne doit être écrite dans un fichier du dépôt, sur aucun poste.**

### 4.3 Rotation

| Secret | Fréquence de rotation | Déclencheur immédiat |
|---|---|---|
| `SUPABASE_SECRET_KEY` (service) | Trimestrielle | Départ d'un porteur, suspicion de fuite, détection `gitleaks` |
| Mot de passe Postgres (rôle `postgres`, migrations) | Trimestrielle | Idem |
| Mot de passe du rôle applicatif `ekanbonou_app` (S12) | Trimestrielle | Idem |
| `SUPABASE_JWT_SECRET` (HS256) — **s'il subsiste** | **Trimestrielle, et à résorber**. Un secret HS256 n'est pas une clé de vérification : c'est **aussi la clé de signature**. Quiconque le détient forge un jeton valide portant n'importe quel `sub` et n'importe quel `role`, y compris `service_role` — c'est une seconde clé de service sous une étiquette moins alarmante. **Cible : clés de signature asymétriques + vérification par le JWKS (S13), et suppression de la variable** | Départ d'un porteur, toute exposition dans un log ou un dump d'environnement |
| Clés API SMS et e-mail | Trimestrielle | Idem, ou anomalie de facturation |
| Tokens de déploiement CI | Trimestrielle | Départ d'un développeur |
| Clés KMS (KEK) | **Annuelle**, par re-chiffrement progressif via la colonne `key_version` | Compromission |
| Clé HMAC des index aveugles | Annuelle, coordonnée avec la reconstruction des index | Compromission |
| Clé de signature Ed25519 des ancres d'audit | **Jamais pendant la vie d'un exercice** — une rotation invalide la vérification de l'antériorité. Nouvelle clé publiée et contresignée par l'ancienne | Compromission avérée uniquement |
| Mots de passe des comptes utilisateurs | **Pas de rotation périodique imposée** (contre-productif, NIST SP 800-63B) | Compromission, réinitialisation assistée |

Un **inventaire des secrets** est tenu dans `docs/adr/` : pour chaque secret, son propriétaire, son emplacement, sa date de dernière rotation et sa date de prochaine rotation. Il ne contient **aucune valeur**.

### 4.4 Fichier `.env.example`

Le fichier `.env.example` est versionné à la racine du dépôt. Il contient **la totalité des variables d'environnement du projet**, groupées par domaine, chacune commentée avec sa provenance, sa **cible** (`api` / `web`), son **statut** et un exemple de valeur **factice**. Il ne contient **aucune valeur réelle** et sert de contrat : toute variable ajoutée au code doit y être ajoutée dans le même commit.

**Le contrat n'est pas « toutes les variables sont requises ».** Une exigence de présence appliquée à la totalité du fichier est **impossible à satisfaire** : le fichier contient des blocs mutuellement exclusifs pilotés par des sélecteurs (`SMS_PRIMARY_PROVIDER`, `EMAIL_PROVIDER`, `KMS_PROVIDER`, `QUEUE_BACKEND`, `ESIGN_PROVIDER`), et un poste local en `mock`/`none` ne pourra jamais fournir simultanément `TWILIO_AUTH_TOKEN`, `AWS_SES_SECRET_ACCESS_KEY`, `POSTMARK_SERVER_TOKEN`, `KMS_SECRET_ACCESS_KEY`, `TSA_PASSWORD`, `BACKUP_S3_SECRET_ACCESS_KEY` et `LOG_SINK_TOKEN`.

**Contrat effectif, en trois statuts.** Chaque variable de `.env.example` porte l'un des trois marqueurs suivants, et le schéma `Zod` est construit en **union discriminée sur chaque sélecteur** (`z.discriminatedUnion('EMAIL_PROVIDER', …)`), les blocs fournisseurs n'étant requis que pour la branche sélectionnée :

| Statut | Signification | Traitement `Zod` |
|---|---|---|
| **REQUISE** | Noyau, sections 1 à 4. Toujours nécessaire, quel que soit l'environnement | `z.string().min(1)` — **absente ou chaîne vide = refus de démarrage** |
| **CONDITIONNELLE** | Requise **uniquement** si le sélecteur cité dans son commentaire prend la valeur indiquée | Requise dans la branche correspondante, ignorée ailleurs |
| **OPTIONNELLE-AVEC-DÉFAUT** | Valeur par défaut sûre appliquée si absente | `z.string().default(…)` ; chaîne vide = valeur absente |

**Chaîne vide.** Sur une variable REQUISE, **la chaîne vide vaut absence et fait échouer le démarrage** (`z.string().min(1)`). Sept variables sont livrées vides dans le fichier de référence (`SENTRY_DSN`, `SENTRY_RELEASE`, `SMTP_USER`, `SMTP_PASSWORD`, `DEV_OTP_CODE`, `DEV_SEED_PASSWORD`, `NEXT_PUBLIC_SENTRY_DSN`) : **aucune n'est REQUISE**, et pour les deux variables de la § 17 la chaîne vide est précisément la **valeur sûre** exigée en production.

**Deux assertions fail-closed supplémentaires, exécutées au chargement du module de configuration en `APP_ENV=production`** — elles sont exclues de l'exigence de présence :

1. **Surface de développement (§ 17)** : refus de démarrage si l'un des booléens vaut `true`, ou si `DEV_OTP_CODE` ou `DEV_SEED_PASSWORD` est non vide. Les variables **absentes ou égales à leur valeur sûre sont acceptées** — sans quoi aucun `.env` dérivé de `.env.example` ne pourrait démarrer, et l'implémenteur relâcherait le garde-fou.
2. **Drapeaux de sécurité (§ 16)** : refus de démarrage si `KMS_PROVIDER=none`, `PII_ENCRYPTION_ENABLED≠true`, `AUDIT_ANCHOR_ENABLED≠true`, `CLAMAV_ENABLED≠true`, `BACKUP_ENABLED≠true`, `TSA_ENABLED≠true`, `SMS_PRIMARY_PROVIDER=mock`, `EMAIL_PROVIDER=mock`, `LOG_LEVEL ∈ {debug, trace}`, `REDIS_URL` ne commençant pas par `rediss://`, clé secrète Turnstile commençant par `0x0000000000000000`, ou site key Turnstile commençant par `1x`/`2x`/`3x` (préfixes des **clés de test Cloudflare, qui valident systématiquement**).

**Contraintes de valeur imposées par le schéma** (au-delà de la présence) :
- `COMPANY_SHARE_CAPITAL_XOF > 0`, **`≥ 10 000 000` (capital minimum légal d'une SA OHADA)**, et `= nombre d'actions × SHARE_NOMINAL_VALUE_XOF`. Un capital nul rendait le contrôle d'intégrité trivialement satisfait sur un registre vide et **divisait par zéro** tous les pourcentages de capital, qui pilotent `MFA_REQUIRED_HOLDING_BPS` et `DUAL_APPROVAL_CAPITAL_THRESHOLD_BPS`.
- **Tous les taux et seuils en points de base entiers** (`_BPS`), calculés en entiers (`montant × bps / 10000`) avec règle d'arrondi explicite. Aucun `float8`/`real` en base sur ces colonnes : `numeric` uniquement. Les décimaux flottants (`0.10`, `5.0`, `1.0`) ne sont pas représentables exactement et rendaient **non déterministe au bord** la comparaison d'un actionnaire détenant exactement 1,0000 % du capital au seuil de MFA.
- `LEGAL_RESERVE_RATE_BPS ≥ 1000` et `LEGAL_RESERVE_CAP_RATE_BPS ≥ 2000` : **planchers d'ordre public**, jamais des valeurs libres.
- Cohérence des jeux de relance : `length(BACKOFF) == MAX_ATTEMPTS - 1`, vérifiée au chargement et couverte par un test unitaire.
- Les énumérations de fournisseurs dérivent d'un **enum TypeScript unique** partagé par le schéma `Zod` et le fichier : proposer une valeur sans son bloc d'identifiants devient une **erreur de compilation**.

Il est fourni avec le présent dossier : `.env.example` à la racine du projet.

---

## 5. Estimation des coûts récurrents

**Taux de change indicatif retenu** : `1 USD = 600 XOF`, `1 EUR = 655,957 XOF` (parité fixe XOF/EUR). Ce taux est indicatif et doit être réévalué au moment de la budgétisation ; une variation de 10 % du dollar déplace le budget annuel de plusieurs centaines de milliers de XOF.

### 5.1 Hypothèses de volume

| Poste | Hypothèse | Détail |
|---|---|---|
**Parcours de connexion de l'actionnaire — préalable au chiffrage SMS.** Le cahier des charges § 5 définit l'identification par « **numéro de téléphone ET mot de passe** », et `MFA_SMS_FACTOR_ENABLED=false` écarte le SMS comme facteur d'authentification (authentificateur restreint au sens NIST SP 800-63B-4). **Il n'y a donc PAS d'OTP SMS à chaque connexion.** L'OTP SMS n'est émis qu'aux quatre événements suivants, et le volume est dérivé de ceux-là seulement :

1. **vérification initiale du numéro** à l'enrôlement (une fois par actionnaire) ;
2. **re-preuve périodique** du numéro (`PHONE_REVERIFY_DAYS=90`), déclenchée à la connexion suivant l'expiration, donc **uniquement pour les comptes effectivement actifs** ;
3. **step-up** sur action patrimoniale (vote, changement de RIB, cession, export) — pour les actionnaires au-delà de `MFA_REQUIRED_HOLDING_BPS`, le step-up est un **TOTP**, pas un SMS ;
4. **récupération de compte**, où l'OTP SMS n'est **jamais** le seul élément (voir § 4 de `.env.example`, `PASSWORD_RESET_REQUIRE_SECOND_ELEMENT`).

| Poste | Hypothèse | Détail |
|---|---|---|
| Actionnaires | 10 000 | Capacité minimale du cahier des charges |
| OTP actionnaires — **régime permanent** | Re-preuves de numéro sur ~40 % de comptes actifs (~8 000/an), step-up SMS (~2 000/an), récupérations de compte (~800/an), + 12 % de renvois | ≈ **12 000 segments OTP/an**, soit **1 000/mois** |
| OTP actionnaires — **non récurrent année 1** | Vérification initiale des 10 000 numéros + 12 % de renvois | ≈ **11 200 segments**, en une fois |
| Assemblée générale | **1 AG ordinaire par an** | Convocation + 2 rappels × 10 000 = 30 000 messages à 2 segments = **60 000 segments**, concentrés sur ~5 semaines. **Pic d'une vague : 20 000 segments en une journée** |
| Avis de dividendes | 20 000 messages/an à 1,5 segment | **30 000 segments/an** |
| Alertes (participation, sécurité) | 5 000 messages/an à 1,5 segment | **7 500 segments/an** |
| **Total SMS — régime permanent** | | **≈ 109 500 segments/an** |
| **Total SMS — année 1** | régime permanent + enrôlement initial | **≈ 120 700 segments** |
| E-mails | ≈ 75 000/an, dont pic de 10 000 en quelques heures | Convocations, attestations, notifications |
| Volume de base | ≈ 2,5 Go (heap + index) à 5 M de mouvements | Reste très largement sous les 8 Go inclus du plan Pro |

> **Correction par rapport à la version précédente** : le poste « Connexions actionnaires » était chiffré à 45 000 segments OTP/an sur l'hypothèse implicite d'un **OTP SMS à chaque connexion** — hypothèse contredite par le cahier des charges et par `MFA_SMS_FACTOR_ENABLED=false`. Le total annuel passe de 142 500 à **109 500 segments** en régime permanent. Tous les chiffrages des § 5.2, 5.3, 5.5 et 5.6 sont recalculés sur cette base.

> **Risque budgétaire majeur sur le SMS** : un seul caractère hors du jeu GSM 03.38 (`ê`, `î`, `ô`, `û`, `â`, `ë`, `ï`, `œ`, `ÿ`) dans un gabarit fait basculer tout le message en encodage UCS-2. La capacité d'un segment concaténé passe de **153 à 67 caractères**, soit un **facteur 2,28 sur le nombre de segments (+128 %)**. Sur un gabarit calibré à 2 segments GSM7 (≈ 306 caractères), l'effet atteint **+150 %** : 2 segments deviennent 5. Un `ê` dans « Vous êtes convoqué » coûte donc à lui seul jusqu'à +150 % sur les 60 000 segments de la campagne d'AG. Un contrôle automatisé du jeu de caractères est intégré à la CI sur tous les gabarits SMS.

> **Dimensionner le coupe-circuit de dépense sur le PIC, pas sur la moyenne.** Une seule vague de convocation représente 20 000 segments en une journée, soit **300 000 XOF au tarif local de 15 XOF/segment — le double d'un plafond quotidien à 150 000 XOF**. Un plafond calé sur la moyenne coupe la campagne à ~5 000 destinataires sur 10 000, pour **chacune des trois vagues**, et coupe précisément les « envois non critiques », catégorie dans laquelle tombent les rappels de convocation. Le dispositif retenu sépare donc deux budgets : un **plafond quotidien bas et strictement anti-*pumping* sur le trafic OTP**, et un **budget de campagne nommément approuvé avant lancement** (`SMS_CAMPAIGN_BUDGET_XOF`). Un test de non-régression compare, **pour chaque campagne planifiée, coût estimé contre plafonds en vigueur, avec refus au lancement plutôt que coupure à mi-parcours**.

### 5.2 Coûts mensuels récurrents

| Poste | Fourchette basse (USD/mois) | Scénario recommandé (USD/mois) | Fourchette haute (USD/mois) | Commentaire |
|---|---|---|---|---|
| **Supabase** — plan | 25 (`Pro`) | 25 (`Pro`) | 599 (`Team`) | `Team` apporte 28 j de rétention de logs, le SSO et un SLA de **support** — mais **aucun engagement de disponibilité** |
| **Supabase** — compute | 5 (`Small`, net du crédit de 10) | 100 (`Large`, net du crédit) | 400 (`2XL`) | `Large` = 8 Go RAM, 160 connexions directes. Le jeu de données tient intégralement en RAM |
| **Supabase** — PITR | 100 (7 j) | 100 (7 j) | 400 (28 j) | **Non optionnel** pour un registre à valeur juridique |
| **Supabase** — disque, egress, Storage | 5 | 10 | 25 | 2,5 Go de base + PDF générés |
| **Supabase** — réplica de lecture | 0 | 0 | **110** | Optionnel. Un réplica est facturé **au tarif compute du primaire**, soit 110 USD pour un `Large`. **Non couvert par le plafond de dépense** : un réplica oublié après une AG coûte silencieusement 110 USD/mois |
| **Supabase — environnement de STAGING** (compute `Small` + instance API + Redis) | 25 | 40 | 80 | **Poste omis dans la version précédente.** Le § 3.1 rend la recette obligatoire avec son **propre projet** (`ekanbonou-registre-staging`) et sa propre API (`api-staging.<domaine>`). Le **crédit compute de 10 USD est accordé une fois par ORGANISATION, pas par projet** : il est déjà consommé par la ligne compute de production, le compute de staging est donc à **plein tarif**. Le plan `Pro` étant facturé par organisation, il n'est pas doublé |
| **Hébergement API NestJS + workers** | 25 | 40 | 100 | 2 à 4 instances, Fly.io région `cdg` |
| **Redis managé** | 10 | 10 | 30 | Upstash |
| **Hébergement PWA (Vercel Pro)** | 20 | 20 | 40 | 1 à 2 sièges |
| **SMS** | 228 (agrégateur local à 15 XOF/segment) | 228 | **1 533** (Infobip international) | **Poste le plus volatil du budget.** Recalculé sur 109 500 segments/an (§ 5.1), contre 142 500 précédemment. Voir 5.3 |
| **E-mail (Amazon SES)** | 2 | 27 | 30 | 2 USD sans IP dédiée, +24,95 avec IP dédiée (indispensable pour l'AG) |
| **Domaine** | 2 | 2 | 8 | **HYPOTHÈSE À VALIDER** : tarif d'un `.bj` non sourcé |
| **Cloudflare** | 0 (`Free`) | 20 (`Pro`) | 20 | WAF + rate limiting sur `/auth/*` |
| **Monitoring (Sentry)** | 0 (`Developer`) | 26 (`Team`) | 80 (`Business`) | |
| **Logs externes 12 mois** | 0 | 25 | 60 | BetterStack / Axiom |
| **Sauvegardes WORM chez un tiers** | 5 | 10 | 25 | S3 Object Lock / Backblaze B2 |
| **KMS externe** | 1 | 3 | 10 | AWS KMS : 1 USD/clé/mois + requêtes |
| **Horodatage qualifié RFC 3161** | 25 | 50 | 100 | **HYPOTHÈSE À VALIDER**, aucun tarif béninois sourcé |
| **Signature électronique** | 0 | 30 | 120 | Optionnel selon MEP-10 |
| **Coffre-fort de secrets partagé** (4 à 6 porteurs) | 20 | 40 | 48 | **Poste omis dans la version précédente**, alors que le § 1.0 en fait « la toute première action du projet ». Bitwarden Teams ≈ 4 USD/porteur/mois, 1Password Business ≈ 8 USD/porteur/mois |
| **Hébergement de code — GitHub `Team`** (5 à 10 sièges) | 20 | 24 | 40 | **Poste omis.** G1 impose le plan `Team` minimum pour les branches protégées sur dépôt privé — ≈ 4 USD/utilisateur/mois. Aucune ligne d'hébergement de code n'existait au budget |
| **Figma** (0 à 3 sièges éditeurs) | 0 (`Starter`) | 16 | 48 | **Poste omis**, alors que O2 le rend nécessaire à la validation UX par le métier. Les valideurs métier restent en `Can view`, gratuit |
| **TOTAL mensuel (USD)** | **518** | **846** | **3 906** | |
| **TOTAL mensuel (XOF)** | **310 800** | **507 600** | **2 343 600** | |

> **Écart avec la version précédente** : +65 USD/mois en fourchette basse, **+51 USD/mois sur le scénario recommandé** (795 → 846), −261 USD/mois en fourchette haute. Le scénario recommandé progresse malgré la baisse du poste SMS parce que quatre postes obligatoires étaient absents : coffre-fort, hébergement de code, Figma et **l'intégralité de l'environnement de staging**. L'écart se propage mécaniquement au § 5.5 (× 12).

### 5.3 Focus SMS — le facteur 12

| Fournisseur | Prix unitaire | 109 500 segments/an (USD) | 109 500 segments/an (XOF) |
|---|---|---|---|
| Twilio | 0,2985 USD/segment | 32 686 | 19 611 600 |
| Infobip | 0,168 USD/segment | 18 396 | 11 037 600 |
| Plivo | 0,136 USD/segment | 14 892 | 8 935 200 |
| Agrégateur régional, borne haute | 20 XOF/segment | 3 650 | 2 190 000 |
| **Agrégateur régional — TARIF RETENU AU § 5.2** | **15 XOF/segment** | **2 738** | **1 642 500** |
| **MTN Bénin en direct** | 12 XOF/segment | 2 190 | **1 314 000** |

**Écart entre le tout-international et le local : facteur 7 à 12.** La stratégie retenue est **agrégateur local en route primaire + international en secours pour les OTP et les alertes de sécurité**.

> **Tarif unitaire local — valeur unique du document** : **15 XOF/segment**. C'est cette valeur, et elle seule, qui alimente la ligne SMS du § 5.2, les leviers du § 5.6 et le dimensionnement du coupe-circuit de dépense. Les bornes à 12 et 20 XOF ne servent qu'à encadrer la négociation du contrat M1 : 12 XOF suppose une route directe MTN, 20 XOF est la borne haute d'un agrégateur multi-opérateurs.

> **Avertissement d'audit** : les tarifs affichés par certains agrégateurs (6 à 8 XOF/segment) sont incompatibles avec des routes directes déclarées et signalent des **routes grises** — taux de livraison effondré sans DLR fiable, réécriture ou perte du sender ID, latence imprévisible sur les OTP, exposition réglementaire d'Ekanbonou. Exiger avant contractualisation : preuve des routes directes déclarées auprès de chaque opérateur, taux de DLR réel sur 30 jours par opérateur, préservation du sender ID, latence P95.

### 5.4 Coûts hors plateforme, à la charge d'Ekanbonou SA

Ces postes ne sont pas des coûts logiciels mais ils conditionnent la conformité de chaque AG.

**Ce budget n'est chiffrable qu'après la réponse à J11.** Les canaux ci-dessous ne sont **pas cumulatifs par nature** : l'insertion au journal d'annonces légales est le mode de **principe**, la convocation individuelle (LRAR, lettre au porteur, e-mail) n'est une **faculté de substitution que si toutes les actions sont nominatives**. Trois scénarios, dont un seul sera retenu.

**Scénario A — insertion au JAL seule** (mode de droit commun, aucune convocation individuelle de masse)

| Poste | Fourchette annuelle (XOF) | Source |
|---|---|---|
| Insertion en journal d'annonces légales (1 à 2 par an) | 300 000 à 1 000 000 | **HYPOTHÈSE À VALIDER** |
| Constat d'huissier de l'AG | 200 000 à 500 000 | **HYPOTHÈSE À VALIDER** |
| **Sous-total A** | **500 000 à 1 500 000** | |

**Scénario B — convocation individuelle en RÉGIME PERMANENT**, après achèvement de la campagne C1b (taux d'accords e-mail écrits atteint, ~3 % de postal résiduel)

| Poste | Fourchette annuelle (XOF) | Source |
|---|---|---|
| LRAR domestiques (~300 actionnaires sans accord e-mail) | 750 000 | **HYPOTHÈSE À VALIDER** — ~2 500 XOF/pli, tarif La Poste du Bénin non sourcé |
| Plis internationaux diaspora (~50) | 600 000 | **HYPOTHÈSE À VALIDER** — ~12 000 XOF/pli |
| Insertion en JAL, **si cumulée par prudence** | 300 000 à 1 000 000 | Cumul facultatif, à trancher en J11 |
| Constat d'huissier de l'AG | 200 000 à 500 000 | **HYPOTHÈSE À VALIDER** |
| **Sous-total B** | **1 850 000 à 2 850 000** | |

**Scénario C — convocation individuelle à la PREMIÈRE AG**, avant achèvement de C1b (taux d'accords écrits archivés ≈ 0 %)

| Poste | Fourchette annuelle (XOF) | Source |
|---|---|---|
| LRAR domestiques — **la totalité du registre**, ~9 500 plis | 23 750 000 | 9 500 × ~2 500 XOF |
| Plis internationaux diaspora (~500, soit 5 % — H-01) | 6 000 000 | 500 × ~12 000 XOF |
| Insertion en JAL + constat d'huissier | 500 000 à 1 500 000 | |
| **Sous-total C** | **≈ 30 250 000 à 31 250 000** | |

> **C'est le scénario C, et non le scénario B, qui constitue la borne supérieure du budget.** Le raisonnement à 3 % de postal suppose que **97 % des actionnaires disposent d'un accord e-mail écrit préalable archivé**. Or C1b est un chantier **à créer de zéro**, démarrant au Sprint 1 : à la première AG, la proportion d'actionnaires couverts est structurellement **proche de zéro**, pas de 97 %. Si le client retient la convocation individuelle, le budget postal de la première campagne est donc de l'ordre de **10 fois** le sous-total B, et **dépasse à lui seul le total année 1 hors plateforme de toutes les versions précédentes de ce document**.
>
> **Pilotage.** Le **taux d'accords écrits collectés** devient un indicateur de projet suivi mensuellement dès le Sprint 1 (C1b), et **le coût postal de chaque campagne est calculé automatiquement à partir de sa valeur réelle, avant l'envoi des convocations** — jamais à partir d'un taux cible. Un écart entre taux cible et taux réel doit être remonté à la Direction Générale à `AG − 90 j` (calendaires), date à laquelle le mode de convocation est encore modifiable.

### 5.5 Coût de la première année

| Poste | Basse (USD) | Recommandé (USD) | Haute (USD) |
|---|---|---|---|
| Récurrent § 5.2 × 12 mois | 6 216 | 10 152 | 46 872 |
| **Décote de montée en charge** — postes non facturés 12 mois : PITR à partir de MEP−30 j (MEP-01), IP dédiée SES à partir de AG−45 j (E7), réplica de lecture à la demande | −900 | −1 125 | −4 815 |
| **Sous-total récurrent année 1** | **5 316** | **9 027** | **42 057** |
| **Non récurrent année 1** | | | |
| Enregistrement des sender IDs (2 senders) | 0 | 250 | 500 |
| Vérification HLR du registre (10 000 numéros) | 50 | 50 | 100 |
| Chauffe d'IP e-mail (6 semaines) | 0 | 40 | 40 |
| **Test d'intrusion externe** | 3 000 | 5 000 | 12 000 |
| Montée temporaire en compute `2XL` autour de l'AG — **surcoût incrémental** | 0 | 70 | 140 |
| Dossier APDP et conseil juridique | **HYPOTHÈSE À VALIDER** 800 | 2 500 | 6 000 |
| Mise en place de l'horodatage qualifié | 0 | 300 | 800 |
| **Sous-total non récurrent** | **3 850** | **8 210** | **19 580** |
| **TOTAL ANNÉE 1 (USD)** | **9 166** | **17 237** | **61 637** |
| **TOTAL ANNÉE 1 (XOF)** | **5 499 600** | **10 342 200** | **36 982 200** |
| **+ coûts hors plateforme (§ 5.4, XOF)** | +500 000 (scénario A) | +2 350 000 (scénario B) | **+30 500 000 (scénario C)** |
| **TOTAL ANNÉE 1 TOUT COMPRIS (XOF)** | **≈ 6,0 M** | **≈ 12,7 M** | **≈ 67,5 M** |

**Trois corrections de méthode par rapport à la version précédente** — chacune déplace le total :

1. **Le « crédit SMS initial » (850 USD) est retiré du non-récurrent.** C'est une **pré-paie de la consommation SMS**, laquelle est déjà intégralement facturée par la ligne « récurrent × 12 mois ». Le compter deux fois gonflait artificiellement le budget. Il reste une **avance de trésorerie à décaisser à J0 + 20** (M6), mais il n'est **pas additif au budget annuel** : à recharger avant épuisement, sans réimpact budgétaire.
2. **La montée en `2XL` est chiffrée en incrémental, pas en brut.** Le `Large` de la ligne récurrente continue d'être facturé pendant les 7 jours de montée : le surcoût réel est la différence (≈ 93 − 23 ≈ 70 USD), non le tarif plein.
3. **Les postes récurrents ne démarrent pas tous au mois 1.** Le PITR n'est exigé qu'à MEP−30 j et l'IP dédiée SES qu'à AG−45 j ; les facturer douze mois surestimait l'année 1. Un profil de montée en charge par ligne remplace le multiplicateur uniforme.

> **La colonne « haute » est désormais une VRAIE borne supérieure.** Elle intègre le scénario C du § 5.4 — première AG intégralement postale — que les versions précédentes reconnaissaient en note tout en conservant 2 850 000 XOF au total. Le passage de ≈ 45,5 M à ≈ 67,5 M ne traduit aucune inflation des tarifs : il corrige une borne qui n'en était pas une.

**Ces montants n'incluent pas la prestation de développement**, qui fait l'objet d'un chiffrage distinct.

### 5.6 Leviers d'optimisation par ordre de rendement

1. **Agrégateur SMS local plutôt qu'international** : **≈ 18 M XOF/an** d'économie (19,6 M XOF chez Twilio contre 1,64 M XOF à 15 XOF/segment, sur 109 500 segments — § 5.3).
2. **Contrôle GSM 03.38 des gabarits SMS** : évite un facteur **2,28 sur le nombre de segments (+128 %**, la capacité d'un segment concaténé passant de 153 à 67 caractères ; jusqu'à +150 % sur un gabarit calibré à 2 segments). **Au tarif local de 15 XOF/segment effectivement retenu au § 5.2 : ≈ 2,1 M XOF/an évités** ; ≈ 25 M XOF/an en international. *La version précédente retenait « +63 % », valeur qui ne correspond à aucun régime d'encodage, et chiffrait l'économie locale à un tarif de 20 XOF/segment incohérent avec le § 5.2.*
3. **Collecte des accords écrits e-mail (C1b)** : sur un registre de 10 000 actionnaires, **un point de pourcentage représente 100 actionnaires**, donc **≈ 250 000 XOF par campagne** au tarif LRAR de 2 500 XOF/pli — et non 25 000 XOF comme indiqué précédemment, erreur d'un facteur 10. Chaque point supprime en outre un risque de délai postal. **Ce levier n'a d'effet que si le client retient la convocation individuelle (J11)** ; sous le régime de l'insertion au JAL, il est sans objet budgétaire.
4. **Rester sur le plan `Pro` plutôt que `Team`** : 574 USD/mois, soit **4,1 M XOF/an**. `Team` n'apporte **aucun engagement de disponibilité** ; il n'est justifié que par la rétention de logs à 28 jours, qui peut être obtenue à moindre coût par un puits de logs externe.
5. **Montée en compute à l'heure autour des AG** plutôt qu'en permanence : le compute Supabase est facturé à l'heure, un `2XL` sur 48 h coûte ~27 USD contre 400 USD/mois en permanent.

---

## 6. Ressources humaines côté client

| Rôle | Personne à nommer | Ce qu'il apporte | Charge estimée | Périodes critiques |
|---|---|---|---|---|
| **Sponsor / décideur** (DG ou PDG) | 1 | Arbitrage des décisions structurantes : région d'hébergement, engagement de disponibilité (§ 7 R-04), seuils de double validation, budget | **2 h par mois** + disponibilité sous 48 h pour les arbitrages bloquants | J0, J0+10, avant chaque MEP |
| **Référent métier** (Secrétariat Général) | 1 titulaire + 1 suppléant | **Le rôle le plus sollicité.** Fournit les statuts, le registre, les modèles de documents, les PV. Valide le modèle de données, les écrans, les règles de quorum et de procuration. Recette fonctionnelle | **1 journée par semaine** pendant toute la durée du projet, **2 jours/semaine** pendant les sprints AG et reprise de données | J0 à J0+30 (reprise), sprints AG |
| **Référent juridique** (conseil OHADA + conseil en protection des données, internes ou externes) | 1 à 2 | Valide la conformité AUSCGIE des règles de quorum, des délais de convocation, des mentions de PV, de la réserve légale. **Établit et cite les numéros d'articles exacts** laissés ouverts dans ce document (mentions de l'avis de convocation en T3, droit de communication permanent en J12, calendrier de l'AGO en J7) — **aucun numéro d'article ne sort du document sans sa vérification**. **Tranche la règle de computation des délais** (§ 0) et **la question de la tenue du registre au siège social** (H-05, MEP-16) : la localisation d'un registre de titres nominatifs sur une infrastructure hébergée hors du Bénin relève du **conseil OHADA**, pas du conseil en protection des données. Se prononce sur la clause statutaire de vote à distance (H-11) et sur le seuil et le délai d'inscription de résolutions par les minoritaires (C6). Dépose et suit le dossier APDP. Tranche la politique de conservation par catégorie. Valide l'acceptabilité de l'horodatage retenu | **3 à 4 jours au total**, sur 4 jalons : arbitrage statuts / mode de convocation / vote à distance (**J0+5**), validation du modèle métier (J0+20), dossier APDP (MEP−60), revue du module d'AG (avant première AG) | **Critique — plusieurs points sont bloquants** |
| **DSI / responsable informatique** | 1 | Crée et détient tous les comptes fournisseurs, pose les enregistrements DNS, gère le coffre-fort et la rotation des secrets, approuve les mises en production | **0,5 journée par semaine**, **2 jours** concentrés à J0 pour le provisionnement initial | J0 à J0+20, chaque MEP |
| **Direction Financière / comptable** | 1 | Capital social, valeur nominale, politique de dividendes, plan comptable, format d'export, comptes à mouvementer, arbitrage budgétaire, moyen de paiement des abonnements | **0,5 journée par semaine**, **2 jours** sur le sprint dividendes | Sprint dividendes, clôture d'exercice |
| **Expert-comptable** (externe) | 1 | Valide le format d'export comptable et les écritures générées. Fournit un **fichier d'exemple réel** | **0,5 jour**, une session de validation | Sprint dividendes |
| **Conseil fiscal** | 1 | Confirme le cadre de la retenue à la source sur dividendes (IRVM) : taux, assiette, exonérations, traitement des non-résidents | **0,5 jour** | **Avant le sprint dividendes — bloquant** |
| **Commissaire aux comptes** | 1 (cabinet) | Valide le format des rapports légaux et le contenu de l'export d'audit signé. Rattache l'usage du registre à **sa mission légale : certification des états financiers, vérification de la sincérité et de la concordance des informations données aux actionnaires, rapport sur les conventions réglementées et contrôle du respect de l'égalité entre actionnaires** — c'est ce dernier point qui s'appuie effectivement sur le registre et sur les positions arrêtées. Reçoit les comptes nominatifs (MEP-14) et les ancres d'audit | **1 jour au total** : 1 atelier de cadrage + 1 recette de son espace | Avant MEP |
| **Communication** | 1 | Logo, charte graphique, polices, libellés des sender IDs, ton des messages, politique de confidentialité publiée | **1 jour au total** | J0+5 |
| **Correspondant à la protection des données (DPO)** | 1 | Point de contact des actionnaires, registre des traitements, procédure de violation de données, traitement des demandes de droits sous 30 jours | **Désignation à MEP−60**, puis **0,5 j/mois** en régime permanent | Continu après MEP |
| **Testeurs métier** | 3 à 5 | Recette de bout en bout, y compris **la répétition générale d'AG**, tenue sous le régime de l'objet **« AG blanche »** défini au § 3.2 règle 7 : en production, drapeau non modifiable, exclue du registre légal, du quorum, des PV et des ancres probantes. **Elle ne peut pas être ouverte pendant la fenêtre de convocation d'une AG réelle** — la planifier **avant l'ouverture de cette fenêtre**, et non à AG−7 j. À défaut d'AG blanche disponible, la répétition se tient **en recette, avec des comptes de test et des actionnaires volontaires utilisant des identités fictives**, jamais leurs données réelles | **2 jours par sprint** de recette, **1 journée complète** pour la répétition générale | Fin de chaque sprint ; répétition générale **avant l'ouverture de la fenêtre de convocation**, soit au plus tard AG−20 j calendaires |

> **Point d'attention** : le référent métier du Secrétariat Général est le **goulot d'étranglement structurel** du projet. Un référent indisponible plus de deux semaines arrête la validation du modèle de données et bloque la reprise. Un suppléant formé doit être nommé dès J0.

---

## 7. Hypothèses et risques de blocage

### 7.1 Hypothèses ouvertes à valider par le client

| # | Hypothèse | Impact si fausse | À valider par | Échéance |
|---|---|---|---|---|
| H-01 | **HYPOTHÈSE À VALIDER** — Ekanbonou SA compte au maximum 10 000 actionnaires, dont moins de 5 % à l'étranger | Dimensionnement, coût postal, latence, quotas Auth | Secrétariat Général | J0 + 5 |
| H-02 | **HYPOTHÈSE À VALIDER** — Il existe une seule catégorie d'actions ordinaires, **et aucune des trois situations particulières suivantes, à confirmer séparément** : (a) **démembrement** usufruit / nue-propriété ; (b) **nantissement** ; (c) **indivision**, notamment successorale en cours | **Impacts distincts, à chiffrer séparément.** (a) Démembrement : porteur du droit de vote variable selon la nature de l'assemblée (usufruitier en AGO, nu-propriétaire en AGE, sauf clause statutaire contraire — J1 point 6) ; deux titulaires par ligne de titres, quorum et convocation à ventiler ; **+0,5 sprint**. (b) Nantissement : restriction de cessibilité et mention au registre, sans effet sur le vote ; **+0,2 sprint**. (c) **Indivision — l'impact le plus lourd** : mandataire commun unique obligatoire, feuille de présence et quorum comptés sur l'indivision et non sur les indivisaires, espace actionnaire ouvert au seul mandataire, blocage tant que le mandataire n'est pas désigné (au besoin en justice) ; **+1 sprint**, et un chantier de régularisation côté Secrétariat Général dont la durée ne dépend pas de l'équipe technique. Très fréquente sur un registre familial ancien | Secrétariat Général | J0 + 3 |
| H-03 | **HYPOTHÈSE À VALIDER** — Le registre actuel existe sous forme de fichier Excel exploitable | Si papier ou manuscrit : phase de saisie et de contrôle à budgéter séparément, 15 à 30 jours-homme | Secrétariat Général | **J0 + 5** |
| H-04 | **HYPOTHÈSE À VALIDER** — Une seule AG ordinaire par an, sans AGE en année 1 | Le budget SMS et postal double par AG supplémentaire | Secrétariat Général | J0 + 20 |
| H-05a | **HYPOTHÈSE À VALIDER — volet protection des données** — L'hébergement des données hors du Bénin est acceptable sous réserve du formulaire de transfert APDP | Si un hébergement au Bénin est imposé, Supabase managé devient impossible : bascule vers Supabase self-host sur un datacenter local, +2 sprints et un coût d'exploitation différent | **Conseil en protection des données + DG** | **J0 + 5 — CRITIQUE** |
| H-05b | **HYPOTHÈSE À VALIDER — volet OHADA, distinct du précédent** — La tenue du **registre des titres nominatifs** sur une infrastructure hébergée hors du Bénin **satisfait l'obligation de tenue au siège social**, dès lors qu'une copie locale scellée et une procédure de consultation sur place existent (MEP-16) | L'AUSCGIE impose que le registre et les documents sociaux soient tenus et **mis à disposition au siège social**, où s'exerce le droit de communication des actionnaires et du commissaire aux comptes. Un registre existant **uniquement** sur une infrastructure managée à Paris expose la société à une **contestation de la régularité de la tenue du registre — indépendamment de la question APDP**. Si l'hypothèse est invalidée : copie locale synchrone obligatoire, voire tenue primaire au siège, +1 à 2 sprints | **Conseil OHADA** (et non le conseil en protection des données) | **J0 + 5 — CRITIQUE** |
| H-06 | **HYPOTHÈSE À VALIDER** — Le cadre de la retenue à la source sur dividendes (IRVM) sera fourni par le conseil fiscal | Le moteur de dividendes ne peut pas être finalisé | Conseil fiscal | J0 + 20 |
| H-07 | **HYPOTHÈSE À VALIDER** — Le vote en AG est nominatif par défaut (feuille de présence et PV), le vote secret n'étant requis que si les statuts l'imposent pour certaines résolutions | Un mode secret obligatoire impose une architecture à deux schémas disjoints et un jeton d'anonymat : +1 sprint | Secrétariat Général + juridique | J0 + 25 |
| H-08 | **HYPOTHÈSE À VALIDER** — Aucun prestataire de service de confiance qualifié béninois n'est disponible pour l'horodatage ; un TSA européen est acceptable | La valeur probante des PV et bulletins pourrait être contestée | Conseil juridique | MEP − 45 j |
| H-09 | **HYPOTHÈSE À VALIDER** — La mise en paiement des dividendes se fait par fichier de virement bancaire, sans intégration PSP en année 1 | Une intégration PSP ajoute un sprint et un risque de double paiement à couvrir | DAF | J0 + 25 |
| H-10 | **HYPOTHÈSE À VALIDER** — `J0` est le lundi suivant la signature du présent dossier | Décale toutes les échéances du document | DG | Immédiat |
| **H-11** | **HYPOTHÈSE À VALIDER — la plus lourde du document** — **Les statuts autorisent la participation et le vote aux assemblées par visioconférence ou autres moyens de télécommunication, ainsi que le vote par correspondance** | **À défaut : AGE modificative préalable obligatoire — délai de convocation de 15 jours calendaires, quorum AGE renforcé, majorité des deux tiers — soit +3 à 6 mois de calendrier non prévus au plan de sprints ni au § 7.3, et module de vote électronique (cahier des charges § 4.D) INEXPLOITABLE EN ANNÉE 1.** Tout scrutin tenu via le logiciel sur des statuts muets est irrégulier | **Référent juridique** (sur pièces fournies par le Secrétariat Général en J1) | **J0 + 5 — BLOQUANT** |
| **H-12** | **HYPOTHÈSE À VALIDER** — **La totalité des actions est nominative**, ouvrant la faculté de substituer la convocation individuelle à l'insertion au journal d'annonces légales | Si l'hypothèse est fausse, **l'insertion au JAL est le seul mode régulier** : le module de convocation individuelle devient un confort et non une obligation, R-09 change de nature, et le budget § 5.4 bascule du scénario B/C au scénario A (division par 10 à 20 du poste postal) | Secrétariat Général + référent juridique (J11) | **J0 + 3 — BLOQUANT** |
| **H-13** | **HYPOTHÈSE À VALIDER** — Le délai de recyclage d'un numéro dormant par les opérateurs béninois est **supérieur à `ACCOUNT_DORMANCY_DAYS`** | Les délais pratiqués dans la zone sont typiquement de l'ordre de **90 jours d'inactivité de ligne**, contre un gel pour dormance fixé à 180 jours. Si l'hypothèse est fausse, il existe une **fenêtre pendant laquelle le titulaire légitime a déjà perdu sa ligne, ne peut plus recevoir d'OTP, n'est pas encore gelé, et où le nouveau détenteur prend le compte par simple réinitialisation**. Impact : ramener `ACCOUNT_DORMANCY_DAYS` sous le délai constaté (75 à 90 j) et durcir la réinitialisation | DSI, auprès de MTN, Moov et Celtiis | **J0 + 20** |

### 7.2 Risques de blocage — ce qui arrête le projet

| # | Risque | Déclencheur | Conséquence | Date limite | Mitigation |
|---|---|---|---|---|---|
| **R-01** | **Projet Supabase et plan tarifaire non provisionnés** | Absence de S2/S9 | Aucun développement possible : ni schéma, ni migrations, ni authentification | **J0** | Le prestataire peut travailler 5 jours maximum sur Supabase CLI local, pas au-delà |
| **R-02** | **Dossier d'enregistrement du sender ID SMS déposé trop tard** | Absence de M7 | Délai d'approbation de 3 semaines à 4 semaines. Sur MTN Bénin, un expéditeur numérique **échoue systématiquement** : aucun OTP ne part, personne ne se connecte | **J0 + 3** | Déposer le dossier avant même la signature du contrat agrégateur |
| **R-03** | **Registre actuel non fourni ou de qualité insuffisante** | Absence de R1/R2 | La reprise de données ne peut pas être préparée. Le taux de numéros obsolètes (20-30 % typique) n'est découvert qu'à la première campagne, trop tard pour le repli postal dans les 15 jours légaux | **J0 + 10** | Vérification HLR et rapport d'exceptions dès la livraison du fichier |
| **R-04** | **Engagement contractuel à 99,9 % de disponibilité** | Reprise littérale du § 9 du cahier des charges | **Défaut contractuel garanti.** Ni le plan `Pro` ni le plan `Team` de Supabase ne comportent d'engagement de disponibilité, et la haute disponibilité multi-AZ est réservée à l'offre Enterprise. La disponibilité composée en série des composants plafonne à **99,63 %** (~160 min/mois) alors que 99,9 % correspond à 43 min/mois. Ekanbonou serait en défaut sans aucun recours auprès de son fournisseur | **J0 + 10 — AVANT SIGNATURE** | Contractualiser **99,5 % sur heures ouvrées** + **RTO 4 h / RPO 5 min** (mesurables et vérifiables), et réserver un engagement 99,9 % à la **seule fenêtre d'AG**, adossé à un pré-dimensionnement, un gel des déploiements de 72 h et une astreinte |
| **R-05** | **Dossier APDP non déposé avant la mise en production** | Absence de A2 | **Sanction pénale : 1 à 10 ans d'emprisonnement et 10 à 100 millions XOF d'amende** (art. 460, loi 2017-20). Mise en production juridiquement impossible | **MEP − 60 j** | Lancer le dossier dès le Sprint 1, l'APDP disposant de 2 mois pour répondre |
| **R-06** | **Statuts et capital social non fournis** | Absence de J1/J4/J6 | Le modèle métier ne peut pas être figé : quorums, catégories de titres, contrôle d'intégrité `titres × valeur nominale = capital` | **J0 + 3** | — |
| **R-07** | **Cadre fiscal des dividendes non confirmé** | Absence de F3 | Le moteur de dividendes calcule un brut sans net à payer : module inutilisable | **J0 + 20** | Solliciter le conseil fiscal dès J0 |
| **R-08** | **Registre uniquement disponible sur support papier** | H-03 fausse | Phase de saisie et de double contrôle non budgétée : 15 à 30 jours-homme, +4 à 6 semaines de calendrier | **J0 + 5** (constat) | Prévoir une réserve budgétaire conditionnelle |
| **R-09** | **Accords écrits de convocation par e-mail non collectés** | Absence de C1a/C1b | **La gravité dépend entièrement du mode de convocation retenu (J11), et la version précédente de ce document surestimait le risque.** — **Cas 1, la société procède par insertion au journal d'annonces légales** (mode de principe) : tous les actionnaires sont **régulièrement convoqués** par l'insertion. L'absence d'accord e-mail n'ouvre **aucun grief de nullité** ; le risque est un **risque d'image et de coût** (actionnaires effectivement mal informés, surcoût postal), pas un risque juridique. — **Cas 2, la société a opté pour la convocation individuelle EXCLUSIVE** (possible seulement si toutes les actions sont nominatives, H-12) : là, et là seulement, l'e-mail sans accord écrit préalable est un mode **irrégulier**, et **un seul actionnaire non régulièrement convoqué et absent suffit à fonder une action en nullité**. C'est ce cas qui doit être arbitré en connaissance de cause | **AG − 90 j (calendaires)** | 1) **Trancher J11 en premier** : sans réponse sur la forme des actions et le mode retenu, ce risque n'est pas qualifiable. 2) Campagne C1b lancée au Sprint 1, adossée au paiement de dividendes ou à l'AG précédente. 3) Si le taux de couverture reste faible à AG−90 j, **conserver ou rétablir l'insertion au JAL**, qui purge le grief |
| **R-10** | **Quotas Auth et e-mail non relevés avant l'AG** | Absence de demande au support Supabase | Le fournisseur d'e-mail intégré de Supabase est plafonné à **2 e-mails par heure**, les OTP à **30 par heure au niveau projet**, et le rafraîchissement de token à **1 800/h par adresse IP**. Si les actionnaires se connectent depuis la salle d'AG ou un NAT d'entreprise, une IP unique porte des milliers d'utilisateurs et déclenche le blocage. **Mode de défaillance le plus fréquent le jour J, invisible en test.** **Le plafond APPLICATIF du projet est 60 fois plus contraignant que le quota fournisseur qu'on prévoit de faire relever** : `THROTTLE_AUTH_PER_MIN=5`, compté par IP par défaut avec `@nestjs/throttler`, laisse passer **300 authentifications/heure** depuis l'IP unique de la salle, contre les 1 800/h Supabase cités comme le problème. Le garde-fou maison provoque donc la panne **avant** le quota fournisseur, et n'était couvert par aucune mitigation | **AG − 14 j** | 1) SMTP personnalisé (SES) configuré et demande de relèvement au support Supabase. 2) **Faire porter la limite d'authentification sur l'IDENTITÉ** (numéro de téléphone normalisé) et non sur l'IP : `THROTTLE_AUTH_PER_ACCOUNT_PER_MIN`. La **clé de comptage de chaque compteur `THROTTLE_*` est explicitée dans `.env.example`** (par IP, par compte, ou composite) — un compteur dont la clé est implicite est un compteur dont on ne connaît pas le mode de défaillance. 3) Déclarer les **IP de sortie de la salle d'AG** dans `THROTTLE_TRUSTED_EGRESS_IPS`, le filtrage par IP restant assuré par Cloudflare avec une règle de contournement sur ces adresses. 4) Pré-authentification des actionnaires 24 à 48 h avant l'ouverture du scrutin |
| **R-11** | **Absence prolongée du référent métier** | Congés, mutation, surcharge | Blocage de la validation du modèle et de la recette | Continu | Nommer un suppléant formé dès J0 |
| **R-12** | **Aucun test d'intrusion avant ouverture de l'espace actionnaire** | Absence de MEP-13 | L'exfiltration du registre par un utilisateur légitime ou une faille IDOR est le scénario le plus probable et le plus dommageable : un registre d'actionnaires est directement monétisable | **MEP − 30 j** | Commander l'audit à MEP−60 |
| **R-13** | **Compte fournisseur détenu par une personne physique** | Compte Supabase, domaine, Vercel ou AWS ouvert au nom d'un salarié ou du prestataire | Perte totale de contrôle en cas de départ ou de litige | **J0** | Vérifier systématiquement le titulaire (WHOIS pour le domaine, `Organization owner` pour Supabase) |
| **R-14** | **Aucune sauvegarde hors du fournisseur** | Absence de MEP-02 | Une suppression de projet, un litige commercial ou une compromission du compte Supabase détruit le registre. Le PITR Supabase ne couvre **pas** Storage : les scans de pièces d'identité, procurations et PV seraient irrécupérables | **MEP − 30 j** | Dumps chiffrés quotidiens vers un coffre WORM chez un autre fournisseur, plus synchronisation séparée de Storage |
| **R-15** | **Statuts muets sur la participation et le vote à distance** | H-11 fausse — statuts ne prévoyant ni la visioconférence, ni les moyens de télécommunication, ni le vote par correspondance | **Le vote électronique est une fonctionnalité contractuelle (cahier des charges § 4.D) qui devient inexploitable.** Tout scrutin tenu via le logiciel serait irrégulier. La régularisation exige une **AGE modificative** : 15 jours calendaires de convocation, quorum AGE renforcé, majorité des deux tiers — **+3 à 6 mois**, absents du plan de sprints et du § 7.3 | **J0 + 5** | **Inscrire la modification statutaire à l'ordre du jour de la prochaine AGE**, et, en attendant, livrer le module D avec `FEATURE_VOTE_ENABLED=false`, le vote se tenant en séance selon les modalités actuelles. Décider dès J0+5, l'AGE ne pouvant pas être improvisée |
| **R-16** | **Engagement contractuel sur le temps de réponse < 3 s non instruit** | Reprise littérale du § 9 du cahier des charges — **second engagement chiffré du CDC, symétrique de R-04 qui ne traite que la disponibilité** | Le § 9 est repris tel quel au contrat sans que **la métrique, le périmètre ni la méthode de mesure** soient définis. Or le RTT Cotonou → Paris consomme déjà 90 à 130 ms du budget (S3), et `PG_STATEMENT_TIMEOUT_MS` autorisait à lui seul des requêtes de **5 s**, soit davantage que le budget total engagé | **J0 + 10 — AVANT SIGNATURE** | Définir avant signature : **métrique** = P95 côté serveur, **hors réseau opérateur** ; **périmètre** = endpoints métier interactifs, à l'exclusion explicite des exports, des générations PDF et de tout traitement asynchrone ; **méthode de mesure** = trace OpenTelemetry serveur, fenêtre glissante de 7 jours. Ramener `PG_STATEMENT_TIMEOUT_MS` **sous le budget serveur** (2 000 ms) pour qu'aucune requête ne puisse à elle seule épuiser l'engagement |
| **R-17** | **Budget postal de la première AG sous-estimé d'un ordre de grandeur** | Convocation individuelle retenue (J11) alors que le taux d'accords écrits archivés est proche de 0 % | La première campagne est à ~100 % postale : **≈ 30 M XOF** (scénario C, § 5.4) contre 2,85 M XOF budgétés en fourchette « haute » dans les versions précédentes. Un dépassement de cette ampleur découvert à AG−30 j ne laisse aucune option : ni renoncer à convoquer, ni financer | **AG − 90 j (calendaires)** | Trancher J11 tôt ; suivre mensuellement le taux d'accords collectés (C1b) ; **recalculer le coût postal à partir du taux RÉEL avant chaque convocation** ; conserver l'insertion au JAL comme option de repli budgétaire, qui reste le mode de principe |

### 7.3 Chemin critique — les 5 actions à lancer cette semaine

| Ordre | Action | Responsable | Échéance | Pourquoi c'est le chemin critique |
|---|---|---|---|---|
| 1 | Ouvrir le coffre-fort de secrets partagé et inviter les porteurs | DSI | **J0 − 3** | Aucun secret ne peut être transmis avant |
| 2 | Créer l'organisation et le projet Supabase, souscrire le plan `Pro`, choisir la région | DSI + DG | **J0** | Bloque 100 % du développement |
| 3 | Déposer le dossier d'enregistrement des sender IDs SMS (RCCM, IFU, papier à en-tête, messages types) | Secrétariat Général | **J0 + 3** | Délai d'approbation opérateur de 3 à 4 semaines, incompressible |
| 4 | Fournir statuts, capital social, valeur nominale et catégories d'actions | Secrétariat Général | **J0 + 3** | Fige le modèle de données du Sprint 1 |
| 5 | **Faire lire les statuts par le référent juridique sur trois points précis** : clause de vote et de participation à distance (H-11 / R-15), forme entièrement nominative des actions et mode de convocation retenu (J11 / H-12), quorums et majorités statutaires | Référent juridique + Secrétariat Général | **J0 + 5** | **Deux verrous à effet calendaire de plusieurs mois.** Des statuts muets sur le vote à distance imposent une AGE modificative (+3 à 6 mois) et rendent le module D inexploitable en année 1. La forme des actions commande le mode de convocation, donc un poste budgétaire qui varie d'un facteur 20 (0,5 M à 30 M XOF) |
| 6 | Ouvrir le dossier APDP auprès du conseil juridique et arbitrer les **deux** engagements chiffrés du cahier des charges : disponibilité (R-04) **et temps de réponse** (R-16) | DG + juridique | **J0 + 10** | 2 mois d'instruction APDP ; les deux engagements doivent être tranchés **avant signature du contrat**, faute de quoi ils sont repris tels quels et intenables |

---

## Annexes

**A. Fichier de référence des variables d'environnement** : `.env.example` à la racine du dépôt.

**B. Documents liés** — liste réelle des fichiers présents dans `docs/`, vérifiée au 22/07/2026 :

| Fichier | Titre |
|---|---|
| `docs/01-architecture.md` | Architecture technique |
| `docs/03-specifications-fonctionnelles.md` | Spécifications fonctionnelles |
| `docs/04-securite-habilitations.md` | Sécurité et habilitations |
| `docs/05-equipe-agents.md` | Équipe d'agents et carte de propriété des fichiers |
| `docs/06-ressources-acces.md` | Ressources, accès, environnements et coûts (le présent document) |
| `docs/07-backlog-et-sprints.md` | Backlog et plan de sprints — **c'est ce document, et non `docs/05-*`, qui porte le plan de sprints invoqué aux § 1.1 et § 1.2** |
| `docs/adr/` | Registre des décisions d'architecture, et inventaire des secrets (§ 4.3) |
| `docs/schemas/` | Modèle de données et dictionnaire |

> **Deux corrections par rapport à la version précédente.** (1) Il **n'existe aucun `docs/02-*`** : le « modèle de données » annoncé était introuvable, alors que tout le § 2 du présent document conditionne son gel. Le modèle est actuellement porté par `docs/schemas/` ; **soit un `docs/02-modele-de-donnees.md` est produit, soit cette référence disparaît définitivement** — décision à prendre par l'architecte de données avant la version signée. (2) Il n'existe aucun document de « cadrage », et `docs/05-*` est l'équipe d'agents, pas le plan de sprints.
>
> **Contrôle à ajouter à la CI** : tout chemin `docs/...` cité dans un document du dépôt doit exister, sous peine d'échec du pipeline. C'est le seul moyen d'empêcher ce type d'écart de revenir.

**C. Contact technique** : à compléter à la signature.

*Fin du document.*
