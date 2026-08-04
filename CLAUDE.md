# CLAUDE.md — Ekanbonou SA

Chargé automatiquement par tout agent travaillant sur ce dépôt. Court et exact : il décrit ce qui **existe réellement**, pas ce qui est prévu.

Dernière mise à jour : 2026-08-04

---

## 1. Contexte

**EKANBONOU SA** — société anonyme pluripersonnelle avec Conseil d'Administration, régie par l'**AUSCGIE OHADA** du 30 janvier 2014.
Siège : **Yamoussoukro, quartier 220 logements, Côte d'Ivoire**. Indicatif **+225**, devise **XOF (FCFA)**, fuseau `Africa/Abidjan`.

Paramètres statutaires (statuts du 4 juillet, **Article 7**) :

| | |
|---|---|
| Capital social | **50 000 000 FCFA** |
| Actions | **5 000 × 10 000 FCFA** de nominal |
| Catégories | **une seule**, toutes de même catégorie |
| Libération | **entièrement libérées** |
| Conseil d'Administration | 3 à 12 membres |
| Commissaire aux comptes | mandat de 6 exercices |

Objet du logiciel : registre des titres nominatifs, actionnaires, participations, dividendes, assemblées générales, documents et rapports légaux.

Sept profils : `admin_systeme`, `pdg`, `direction_financiere`, `secretariat_general`, `commissaire_aux_comptes`, `tresorier` (volet association), `actionnaire`.

> Le cahier des charges vise 10 000 actionnaires. Le registre réel en compte **472**. Dimensionner pour la cible, ne pas sur-optimiser pour elle.

---

## 2. État réel du dépôt

**Ce qui existe et tourne :**

| Élément | État |
|---|---|
| Base Supabase `joxsmymuyyxiqpwspkyq` (eu-west-1) | 12 tables, RLS active et forcée |
| Registre importé | 472 actionnaires, 480 souscriptions, 4 990/5 000 actions |
| Anomalies tracées | 21, dont 9 bloquantes |
| API NestJS `apps/api` | auth, actionnaires, anomalies, opérations (maker/checker), assemblées, dividendes, documents (PDF), **cotisations + caisse**, **prêts**, **fonds de solidarité**, **synthèse association**, tableau de bord, santé |
| Frontend `apps/web` | Next.js, PWA — écrans internes + espace actionnaire ; **cotisations, caisse, prêts, solidarité, synthèse** |
| Volet association | Les membres **sont** les actionnaires (matricule = n° de membre). Cotisations mensuelles (barème versionné), caisse, **prêts** (intérêt simple, échéancier immuable, pénalités, contrat PDF), **fonds de solidarité** (contribution mensuelle + aides, solde distinct de la caisse). Rôle **`tresorier`** (accueil : `/synthese`, pas `/tableau-bord`). |
| Runner de migrations | `npm run db:migrate` |

**Numérotation** : `ACT-`/`MVT-` (titres), `REC-` cotisation, `CAI-` caisse, `PRET-`/`REM-` prêts, `FDS-`/`CTS-`/`AID-` fonds de solidarité, `OP-`/`AG-`/`DIV-`.

**Ce qui n'existe pas encore :** notifications SMS/e-mail (aucun fournisseur), CI. Les montants (cotisation, contribution au fonds, taux/plafond de prêt) ne sont **pas** paramétrés en base — à fixer par le trésorier, aucun chiffre inventé.

**Documents de conception** (`docs/01` à `docs/07`, 13 ADR) : produits par une passe automatisée **avant** lecture des documents réels de la société. Ils supposent le **Bénin**, plusieurs catégories d'actions et une libération partielle — **tous ces points sont faux**. À corriger avant réutilisation. Le schéma v0 correspondant est archivé dans `docs/reference/schema-genere-v0/` et ne doit pas être appliqué.

---

## 3. Stack

