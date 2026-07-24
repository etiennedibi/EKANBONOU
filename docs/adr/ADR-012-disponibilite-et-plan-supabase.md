# ADR-012 — Engagement de disponibilité et plan Supabase

| | |
|---|---|
| Statut | Accepté — **action requise avant signature du contrat client** — **révisé le 2026-07-22** (révision r2 : disponibilité composée recalculée, assiette d'engagement corrigée, durée de jeton alignée, exclusions de sauvegarde) |
| Date | 2026-07-22 |
| Décideurs | Architecture Ekanbonou SA + Direction |
| Lié à | ADR-002, ADR-005, ADR-008, ADR-010, ADR-011 |

## Contexte

L'exigence 9 du cahier des charges fixe une **disponibilité de 99,9 %**, soit 43 min 12 s d'indisponibilité par mois calendaire.

Faits vérifiés côté fournisseur :

- **Aucun SLA de disponibilité n'existe sur Supabase Pro (25 $) ni Team (599 $).** L'engagement 99,9 % assorti d'avoirs est réservé **exclusivement** aux clients Enterprise.
- **La haute disponibilité multi-AZ avec bascule automatique est également réservée à l'Enterprise.** Sur Pro/Team, le projet tourne sur une **instance Postgres unique, dans une seule zone de disponibilité, sans bascule**.
- Toute maintenance Supabase, tout redimensionnement de compute et toute montée de version mineure impliquent un **redémarrage**. Les fenêtres de maintenance configurables sont un privilège Enterprise. Ces événements seuls peuvent consommer 10 à 20 min/mois — la moitié du budget de 43 minutes — et ils ne sont pas maîtrisables.
- Une restauration depuis sauvegarde rend le projet **totalement inaccessible** pendant une durée proportionnelle à la taille de la base : plusieurs dizaines de minutes à quelques heures.

Calcul de disponibilité composée en série, avec des hypothèses favorables pour chaque composant :

```
base                       0,999
Auth / GoTrue              0,999
pooler Supavisor           0,9995
hébergeur API              0,999
CDN / DNS                  0,9999
qualité des déploiements   0,999
---------------------------------------------------------------
produit                  = 0,99541  →  99,54 %
indisponibilité          = (1 − 0,99541) × 43 800 min  ≈  201 min/mois
                           (43 800 min = 30,42 j × 24 h × 60, mois moyen)
```

> **Correction du chiffre publié en r1.** La révision r1 annonçait « 0,9963 → 99,63 %, soit ≈ 160 minutes ». Ce résultat correspond au produit de **cinq** facteurs, pas des six listés : il **sous-estimait de plus de 40 minutes par mois** le chiffre invoqué pour refuser l'engagement à 99,9 %. Un argumentaire destiné à convaincre la direction de ne pas signer 99,9 % ne peut pas reposer sur une arithmétique fausse : il serait démonté en réunion et l'engagement serait signé. Le chiffre correct — 99,54 %, ≈ 201 min/mois — **renforce** la conclusion.

**S'engager à 99,9 % sur un plan Pro ou Team, c'est promettre au client davantage que ce que le fournisseur d'infrastructure garantit, sans aucun recours en cas d'incident.** C'est un risque juridique et financier direct.

## Décision

### 1. Ne pas contractualiser 99,9 % mensuel. Renégocier sur cinq axes.

| Axe | Engagement proposé |
|---|---|
| **Taux** | **99,5 % mesuré sur les heures ouvrées 6 h - 22 h, fuseau `Africa/Porto-Novo`**, soit **au plus 2 h 26 min d'indisponibilité par mois à l'intérieur de cette fenêtre** (0,5 % × 16 h × 30,42 j ≈ 486,7 h → 2,43 h). **Aucun engagement de taux hors fenêtre.** Objectif interne : 99,7 %. L'écart est la marge. |
| **Exclusions** | Maintenance planifiée annoncée à 72 h ; incidents imputables au fournisseur d'infrastructure, documentés et communiqués. |
| **Périmètre** | Défini sur le **chemin critique seul** : authentification, consultation de position, vote. Exclut explicitement batchs, génération PDF, exports, tableaux de bord analytiques. |
| **RTO / RPO** | **RTO ≤ 4 h** pour la base, **≤ 24 h** pour l'ensemble du SI ; **RPO ≤ 5 min** (le WAL est archivé toutes les 2 minutes). Mesurable, vérifiable trimestriellement, et bien plus signifiant qu'un pourcentage. |
| **Fenêtre d'AG** | **99,9 % garanti sur la seule fenêtre d'assemblée générale**, adossé à un pré-scaling, un gel des déploiements de 72 h et une astreinte nommée. Promettre 99,9 % sur 4 heures (14 s de budget) est un problème d'ingénierie tenable ; sur un mois entier, non. |

> **La conversion « en équivalent 24/7 » de la révision r1 est supprimée.** Elle annonçait « ~3 h 39 min/mois », c'est-à-dire 0,5 % des **730 heures** d'un mois calendaire complet, alors que le périmètre d'engagement est restreint aux **~487 heures ouvrées**. Elle mélangeait l'assiette d'engagement et l'assiette de conversion, et **surestimait de plus de 50 %** le budget d'indisponibilité annoncé au client, dans un document destiné à fonder une clause contractuelle. Les deux chiffres à publier sans ambiguïté sont : **2 h 26 à l'intérieur de la fenêtre 6 h - 22 h**, et **aucun plafond hors fenêtre**. Toute conversion 24/7 est **non contractuelle** et ne figure pas au contrat.

### 2. Dimensionnement retenu

| Poste | Choix | Coût mensuel |
|---|---|---|
| Plan | Supabase Pro | 25 $ |
| Compute | Large — 8 Go RAM, 2 vCPU dédiés, 160 connexions directes / 800 pooler | 110 $ |
| PITR | 7 jours (**non optionnel** : seul moyen de revenir en arrière après une corruption logique) | 100 $ |
| Disque, egress | gp3 8 Go inclus + marge | ~10 $ |
| **Total** | | **≈ 245 $/mois** |

**Ce chiffrage est exhaustif : il n'existe aucun composant de persistance hors de ce tableau.** En particulier **aucun Redis** — le throttler applicatif est adossé à Postgres (ADR-005 §4). Tout composant qui n'apparaît ni ici, ni dans la vue conteneurs C4 (`01-architecture.md` §3), ni dans la liste des SPOF (§3), ni dans le calcul de disponibilité composée, **n'existe pas** : il n'est ni déployé, ni budgété, ni surveillé.

**Plafond Realtime.** Le dimensionnement du suivi de quorum (`01-architecture.md` §3.2, ADR-011 §11) doit être justifié par le plafond du plan **Pro effectivement souscrit ici**, et non par celui du plan Team. La comparaison doit en outre être exprimée **en débit** : « 10 000 messages » est un volume, « msg/s » est un débit, et l'un ne se compare à l'autre qu'en précisant la fenêtre de diffusion. La conclusion (Realtime réservé aux ~20 comptes du bureau, quorum servi par endpoint caché CDN) reste valable et devient plus défavorable encore sur Pro que sur Team.

Le jeu de données (~2,5 Go à 5 M de mouvements) tient intégralement en RAM sur un compute Large : ratio de hit cache attendu > 99 %.

**Pré-scaling d'AG** : passage temporaire en 2XL (410 $/mois ≈ 0,56 $/h) 48 h avant l'assemblée. Surcoût d'une journée d'AG : ~13 $. **Le redimensionnement impose un redémarrage : il se fait plusieurs jours avant, jamais pendant.**

Passage à **Team (599 $)** justifié uniquement par la rétention de logs à 28 jours, le SSO et le SLA de support — pas par la disponibilité, qui reste identique.

### 3. SPOF documentés

1. **Primaire Postgres mono-AZ sans bascule** — SPOF dominant, non mitigeable hors Enterprise.
2. **Pooler Supavisor** — périmètre régional au SLA : un incident régional coupe même si la base est saine.
3. **Auth/GoTrue** — si Auth tombe, personne ne se connecte, même base saine. Mitigation : **jeton d'accès à 3 600 s** et refresh tokens longs, pour que les sessions déjà ouvertes survivent à une panne courte. C'est l'argument technique qui justifie de faire connecter les actionnaires **avant** l'ouverture du scrutin.

   **La valeur fait foi dans ADR-005 §5, pas ici.** `JWT expiry` est un paramètre **global au projet Supabase** : il ne peut pas valoir 900 s et 3 600 s simultanément, et la révision r1 posait les deux valeurs dans deux ADR acceptés, sans règle de préséance. Choisir 3 600 s pour la disponibilité a un coût : la fenêtre pendant laquelle un jeton volé reste utilisable. Ce coût est **compensé indépendamment de la durée du jeton**, par le claim `session_version` et `authz.revoked_sessions` consommés par `app.uid()` (ADR-005 §5) — la révocation devient effective à la requête suivante, y compris sur le chemin PostgREST direct. Le durcissement des profils privilégiés (inactivité 15 min, time-box 8 h) est un contrôle applicatif contre `authz.sessions`, pas un réglage de GoTrue.
4. **Storage** — non couvert par le PITR (angle mort classique) : synchronisation indépendante vers le coffre WORM.
5. **Hébergeur NestJS mono-région** — son SLA se **multiplie** au nôtre.
6. **DNS et PSP.**
7. **Notre propre CI/CD** — une migration fautive est statistiquement la première cause d'indisponibilité d'un petit système (cf. ADR-010, `lock_timeout`).

### 4. Mitigations retenues

- **Mode dégradé lecture seule** : drapeau lu par `app.is_maintenance_mode()`, vérifié par un guard NestJS global et par toutes les fonctions `SECURITY DEFINER`. Écritures en `503` + `Retry-After`. Pour un registre, la disponibilité en lecture porte l'essentiel de la valeur : une panne totale devient une panne partielle.
- **Réplica de lecture** activé uniquement pendant les fenêtres à risque (AG, clôture d'exercice) pour servir la consultation si la primaire est injoignable. **Attention : les réplicas ne sont pas couverts par le plafond de dépense — un réplica oublié coûte 110 $/mois en silence.** Réplication asynchrone : **strictement interdit sur le chemin de vote** (un actionnaire doit revoir son propre vote immédiatement).
- **Sauvegardes indépendantes** : `pg_dump --format=custom` quotidien depuis un runner isolé, chiffré (`age` ou GPG vers la clé publique du RSSI), déposé chez un **autre fournisseur** en S3 Object Lock mode Compliance. Rétention 35 quotidiennes / 12 mensuelles / 10 annuelles. Synchronisation séparée de Storage. Les clés de chiffrement ne résident jamais chez le fournisseur des données chiffrées.

  **Interaction avec le secret du vote — liste d'exclusion normative.** Object Lock **mode Compliance** signifie qu'aucun acteur, **pas même le compte racine**, ne peut purger un objet avant l'échéance de rétention. Combiné au PITR de 7 jours, cela rend **illusoire** toute stratégie de sécurité fondée sur la « destruction » d'une donnée en base : une correspondance jeton ↔ votant traversant une fenêtre de sauvegarde survivrait **dix ans** à l'assemblée qu'elle est censée protéger. C'est le motif pour lequel ADR-011 §6 exige une construction où cette correspondance **n'est jamais persistée**, et interdit le mode secret tant qu'elle n'est pas livrée.

  | Objet | Traitement |
  |---|---|
  | Toute table portant une correspondance jeton ↔ votant | **n'existe pas** ; si elle apparaissait, la CI échoue |
  | Clés de session, DEK déchiffrées, secrets en cache | jamais persistés, donc hors périmètre de sauvegarde |
  | File de bulletins hors ligne (côté client) | hors périmètre serveur |

  Le script de sauvegarde porte une **liste d'exclusion explicite** (`--exclude-table`), et un **contrôle CI** vérifie que toute table nouvellement créée est soit couverte par la sauvegarde, soit inscrite à la liste d'exclusion avec sa justification écrite. Une table sensible ajoutée sans décision est un défaut de pipeline, pas un oubli d'exploitation.
- **Test de restauration trimestriel chronométré** dans un projet vierge : restauration base + Storage, vérification de la chaîne d'audit (`audit.verify_chain`) et de celle du registre (`registry.verify_hash_chain`), contrôles métier (`registry.assert_registry_invariant()` — actions en circulation = somme des positions non techniques, et actions émises × nominal = capital social, cf. ADR-004 « Invariants de base » —, `Σ dividendes versés = montant déclaré`), anonymisation immédiate de l'environnement de test. Rapport signé au coffre. **Un backup non testé est réputé inexistant.**
- **Page de statut hébergée ailleurs** (autre fournisseur **et** autre domaine), alimentée par des sondes synthétiques.
- **Discipline de déploiement** : expand/contract, aucun DDL en heures ouvrées, `lock_timeout` systématique, gel de 72 h autour de chaque AG.

### 5. Si le client exige contractuellement 99,9 %

Alors **Supabase Enterprise devient obligatoire** (SLA, HA multi-AZ, fenêtres de maintenance configurables), avec réplica de lecture et API multi-région, et l'engagement client doit rester à 99,5 % — l'écart avec l'objectif interne de 99,9 % constituant la marge. Ce chiffrage doit être demandé à Supabase **avant signature**.

## Conséquences

**Positives**
- Le risque contractuel est identifié et arbitré avant signature, plutôt que découvert lors du premier incident.
- Un engagement RTO/RPO est vérifiable trimestriellement par un exercice réel : il crée une discipline, contrairement à un pourcentage que personne ne mesure.
- Le mode lecture seule et les sauvegardes indépendantes réduisent le risque le plus grave (perte du registre) indépendamment du fournisseur.
- Concentrer la garantie forte sur la fenêtre d'AG aligne l'effort d'ingénierie sur le moment où l'indisponibilité coûte réellement.

**Négatives assumées**
- Conversation commerciale difficile : le client a écrit 99,9 % dans son cahier des charges. À porter avec les chiffres, pas avec des réserves.
- Coût d'infrastructure supérieur au minimum viable (245 $ contre ~35 $ en Pro/Micro), essentiellement porté par le PITR et le compute. Non négociable sur un registre légal.
- Le mode lecture seule impose de qualifier chaque endpoint en lecture ou écriture, et de tester la bascule.
- Les sauvegardes chez un tiers ajoutent un fournisseur, un budget et une procédure de gestion de clés.

## Alternatives écartées

| Alternative | Motif du rejet |
|---|---|
| **Signer 99,9 % sur Pro/Team et espérer** | Défaut contractuel probable, sans recours ni avoir auprès du fournisseur. Inacceptable. |
| **Supabase Enterprise dès le Sprint 1** | Coût sans commune mesure avec la phase de lancement. À rouvrir si le client exige contractuellement 99,9 %. |
| **Auto-hébergement Supabase sur VPS** | Transfère 100 % de la responsabilité de disponibilité, de sauvegarde et de sécurité à une équipe de deux personnes. La disponibilité **baisserait**, et le coût opérationnel exploserait. |
| **Postgres managé « pur » (RDS, Cloud SQL) + Auth et Storage maison** | Supprime la dépendance Supabase mais impose de réécrire GoTrue et Storage. Contraire aux décisions actées et bien plus risqué. |
| **Multi-région active/active** | Complexité de cohérence disproportionnée pour 10 000 actionnaires sur un seul pays. |
