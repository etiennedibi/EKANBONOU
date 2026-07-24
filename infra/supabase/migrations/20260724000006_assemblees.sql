-- =============================================================================
-- EKANBONOU SA — Assemblées générales
-- =============================================================================
-- Les règles encodées ici sont celles des STATUTS DU 4 JUILLET, titre VI, et
-- non les valeurs par défaut de l'AUSCGIE : les statuts ont exercé plusieurs
-- options que l'Acte uniforme laisse ouvertes.
--
--   Art. 28.2   AGO annuelle dans les six mois de la clôture (exercice civil).
--   Art. 29.1   Convocation 15 jours avant sur première convocation, 6 jours
--               sur les suivantes. La convocation par courrier électronique
--               n'est valable QUE si l'actionnaire a donné son accord ÉCRIT
--               PRÉALABLE et communiqué son adresse.
--   Art. 29.3.1 Le droit d'assister est subordonné à l'inscription au registre
--               au TROISIÈME JOUR OUVRÉ précédant l'assemblée, à zéro heure.
--               C'est une option statutaire : le défaut légal serait le jour
--               même de l'assemblée.
--   Art. 29.3.2 Un même mandataire peut représenter plusieurs actionnaires.
--               AUCUNE limite de cumul n'est posée.
--   Art. 29.3.3 Vote par correspondance : information trois jours avant,
--               formulaire reçu au plus tard vingt-quatre heures avant.
--   Art. 29.5.6 Feuille de présence émargée, procurations annexées, certifiée
--               par les scrutateurs.
--   Art. 30     AGO : quorum du quart sur première convocation, AUCUN quorum
--               sur deuxième. Majorité des voix exprimées, bulletins blancs
--               non comptés.
--   Art. 31     AGE : quorum de la moitié, puis du quart, puis du quart sur
--               troisième convocation. Majorité des deux tiers.
--               Transfert de siège hors de l'État : UNANIMITÉ.
--   Art. 32     Assemblée spéciale : mêmes quorums que l'AGE, majorité des
--               deux tiers.
--
-- Idempotente.
-- =============================================================================

set lock_timeout = '3s';

-- -----------------------------------------------------------------------------
-- 1. Accord de convocation électronique (art. 29.1)
-- -----------------------------------------------------------------------------
-- Disposer de l'adresse ne suffit pas : l'accord écrit préalable est une
-- condition de validité de la convocation. Sans lui, convoquer par courriel
-- expose la délibération à contestation.

alter table actionnaires
  add column if not exists accord_courriel            boolean not null default false,
  add column if not exists accord_courriel_at         timestamptz,
  add column if not exists accord_courriel_reference  text;

comment on column actionnaires.accord_courriel is
  'Accord écrit préalable à la convocation par courrier électronique (statuts art. 29.1). Sans lui, la convocation par courriel est irrégulière.';
comment on column actionnaires.accord_courriel_reference is
  'Référence de la pièce matérialisant l''accord : courrier signé, formulaire, procès-verbal.';

-- -----------------------------------------------------------------------------
-- 2. Jours ouvrés
-- -----------------------------------------------------------------------------

create or replace function app.jour_ouvre_precedent(p_date date, p_nombre integer)
returns date
language plpgsql
immutable
as $$
declare
  v_date date := p_date;
  v_restants integer := p_nombre;
begin
  -- Recule de p_nombre jours ouvrés. Les jours fériés ivoiriens ne sont pas
  -- pris en compte : ils varient chaque année et leur omission ne peut
  -- qu'avancer la date d'arrêté, jamais la retarder — donc jamais priver un
  -- actionnaire de son droit d'assister.
  while v_restants > 0 loop
    v_date := v_date - 1;
    if extract(isodow from v_date) < 6 then
      v_restants := v_restants - 1;
    end if;
  end loop;
  return v_date;
end;
$$;

comment on function app.jour_ouvre_precedent(date, integer) is
  'Recule de N jours ouvrés. Sert à la date d''arrêté du corps électoral (statuts art. 29.3.1).';

-- -----------------------------------------------------------------------------
-- 3. Assemblées
-- -----------------------------------------------------------------------------

