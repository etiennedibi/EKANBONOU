# ADR-009 — Journal d'audit chaîné par hash et ancré hors fournisseur

| | |
|---|---|
| Statut | **Accepté — révisé le 2026-07-22** (révision r2 : deux régimes d'audit explicitement séparés, expression de chaînage exécutable, clé primaire compatible avec le partitionnement, ancrage resserré, séparation de garde) |
| Date | 2026-07-22 |
| Décideurs | Architecture Ekanbonou SA |
| Lié à | ADR-003, ADR-005, ADR-006, ADR-011 |

## Contexte

L'exigence 5 du cahier des charges impose un « journal des connexions et des opérations ». Sur un registre d'actionnaires, ce journal n'est pas un outil d'exploitation : c'est une **pièce produite au commissaire aux comptes** et, le cas échéant, au juge. Il doit répondre à « qui a modifié la position de M. X le 12 mars, sur quelle instruction, et est-on certain que cette ligne n'a pas été fabriquée après coup ? ».

Trois menaces distinctes :

1. Un utilisateur légitime altère une donnée et efface sa trace.
2. Un développeur exécute un `UPDATE` correctif sur le journal « pour nettoyer ».
3. **L'administrateur système**, disposant d'un accès superuser ou de la `service_role`, reconstruit une chaîne de hachage complète et cohérente. C'est la menace la plus difficile, et celle qu'aucun mécanisme interne à la base ne peut couvrir.

La rétention des logs Supabase (7 jours en Pro, 28 en Team) est structurellement insuffisante : un litige d'actionnaire survient des mois après une AG.

Le corpus de référence sépare `audit_events` et `finance_audit_log`, ce qui impose de réconcilier deux journaux en mémoire — dette explicitement documentée dans son propre code.

## Décision

**Un journal unique, append-only, chaîné par hash, méta-audité, et ancré hors du fournisseur.**

### 1. Un seul journal métier

`audit.events` — pas de journal financier séparé. Les colonnes financières (`amount_xof`, `module = 'finance'`) sont portées par le journal unique. Le défaut du corpus de référence n'est pas reproduit.

```sql
seq             bigint generated always as identity,   -- ordre de la chaîne
id              uuid not null default gen_random_uuid(),
occurred_at     timestamptz not null default clock_timestamp(),
txid            xid8 not null default pg_current_xact_id(),
company_id      uuid,
actor_user_id   uuid, actor_party_id uuid, actor_role varchar(40),
actor_ip        inet, user_agent text, session_id uuid, aal varchar(10),
source          varchar(20) not null check (source in ('web','api','batch','admin','db','system')),
action          varchar(80) not null,        -- verbe canonique : domaine.ressource.verbe
module          varchar(40) not null,
object_type     varchar(60), object_id varchar(64),
outcome         varchar(20) not null check (outcome in ('success','failure','denied')),
severity        varchar(20) not null check (severity in ('info','notice','warning','critical')),
amount_xof      bigint, reason text,
before_state    jsonb, after_state jsonb, metadata jsonb not null default '{}'::jsonb,
correlation_id  uuid,
canonical_payload text not null,             -- JSON canonique RFC 8785
previous_hash   bytea not null, hash bytea not null,

primary key (occurred_at, seq),               -- compatible PARTITION BY RANGE (occurred_at)
unique (id)
```

**Clé primaire composite, et partitionnement déclaré dès la migration initiale.** Un partitionnement déclaratif exige que **toute** contrainte unique ou clé primaire inclue la colonne de partitionnement. Avec `id uuid primary key` seul et un partitionnement `RANGE (ts)`, le `CREATE TABLE ... PARTITION BY RANGE (ts)` **échoue** : le « partitionnement annuel prévu dès l'origine » annoncé par la révision r1 n'était pas réalisable avec le DDL publié. ADR-003 identifiait correctement ce même piège pour le ledger sans l'appliquer ici.

Conséquences, à assumer explicitement :

1. `PRIMARY KEY (occurred_at, seq)` ; `UNIQUE (id)` devient `UNIQUE (occurred_at, id)` sur table partitionnée.
2. **Aucune clé étrangère entrante vers `audit.events`** : Postgres ne les supporte pas vers une table partitionnée sans inclure la clé de partition. Le rattachement se fait par `object_type` / `object_id`, non contraints — c'est le prix du partitionnement, et il est acceptable sur un journal.
3. La table est déclarée `PARTITION BY RANGE (occurred_at)` **dès la migration initiale**. Rétro-partitionner une table d'audit append-only de plusieurs dizaines de millions de lignes exigerait de la recopier, donc de rompre la chaîne.
4. **Identifiants en UUID v4** (`gen_random_uuid()`), pas v7 : PostgreSQL 17 ne fournit aucune fonction `uuidv7()` native. L'ordre de la chaîne est porté par `seq`, une identité `bigint` monotone — ce qui rend l'argument de localité d'insertion de l'UUID v7 sans objet ici. Cf. ADR-005 §1.

Un second journal, `audit.login_events`, couvre les événements Auth (connexion réussie/échouée, OTP envoyé/vérifié, MFA enrôlé/vérifié/supprimé, changement de mot de passe ou de numéro, déconnexion, révocation de session, step-up), alimenté par les Auth Hooks et par la réplication de `auth.audit_log_entries`.

### 2. Périmètre journalisé — **deux régimes, explicitement séparés**

La révision r1 décrivait deux régimes incompatibles sans jamais trancher : des triggers `AFTER INSERT/UPDATE/DELETE` génériques d'un côté, une « règle d'or » *fire-and-forget* de l'autre. Un trigger s'exécute **dans la transaction métier** : s'il échoue, la transaction métier échoue — l'exact contraire de la règle d'or. Inversement, si l'audit est réellement non bloquant, alors une écriture au registre peut être committée **sans ligne d'audit correspondante**, ce qui est précisément le scénario qu'un initié provoquera volontairement : saturer le chemin d'audit, puis écrire. Sur une pièce destinée au commissaire aux comptes et au juge, la question « l'audit est-il garanti ou best-effort ? » n'admet qu'une réponse, et le document en donnait deux. Le `try/catch` TypeScript, au demeurant, n'a **aucun effet** sur un trigger.

| | **(a) Audit métier probant** | **(b) Audit d'observation** |
|---|---|---|
| Périmètre | toute mutation de `registry.*`, `assembly.*`, `dividend.*`, `docs.*`, `authz.*` | lectures, consultations, méta-audit, événements d'exploitation |
| Écriture | **dans la même transaction que le fait**, par la fonction `SECURITY DEFINER` qui réalise le fait | appel applicatif explicite, hors transaction métier |
| Échec | **bloquant : l'écriture métier échoue** (`AUDIT_PROBANT_INDISPONIBLE`) | non bloquant, `void`, `try/catch` |
| Ordre garanti | oui — l'ordre d'insertion suit l'ordre des faits métier | non — l'ordre d'insertion est celui de l'observation |
| Alerte | SIEM sévérité critique + bascule lecture seule | SIEM sévérité haute |

**Les triggers génériques ne sont retenus que pour le régime (a), et ils y sont assumés comme bloquants.** Ils constituent le filet contre le chemin de code qui « oublierait » d'appeler l'émetteur applicatif. Pour le régime (b), aucun trigger : l'audit de lecture est un appel de service, par construction.

`pgaudit` activée en **mode objet**, ciblée sur les tables du registre et `auth.users` — jamais en mode global (volume). **`pgaudit` n'est pas une piste probante** : sa sortie part dans les logs Supabase, retenus 7 jours et déclarés jetables (`01-architecture.md` §11.1).

**Limite du périmètre (b), énoncée plutôt que masquée.** Les lectures autorisées en direct par PostgREST (`public.v_mon_profil`, `v_ma_position`, `v_mes_mouvements`, `v_mes_dividendes`) **ne traversent aucun code applicatif** : elles ne peuvent produire aucune ligne dans `audit.events`. Deux conséquences écrites noir sur blanc :

1. Le principe P3 de `01-architecture.md` est restreint en conséquence : **toute lecture d'un dossier _tiers_ produit une ligne d'audit** ; les lectures d'un actionnaire sur **son propre** dossier sont couvertes par `audit.login_events` et par `pgaudit`, non par `audit.events`.
2. Le seuil d'alerte « lecture de plus de N dossiers en M minutes » (`01-architecture.md` §11.5) **ne couvre que le chemin NestJS**, ce qui est précisément le chemin par lequel passe toute lecture de dossier tiers (R1/R2). Il n'y a pas d'angle mort sur le risque d'exfiltration, mais il faut cesser de prétendre que P3 couvre 100 % des lectures.

### 3. Immuabilité — trois couches cumulatives

**(a) Droits.** `REVOKE UPDATE, DELETE, TRUNCATE ON audit.events FROM PUBLIC, anon, authenticated, app_backend, app_writer, service_role;` + trigger `BEFORE UPDATE OR DELETE` levant `AUDIT_IMMUTABLE`. Aucune correction possible : une erreur se corrige par un **événement compensatoire**.

**(b) Chaînage — expression exécutable.** L'expression publiée en r1, `hash = sha256(hash_precedent || canonical_json(evenement))`, n'était **pas exécutable en PostgreSQL**, à trois titres : `hash_precedent` est `bytea` et `canonical_json(...)` retourne du `text` — `bytea || text` n'a ni opérateur ni cast implicite ; pour le premier maillon `hash_precedent` est `NULL`, donc la concaténation vaut `NULL` et viole `hash bytea not null` ; et `canonical_json()` n'était défini nulle part. Le même bloc était recopié comme en-tête modèle dans ADR-010 §3, ce qui garantissait sa propagation.

Trigger `BEFORE INSERT` :

```sql
new.previous_hash := coalesce(
  (select e.hash from audit.events e order by e.seq desc limit 1),
  app.sha256('EKANBONOU-AUDIT-GENESIS'));           -- maillon de genèse explicite, jamais NULL

new.canonical_payload := audit.canonical_json(new); -- text, RFC 8785

new.hash := extensions.digest(
  new.previous_hash || convert_to(new.canonical_payload, 'UTF8'),  -- bytea || bytea
  'sha256');
```

Trois points normatifs :

1. **Maillon de genèse explicite** : la chaîne ne commence jamais par `NULL`, elle commence par le condensat d'une constante nommée. `previous_hash` est `NOT NULL`.
2. **`convert_to(..., 'UTF8')`** produit du `bytea` : la concaténation est homogène.
3. **`audit.canonical_json(record)` est définie**, `IMMUTABLE`, et sa spécification fait partie de cet ADR : sérialisation **RFC 8785** (JSON Canonicalization Scheme) — clés triées par ordre lexicographique de leur encodage UTF-16, aucun espace insignifiant, nombres au format le plus court, **les clés dont la valeur est `null` sont omises** (et non sérialisées en `null`), horodatages en ISO 8601 UTC à la microseconde. Toute évolution de cette fonction **casse la vérifiabilité de l'historique** : elle est donc versionnée (`canonical_json_version` dans les métadonnées de l'événement) et un changement impose de conserver l'ancienne implémentation pour la vérification des maillons antérieurs.

