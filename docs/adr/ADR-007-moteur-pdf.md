# ADR-007 — Moteur de rendu PDF : PDFKit par défaut, Chromium par exception

| | |
|---|---|
| Statut | **Accepté — révisé le 2026-07-22** (révision r2 : trois jeux de mentions obligatoires distincts et testés, suppression des URL signées longues) |
| Date | 2026-07-22 |
| Décideurs | Architecture Ekanbonou SA |
| Lié à | ADR-008, ADR-009, ADR-011 |

## Contexte

Le système produit dix familles de documents (attestation d'actionnaire, certificat de détention, extrait de registre, bordereau de dividende, convocation, feuille de présence, procès-verbal, récépissé de vote, rapport annuel, états statistiques). Trois d'entre elles sont générées **en masse** : jusqu'à 10 000 attestations ou bordereaux en une campagne. Une d'entre elles est générée **synchroniquement** : le récépissé de vote, remis immédiatement à l'actionnaire au moment du scrutin, donc sur le chemin critique du pic d'AG.

Contraintes additionnelles : la plupart de ces documents sont opposables, ce qui impose un **rendu déterministe** (mêmes entrées → mêmes octets, pour que le hash soit stable et vérifiable) et un **versionnement de gabarit**.

Ordres de grandeur mesurés dans l'écosystème Node :

| Moteur | Temps / document | RAM / document | 10 000 docs, 4 workers |
|---|---|---|---|
| Chromium headless (Puppeteer / Playwright) | 300-800 ms | 50-150 Mo | ~21 min |
| Bibliothèque de gabarits (PDFKit, pdf-lib) | 20-80 ms | ~10 Mo | 2-3 min |

## Décision

**PDFKit pour tous les documents standardisés. Chromium headless via Playwright, dans un conteneur dédié, uniquement pour le rapport annuel.**

### Règles de mise en œuvre

1. **Gabarits en code**, versionnés : `apps/api/src/modules/documents/templates/attestation.v1.ts`. Chaque document produit enregistre `template_version`. Un document légal n'est **jamais** régénéré avec un gabarit plus récent — régénérer une attestation de 2026 avec le gabarit de 2028 produirait une pièce différente de celle remise à l'actionnaire.
2. **Rendu déterministe** : polices embarquées à version figée (Noto Sans, licence OFL, sous-ensemble committé dans le dépôt), aucune date de génération dans le corps du document (elle vit dans les métadonnées PDF et dans le manifeste), aucun identifiant aléatoire non maîtrisé, `CreationDate` et `ModDate` forcés à une valeur dérivée du contenu métier. Test unitaire : deux rendus successifs des mêmes entrées produisent des octets identiques.
3. **Trois jeux de mentions obligatoires distincts**, et non un seul. La révision r1 présentait une liste unique — « dénomination, forme, capital social, siège, RCCM, identité du signataire, date » — appliquée uniformément à tous les documents, procès-verbal et extrait de registre compris. Cette liste est celle des mentions que doivent porter **les actes et documents émanant de la société** ; elle n'a rien à voir avec les mentions obligatoires d'un **procès-verbal d'assemblée**, ni avec celles d'une **écriture au registre des titres nominatifs**. Le document confondait trois listes et n'énonçait aucune des deux qui commandent réellement les pièces opposables du produit.

   | Composant de gabarit | Contenu | Documents concernés |
   |---|---|---|
   | `pied_de_page_societe` (**renommé** ; ex-« mentions obligatoires AUSCGIE ») | dénomination, forme, capital social, siège, RCCM, identité du signataire, date | **tous** les documents émanant de la société |
   | `mentions_pv` | date et lieu de la réunion ; nature de l'assemblée et rang de convocation ; **mode de convocation** ; **ordre du jour** ; **composition du bureau** ; **nombre d'actions participant au vote et quorum atteint** ; documents et rapports soumis ; résumé des débats ; texte de chaque résolution mise aux voix ; **résultat des votes par résolution** ; incidents techniques éventuels | procès-verbal d'assemblée |
   | `mentions_ecriture_registre` | identité et domicile de l'inscrit ; qualité (pleine propriété, usufruit, nue-propriété, indivision) ; **numéro d'ordre de l'inscription** ; nature de l'opération ; date de l'opération et **date d'effet** ; nombre de titres et **valeur nominale** ; grèvements en cours ; **identité et qualité du signataire de l'inscription** | extrait de registre, certificat de détention |

   Les trois composants sont alimentés par la base (`core.companies`, `assembly.minutes`, `registry.movements` + `core.parties`), **jamais recopiés d'un gabarit à l'autre**.

   **Test de gabarit obligatoire, un par jeu de mentions** : le rendu est parsé et **chaque mention** est recherchée nommément ; l'absence d'une seule fait échouer le test, donc la CI. Un gabarit qui compile n'est pas un gabarit conforme.

   > **HYPOTHÈSE À VALIDER** — Le contenu exact de `mentions_pv` et de `mentions_ecriture_registre`, article par article. Destinataire : conseil juridique béninois, point **A3** de l'annexe A de `01-architecture.md`. Échéance : Sprint 1, bloquant pour les modules B et D. Impact si invalidée : contenu des deux listes ci-dessus et de leurs tests, sans effet sur la structure.
4. **Génération en masse toujours asynchrone**, dans le processus worker séparé de l'API (cf. ADR-008). Handler idempotent : vérification de l'existence du fichier dans Storage avant régénération.
5. **Génération synchrone autorisée pour le seul récépissé de vote** : à 20-80 ms, elle reste dans le budget de latence même au pic. À 300-800 ms avec Chromium, elle ne le serait pas.
6. **Chromium isolé** : conteneur dédié, jamais dans le processus API ni dans le worker généraliste, limite mémoire explicite, concurrence plafonnée à 2. Utilisé uniquement pour le rapport annuel (mise en page riche, graphiques, quelques exemplaires par an).
7. **Distribution — aucune URL signée pour un document nominatif, quel qu'il soit.**

   Jamais en pièce jointe pour une campagne de masse (10 000 × 150 Ko = 1,5 Go de SMTP, délivrabilité détruite). Mais la solution de la révision r1 — « URL signée 7 à 30 jours pour les documents personnels » — était pire que le problème, et contredisait la règle R4 de `01-architecture.md` §5.1 qui fixe 300 s / 60 s pour le même mécanisme : un facteur 2 000 à 8 640 entre deux règles du même corpus, sans critère pour arbitrer, sur une attestation d'actionnaire qui relève des deux catégories citées.

   Une URL signée de 30 jours est une **capacité au porteur** : transférable, non révocable, non authentifiée, non journalisée à l'usage. Transmise par SMS et e-mail, elle est conservée chez les passerelles, dans l'historique du terminal, et réutilisable par quiconque récupère le message — ce qui vide de sa substance la revérification d'autorisation de R4 et le méta-audit d'ADR-009 §2. S'y ajoute une incohérence technique : le bucket `documents` est **chiffré côté application**, donc une URL signée servie directement par Storage ne rend que du **chiffré**.

   Règle unique, qui remplace toutes les autres :

   | Classe d'objet | Distribution | Durée |
   |---|---|---|
   | Document **nominatif** (attestation, certificat, bordereau, récépissé, extrait de registre, pièce d'identité) | **proxy NestJS en streaming, obligatoirement** : déchiffrement applicatif, revérification d'autorisation, écriture d'audit à chaque accès | sans objet |
   | Objet **non personnel** (gabarit public, statuts, ordre du jour, avis de convocation générique) | URL signée admise | **300 s maximum** |
   | Campagne de masse | **notification renvoyant vers l'espace authentifié** (deep link exigeant une session), jamais un lien porteur | sans objet |

   L'attestation d'actionnaire porte nom, numéro d'actionnaire et nombre d'actions détenues : c'est une donnée **nominative** au sens de la loi 2017-20, et la qualifier de « livrable non nominatif » était faux.
8. **Anti-injection de formule** sur les exports CSV associés : préfixer d'une apostrophe toute valeur commençant par `=`, `+`, `-` ou `@`.

## Conséquences

**Positives**
- Campagne de 10 000 documents en 2-3 minutes au lieu de 21 : la génération cesse d'être un événement d'exploitation.
- Empreinte mémoire d'un ordre de grandeur inférieure : le worker tient sur un conteneur modeste, et un batch ne peut pas saturer la boucle d'événements qui sert le chemin de vote.
- Déterminisme obtenu naturellement : PDFKit ne dépend ni d'un moteur de rendu HTML, ni d'une version de navigateur, ni d'un chargement de police système. Chromium, lui, produit des octets différents d'une version majeure à l'autre — ce qui invaliderait des hashes de documents scellés.
- Aucune surface d'exécution HTML/JS dans le pipeline documentaire principal : pas de SSRF par `<img src>`, pas d'exécution de script dans un gabarit.

**Négatives assumées**
- Écrire un gabarit PDFKit est **plus long** qu'écrire du HTML/CSS : positionnement impératif, pas de flexbox, tableaux à construire à la main. Mitigation : une couche de primitives partagées (`table()`, `header()`, `signatureBlock()`, `qr()`) écrite une fois en Sprint 1.
- Les designers ne peuvent pas itérer sur le gabarit sans développeur. Assumé : ces documents sont des actes juridiques normalisés, pas des supports marketing.
- Deux moteurs à maintenir. Limité : Chromium ne sert qu'au rapport annuel, et son absence dégrade sans bloquer.
- Support typographique : pas de rendu bidirectionnel ni de fontes complexes. Sans objet en français.

## Alternatives écartées

| Alternative | Motif du rejet |
|---|---|
| **Chromium headless partout** | 10× plus lent, 10× plus gourmand en RAM, non déterministe entre versions de navigateur (invaliderait les hashes de documents scellés), et disqualifiant pour le récépissé de vote synchrone au pic d'AG. |
| **LaTeX / Typst** | Rendu de très haute qualité et déterministe, mais impose une chaîne d'outils native dans l'image Docker, un langage supplémentaire dans l'équipe, et un couplage fort à une distribution TeX. Disproportionné. |
| **Service SaaS de génération PDF** | Envoie des données nominatives d'actionnaires à un tiers : nouveau responsable de traitement, nouvelle formalité APDP, nouvelle surface d'exfiltration. Rédhibitoire. |
| **`pdf-lib` seul** | Excellent pour manipuler des PDF existants et remplir des formulaires, moins ergonomique pour composer une mise en page depuis zéro. Retenu comme dépendance secondaire pour la fusion de documents et l'apposition de signatures. |
| **Génération côté client** | Aucune maîtrise du déterminisme ni du scellement ; le hash devrait être recalculé côté serveur de toute façon. Fuite du gabarit et des règles de composition. |
| **URL signée de 7 à 30 jours pour les documents personnels** (révision r1) | Capacité au porteur, non révocable, non journalisée à l'usage, conservée chez les passerelles SMS et e-mail. Contredit R4. Et le bucket étant chiffré côté application, elle ne rendrait que du chiffré. |
| **Liste unique de « mentions obligatoires AUSCGIE »** (révision r1) | Confond les mentions des actes émanant de la société avec celles du PV d'assemblée et celles de l'inscription au registre. Les deux listes qui commandent réellement les pièces opposables n'étaient énoncées nulle part. |
