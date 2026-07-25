-- =============================================================================
-- EKANBONOU SA — Date d'entrée des actionnaires repris
-- =============================================================================
-- PROBLÈME
--   Le fichier d'origine ne portait pas la date d'entrée : elle est restée
--   nulle pour les 472 actionnaires repris. La carte et la page publique
--   n'affichaient donc pas « Actionnaire depuis ».
--
-- SOLUTION
--   La date d'entrée est, par définition, la date de première inscription au
--   registre — soit la première entrée de titres de l'actionnaire. On la
--   reconstruit depuis le ledger : pour les souscripteurs d'origine, c'est la
--   date de constitution (AG constitutive de 2026, cf. procès-verbal).
--
-- Idempotente : ne touche que les fiches dont la date d'entrée est absente.
-- =============================================================================

set lock_timeout = '3s';

update actionnaires a
   set date_entree = sub.premiere
  from (
    select actionnaire_id, min(date_effet) as premiere
      from mouvements_titres
     where sens = 'entree'
     group by actionnaire_id
  ) sub
 where a.id = sub.actionnaire_id
   and a.date_entree is null;