Le hash est **stocké et non recalculé** : `audit.verify_chain(depuis, jusqu_a)` vérifie à la fois la continuité (`previous_hash` du maillon n = `hash` du maillon n−1) **et** le recalcul de chaque hash depuis sa charge utile canonique. Rejouable par le commissaire aux comptes ; retourne le premier maillon rompu s'il existe.

**Sérialisation du chaînage — par partition, pas globalement.** La révision r1 imposait un `pg_advisory_xact_lock` **global**. Un verrou consultatif transactionnel sérialise alors **toutes les écritures métier** du système, puisque l'audit probant (§2 régime (a)) vit dans la transaction métier. Le chiffrage de r1 ne considérait que les votes (« ~100 insertions/s »), alors que `01-architecture.md` §3.2 annonce **1 000 à 1 200 req/s au pic** et que cet ADR annonce lui-même un volume d'audit supérieur au volume métier. Un verrou global à ce débit est un point de rupture, pas un point de contention.

Décision : **chaînage par partition**, sur le modèle du `registry.registry_counters` déjà livré — clé de verrou = `hashtext('ekanbonou.audit.' || <partition>)`, où la partition est **mensuelle** (`to_char(occurred_at,'YYYYMM')`), et par société lorsque le multi-société sera ouvert. Chaque partition porte sa propre chaîne, son propre maillon de genèse et sa propre ancre. `audit.verify_chain` vérifie partition par partition ; l'ancrage (§3c) publie la liste ordonnée des racines, ce qui rend la **suppression d'une partition entière** détectable. Débit à re-chiffrer au test de charge **au pic annoncé de 1 000 à 1 200 req/s**, pas au seul débit de votes.

