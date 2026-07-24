-- =============================================================================
-- EKANBONOU SA — Correction : date d'arrêté renseignée au calcul, pas à l'ouverture
-- =============================================================================
-- PROBLÈME
--   La campagne s'ouvre en deux temps : d'abord les éléments comptables, puis
--   le calcul de la répartition. La date d'arrêté du registre n'est connue
--   qu'au second temps, mais la colonne était NOT NULL : impossible de créer
--   une campagne en statut « projet ».
--
-- SOLUTION
--   La date d'arrêté devient facultative, et une contrainte impose qu'elle soit
--   présente dès que la campagne est calculée ou au-delà. Une campagne en
--   « projet » peut donc exister sans elle ; une campagne « calculee »,
--   « validee » ou « payee » l'a nécessairement.
--
-- Idempotente.
-- =============================================================================

set lock_timeout = '3s';

alter table distributions
  alter column date_arrete_registre drop not null;

alter table distributions
  drop constraint if exists dist_arrete_si_calculee;

alter table distributions
  add constraint dist_arrete_si_calculee check (
    statut = 'projet' or date_arrete_registre is not null
  );

comment on column distributions.date_arrete_registre is
  'Date d''arrêté des positions pour la répartition. Renseignée au calcul, obligatoire dès le statut « calculee ».';
