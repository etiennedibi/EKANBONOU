-- =============================================================================
-- EKANBONOU SA — Opérations sur titres, sous validation à deux
-- =============================================================================
-- PROBLÈME
--   Le registre `mouvements_titres` est append-only : un mouvement inséré est
--   immédiatement définitif. Saisir directement une cession ne laisse donc
--   aucune place au contrôle, et une erreur de saisie ne se corrige que par
--   contre-passation — trace permanente d'une faute évitable.
--
-- SOLUTION
--   Une table d'intentions. L'opération est SOUMISE par un agent, puis VALIDÉE
--   par un autre. Le mouvement n'est écrit au registre qu'à la validation.
--   Le principe maker/checker est porté par des contraintes de base, non par du
--   code applicatif : un contrôle applicatif se contourne, une contrainte non.
--
-- Idempotente.
-- =============================================================================

set lock_timeout = '3s';

create sequence if not exists seq_numero_operation start 1;

create table if not exists operations (
  id                  uuid primary key default extensions.uuid_generate_v4(),
  numero              text not null unique,          -- OP-2026-000001

  type_operation      text not null check (type_operation in (
                        'souscription',
                        'cession',
                        'transfert',
                        'donation',
                        'succession',
                        'annulation',
                        'contre_passation'
                      )),

  statut              text not null default 'soumise' check (statut in (
                        'soumise',    -- en attente d'un second regard
                        'validee',    -- appliquée au registre
                        'rejetee',
                        'annulee'
                      )),

  -- Contenu de l'opération
  actionnaire_id      uuid not null references actionnaires(id) on delete restrict,
  contrepartie_id     uuid references actionnaires(id) on delete restrict,
  quantite            integer not null check (quantite > 0),
  prix_unitaire_fcfa  bigint check (prix_unitaire_fcfa >= 0),
  date_operation      date not null,
  date_effet          date not null,
  reference_document  text,
  observation         text,

  -- Contre-passation : mouvement que l'opération neutralise
  mouvement_source_id uuid references mouvements_titres(id),

  -- Validation à deux
  soumis_par          uuid not null references utilisateurs(id),
  soumis_at           timestamptz not null default now(),
  valide_par          uuid references utilisateurs(id),
  valide_at           timestamptz,
  motif_rejet         text,

  -- Mouvement produit à la validation
  mouvement_id        uuid references mouvements_titres(id),

  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),

  -- --- Invariants de la validation à deux ---------------------------------
  -- Formulés pour rester vrais même en présence de NULL : « valide_par <>
  -- soumis_par » seul s'évalue à NULL — donc satisfait — dès qu'un des deux
  -- est absent, ce qui laisserait passer une auto-validation.
  constraint op_validateur_distinct check (
    valide_par is null or valide_par <> soumis_par
  ),
  constraint op_validee_exige_validateur check (
    statut <> 'validee' or (valide_par is not null and mouvement_id is not null)
  ),
  constraint op_rejetee_exige_motif check (
    statut <> 'rejetee' or (motif_rejet is not null and valide_par is not null)
  ),

  -- --- Cohérence métier ----------------------------------------------------
  -- Une cession, un transfert, une donation ou une succession supposent un
  -- cédant ; une souscription et une annulation n'en ont pas.
  constraint op_contrepartie_requise check (
    (type_operation in ('cession', 'transfert', 'donation', 'succession')
       and contrepartie_id is not null)
    or (type_operation in ('souscription', 'annulation', 'contre_passation')
       and contrepartie_id is null)
  ),
  constraint op_contrepartie_distincte check (
    contrepartie_id is null or contrepartie_id <> actionnaire_id
  ),
  constraint op_dates_coherentes check (date_effet >= date_operation),
  constraint op_contre_passation_source check (
    type_operation <> 'contre_passation' or mouvement_source_id is not null
  )
);