**(c) Ancrage externe — la seule protection réelle contre l'administrateur, et ses limites.** Calcul de la racine de Merkle des événements de la fenêtre, **signature Ed25519** avec une clé privée détenue dans le KMS externe (à laquelle l'exploitant Supabase n'a pas accès), dépôt de l'empreinte signée dans un bucket **S3 Object Lock mode Compliance, rétention 10 ans**, envoi de l'empreinte horodatée par e-mail au commissaire aux comptes et au responsable conformité, et contre-signature RFC 3161. Un administrateur peut altérer la base ; il ne peut ni altérer les ancres déjà publiées ni forger la signature.

> **Limite énoncée, parce qu'elle conditionne la valeur probante.** Entre deux ancres, il existe une **fenêtre non ancrée**. Dans cette fenêtre, l'administrateur — menace n° 3 du Contexte — peut supprimer ou réécrire des événements et **recalculer intégralement la chaîne** : l'ancre suivante scellera une histoire falsifiée et `audit.verify_chain()` la déclarera intacte. Avec l'ancrage **horaire** de la révision r1, cette fenêtre atteignait soixante minutes — or les incidents que l'on cherche à documenter (fraude sur un scrutin, mouvement de titres contesté) sont détectés et attaqués **dans les minutes** qui suivent.

