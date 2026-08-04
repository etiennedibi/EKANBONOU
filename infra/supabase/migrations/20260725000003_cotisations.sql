-- =============================================================================
-- EKANBONOU SA — Volet association : cotisations, membres, caisse
-- =============================================================================
-- Les membres de l'association SONT les actionnaires : le numéro de membre est
-- le matricule (EKB-NNNNN-C) déjà en place. Ce volet ajoute par-dessus les
-- catégories de membres, la cotisation mensuelle, les paiements et la caisse.
--
-- Principes financiers :
--   - Le barème de cotisation est VERSIONNÉ (montant applicable à partir d'une
--     date) : le calcul des arriérés sur les mois passés utilise le montant qui
--     était en vigueur à chaque mois, pas le montant courant.
--   - La caisse est un JOURNAL APPEND-ONLY : une opération ne se modifie ni ne
--     se supprime ; une correction est une opération inverse. Un paiement de
--     cotisation crée une recette de caisse dans la même transaction.
--   - Montants en bigint FCFA entier, comme partout.
--
-- Idempotente.
-- =============================================================================

set lock_timeout = '3s';

-- -----------------------------------------------------------------------------
-- 1. Rôle « trésorier »
-- -----------------------------------------------------------------------------
-- Président = pdg, Secrétaire = secretariat_general, Administrateur =
-- admin_systeme. Seul le trésorier est nouveau.

alter table utilisateurs drop constraint if exists utilisateurs_role_check;
alter table utilisateurs
  add constraint utilisateurs_role_check check (role in (
    'admin_systeme',
    'pdg',
    'direction_financiere',
    'secretariat_general',
    'commissaire_aux_comptes',
    'tresorier',
    'actionnaire'
  ));

-- -----------------------------------------------------------------------------
-- 2. Champs membre manquants (cf. CDC § 4)
-- -----------------------------------------------------------------------------

alter table actionnaires
  add column if not exists profession text,
  add column if not exists photo_document_id uuid references documents(id);

comment on column actionnaires.profession is 'Profession du membre (CDC association § 4).';
comment on column actionnaires.photo_document_id is 'Photo du membre, stockée comme pièce chiffrée.';

-- -----------------------------------------------------------------------------
-- 3. Catégories de membres
-- -----------------------------------------------------------------------------

create table if not exists categories_membre (
  id          uuid primary key default extensions.uuid_generate_v4(),
  code        text not null unique,
  nom         text not null,
  description text,
  actif       boolean not null default true,
  created_at  timestamptz not null default now()
);

comment on table categories_membre is
  'Catégories de membres (ordinaire, honoraire, bienfaiteur…). Le montant de cotisation dépend de la catégorie via le barème.';

-- Catégorie par défaut, à laquelle tous les membres sont rattachés.
insert into categories_membre (code, nom, description)
  values ('ordinaire', 'Membre ordinaire', 'Catégorie par défaut.')
  on conflict (code) do nothing;

alter table actionnaires
  add column if not exists categorie_membre_id uuid references categories_membre(id);

-- Rattachement des membres existants à la catégorie par défaut.
update actionnaires
   set categorie_membre_id = (select id from categories_membre where code = 'ordinaire')
 where categorie_membre_id is null;

create index if not exists idx_actionnaires_categorie on actionnaires (categorie_membre_id);

-- -----------------------------------------------------------------------------
-- 4. Barème de cotisation — versionné
-- -----------------------------------------------------------------------------

create table if not exists bareme_cotisation (
  id                   uuid primary key default extensions.uuid_generate_v4(),
  categorie_id         uuid not null references categories_membre(id) on delete restrict,
  montant_mensuel_fcfa bigint not null check (montant_mensuel_fcfa >= 0),
  applicable_du        date not null,
  created_at           timestamptz not null default now(),
  created_by           uuid references utilisateurs(id),

  unique (categorie_id, applicable_du)
);

comment on table bareme_cotisation is
  'Historique du montant mensuel par catégorie. Le montant applicable à un mois est celui de la ligne la plus récente dont applicable_du précède ce mois.';

create index if not exists idx_bareme_categorie on bareme_cotisation (categorie_id, applicable_du desc);

-- Montant mensuel applicable à une catégorie pour un mois donné.
create or replace function app.montant_cotisation(p_categorie uuid, p_mois date)
returns bigint
language sql
stable
as $$
  select montant_mensuel_fcfa
    from bareme_cotisation
   where categorie_id = p_categorie and applicable_du <= p_mois
   order by applicable_du desc
   limit 1;
