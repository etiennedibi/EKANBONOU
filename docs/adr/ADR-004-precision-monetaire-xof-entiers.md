# ADR-004 — Précision monétaire : entiers XOF, jamais de flottant

| | |
|---|---|
| Statut | **Accepté — révisé le 2026-07-22, r3 le 2026-07-24** (r2 : affectation du résultat et bénéfice distribuable, invariants du registre reformulés, contrôle du résidu en égalité stricte, barème de retenue aligné sur le schéma livré — r3 : prélèvement sur réserves disponibles et acomptes modélisés, visas 143/144 séparés, arrondi du mode `DPA` tranché) |
| Date | 2026-07-22 |
| Décideurs | Architecture Ekanbonou SA |
| Lié à | ADR-003, ADR-009 |

## Contexte

Le franc CFA UEMOA est référencé ISO 4217 sous le code **XOF avec un exposant 0** : il n'a pas de subdivision, la plus petite unité est le franc. Le cahier des charges impose le calcul automatique des dividendes, l'édition des bordereaux et l'export comptable — trois artefacts où un écart d'un franc entre la somme des lignes et le total déclaré est un défaut de rapprochement comptable, pas une approximation acceptable.

Deux pièges spécifiques :

1. Le `number` JavaScript est un flottant IEEE 754 double précision. `0.1 + 0.2 !== 0.3` : **toute** arithmétique décimale y est approchée, quelle que soit la grandeur des opérandes. C'est là le problème réel, et il se manifeste dès le premier `montant × taux`.

   **Ce n'est pas un problème de dépassement de `Number.MAX_SAFE_INTEGER`.** Ce seuil vaut ≈ 9,007 × 10¹⁵, alors que le capital social visé se compte en 10⁸ à 10¹⁰ FCFA — six ordres de grandeur en dessous. Sur 10 000 actionnaires et quelques milliards de FCFA par exercice, **aucun agrégat pluriannuel réaliste n'approche cette zone**, et prétendre le contraire fait tomber l'argument en revue. Les raisons valables de la sérialisation en chaîne décimale sont ailleurs, et elles suffisent : (a) `JSON.parse` reconstruit un `number` et **perd silencieusement** toute précision au-delà de 2⁵³, sans erreur ni avertissement, ce qui interdit de faire dépendre la correction d'une hypothèse de volumétrie ; (b) `JSON.stringify` **ne sérialise pas** nativement un `bigint` — il lève `TypeError` ; (c) la cohérence de type de bout en bout (base `bigint` → domaine `XofAmount` → API `string` → affichage `Intl`) supprime tout point de conversion implicite, donc tout endroit où un `number` pourrait s'introduire.
2. Le corpus de référence du développeur utilise `numeric(15,2)` suffixé `_xof`. Ces deux décimales n'ont **aucun sens** en XOF : elles invitent à produire des montants non représentables et masquent les erreurs d'arrondi au lieu de les faire échouer.

## Décision

**Aucune valeur monétaire n'est jamais représentée par un flottant, à aucun étage.**

| Étage | Représentation | Exemple |
|---|---|---|
| Postgres | `bigint`, colonnes suffixées `_xof` | `montant_brut_xof bigint not null` |
| Domaine TypeScript | `bigint` natif encapsulé dans un type nominal `XofAmount` (branded type) | `type XofAmount = bigint & { readonly __brand: 'XOF' }` |
| JSON API | **chaîne décimale**, jamais un nombre (cf. Contexte, point 1 : `JSON.parse` perd la précision sans erreur, `JSON.stringify` ne sérialise pas `bigint`) | `"grossAmountXof": "1250000"` |
| Affichage | `Intl.NumberFormat('fr-BJ', { style:'currency', currency:'XOF', maximumFractionDigits:0 })` | `1 250 000 F CFA` |
| Export comptable / CSV | entier brut, sans séparateur ni décimale | `1250000` |