Fenêtre resserrée, sur deux déclencheurs :

| Déclencheur | Règle |
|---|---|
| **Temps ou volume**, le premier atteint | ancrage toutes les **5 minutes** ou tous les **N événements** (N calibré au test de charge) |
| **Sévérité critique** | ancrage **immédiat et synchrone** sur : clôture de scrutin, application d'une opération de registre, approbation d'une distribution, usage de `service_role`, bascule en mode maintenance |
| **Contre-compteur** | un **numéro de séquence signé et publié** du dernier événement ancré accompagne chaque ancre : une troncature de la fenêtre non ancrée devient détectable par comparaison avec `max(seq)` en base |

### 4. Règle d'or — restreinte au régime (b)

> **« L'audit ne casse jamais le métier » ne vaut que pour l'audit d'observation (§2, régime (b)).**

Régime (b) : écritures enveloppées en `try/catch`, aucun `throw` ne remonte, appelants en fire-and-forget (`void recordAuditEvent(...)`). Un intercepteur NestJS journalise **après** la réponse (hook `onResponse`) les consultations d'un acteur back-office. Piloté par le drapeau `AUDIT_TRAIL_ENABLED` dont le défaut est `ON`.

Régime (a) : **l'audit probant est bloquant**. Il est écrit par la fonction `SECURITY DEFINER` qui réalise le fait, dans la même transaction ; s'il échoue, l'écriture métier échoue. Il n'existe **aucun** drapeau permettant de le désactiver — un drapeau serait exactement l'interrupteur que cherche l'initié.

Corollaire commun : un échec d'écriture d'audit est **toujours** une alerte SIEM. « Ne pas casser le métier » ne signifie pas « passer inaperçu », et cela ne s'applique de toute façon qu'à la moitié observation.

Cette distinction est répercutée dans `01-architecture.md` §4.1, dont la règle de couche « aucune écriture d'audit ne peut faire échouer le métier » est corrigée en conséquence.

### 5. Ce qui n'est jamais journalisé

Mot de passe, OTP, code TOTP, jeton, RIB en clair, **sens d'un vote**. Le numéro de téléphone n'apparaît dans les logs applicatifs que sous forme HMAC.

### 6. Lecture, rétention, et **séparation de garde**

Lecture applicative réservée aux rôles `commissaire_aux_comptes` et `responsable_conformite`, via une vue restreinte qui n'expose pas les PII inutiles au contrôle. Le profil applicatif « administrateur système » **n'a aucune permission de lecture sur `audit.*`**.