$$;

-- Total dû par un membre, de son adhésion jusqu'à une date (mois inclus).
create or replace function app.cotisation_due(p_actionnaire uuid, p_jusqu_au date)
returns bigint
language plpgsql
stable
as $$
declare
  v_categorie uuid;
  v_adhesion  date;
  v_mois      date;
  v_total     bigint := 0;
  v_montant   bigint;
begin
  select categorie_membre_id, date_entree
    into v_categorie, v_adhesion
    from actionnaires where id = p_actionnaire;

  if v_adhesion is null or v_categorie is null then
    return 0;
  end if;

  -- Le mois d'adhésion est le premier mois dû.
  v_mois := date_trunc('month', v_adhesion)::date;
  while v_mois <= p_jusqu_au loop
    v_montant := app.montant_cotisation(v_categorie, v_mois);
    v_total := v_total + coalesce(v_montant, 0);
    v_mois := (v_mois + interval '1 month')::date;
  end loop;

  return v_total;
end;
$$;

comment on function app.cotisation_due(uuid, date) is
  'Total dû par un membre depuis son adhésion, en sommant le montant applicable à chaque mois (barème versionné).';

-- -----------------------------------------------------------------------------
-- 5. Caisse — journal append-only
-- -----------------------------------------------------------------------------

create sequence if not exists seq_numero_caisse start 1;

create table if not exists operations_caisse (
  id                    uuid primary key default extensions.uuid_generate_v4(),
  numero                text not null unique,          -- CAI-2026-000001

  sens                  text not null check (sens in ('entree', 'sortie')),
  categorie             text not null,                 -- cotisation, don, subvention, achat, frais, autre
  montant_fcfa          bigint not null check (montant_fcfa > 0),
  date_operation        date not null,
  libelle               text not null,

  -- Rattachement à un paiement de cotisation, le cas échéant.
  paiement_cotisation_id uuid,

  -- Contre-passation d'une opération erronée.
  contre_passation_de   uuid references operations_caisse(id),

  saisi_par             uuid references utilisateurs(id),
  created_at            timestamptz not null default now()
);

comment on table operations_caisse is
  'Journal de caisse APPEND-ONLY. Recettes et dépenses. Une correction est une opération inverse, jamais une modification.';

create index if not exists idx_caisse_date     on operations_caisse (date_operation desc);
create index if not exists idx_caisse_sens     on operations_caisse (sens, categorie);
create index if not exists idx_caisse_paiement on operations_caisse (paiement_cotisation_id) where paiement_cotisation_id is not null;

create or replace function app.numeroter_caisse()
returns trigger language plpgsql as $$
begin
  if new.numero is null or new.numero = '' then
    new.numero := 'CAI-' || to_char(new.date_operation, 'YYYY') || '-'
                  || lpad(nextval('seq_numero_caisse')::text, 6, '0');
  end if;
  return new;
end;
$$;

drop trigger if exists trg_caisse_numero on operations_caisse;
create trigger trg_caisse_numero
  before insert on operations_caisse
  for each row execute function app.numeroter_caisse();

-- Immuabilité : app.interdire_modification() est défini dans le socle.
drop trigger if exists trg_caisse_no_update on operations_caisse;
create trigger trg_caisse_no_update
  before update on operations_caisse
  for each row execute function app.interdire_modification();

drop trigger if exists trg_caisse_no_delete on operations_caisse;
create trigger trg_caisse_no_delete
  before delete on operations_caisse
  for each row execute function app.interdire_modification();

-- -----------------------------------------------------------------------------
-- 6. Paiements de cotisation
-- -----------------------------------------------------------------------------

create sequence if not exists seq_numero_recu start 1;

create table if not exists paiements_cotisation (
  id             uuid primary key default extensions.uuid_generate_v4(),
  numero_recu    text not null unique,          -- REC-2026-000001

  actionnaire_id uuid not null references actionnaires(id) on delete restrict,
  montant_fcfa   bigint not null check (montant_fcfa > 0),
  date_paiement  date not null,
  mode           text not null default 'especes' check (mode in (
                   'especes', 'mobile_money', 'virement', 'cheque', 'autre'
                 )),
  observation    text,

  -- Recette de caisse produite par ce paiement.
  operation_caisse_id uuid references operations_caisse(id),

  -- Annulation : le paiement n'est jamais supprimé, il est annulé et une
  -- opération de caisse inverse est passée.
  statut         text not null default 'actif' check (statut in ('actif', 'annule')),
  annule_motif   text,
  annule_at      timestamptz,
  annule_par     uuid references utilisateurs(id),

  saisi_par      uuid references utilisateurs(id),
  created_at     timestamptz not null default now(),

  constraint paiement_annule_motive check (statut <> 'annule' or annule_motif is not null)
);