Le type nominal `XofAmount` fait échouer la compilation sur `montant + 1` ou sur le passage d'un `number` là où un montant est attendu. Les seules opérations autorisées sont exposées par `packages/domain/src/money/` : `add`, `sub`, `mulByRatio`, `allocate`, `compare`, `format`, `parse`.

### Les taux ne sont pas des montants

Un dividende par action, un taux de retenue à la source, un pourcentage de détention sont des **ratios** : `numeric` en base, chaîne décimale en API. La conversion ratio → montant est le seul point où un arrondi intervient, et il est centralisé dans `mulByRatio`.

### Affectation du résultat — le montant à répartir n'est pas une donnée d'entrée

C'est le défaut structurel de la révision r1 : le moteur partait d'un `total_declare` posé en entrée et ne contrôlait que `Σ lignes = total`. Rien n'empêchait d'approuver une distribution **supérieure au bénéfice distribuable**, ce qui constitue une distribution de **dividendes fictifs** (art. 144 AUSCGIE), pénalement sanctionnée (art. 889) et engageant la responsabilité des dirigeants.

Un sous-module dédié, `packages/domain/dividends/allocation/`, adossé à la table `dividend.profit_allocations`, calcule la cascade **avant** toute répartition :

```
bénéfice distribuable = résultat de l'exercice                        (art. 144)
                      − pertes antérieures
                      + report à nouveau bénéficiaire
                      − dotation à la réserve légale                  (art. 546 2°)
                      − dotations aux réserves statutaires
                      − acomptes sur dividende déjà régulièrement versés
                        au titre du même exercice (`interim_dividends_paid_xof`)

somme distribuable    = bénéfice distribuable
                      + prélèvement sur réserves DISPONIBLES          (`reserves_drawn_xof`)
```

> **Visas — deux articles, deux objets, corrigés en r3.** La **définition du bénéfice distribuable** et l'interdiction de distribuer au-delà relèvent de l'**art. 144** (dividende fictif), et c'est le visa employé partout ailleurs dans ce corpus. L'**art. 143** ne porte que le **plafond des capitaux propres** (invariant n°3 ci-dessous). La révision r2 visait 143 dans la cascade et 144 dans le paragraphe précédent : **deux visas pour la même notion dans le même document**. Le rattachement retenu est repris à l'identique en `01-architecture.md` §10.3.

**Prélèvement sur réserves disponibles — une distribution licite que r2 rendait techniquement impossible.** L'assemblée peut décider la distribution de sommes prélevées sur les **réserves dont elle a la disposition** ; la décision doit alors **indiquer expressément les postes de réserves** sur lesquels le prélèvement est opéré. La cascade r2 ne comportait aucune entrée correspondante et l'invariant n°2 était borné au seul bénéfice de l'exercice : le secrétariat ne pouvait pas exécuter une résolution d'AGO parfaitement licite, ou devait la faire passer en la déclarant comme bénéfice de l'exercice — c'est-à-dire **fabriquer précisément le dividende fictif** que l'invariant prétendait empêcher.

Colonnes ajoutées à `dividend.profit_allocations` :

```sql
reserves_drawn_xof        bigint  not null default 0 check (reserves_drawn_xof >= 0),
reserves_drawn_items      jsonb   not null default '[]'::jsonb,   -- [{reserve_code, label, amount_xof}]
interim_dividends_paid_xof bigint not null default 0 check (interim_dividends_paid_xof >= 0),

constraint allocations_reserves_named
  check (reserves_drawn_xof = 0 or jsonb_array_length(reserves_drawn_items) > 0),
constraint allocations_reserves_sum
  check (reserves_drawn_xof = (
    select coalesce(sum((i->>'amount_xof')::bigint), 0)
    from jsonb_array_elements(reserves_drawn_items) i))
```

