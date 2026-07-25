-- =============================================================================
-- EKANBONOU SA — Matricule d'actionnaire (carte de membre)
-- =============================================================================
-- Le matricule figure sur la carte : EKB-NNNNN-C.
--   EKB   : préfixe fixe (Ekanbonou)
--   NNNNN : rang de l'actionnaire, identique au suffixe du numéro de registre
--   C     : chiffre de contrôle de Luhn, calculé sur le rang
--
-- Il est défini comme COLONNE GÉNÉRÉE à partir du numéro : il ne peut donc
-- jamais diverger du rang de registre, et il est attribué automatiquement à
-- toute fiche, existante comme future, sans trigger ni script de reprise.
--
-- Idempotente.
-- =============================================================================

set lock_timeout = '3s';

-- Chiffre de contrôle de Luhn sur une chaîne de chiffres.
create or replace function app.luhn(p_chiffres text)
returns integer
language plpgsql
immutable
as $$
declare
  v_somme  integer := 0;
  v_double boolean := true;   -- le chiffre le plus à droite est doublé
  d integer;
  i integer;
begin
  for i in reverse length(p_chiffres)..1 loop
    d := substr(p_chiffres, i, 1)::integer;
    if v_double then
      d := d * 2;
      if d > 9 then d := d - 9; end if;
    end if;
    v_somme := v_somme + d;
    v_double := not v_double;
  end loop;
  return (10 - (v_somme % 10)) % 10;
end;
$$;

comment on function app.luhn(text) is
  'Chiffre de contrôle de Luhn (mod 10). Détecte les fautes de saisie d''un matricule.';

-- Matricule dérivé du numéro de registre.
create or replace function app.matricule_depuis_numero(p_numero text)
returns text
language sql
immutable
as $$
  -- Le suffixe numérique du numéro (ACT-2026-00042 → « 00042 ») est le rang.
  select 'EKB-' || g || '-' || app.luhn(g)::text
    from (select substring(p_numero from '(\d+)$') as g) t;
$$;

comment on function app.matricule_depuis_numero(text) is
  'Matricule EKB-NNNNN-C dérivé du numéro de registre. Immuable : partage le rang du numéro.';

-- Colonne générée. Attribuée automatiquement à toutes les fiches.
alter table actionnaires
  drop column if exists matricule;

alter table actionnaires
  add column matricule text
  generated always as (app.matricule_depuis_numero(numero)) stored;

comment on column actionnaires.matricule is
  'Matricule de la carte de membre. Généré depuis le numéro : ne peut pas diverger du rang de registre.';

create unique index if not exists idx_actionnaires_matricule on actionnaires (matricule);