comment on table paiements_cotisation is
  'Paiements de cotisation. Partiels et multiples admis (modèle de solde). Reçu à numéro unique. Annulation par statut + opération de caisse inverse, jamais suppression.';

create index if not exists idx_paiements_actionnaire on paiements_cotisation (actionnaire_id, date_paiement desc);
create index if not exists idx_paiements_actifs on paiements_cotisation (actionnaire_id) where statut = 'actif';

create or replace function app.numeroter_recu()
returns trigger language plpgsql as $$
begin
  if new.numero_recu is null or new.numero_recu = '' then
    new.numero_recu := 'REC-' || to_char(new.date_paiement, 'YYYY') || '-'
                       || lpad(nextval('seq_numero_recu')::text, 6, '0');
  end if;
  return new;
end;
$$;

drop trigger if exists trg_paiements_numero on paiements_cotisation;
create trigger trg_paiements_numero
  before insert on paiements_cotisation
  for each row execute function app.numeroter_recu();

-- Un paiement ne se supprime pas.
drop trigger if exists trg_paiements_no_delete on paiements_cotisation;
create trigger trg_paiements_no_delete
  before delete on paiements_cotisation
  for each row execute function app.interdire_modification();

-- -----------------------------------------------------------------------------
-- 7. Vues
-- -----------------------------------------------------------------------------

-- Situation de cotisation par membre : dû, payé, solde, statut.
create or replace view v_situation_cotisation as
select
  a.id            as actionnaire_id,
  a.numero,
  a.matricule,
  a.nom,
  a.prenoms,
  a.raison_sociale,
  a.statut        as statut_membre,
  c.nom           as categorie,
  a.categorie_membre_id,
  app.cotisation_due(a.id, current_date)                                as total_du_fcfa,
  coalesce((select sum(montant_fcfa) from paiements_cotisation p
             where p.actionnaire_id = a.id and p.statut = 'actif'), 0)  as total_paye_fcfa,
  coalesce((select sum(montant_fcfa) from paiements_cotisation p
             where p.actionnaire_id = a.id and p.statut = 'actif'), 0)
    - app.cotisation_due(a.id, current_date)                            as solde_fcfa,
  app.montant_cotisation(a.categorie_membre_id, date_trunc('month', current_date)::date) as montant_mensuel_fcfa
from actionnaires a
left join categories_membre c on c.id = a.categorie_membre_id
where a.statut not in ('archive', 'sorti');

comment on view v_situation_cotisation is
  'Situation de cotisation par membre. solde négatif = arriéré, positif = avance.';

-- Solde de trésorerie et totaux.
create or replace view v_caisse as
select
  coalesce(sum(montant_fcfa) filter (where sens = 'entree'), 0)  as total_recettes_fcfa,
  coalesce(sum(montant_fcfa) filter (where sens = 'sortie'), 0)  as total_depenses_fcfa,
  coalesce(sum(montant_fcfa) filter (where sens = 'entree'), 0)
    - coalesce(sum(montant_fcfa) filter (where sens = 'sortie'), 0) as solde_fcfa,
  count(*)                                                        as nb_operations
from operations_caisse;

comment on view v_caisse is 'Solde de trésorerie : recettes moins dépenses.';

-- -----------------------------------------------------------------------------
-- 8. Sécurité
-- -----------------------------------------------------------------------------

do $$
declare
  t text;
  roles_supabase boolean := exists (select 1 from pg_roles where rolname = 'anon');
begin
  foreach t in array array[
    'categories_membre', 'bareme_cotisation', 'operations_caisse', 'paiements_cotisation'
  ]
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    if roles_supabase then
      execute format('revoke all on public.%I from anon, authenticated', t);
    end if;
  end loop;

  if roles_supabase then
    execute 'revoke all on public.v_situation_cotisation from anon, authenticated';
    execute 'revoke all on public.v_caisse from anon, authenticated';
    execute 'revoke all on sequence public.seq_numero_caisse from anon, authenticated';
    execute 'revoke all on sequence public.seq_numero_recu from anon, authenticated';
  end if;
end;
$$;