Les **réserves non distribuables** — réserve légale, réserve de réévaluation, réserves statutaires déclarées indisponibles — sont **exclues par construction** : `ref.reserve_accounts.is_distributable` porte la qualification, et `dividend.check_profit_allocation()` refuse tout `reserve_code` non distribuable avec `RESERVE_NON_DISTRIBUABLE`. Un prélèvement sur réserves non nommé est refusé avec `RESERVES_PRELEVEES_NON_DESIGNEES`.

**Dotation à la réserve légale (art. 546 2°)** : au moins **un dixième du bénéfice diminué des pertes antérieures** — jamais du résultat brut, une dotation calculée sur le résultat brut vicie la délibération. Le prélèvement **cesse** lorsque la réserve atteint **un cinquième du capital social**.

```
base      = max(résultat de l'exercice − pertes antérieures, 0)
requise   = min( ceil(base / 10), max(capital / 5 − réserve légale antérieure, 0) )
```

**Trois invariants bloquants**, portés par la fonction `dividend.check_profit_allocation()` (trigger `BEFORE INSERT OR UPDATE`) et donc **au même niveau d'exigence que `Σ lignes = total`** — l'approbation est refusée, pas signalée :

1. `legal_reserve_charge_xof >= requise` — sinon `RESERVE_LEGALE_INSUFFISANTE`.
2. `distribution.total_gross_xof <= profit_allocation.distributable_profit_xof + profit_allocation.reserves_drawn_xof` — sinon `DIVIDENDE_FICTIF`, refus dur de l'approbation. Le terme `reserves_drawn_xof` ne peut porter que des **réserves disponibles nommément désignées** (contraintes ci-dessus) : l'invariant n'est donc jamais un laissez-passer, il déplace l'exigence de preuve du montant vers l'origine des sommes.
3. Capitaux propres après distribution ≥ capital social + réserves non distribuables (**art. 143**) — sinon `DISTRIBUTION_INTERDITE_CAPITAUX_PROPRES`. **Inchangé** : c'est ce troisième invariant, et lui seul, qui borne réellement un prélèvement sur réserves.

**Tests obligatoires de la cascade** (`packages/domain/dividends/allocation/allocation.test.ts` + pgTAP sur `dividend.check_profit_allocation()`) :

| Cas | Attendu |
|---|---|
| `total_gross_xof` > bénéfice distribuable, `reserves_drawn_xof = 0` | refus `DIVIDENDE_FICTIF` |
| Distribution partiellement prélevée sur **réserves disponibles nommées** (`reserves_drawn_items` renseigné, réserves distribuables) | **acceptée** |
| Prélèvement sur la **réserve légale** (ou réserve de réévaluation, ou réserve statutaire indisponible) | refus `RESERVE_NON_DISTRIBUABLE` |
| `reserves_drawn_xof > 0` sans `reserves_drawn_items` | refus `RESERVES_PRELEVEES_NON_DESIGNEES` |
| Prélèvement licite mais capitaux propres résultants < capital + réserves non distribuables | refus `DISTRIBUTION_INTERDITE_CAPITAUX_PROPRES` |
| Acompte déjà versé non déduit de la cascade | refus `ACOMPTE_NON_IMPUTE` |

**Délai de mise en paiement (art. 146)** : `dividend.check_payment_deadline()` refuse `payment_date > date_de_clôture_de_l_exercice + 9 mois`, **sauf prorogation judiciaire** explicitement enregistrée (référence de la décision, juridiction, date). La réservation de la prorogation est une colonne, pas un commentaire : sans elle, la contrainte serait contournée par la première société ayant obtenu un délai.

**Reproductibilité du contrôle du commissaire aux comptes.** Les **douze** agrégats ayant servi au calcul sont **conservés en base**, jamais recalculés : `net_result_xof`, `prior_losses_xof`, `retained_earnings_before_xof`, `legal_reserve_before_xof`, `legal_reserve_charge_xof`, `statutory_reserves_xof`, `interim_dividends_paid_xof`, `distributable_profit_xof`, `reserves_drawn_xof`, `reserves_drawn_items`, `share_capital_xof`, `non_distributable_reserves_xof`. `dividend.distributions.computation_hash` scelle l'ensemble des paramètres de calcul (positions retenues, règles, dates), ce qui rend le recalcul vérifiable dix ans plus tard au franc près.