create sequence if not exists seq_numero_assemblee start 1;

create table if not exists assemblees (
  id                    uuid primary key default extensions.uuid_generate_v4(),
  numero                text not null unique,          -- AG-2026-001

  type_assemblee        text not null check (type_assemblee in ('ago', 'age', 'speciale')),
  intitule              text not null,
  exercice_concerne     integer,                       -- AGO annuelle

  date_assemblee        timestamptz not null,
  lieu                  text not null,
  ordre_du_jour         text,

  -- Rang de convocation : le quorum en dépend (art. 30.1.1, 31.1, 32.1).
  rang_convocation      smallint not null default 1 check (rang_convocation between 1 and 3),
  assemblee_precedente_id uuid references assemblees(id),

  -- Corps électoral arrêté au troisième jour ouvré précédent, à zéro heure.
  date_arrete_registre  date,

  statut                text not null default 'projet' check (statut in (
                          'projet',      -- en préparation
                          'convoquee',   -- convocations émises, corps électoral figé
                          'ouverte',     -- séance en cours, quorum constaté
                          'close',       -- procès-verbal arrêté
                          'annulee',
                          'sans_quorum'  -- quorum non atteint, à reconvoquer
                        )),

  -- Bureau de l'assemblée (art. 29.5)
  president_nom         text,
  scrutateur_1_nom      text,
  scrutateur_2_nom      text,
  secretaire_nom        text,

  -- Constat de quorum, figé à l'ouverture
  actions_ayant_droit   integer,
  actions_representees  integer,
  quorum_requis_fraction numeric(5, 4),                -- 0.2500, 0.5000, ou 0
  quorum_atteint        boolean,

  convoquee_at          timestamptz,
  ouverte_at            timestamptz,
  close_at              timestamptz,

  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  created_by            uuid references utilisateurs(id),

  constraint ag_exercice_ago check (type_assemblee <> 'ago' or exercice_concerne is not null),
  constraint ag_troisieme_convocation check (
    rang_convocation < 3 or type_assemblee in ('age', 'speciale')
  )
);

comment on table assemblees is
  'Assemblées générales. Les règles de quorum et de majorité proviennent des statuts du 4 juillet, titre VI.';
comment on column assemblees.rang_convocation is
  'Une AGO n''a pas de troisième convocation : sur deuxième, aucun quorum n''est requis (art. 30.1.1).';
comment on column assemblees.date_arrete_registre is
  'Troisième jour ouvré précédant l''assemblée (art. 29.3.1). Option statutaire, distincte du défaut légal.';

create index if not exists idx_assemblees_statut on assemblees (statut, date_assemblee desc);
create index if not exists idx_assemblees_date   on assemblees (date_assemblee desc);

create or replace function app.preparer_assemblee()
returns trigger
language plpgsql
as $$
begin
  if new.numero is null or new.numero = '' then
    new.numero := 'AG-' || to_char(new.date_assemblee, 'YYYY') || '-'
                  || lpad(nextval('seq_numero_assemblee')::text, 3, '0');
  end if;

  if new.date_arrete_registre is null then
    new.date_arrete_registre := app.jour_ouvre_precedent(new.date_assemblee::date, 3);
  end if;

  -- Quorum applicable, selon le type et le rang (art. 30.1.1, 31.1, 32.1).
  if new.quorum_requis_fraction is null then
    new.quorum_requis_fraction := case
      when new.type_assemblee = 'ago' then
        case when new.rang_convocation = 1 then 0.25 else 0 end
      else
        case when new.rang_convocation = 1 then 0.50 else 0.25 end
    end;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_assemblees_preparer on assemblees;
create trigger trg_assemblees_preparer
  before insert on assemblees
  for each row execute function app.preparer_assemblee();

drop trigger if exists trg_assemblees_touch on assemblees;
create trigger trg_assemblees_touch
  before update on assemblees
  for each row execute function app.touch_updated_at();