| Couche | Choix |
|---|---|
| Base | **Supabase** Postgres 17, projet `joxsmymuyyxiqpwspkyq`, région `eu-west-1` |
| API métier | **NestJS 11** + `pg` (SQL direct, pas d'ORM) |
| Frontend | **Next.js** + TypeScript + Tailwind, PWA. BFF : le web appelle `/api/*`, jetons en cookies httpOnly |
| Monorepo | **npm workspaces** — npm est le seul gestionnaire installé |
| Migrations | SQL versionné + runner maison `scripts/migrate.mjs` |

> Le projet Supabase `zeuwrdegccydepbngvjb` appartient à un **autre produit** (ProvenBank). Le serveur MCP Supabase y est branché : **ne jamais l'utiliser en écriture pour Ekanbonou**.

Poste : Windows 11, PowerShell (pas de `&&`, chaîner avec `;`), Node 24, npm 11, Git, Docker, Python 3.15.

---

## 4. Conventions

**Langue** — français : documentation, commentaires, messages d'erreur, interface. Anglais : rien, y compris les identifiants SQL (le schéma est en français, il est lu par des juristes).

**SQL** — `snake_case`, tables au pluriel, tout dans `public` sauf les fonctions de sécurité dans `app`.
`uuid` en clé primaire + **numéro métier lisible** (`ACT-2026-00001`, `MVT-2026-000001`) porté par les documents légaux.
**Montants : `bigint` en FCFA entier.** Le XOF n'a pas de subdivision. Jamais de `float`, jamais de `numeric` pour un montant.
`timestamptz` partout. Énumérations : `text` + `CHECK`, jamais de type `enum` Postgres.

**Migrations** — `infra/supabase/migrations/<AAAAMMJJhhmmss>_description.sql`, idempotentes, `set lock_timeout = '3s'` en tête.
Appliquer par `npm run db:migrate`. **Ne jamais rejouer** `20260724000003_import_registre_initial.sql` : ses `insert` de mouvements ne sont pas idempotents et doubleraient le registre.

**API** — routes préfixées `/v1`. Enveloppe de succès : `{ status, generatedAt, message, ...données }`. Enveloppe d'erreur : `{ status:'error', generatedAt, message, error:{ code, message, details? } }`.
Le message technique d'une exception **ne sort jamais** : `common/erreurs.ts` mappe un code stable vers un message français.
Validation **Zod** sur tout body, param et query.
Les gardes `JwtGuard` et `RolesGuard` sont **globales** : une route s'ouvre par `@Public()`, jamais par omission.

---

## 5. Invariants — jamais violés

1. **`mouvements_titres` est append-only.** `UPDATE` et `DELETE` sont bloqués par trigger. Toute correction est une **contre-passation**.
2. **`journal_audit` est append-only et chaîné par hash.** `app.verifier_chaine_audit()` détecte toute altération ; aucun résultat = journal intègre.
3. **`positions` n'est jamais écrite directement.** Elle est maintenue par `app.appliquer_mouvement()`, qui verrouille la ligne (`for update`) pour sérialiser les mouvements concurrents.
4. **`ancien_solde` et `nouveau_solde` sont calculés par la base**, jamais fournis par l'appelant. Ce sont des mentions exigées par les statuts.
5. **Total détenu ≤ actions émises.** Vérifié en transaction à chaque mouvement.
6. **`capital_fcfa = nombre_actions × valeur_nominale_fcfa`**, contrainte `CHECK`.
7. **Aucune correction automatique de donnée importée.** Une ligne douteuse entre telle quelle, l'actionnaire passe en `a_verifier`, l'anomalie est tracée dans `import_anomalies`.
8. **Téléphone au format E.164**, validé par `libphonenumber-js` — jamais par un comptage de caractères.
9. **Mot de passe : Argon2id**, 12 caractères minimum, 3 familles sur 4. Verrouillage progressif : 1, 5, 15, 60 min.
10. **Refresh token à usage unique.** Sa réutilisation révoque toute la famille (signal de vol).
11. **`service_role` et le mot de passe de la base ne sortent jamais du serveur.** Jamais dans un `NEXT_PUBLIC_*`.
12. Un actionnaire ne lit **que sa propre fiche** — vérifié dans le service, pas seulement dans l'UI.

---

## 6. Commandes

```powershell
npm install
npm run db:status                    # état des migrations
npm run db:migrate                   # applique les migrations en attente
npm run api:build ; npm run api:dev  # API sur http://localhost:3001/v1
npm run typecheck --workspace=@ekanbonou/api

# Créer un compte interne (mot de passe affiché une seule fois)
node scripts/creer-utilisateur.mjs --tel "+225…" --nom "Nom Prénom" --role secretariat_general

# Postgres jetable pour valider une migration avant Supabase
docker run -d --name ekan-test -e POSTGRES_PASSWORD=test -p 55433:5432 postgres:17-alpine
```

---

## 7. Pièges connus

- **Connexion directe Supabase (`db.<ref>.supabase.co`) : ne résout pas** — IPv6 uniquement. Passer par le pooler `aws-0-eu-west-1.pooler.supabase.com:5432`, utilisateur `postgres.<ref>`.
- **Le rôle `postgres` contourne la RLS**, même avec `force row level security`. L'API porte donc l'autorisation ; la RLS protège les accès directs (PostgREST, clé `anon`).
- **La clé `service_role` ne permet pas de DDL** : c'est un JWT d'API, pas un identifiant Postgres. Il faut le mot de passe de la base.
- **`v_repartition_capital` exclut les statuts `archive` et `sorti`** — un total calculé depuis cette vue n'est pas le capital émis.
- **Le registre source contient une position fractionnaire** (638,5 actions). L'action est indivisible : la part entière a été enregistrée, la fraction est une anomalie ouverte.
- **10 actions sur 5 000 ne sont attribuées à personne.** Le quorum d'AG et le dividende par action se calculent sur le capital réellement souscrit : régulariser avant toute AG ou distribution.
- **Noms ivoiriens : apostrophes fréquentes** (`N'GUESSAN`). Toujours passer par des requêtes paramétrées ; jamais de concaténation SQL.
- **Recherche d'actionnaire** : `unaccent` des deux côtés de la comparaison, sinon « seraphine » ne trouve pas « Séraphine ».
- **PowerShell** : `&&` et `??` n'existent pas ; `Out-File -Encoding utf8` écrit un BOM. `Start-Process npm` échoue (« pas une application Win32 ») — lancer via `cmd.exe /c npm …`.
- **Le script `web dev` écoute sur le port 3000**, souvent déjà pris par un autre projet Node local. Lancer alors le web sur un autre port : `npx next dev -p 3200`. Le BFF étant en même origine (`/api/*`), le port n'a aucune incidence CORS.
- **Dates `date` de pg** reviennent en objet `Date` JS : les interpoler dans une chaîne donne « Mon Jul 20 2026 … ». Pour un texte propre, `to_char(col, 'YYYY-MM-DD')` en SQL, ou `new Date(v).toISOString().slice(0,10)`.

---

## 8. Règles de conduite

1. **Ne jamais appliquer de migration sur `zeuwrdegccydepbngvjb`** (autre produit).
2. **Ne rien inventer.** Toute incertitude s'écrit `> **HYPOTHÈSE À VALIDER** — <énoncé>. Impact si invalidée : <quoi>.`
3. **Valider toute migration sur Postgres local (Docker) avant Supabase.**
4. **Aucun secret, aucune donnée nominative réelle dans le dépôt.** `.env` est ignoré ; le fichier Excel du registre ne doit pas être commité.
5. **Tout correctif arrive avec son test.** Aucun test supprimé ou affaibli pour obtenir du vert.
6. **Écrire dense.** Le lecteur est un ingénieur pressé.