### Algorithme de répartition avec résidu (`allocate`)

Deux modes, portés par `dividend.distributions.mode` :

- **`DPA`** — dividende **par action** fixé par l'AG (pratique OHADA dominante). Le reliquat éventuel entre l'enveloppe votée et la somme distribuée est porté en report à nouveau (`remainder_to_retained_xof`).
- **`ENVELOPE`** — enveloppe globale répartie au prorata.

> **Correction r3 — « exact par construction » était faux dès que le DPA n'est pas un entier de francs.** La révision r2 déclarait le mode `DPA` sans résidu au motif que `montant_i = nb_actions_i × dpa`. Cette égalité n'est exacte que si `dpa` est un **entier de francs** ; or le « dividende par action » est classé plus haut parmi les **ratios** (`numeric`), et l'exemple donné juste en dessous — 100 000 000 F sur 3 500 000 actions, soit 28,571… F/action — est précisément un DPA fractionnaire. Le seul mode déclaré sans risque d'arrondi était donc celui où l'arrondi n'était **spécifié nulle part** : ni règle d'arrondi, ni ligne de résidu, ni invariant `Σ lignes = enveloppe`.

**Règle tranchée, portée en base :**

```sql
alter table dividend.distributions
  add column if not exists dpa_xof bigint
    check (dpa_xof is null or dpa_xof >= 0);   -- ENTIER de francs, jamais un numeric

alter table dividend.distributions
  add constraint distributions_mode_inputs check (
    (mode = 'DPA'      and dpa_xof is not null and envelope_xof is null)
 or (mode = 'ENVELOPE' and envelope_xof is not null and dpa_xof is null));
```

1. **Un DPA voté est un entier de francs.** `dividend.distributions.dpa_xof` est un `bigint`, jamais un `numeric` : `montant_i = nb_actions_i × dpa_xof` est alors exact, et le mode `DPA` n'a effectivement aucun résidu par bénéficiaire.
2. **Une résolution fixant un montant global, ou un dividende par action non entier, relève obligatoirement du mode `ENVELOPE`.** La fonction `dividend.compute_distribution()` refuse un `dpa` fractionnaire avec `DPA_NON_ENTIER` et indique le mode à retenir. C'est un refus de saisie, pas une conversion implicite : convertir silencieusement reviendrait à arrondir la décision de l'assemblée.
3. Dans les deux modes, le contrôle final en **égalité stricte** du point 4 ci-dessous s'applique : `Σ montant_brut_i = enveloppe votée − remainder_to_retained_xof`.

`ENVELOPE` reste le seul mode où un **résidu d'arrondi par bénéficiaire** existe, et il porte l'algorithme ci-dessous.

Un dividende de 100 000 000 FCFA sur 3 500 000 actions donne 28,571… FCFA par action : arrondir par actionnaire fait diverger la somme. Algorithme imposé, déterministe :

1. `montant_i = floor(nb_actions_i × taux)` en arithmétique exacte (numérateur/dénominateur en `bigint`, aucune division flottante intermédiaire).
2. `residu = enveloppe − Σ montant_i`.
3. Attribution du résidu par la **méthode du plus fort reste**, ordre déterministe : reste décroissant, puis identifiant de bénéficiaire croissant. Le déterminisme est obligatoire — un contrôle qui rejoue le calcul doit retrouver la même ligne au même franc.
4. Contrôle final **dans la même transaction**, en **égalité stricte** : `Σ montant_i = enveloppe`, sinon `ROLLBACK` avec le code `DIVIDENDE_RESIDU_INCOHERENT`. **Aucune tolérance « à l'unité près ».** Après l'attribution du résidu au point 3, l'égalité est exacte **par construction** ; admettre un écart d'un franc revient à laisser passer précisément l'erreur que cet ADR existe pour rendre impossible, et à produire un bordereau qui ne se rapproche pas.