-- -----------------------------------------------------------------------------
-- 4. Corps électoral — figé à la date d'arrêté
-- -----------------------------------------------------------------------------
-- Les droits sont scellés une fois pour toutes : une cession postérieure à la
-- date d'arrêté ne modifie pas le nombre de voix exerçables en séance.

create table if not exists corps_electoral (
  id              uuid primary key default extensions.uuid_generate_v4(),
  assemblee_id    uuid not null references assemblees(id) on delete cascade,
  actionnaire_id  uuid not null references actionnaires(id) on delete restrict,

  actions         integer not null check (actions > 0),
  voix            integer not null check (voix > 0),

  fige_at         timestamptz not null default now(),

  unique (assemblee_id, actionnaire_id)
);

comment on table corps_electoral is
  'Droits de vote scellés à la date d''arrêté du registre. Une cession postérieure ne les modifie pas.';

create index if not exists idx_corps_assemblee on corps_electoral (assemblee_id);

-- Le corps électoral, une fois figé, ne se retouche pas.
drop trigger if exists trg_corps_no_update on corps_electoral;
create trigger trg_corps_no_update
  before update on corps_electoral
  for each row execute function app.interdire_modification();

-- -----------------------------------------------------------------------------
-- 5. Convocations — avec preuve de notification
-- -----------------------------------------------------------------------------
-- Une convocation a valeur juridique : il faut pouvoir prouver qui a été
-- convoqué, quand, par quel canal, et avec quelle référence opposable.

create table if not exists convocations (
  id                uuid primary key default extensions.uuid_generate_v4(),
  assemblee_id      uuid not null references assemblees(id) on delete cascade,
  actionnaire_id    uuid not null references actionnaires(id) on delete restrict,

  canal             text not null check (canal in (
                      'courriel',            -- exige l'accord écrit préalable (art. 29.1)
                      'lettre_recommandee',
                      'lettre_remise',       -- lettre au porteur contre récépissé
                      'journal_annonces',
                      'remise_main_propre',
                      'non_joignable'
                    )),
  destinataire      text,                    -- adresse ou coordonnée effectivement utilisée

  statut            text not null default 'a_envoyer' check (statut in (
                      'a_envoyer', 'envoyee', 'remise', 'echec', 'non_joignable'
                    )),

  envoyee_at        timestamptz,
  remise_at         timestamptz,

  -- Preuve opposable : numéro de suivi postal, référence de parution au
  -- journal d'annonces légales, identifiant du message, récépissé signé.
  reference_preuve  text,
  motif_echec       text,

  created_at        timestamptz not null default now(),
  created_by        uuid references utilisateurs(id),

  unique (assemblee_id, actionnaire_id),

  constraint conv_envoyee_horodatee check (
    statut = 'a_envoyer' or statut = 'non_joignable' or envoyee_at is not null
  ),
  constraint conv_echec_motive check (statut <> 'echec' or motif_echec is not null)
);

comment on table convocations is
  'Preuve de convocation par actionnaire. Une assemblée contestée se défend avec ces lignes.';
comment on column convocations.reference_preuve is
  'Numéro de suivi postal, référence de parution, identifiant de message ou récépissé.';

create index if not exists idx_convocations_assemblee on convocations (assemblee_id, statut);

-- -----------------------------------------------------------------------------
-- 6. Feuille de présence (art. 29.5.6)
-- -----------------------------------------------------------------------------

create table if not exists presences (
  id                    uuid primary key default extensions.uuid_generate_v4(),
  assemblee_id          uuid not null references assemblees(id) on delete cascade,
  actionnaire_id        uuid not null references actionnaires(id) on delete restrict,

  mode                  text not null check (mode in (
                          'present',          -- physiquement présent
                          'represente',       -- par mandataire
                          'correspondance',   -- vote par correspondance (art. 29.3.3)
                          'visioconference',
                          'absent'
                        )),

  -- Mandataire : actionnaire du registre, ou tiers désigné (art. 29.3.2, qui
  -- laisse le choix du mandataire libre).
  mandataire_id         uuid references actionnaires(id) on delete restrict,
  mandataire_nom        text,
  procuration_reference text,
  procuration_document_id uuid references documents(id),

  actions               integer not null check (actions > 0),
  voix                  integer not null check (voix > 0),

  emarge_at             timestamptz,

  created_at            timestamptz not null default now(),
  created_by            uuid references utilisateurs(id),

  unique (assemblee_id, actionnaire_id),

  constraint pres_mandataire_designe check (
    mode <> 'represente' or (mandataire_id is not null or mandataire_nom is not null)
  ),
  constraint pres_pas_son_propre_mandataire check (
    mandataire_id is null or mandataire_id <> actionnaire_id
  )
);

