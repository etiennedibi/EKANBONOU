-- =============================================================================
-- EKANBONOU SA — Volet association : fonds de solidarité
-- =============================================================================
-- Un pot DISTINCT de la caisse générale. Deux flux :
--   - Contributions des membres : cotisation mensuelle récurrente au fonds,
--     barème VERSIONNÉ, arriérés suivis comme les cotisations ordinaires.
--   - Aides versées aux membres sur événement (maladie, décès, mariage…),
--     avec instruction (demande → approuve/rejete → verse) et justificatif.
--
-- Le solde du fonds = contributions encaissées − aides versées. Il est tenu par
-- un journal APPEND-ONLY propre (operations_fonds), jamais mélangé à la caisse.
-- Montants en bigint FCFA. Idempotente.
-- =============================================================================

set lock_timeout = '3s';

-- -----------------------------------------------------------------------------
-- 1. Barème de la contribution au fonds — versionné (montant unique, tous membres)
-- -----------------------------------------------------------------------------

create table if not exists bareme_solidarite (
  id                   uuid primary key default extensions.uuid_generate_v4(),
  montant_mensuel_fcfa bigint not null check (montant_mensuel_fcfa >= 0),
  applicable_du        date not null unique,
  created_at           timestamptz not null default now(),
  created_by           uuid references utilisateurs(id)
);

comment on table bareme_solidarite is
  'Montant mensuel de la contribution au fonds de solidarité, versionné dans le temps.';

create or replace function app.montant_solidarite(p_mois date)
returns bigint language sql stable as $$
  select montant_mensuel_fcfa from bareme_solidarite
   where applicable_du <= p_mois order by applicable_du desc limit 1;
$$;

-- Total dû au fonds par un membre depuis son adhésion.
create or replace function app.solidarite_due(p_actionnaire uuid, p_jusqu_au date)
returns bigint language plpgsql stable as $$
declare
  v_adhesion date; v_mois date; v_total bigint := 0;
begin
  select date_entree into v_adhesion from actionnaires where id = p_actionnaire;
  if v_adhesion is null then return 0; end if;
  v_mois := date_trunc('month', v_adhesion)::date;
  while v_mois <= p_jusqu_au loop
    v_total := v_total + coalesce(app.montant_solidarite(v_mois), 0);
    v_mois := (v_mois + interval '1 month')::date;
  end loop;
  return v_total;
end;
$$;

-- -----------------------------------------------------------------------------
-- 2. Journal du fonds — append-only
-- -----------------------------------------------------------------------------

create sequence if not exists seq_numero_fonds start 1;

create table if not exists operations_fonds (
  id             uuid primary key default extensions.uuid_generate_v4(),
  numero         text not null unique,             -- FDS-2026-000001
  sens           text not null check (sens in ('entree', 'sortie')),
  categorie      text not null,                    -- contribution, aide, don, autre
  montant_fcfa   bigint not null check (montant_fcfa > 0),
  date_operation date not null,
  libelle        text not null,
  contribution_id uuid,
  aide_id         uuid,
  contre_passation_de uuid references operations_fonds(id),
  saisi_par      uuid references utilisateurs(id),
  created_at     timestamptz not null default now()
);

comment on table operations_fonds is
  'Journal APPEND-ONLY du fonds de solidarité. Distinct de la caisse générale.';

create index if not exists idx_fonds_date on operations_fonds (date_operation desc);

create or replace function app.numeroter_fonds()
returns trigger language plpgsql as $$
begin
  if new.numero is null or new.numero = '' then
    new.numero := 'FDS-' || to_char(new.date_operation, 'YYYY') || '-'
                  || lpad(nextval('seq_numero_fonds')::text, 6, '0');
  end if;
  return new;
end;
$$;

drop trigger if exists trg_fonds_numero on operations_fonds;
create trigger trg_fonds_numero before insert on operations_fonds
  for each row execute function app.numeroter_fonds();

drop trigger if exists trg_fonds_no_update on operations_fonds;
create trigger trg_fonds_no_update before update on operations_fonds
  for each row execute function app.interdire_modification();
drop trigger if exists trg_fonds_no_delete on operations_fonds;
create trigger trg_fonds_no_delete before delete on operations_fonds
  for each row execute function app.interdire_modification();

-- -----------------------------------------------------------------------------
-- 3. Contributions des membres au fonds — append-only
-- -----------------------------------------------------------------------------

create sequence if not exists seq_numero_contribution start 1;

create table if not exists contributions_solidarite (
  id             uuid primary key default extensions.uuid_generate_v4(),
  numero_recu    text not null unique,             -- CTS-2026-000001
  actionnaire_id uuid not null references actionnaires(id) on delete restrict,
  montant_fcfa   bigint not null check (montant_fcfa > 0),
  date_contribution date not null,
  mode           text not null default 'especes' check (mode in (
                   'especes', 'mobile_money', 'virement', 'cheque', 'autre')),
  observation    text,
  operation_fonds_id uuid references operations_fonds(id),
  statut         text not null default 'actif' check (statut in ('actif', 'annule')),
  annule_motif   text,
  annule_at      timestamptz,
  annule_par     uuid references utilisateurs(id),
  saisi_par      uuid references utilisateurs(id),
  created_at     timestamptz not null default now(),
  constraint contribution_annule_motive check (statut <> 'annule' or annule_motif is not null)
);

comment on table contributions_solidarite is
  'Contributions des membres au fonds de solidarité. Partielles et multiples admises (modèle de solde).';

create index if not exists idx_contributions_actionnaire
  on contributions_solidarite (actionnaire_id, date_contribution desc);

