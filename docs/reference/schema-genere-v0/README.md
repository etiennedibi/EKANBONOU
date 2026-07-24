# Schéma généré v0 — matériel de référence, NON appliqué

Ces deux fichiers proviennent de la première passe de conception automatisée.
Ils ne sont **pas** appliqués et ne doivent **pas** l'être : ils reposent sur
des hypothèses invalidées par les documents réels de la société.

| Hypothèse du v0 | Réalité (statuts du 4 juillet, art. 7) |
|---|---|
| Bénin, indicatif +229 | **Côte d'Ivoire**, Yamoussoukro, +225 |
| Plusieurs catégories d'actions | **Une seule** catégorie |
| Libération partielle à suivre | Actions **entièrement libérées** |
| Capital paramétrable | 50 000 000 FCFA = 5 000 × 10 000 FCFA |

Le schéma réellement en production est `infra/supabase/migrations/20260724000001_socle.sql`,
plus simple et validé par 12 tests d'invariants sur Postgres 17.

Ces fichiers restent ici parce qu'ils couvrent des modules non encore
implémentés (dividendes, assemblées générales, votes) et serviront de base
de travail pour les sprints suivants — après correction des hypothèses.