comment on table presences is
  'Feuille de présence. Les actionnaires votant par correspondance ou par visioconférence sont réputés présents pour le quorum et la majorité (art. 29.3.4).';

create index if not exists idx_presences_assemblee  on presences (assemblee_id, mode);
create index if not exists idx_presences_mandataire on presences (mandataire_id) where mandataire_id is not null;

-- -----------------------------------------------------------------------------
-- 7. Résolutions
-- -----------------------------------------------------------------------------

create table if not exists resolutions (
  id                uuid primary key default extensions.uuid_generate_v4(),
  assemblee_id      uuid not null references assemblees(id) on delete cascade,

  numero_ordre      integer not null check (numero_ordre > 0),
  intitule          text not null,
  texte             text,

  -- Majorité exigée. La majorité simple vaut pour l'AGO (art. 30.1.2), les
  -- deux tiers pour l'AGE et les assemblées spéciales (art. 31.2, 32.2),
  -- l'unanimité pour le transfert de siège hors de l'État (art. 31.2).
  type_majorite     text not null default 'simple' check (type_majorite in (
                      'simple', 'deux_tiers', 'unanimite'
                    )),

  -- Résultat, figé à la clôture du scrutin
  voix_pour         integer,
  voix_contre       integer,
  voix_abstention   integer,
  voix_exprimees    integer,                 -- pour + contre, hors abstentions
  adoptee           boolean,

  cloture_at        timestamptz,
  cloture_par       uuid references utilisateurs(id),

  created_at        timestamptz not null default now(),

  unique (assemblee_id, numero_ordre)
);

comment on table resolutions is
  'Résolutions soumises au vote. Les bulletins blancs et abstentions ne comptent pas dans les voix exprimées (art. 30.1.2, 31.2, 32.2).';
comment on column resolutions.voix_exprimees is
  'Pour + contre. Les abstentions en sont exclues : c''est la base de calcul de la majorité.';

create index if not exists idx_resolutions_assemblee on resolutions (assemblee_id, numero_ordre);

-- -----------------------------------------------------------------------------
-- 8. Votes — saisis en séance
-- -----------------------------------------------------------------------------

create table if not exists votes (
  id              uuid primary key default extensions.uuid_generate_v4(),
  resolution_id   uuid not null references resolutions(id) on delete cascade,
  actionnaire_id  uuid not null references actionnaires(id) on delete restrict,

  sens            text not null check (sens in ('pour', 'contre', 'abstention')),
  voix            integer not null check (voix > 0),

  saisi_par       uuid not null references utilisateurs(id),
  saisi_at        timestamptz not null default now(),

  -- Un seul bulletin par titulaire du droit de vote et par résolution.
  unique (resolution_id, actionnaire_id)
);

comment on table votes is
  'Bulletins saisis en séance. Un seul par actionnaire et par résolution — contrainte d''unicité, non contrôle applicatif.';

create index if not exists idx_votes_resolution on votes (resolution_id, sens);

-- Un vote ne se retouche pas après la clôture du scrutin.
create or replace function app.verifier_vote()
returns trigger
language plpgsql
security definer
set search_path = public, app, extensions
as $$
declare
  v_assemblee_id uuid;
  v_statut_ag    text;
  v_cloture      timestamptz;
  v_voix_max     integer;
  v_mode         text;