La **retenue à la source** est calculée **par ligne**, selon le profil fiscal du bénéficiaire, stockée dans sa propre colonne `withholding_xof`, et **jamais recalculée à l'affichage** — un taux qui change en 2028 ne doit pas modifier un bordereau de 2026.

Le barème vit dans `ref.withholding_rates`, **versionné dans le temps** par un `daterange` avec contrainte d'exclusion (aucun recouvrement de périodes), et rattaché au bénéficiaire par `core.tax_profiles.withholding_rate_id`. Les taux sont exprimés en **fraction de 1** sur `numeric(6,4)` (`0.1500`), jamais en pourcentage entier. Le schéma livré modélise **trois** taux : 7 % (sociétés cotées sur une place UEMOA), 10 % (régimes conventionnels / joint-venture), 15 % (droit commun).

> **HYPOTHÈSE À VALIDER** — Dénomination et barème de la retenue à la source sur revenus de capitaux mobiliers au Bénin : l'architecture parlait d'« IRVM » à deux taux (10 % / 15 %), le schéma livré retient « **IRCM** » à trois taux (7 / 10 / 15 %). La dénomination et les trois taux doivent être tranchés par le conseil fiscal. Destinataire : conseil fiscal béninois, point **A4** de l'annexe A de `01-architecture.md`. Échéance : avant le premier calcul de dividende. Impact si invalidée : contenu de `ref.withholding_rates` (données de référence, versionnées par date d'effet), aucun changement de modèle.

### Invariants de base