> **Portée exacte de cette affirmation.** C'est un contrôle **applicatif**. Il ne dit rien de l'accès au **SQL Editor du tableau de bord Supabase**, qui donne une lecture intégrale de la base. Énoncé sans cette précision, il serait inopposable au profil qu'il prétend contraindre. La règle complémentaire, normative : **le titulaire du profil applicatif « administrateur système » ne détient pas d'accès propriétaire au projet Supabase.** Si cette séparation n'est pas tenue en exploitation, la propriété est fausse et doit être retirée du document plutôt que maintenue comme une garantie.

**Séparation de garde** — les deux propriétés les plus fortes revendiquées par cet ADR (« la falsification exige de compromettre deux fournisseurs distincts plus le KMS », « l'administrateur n'a pas accès à l'audit ») reposent sur une hypothèse que la révision r1 n'énonçait nulle part. Si une même personne détient les accès propriétaire du projet Supabase, les identifiants IAM du KMS portant la clé Ed25519 d'ancrage **et** les clés du coffre WORM, alors « deux fournisseurs distincts plus le KMS » se réduit à un seul détenteur et l'ancrage cesse d'être une protection contre l'administrateur.

| Garde | Porteur | Suppléant | Cumul |
|---|---|---|---|
| (a) Rôle propriétaire du projet Supabase | nommé | nommé, distinct | **interdit** avec (b) et (c) |
| (b) Identifiants IAM du KMS de signature d'ancrage | nommé | nommé, distinct | **interdit** avec (a) et (c) |
| (c) Identifiants d'écriture du coffre WORM | nommé | nommé, distinct | **interdit** avec (a) et (b) |

Porteurs nommément désignés dans le runbook d'exploitation, **revue trimestrielle** consignée, et alerte sur toute attribution qui créerait un cumul. La **clé publique Ed25519** d'ancrage est publiée et remise au commissaire aux comptes contre récépissé, avec sa procédure de vérification : sans elle, il ne peut vérifier aucune ancre et l'ensemble du dispositif est décoratif.

Rétention : journal métier = durée de vie de la société + 10 ans (alignement sur la conservation décennale des documents comptables OHADA) ; les 24 derniers mois en base, puis archive WORM par détachement de partition et export. **La table est partitionnée `RANGE (occurred_at)` dès l'origine**, avec `PRIMARY KEY (occurred_at, seq)` (§1). Journal de connexion : 12 mois en ligne, puis pseudonymisation des IP (HMAC ou troncature /24), puis archive 5 ans.

### 7. Livrable au commissaire aux comptes

Export signé : CSV + JSON + manifeste SHA-256 + signature détachée, accompagné du résultat de `audit.verify_chain` sur la période, des ancres publiées correspondantes et de la clé publique Ed25519 permettant de les vérifier, plus la **déclaration des dirigeants attestant de la bonne tenue du registre des titres nominatifs, exigée par l'art. 746-2 AUSCGIE** et annexée au rapport du commissaire aux comptes.

**Correction de visa.** La révision r1 rattachait cette déclaration à l'art. 746-1. Répartition retenue, identique dans ADR-003 §Contexte et `01-architecture.md` §1.1 :

| Article | Objet |
|---|---|
| **744-1** | tenue du registre ; l'inscription en compte **opère** le transfert de propriété |
| **746-1** | mentions obligatoires de l'inscription, numéro d'ordre, **signature** par le représentant légal ou son délégué |
| **746-2** | **déclaration des dirigeants** attestant de la bonne tenue du registre, annexée au rapport du commissaire aux comptes |

> **HYPOTHÈSE À VALIDER** — Ce rattachement, article par article. Destinataire : conseil juridique béninois, point **A3** de l'annexe A de `01-architecture.md`. Échéance : Sprint 1. Impact si invalidée : renumérotation des visas dans ces trois occurrences, sans effet sur le modèle. Cette hypothèse est portée explicitement parce que l'art. 746-1 est l'article le plus structurant de l'architecture et qu'il était, seul parmi tous les points de droit du corpus, cité **sans** marqueur de validation.

Accès du commissaire : compte nominatif (jamais partagé entre collaborateurs du cabinet), TOTP obligatoire, rôle borné dans le temps par `authz.user_roles.valid_until` aligné sur la durée du mandat.

## Conséquences

**Positives**
- La falsification exige de compromettre **deux fournisseurs distincts** (Supabase et le coffre WORM) plus le KMS — **à la condition, désormais écrite et auditée, que les trois gardes soient portées par des personnes distinctes** (§6). Sans cette séparation, la propriété est fausse.
- Le commissaire aux comptes vérifie l'intégrité lui-même, sans faire confiance à l'exploitant.
- Journal unique : aucune réconciliation en mémoire, aucune question « dans quel journal chercher ».
- Le méta-audit rend visible la consultation abusive, qui est le scénario d'exfiltration le plus probable.

**Négatives assumées**
- **Le chaînage sérialise les insertions d'audit d'une même partition** (verrou consultatif). Le verrou global de la révision r1 sérialisait de fait **toutes les écritures métier**, puisque l'audit probant vit dans leur transaction : intenable au pic annoncé de 1 000 à 1 200 req/s. Chaîne **par partition mensuelle** retenue d'emblée, et non « si nécessaire ». Débit à valider au test de charge **au pic global**, pas au seul débit de votes.
- **L'audit probant est bloquant** : une indisponibilité du chemin d'audit arrête les écritures métier. C'est le comportement voulu sur un registre à valeur juridique, mais c'est un mode de défaillance à documenter au runbook et à répéter à l'exercice de bascule.
- Volume d'audit supérieur au volume métier, du fait de la journalisation des lectures. Partitionnement `RANGE (occurred_at)` **déclaré dès la migration initiale**, avec clé primaire composite et interdiction des clés étrangères entrantes.
- **Fenêtre non ancrée résiduelle** de 5 minutes au maximum sur les événements ordinaires. Réduite à zéro sur les événements critiques (ancrage synchrone), mais non nulle ailleurs : la limite est énoncée plutôt que masquée.
- Coût opérationnel : un KMS, un coffre WORM chez un autre fournisseur, un job d'ancrage à surveiller (alerte si l'ancre horaire n'est pas déposée sous 2 h).
- Aucune correction possible du journal : une erreur de journalisation reste visible à jamais. C'est l'effet recherché, mais il faut y préparer les équipes.

## Alternatives écartées

| Alternative | Motif du rejet |
|---|---|
| **Table d'audit simple, sans chaînage** | Un `UPDATE` privilégié la réécrit sans laisser de trace. Sans valeur probante. |
| **Chaînage sans ancrage externe** | Ne protège pas contre l'administrateur, qui peut recalculer toute la chaîne. C'est l'illusion de sécurité la plus coûteuse : elle donne confiance sans donner de preuve. |
| **Logs applicatifs comme piste d'audit** | Rétention 7-28 jours, échantillonnables, mutables, non chaînés, hors base. Utiles à l'exploitation, sans valeur juridique. |
| **Blockchain publique pour l'ancrage** | Coût, latence, exposition publique d'empreintes, complexité opérationnelle. Une signature Ed25519 déposée en Object Lock Compliance offre les mêmes garanties pratiques contre l'exploitant. |
| **Deux journaux (métier + finance)**, comme le corpus de référence | Impose une réconciliation en mémoire, source de dette documentée par le développeur lui-même. Fusionné dès l'origine. |
| **`pgaudit` en mode global** | Volume de logs ingérable, déconseillé par Supabase. Retenu en mode objet, ciblé. |
| **Régime d'audit unique, fire-and-forget pour tout** (révision r1) | Permet de committer une écriture au registre sans ligne d'audit : c'est le scénario de falsification qu'un initié provoquera délibérément. L'audit métier est bloquant. |
| **Verrou consultatif global pour le chaînage** (révision r1) | Sérialise toutes les écritures métier du système, puisque l'audit probant vit dans leur transaction. Chiffré sur le seul débit de votes, invalide au pic global. Remplacé par un chaînage par partition. |
| **Ancrage horaire seul** (révision r1) | Laisse une fenêtre non ancrée de 60 minutes dans laquelle l'administrateur peut réécrire l'histoire et recalculer la chaîne — précisément la durée pendant laquelle les incidents sont détectés. Remplacé par 5 min / N événements, plus un ancrage synchrone sur les événements critiques. |