begin
  select r.assemblee_id, r.cloture_at, a.statut
    into v_assemblee_id, v_cloture, v_statut_ag
    from resolutions r
    join assemblees a on a.id = r.assemblee_id
   where r.id = new.resolution_id;

  if v_cloture is not null then
    raise exception 'Scrutin clos : aucun bulletin ne peut plus être enregistré.'
      using errcode = 'restrict_violation';
  end if;

  if v_statut_ag <> 'ouverte' then
    raise exception 'L''assemblée n''est pas ouverte (statut « % »).', v_statut_ag
      using errcode = 'restrict_violation';
  end if;

  -- Le nombre de voix ne peut excéder celui du corps électoral figé.
  select voix into v_voix_max
    from corps_electoral
   where assemblee_id = v_assemblee_id and actionnaire_id = new.actionnaire_id;

  if v_voix_max is null then
    raise exception 'Cet actionnaire ne figure pas au corps électoral de l''assemblée.'
      using errcode = 'check_violation';
  end if;

  if new.voix > v_voix_max then
    raise exception 'Voix demandées (%) supérieures aux voix détenues (%).', new.voix, v_voix_max
      using errcode = 'check_violation';
  end if;

  -- Un actionnaire porté absent ne vote pas.
  select mode into v_mode
    from presences
   where assemblee_id = v_assemblee_id and actionnaire_id = new.actionnaire_id;

  if v_mode is null or v_mode = 'absent' then
    raise exception 'Cet actionnaire n''est ni présent, ni représenté, ni votant par correspondance.'
      using errcode = 'check_violation';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_votes_verifier on votes;
create trigger trg_votes_verifier
  before insert or update on votes
  for each row execute function app.verifier_vote();

-- -----------------------------------------------------------------------------
-- 9. Vues
-- -----------------------------------------------------------------------------

create or replace view v_assemblees as
select
  a.*,
  (select count(*) from corps_electoral c where c.assemblee_id = a.id)          as nb_inscrits,
  (select count(*) from convocations v where v.assemblee_id = a.id
     and v.statut in ('envoyee', 'remise'))                                     as nb_convoques,
  (select count(*) from convocations v where v.assemblee_id = a.id
     and v.statut in ('echec', 'non_joignable'))                                as nb_non_joignables,
  (select count(*) from presences p where p.assemblee_id = a.id
     and p.mode <> 'absent')                                                    as nb_presents,
  (select count(*) from resolutions r where r.assemblee_id = a.id)              as nb_resolutions,
  (select count(*) from resolutions r where r.assemblee_id = a.id
     and r.cloture_at is not null)                                              as nb_resolutions_closes
from assemblees a;

comment on view v_assemblees is 'Assemblées enrichies des compteurs de suivi.';

-- Suivi de la joignabilité des actionnaires : sans coordonnées, aucune
-- convocation régulière n'est possible.
create or replace view v_joignabilite as
select
  count(*)::int                                                             as total,
  count(*) filter (where email is not null and email <> '')::int             as avec_courriel,
  count(*) filter (where accord_courriel)::int                               as accord_courriel,
  count(*) filter (where telephone is not null)::int                         as avec_telephone,
  count(*) filter (where adresse is not null and adresse <> '')::int         as avec_adresse,
  count(*) filter (where
    (email is null or email = '')
    and (adresse is null or adresse = ''))::int                              as non_joignables
from actionnaires
where statut not in ('archive', 'sorti');

comment on view v_joignabilite is
  'Taux de complétude des coordonnées. Un actionnaire sans courriel ni adresse postale ne peut être convoqué que par voie de presse.';

-- -----------------------------------------------------------------------------
-- 10. Sécurité
-- -----------------------------------------------------------------------------

do $$
declare
  t text;
  roles_supabase boolean := exists (select 1 from pg_roles where rolname = 'anon');
begin
  foreach t in array array[
    'assemblees', 'corps_electoral', 'convocations', 'presences', 'resolutions', 'votes'
  ]
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    if roles_supabase then
      execute format('revoke all on public.%I from anon, authenticated', t);
    end if;
  end loop;

  if roles_supabase then
    execute 'revoke all on public.v_assemblees from anon, authenticated';
    execute 'revoke all on public.v_joignabilite from anon, authenticated';
    execute 'revoke all on sequence public.seq_numero_assemblee from anon, authenticated';
  end if;
end;
$$;