- `CHECK (montant_xof >= 0)` partout où le signe est déterminé par le contexte.
- Contrainte différée en fin de transaction : `Σ dividend.dividend_lines.gross_amount_xof = dividend.distributions.total_gross_xof`, en **égalité stricte**.
- `dividend.distributions.total_gross_xof <= dividend.profit_allocations.distributable_profit_xof + dividend.profit_allocations.reserves_drawn_xof`, refus dur à l'approbation (cf. invariant n°2 ci-dessus).
- **Invariants du registre** — la formulation r1 `Σ position.quantite = societe.capital_actions` était fausse dans les deux hypothèses possibles (nulle si le compte technique d'émission est inclus dans les positions, ignorant l'auto-détention et les titres annulés s'il en est exclu) et confondait un **comptage** avec un **montant** sous un même nom. Elle est remplacée par deux invariants distincts, définis en ADR-003 §7 :

  1. `Σ quantités des comptes HOLDING, TREASURY, ESCROW, TRANSIT` = **nombre d'actions en circulation** = actions émises − actions annulées. Les comptes techniques `ISSUANCE` et `CANCELLATION` sont hors de cette somme, et l'auto-détention y est **incluse** (elle existe, même privée de droit de vote).
  2. `nombre d'actions émises × valeur nominale` = `core.companies.share_capital_xof`.

  Vérifiés par `registry.assert_registry_invariant()` : en fin de transaction d'écriture (`CONSTRAINT TRIGGER ... DEFERRABLE INITIALLY DEFERRED`, détection **avant** le commit et non le lendemain), par la réconciliation nocturne, après chaque migration de production (ADR-010 §9) et au test de restauration trimestriel (ADR-012 §4).

## Conséquences

**Positives**
- L'erreur d'arrondi est structurellement impossible : elle n'a nulle part où se loger.
- La reproductibilité d'un calcul de dividende est garantie, y compris trois ans après, ce qui est l'attendu d'un contrôle de commissaire aux comptes.
- Le typage nominal transforme une classe entière de bugs financiers en erreurs de compilation.
- La sérialisation en chaîne élimine la perte silencieuse de précision au passage JSON, indépendamment de toute hypothèse de volumétrie.
- La distribution de dividendes fictifs devient techniquement impossible : le plafond des sommes distribuables est un refus d'approbation en base, pas une consigne — **sans interdire pour autant les distributions licites sur réserves disponibles**, qu'un plafond borné au seul bénéfice de l'exercice aurait rejetées.
- Le dépassement du délai légal de mise en paiement est détecté à la saisie, pas au contrôle.

**Négatives assumées**
- Ergonomie de `bigint` en TypeScript : pas de littéraux mixtes, `JSON.stringify` ne le sérialise pas nativement. Mitigation : un `replacer` global dans l'intercepteur d'enveloppe et des helpers dans `packages/domain`.
- Le front doit parser des chaînes avant tout calcul d'affichage. Mitigation : le front ne calcule **jamais** de montant ; il affiche des montants calculés par le serveur. Cette contrainte est un bénéfice déguisé.
- Divergence avec la convention `numeric(15,2)` du corpus de référence. Assumée et documentée : le suffixe `_xof` est conservé, le type change.
- Un futur multi-devise (EUR à 2 décimales) exigerait d'ajouter une colonne `devise` et un exposant par devise. Prévu dans le nommage, non implémenté.

## Alternatives écartées

| Alternative | Motif du rejet |
|---|---|
| **`numeric(15,2)`** (convention du corpus de référence) | Deux décimales sans signification en XOF ; invite à produire des montants non représentables ; masque les erreurs d'arrondi au lieu de les faire échouer. |
| **`numeric(20,0)`** | Correct sémantiquement, mais `numeric` est plus lent, plus volumineux, et retourné en `string` par le pilote `pg` avec le même coût de conversion que `bigint`, sans le bénéfice du typage nominal côté domaine. |
| **`number` JavaScript avec arrondi discipliné** | Illusion de simplicité. L'arithmétique décimale y est approchée dès le premier `montant × taux`, et l'aller-retour JSON perd la précision **silencieusement, sans erreur** : la correction dépendrait alors d'une hypothèse de volumétrie que personne ne re-vérifiera. |
| **`total_declare` posé en entrée du moteur, sans cascade d'affectation** (révision r1) | Permet d'approuver une distribution supérieure au bénéfice distribuable : dividendes fictifs (art. 144), sanctionnés pénalement (art. 889). Le montant à répartir est une **sortie** de la cascade, jamais une entrée libre. |
| **Contrôle du résidu « à l'unité près »** (révision r1) | Après attribution du résidu par plus fort reste, l'égalité est exacte par construction : la tolérance n'admet aucun cas légitime et laisse passer un défaut de rapprochement comptable sur le bordereau. |
| **Plafond de distribution borné au seul bénéfice distribuable de l'exercice** (révision r2) | Rend techniquement impossible une distribution régulière prélevée sur les réserves disponibles, que l'AUSCGIE autorise expressément. L'invariant fabriquait donc le dividende fictif qu'il prétendait empêcher : le secrétariat, pour exécuter une résolution licite, devait déclarer le prélèvement comme bénéfice de l'exercice. Remplacé par `distributable_profit_xof + reserves_drawn_xof`, avec postes de réserves nommés et réserves indisponibles exclues par construction. |
| **`dpa` stocké en `numeric` avec mode `DPA` déclaré « exact par construction »** (révision r2) | L'égalité `nb_actions × dpa` n'est exacte que sur un DPA entier. Sur le mode annoncé comme dominant, aucune règle d'arrondi, aucune ligne de résidu et aucun invariant de somme n'étaient spécifiés. Remplacé par `dpa_xof bigint` et bascule obligatoire en mode `ENVELOPE` pour tout dividende par action fractionnaire. |
| **`decimal.js` / `big.js`** | Résout la précision mais introduit un objet non sérialisable nativement et une dépendance dans `packages/domain` qui doit rester pur. `bigint` est natif et suffit puisque l'exposant est 0. |
| **Stockage en centimes fictifs (× 100)** | Aucun bénéfice : la subdivision n'existe pas. Multiplie les risques de confusion d'unité. |