create or replace function app.numeroter_contribution()
returns trigger language plpgsql as $$
begin
  if new.numero_recu is null or new.numero_recu = '' then
    new.numero_recu := 'CTS-' || to_char(new.date_contribution, 'YYYY') || '-'
                       || lpad(nextval('seq_numero_contribution')::text, 6, '0');
  end if;
  return new;
end;
$$;

drop trigger if exists trg_contributions_numero on contributions_solidarite;
create trigger trg_contributions_numero before insert on contributions_solidarite
  for each row execute function app.numeroter_contribution();
drop trigger if exists trg_contributions_no_delete on contributions_solidarite;
create trigger trg_contributions_no_delete before delete on contributions_solidarite
  for each row execute function app.interdire_modification();

-- -----------------------------------------------------------------------------
-- 4. Aides du fonds — demande → approuve/rejete → verse
-- -----------------------------------------------------------------------------

create sequence if not exists seq_numero_aide start 1;

create table if not exists aides_solidarite (
  id             uuid primary key default extensions.uuid_generate_v4(),
  numero         text not null unique,             -- AID-2026-000001
  actionnaire_id uuid not null references actionnaires(id) on delete restrict,
  type_evenement text not null check (type_evenement in (
                   'maladie', 'deces', 'sinistre', 'mariage', 'naissance', 'autre')),
  montant_demande_fcfa bigint check (montant_demande_fcfa >= 0),
  montant_accorde_fcfa bigint check (montant_accorde_fcfa >= 0),
  motif          text,
  justificatif_document_id uuid references documents(id),

  statut         text not null default 'demande' check (statut in (
                   'demande', 'approuve', 'rejete', 'verse', 'annule')),
  date_demande   date not null default current_date,
  date_decision  date,
  decide_par     uuid references utilisateurs(id),
  motif_rejet    text,
  date_versement date,
  mode_versement text check (mode_versement in (
                   'especes', 'mobile_money', 'virement', 'cheque', 'autre')),
  operation_fonds_id uuid references operations_fonds(id),
  verse_par      uuid references utilisateurs(id),

  saisi_par      uuid references utilisateurs(id),
  created_at     timestamptz not null default now(),

  constraint aide_rejet_motive check (statut <> 'rejete' or motif_rejet is not null),
  constraint aide_verse_complet check (
    statut <> 'verse' or (montant_accorde_fcfa is not null and date_versement is not null)
  )
);

comment on table aides_solidarite is
  'Aides accordées sur le fonds de solidarité, avec instruction et justificatif.';

create index if not exists idx_aides_actionnaire on aides_solidarite (actionnaire_id, date_demande desc);
create index if not exists idx_aides_statut on aides_solidarite (statut);

create or replace function app.numeroter_aide()
returns trigger language plpgsql as $$
begin
  if new.numero is null or new.numero = '' then
    new.numero := 'AID-' || to_char(coalesce(new.date_demande, current_date), 'YYYY') || '-'
                  || lpad(nextval('seq_numero_aide')::text, 6, '0');
  end if;
  return new;
end;
$$;

drop trigger if exists trg_aides_numero on aides_solidarite;
create trigger trg_aides_numero before insert on aides_solidarite
  for each row execute function app.numeroter_aide();

-- -----------------------------------------------------------------------------
-- 5. Vues
-- -----------------------------------------------------------------------------

-- Situation de contribution au fonds, par membre.
create or replace view v_situation_solidarite as
select
  a.id as actionnaire_id, a.numero, a.matricule, a.nom, a.prenoms, a.raison_sociale,
  app.solidarite_due(a.id, current_date) as total_du_fcfa,
  coalesce((select sum(montant_fcfa) from contributions_solidarite c
             where c.actionnaire_id = a.id and c.statut = 'actif'), 0) as total_verse_fcfa,
  coalesce((select sum(montant_fcfa) from contributions_solidarite c
             where c.actionnaire_id = a.id and c.statut = 'actif'), 0)
    - app.solidarite_due(a.id, current_date) as solde_fcfa,
  app.montant_solidarite(date_trunc('month', current_date)::date) as montant_mensuel_fcfa
from actionnaires a
where a.statut not in ('archive', 'sorti');

comment on view v_situation_solidarite is
  'Situation de contribution au fonds par membre : solde négatif = arriéré.';

-- Solde et totaux du fonds.
create or replace view v_fonds as
select
  coalesce(sum(montant_fcfa) filter (where sens = 'entree'), 0) as total_entrees_fcfa,
  coalesce(sum(montant_fcfa) filter (where sens = 'sortie'), 0) as total_sorties_fcfa,
  coalesce(sum(montant_fcfa) filter (where sens = 'entree'), 0)
    - coalesce(sum(montant_fcfa) filter (where sens = 'sortie'), 0) as solde_fcfa,
  count(*) as nb_operations
from operations_fonds;

comment on view v_fonds is 'Solde du fonds de solidarité : entrées moins sorties.';

-- -----------------------------------------------------------------------------
-- 6. Sécurité
-- -----------------------------------------------------------------------------

do $$
declare
  t text;
  roles_supabase boolean := exists (select 1 from pg_roles where rolname = 'anon');
begin
  foreach t in array array[
    'bareme_solidarite', 'operations_fonds', 'contributions_solidarite', 'aides_solidarite'
  ]
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    if roles_supabase then
      execute format('revoke all on public.%I from anon, authenticated', t);
    end if;
  end loop;
  if roles_supabase then
    execute 'revoke all on public.v_situation_solidarite from anon, authenticated';
    execute 'revoke all on public.v_fonds from anon, authenticated';
    execute 'revoke all on sequence public.seq_numero_fonds from anon, authenticated';
    execute 'revoke all on sequence public.seq_numero_contribution from anon, authenticated';
    execute 'revoke all on sequence public.seq_numero_aide from anon, authenticated';
  end if;
end;
$$;