comment on table operations is
  'Intentions d''écriture au registre, soumises à un second regard. Le mouvement n''est écrit qu''à la validation.';
comment on column operations.soumis_par is 'Agent ayant saisi l''opération. Ne peut pas être le validateur.';
comment on column operations.mouvement_id is 'Mouvement produit au registre. Renseigné à la validation, jamais avant.';

create index if not exists idx_operations_statut       on operations (statut, soumis_at desc);
create index if not exists idx_operations_actionnaire  on operations (actionnaire_id);
create index if not exists idx_operations_contrepartie on operations (contrepartie_id) where contrepartie_id is not null;
create index if not exists idx_operations_attente      on operations (soumis_at desc) where statut = 'soumise';

-- Numérotation métier
create or replace function app.attribuer_numero_operation()
returns trigger
language plpgsql
as $$
begin
  if new.numero is null or new.numero = '' then
    new.numero := 'OP-' || to_char(now(), 'YYYY') || '-'
                  || lpad(nextval('seq_numero_operation')::text, 6, '0');
  end if;
  return new;
end;
$$;

drop trigger if exists trg_operations_numero on operations;
create trigger trg_operations_numero
  before insert on operations
  for each row execute function app.attribuer_numero_operation();

drop trigger if exists trg_operations_touch on operations;
create trigger trg_operations_touch
  before update on operations
  for each row execute function app.touch_updated_at();

-- Une opération tranchée ne se rouvre pas : seul le passage depuis « soumise »
-- est permis.
create or replace function app.verrouiller_operation_tranchee()
returns trigger
language plpgsql
as $$
begin
  if old.statut <> 'soumise' and new.statut <> old.statut then
    raise exception
      'Opération % : statut « % » définitif, aucune reprise possible.',
      old.numero, old.statut
      using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_operations_verrou on operations;
create trigger trg_operations_verrou
  before update on operations
  for each row execute function app.verrouiller_operation_tranchee();

-- -----------------------------------------------------------------------------
-- Vue de suivi
-- -----------------------------------------------------------------------------

create or replace view v_operations as
select
  o.id,
  o.numero,
  o.type_operation,
  o.statut,
  o.quantite,
  o.prix_unitaire_fcfa,
  o.quantite * coalesce(o.prix_unitaire_fcfa, 0) as montant_total_fcfa,
  o.date_operation,
  o.date_effet,
  o.reference_document,
  o.observation,
  o.motif_rejet,
  o.soumis_at,
  o.valide_at,

  a.numero  as actionnaire_numero,
  a.nom     as actionnaire_nom,
  a.prenoms as actionnaire_prenoms,
  coalesce(pa.quantite, 0) as actionnaire_actions,

  c.numero  as contrepartie_numero,
  c.nom     as contrepartie_nom,
  c.prenoms as contrepartie_prenoms,
  coalesce(pc.quantite, 0) as contrepartie_actions,

  us.nom_complet as soumis_par_nom,
  uv.nom_complet as valide_par_nom,

  m.numero as mouvement_numero
from operations o
join actionnaires a       on a.id = o.actionnaire_id
left join positions pa    on pa.actionnaire_id = o.actionnaire_id
left join actionnaires c  on c.id = o.contrepartie_id
left join positions pc    on pc.actionnaire_id = o.contrepartie_id
join utilisateurs us      on us.id = o.soumis_par
left join utilisateurs uv on uv.id = o.valide_par
left join mouvements_titres m on m.id = o.mouvement_id;

comment on view v_operations is
  'Opérations enrichies des identités, positions courantes et agents concernés.';

-- -----------------------------------------------------------------------------
-- Sécurité
-- -----------------------------------------------------------------------------

alter table operations enable row level security;
alter table operations force row level security;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on public.operations from anon, authenticated';
    execute 'revoke all on public.v_operations from anon, authenticated';
    execute 'revoke all on sequence public.seq_numero_operation from anon, authenticated';
  end if;
end;
$$;
