-- =============================================================================
-- EKANBONOU SA — Dividendes
-- =============================================================================
-- Règles issues des STATUTS DU 4 JUILLET, titre VII, article 35.
--
--   35.2  Sur le bénéfice net diminué des pertes antérieures, l'assemblée
--         prélève DANS L'ORDRE :
--           1. dix pour cent pour la réserve légale, jusqu'à ce que ce fonds
--              atteigne LE CINQUIÈME du capital social — soit 10 000 000 FCFA
--              pour un capital de 50 000 000. Le prélèvement reprend si la
--              réserve redescend sous cette fraction ;
--           2. les réserves facultatives décidées par l'assemblée ;
--           3. le report à nouveau.
--         Le surplus est attribué aux actionnaires.
--
--   35.3  Bénéfice distribuable = bénéfice net − pertes antérieures − réserves
--         légales et statutaires + report bénéficiaire.
--         INTERDICTION ABSOLUE : aucune attribution si les capitaux propres
--         sont, ou deviendraient, inférieurs au capital augmenté des réserves
--         non distribuables. Une distribution faite en violation de cette règle
--         est un dividende fictif.
--
--   35.4  À chaque action est attaché un droit au dividende proportionnel à la
--         quotité du capital qu'elle représente. La mise en paiement doit
--         intervenir dans un DÉLAI MAXIMUM DE NEUF MOIS après la clôture de
--         l'exercice, sauf prolongation judiciaire.
--
-- Idempotente.
-- =============================================================================

set lock_timeout = '3s';

create sequence if not exists seq_numero_distribution start 1;

-- -----------------------------------------------------------------------------
-- 1. Campagnes de distribution
-- -----------------------------------------------------------------------------

create table if not exists distributions (
  id                        uuid primary key default extensions.uuid_generate_v4(),
  numero                    text not null unique,          -- DIV-2026-001

  exercice                  integer not null,
  date_cloture_exercice     date not null,

  -- L'assemblée qui décide. Aucune distribution ne peut être validée sans une
  -- résolution d'AGO adoptée : à défaut, le dividende est fictif.
  assemblee_id              uuid references assemblees(id),
  resolution_id             uuid references resolutions(id),

  -- --- Éléments comptables, saisis par la Direction Financière -------------
  benefice_net_fcfa               bigint not null,
  pertes_anterieures_fcfa         bigint not null default 0 check (pertes_anterieures_fcfa >= 0),
  report_beneficiaire_fcfa        bigint not null default 0 check (report_beneficiaire_fcfa >= 0),
  reserve_legale_existante_fcfa   bigint not null default 0 check (reserve_legale_existante_fcfa >= 0),
  capitaux_propres_fcfa           bigint not null,
  reserves_non_distribuables_fcfa bigint not null default 0 check (reserves_non_distribuables_fcfa >= 0),

  -- --- Prélèvements, dans l'ordre de l'article 35.2 -------------------------
  dotation_reserve_legale_fcfa    bigint not null default 0 check (dotation_reserve_legale_fcfa >= 0),
  reserves_facultatives_fcfa      bigint not null default 0 check (reserves_facultatives_fcfa >= 0),
  report_a_nouveau_fcfa           bigint not null default 0 check (report_a_nouveau_fcfa >= 0),

  benefice_distribuable_fcfa      bigint not null default 0,
  montant_distribue_fcfa          bigint not null default 0 check (montant_distribue_fcfa >= 0),

  -- --- Répartition ----------------------------------------------------------
  -- Le dividende par action est un ENTIER de FCFA : le franc CFA n'a pas de
  -- subdivision. Le reliquat de la division est reporté à nouveau, de sorte que
  -- la somme des lignes plus le reliquat égale exactement le montant voté.
  date_arrete_registre      date not null,
  actions_reparties         integer,
  dividende_par_action_fcfa bigint check (dividende_par_action_fcfa >= 0),
  montant_reparti_fcfa      bigint check (montant_reparti_fcfa >= 0),
  reliquat_fcfa             bigint check (reliquat_fcfa >= 0),

  -- Retenue à la source. Le taux applicable relève de la fiscalité ivoirienne
  -- et doit être confirmé par le conseil fiscal de la société : il est donc
  -- saisi, jamais présumé.
  taux_retenue_source       numeric(5, 4) not null default 0
                              check (taux_retenue_source >= 0 and taux_retenue_source < 1),

  date_paiement             date,

  statut                    text not null default 'projet' check (statut in (
                              'projet',     -- éléments comptables en saisie
                              'calculee',   -- répartition calculée, en attente de validation
                              'validee',    -- validée, prête au paiement
                              'payee',
                              'annulee'
                            )),

  -- --- Validation à deux ----------------------------------------------------
  soumis_par                uuid references utilisateurs(id),
  soumis_at                 timestamptz,
  valide_par                uuid references utilisateurs(id),
  valide_at                 timestamptz,
  motif_rejet               text,

  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now(),
  created_by                uuid references utilisateurs(id),

  unique (exercice),

  -- Séparation des pouvoirs : celui qui saisit les éléments comptables ne
  -- valide pas la distribution.
  constraint dist_validateur_distinct check (
    valide_par is null or soumis_par is null or valide_par <> soumis_par
  ),
  constraint dist_validee_exige_validateur check (
    statut not in ('validee', 'payee') or valide_par is not null
  ),

  -- Une distribution validée doit s'adosser à une résolution d'assemblée.
  constraint dist_validee_exige_resolution check (
    statut not in ('validee', 'payee') or resolution_id is not null
  ),

  -- Bouclage de la répartition : montant voté = réparti + reliquat.
  constraint dist_repartition_bouclee check (
    montant_reparti_fcfa is null
    or reliquat_fcfa is null
    or montant_reparti_fcfa + reliquat_fcfa = montant_distribue_fcfa
  ),

  -- Le reliquat est par construction inférieur au nombre d'actions.
  constraint dist_reliquat_borne check (
    reliquat_fcfa is null or actions_reparties is null or reliquat_fcfa < actions_reparties
  ),

  -- Le montant distribué ne peut excéder le bénéfice distribuable.
  constraint dist_montant_borne check (montant_distribue_fcfa <= benefice_distribuable_fcfa),

  -- Article 35.4 : mise en paiement dans les neuf mois de la clôture.
  constraint dist_delai_paiement check (
    date_paiement is null or date_paiement <= date_cloture_exercice + interval '9 months'
  )
);

comment on table distributions is
  'Campagnes de distribution de dividendes. Règles de l''article 35 des statuts.';
comment on column distributions.reliquat_fcfa is
  'Reste de la division entière du montant voté par le nombre d''actions. Reporté à nouveau : la somme des lignes plus le reliquat égale exactement le montant voté.';
comment on column distributions.taux_retenue_source is
  'Taux de retenue à la source. Relève de la fiscalité ivoirienne : saisi, jamais présumé.';

create index if not exists idx_distributions_statut   on distributions (statut, exercice desc);
create index if not exists idx_distributions_exercice on distributions (exercice desc);

create or replace function app.numeroter_distribution()
returns trigger
language plpgsql
as $$
begin
  if new.numero is null or new.numero = '' then
    new.numero := 'DIV-' || new.exercice::text || '-'
                  || lpad(nextval('seq_numero_distribution')::text, 3, '0');
  end if;
  return new;
end;
$$;

drop trigger if exists trg_distributions_numero on distributions;
create trigger trg_distributions_numero
  before insert on distributions
  for each row execute function app.numeroter_distribution();

drop trigger if exists trg_distributions_touch on distributions;
create trigger trg_distributions_touch
  before update on distributions
  for each row execute function app.touch_updated_at();

-- -----------------------------------------------------------------------------
-- 2. Lignes de dividende
-- -----------------------------------------------------------------------------

create table if not exists dividendes (
  id                  uuid primary key default extensions.uuid_generate_v4(),
  distribution_id     uuid not null references distributions(id) on delete cascade,
  actionnaire_id      uuid not null references actionnaires(id) on delete restrict,

  actions             integer not null check (actions > 0),
  montant_brut_fcfa   bigint not null check (montant_brut_fcfa >= 0),
  retenue_source_fcfa bigint not null default 0 check (retenue_source_fcfa >= 0),
  montant_net_fcfa    bigint not null check (montant_net_fcfa >= 0),

  statut              text not null default 'a_payer' check (statut in (
                        'a_payer', 'paye', 'en_attente', 'impaye'
                      )),
  date_paiement       date,
  reference_paiement  text,
  motif_non_paiement  text,

  created_at          timestamptz not null default now(),

  unique (distribution_id, actionnaire_id),

  constraint div_net_coherent check (montant_net_fcfa = montant_brut_fcfa - retenue_source_fcfa),
  constraint div_paye_reference check (statut <> 'paye' or reference_paiement is not null)
);

comment on table dividendes is
  'Ligne de dividende par actionnaire. La somme des montants bruts doit égaler le montant réparti de la campagne.';

create index if not exists idx_dividendes_distribution on dividendes (distribution_id, statut);
create index if not exists idx_dividendes_actionnaire  on dividendes (actionnaire_id);

-- -----------------------------------------------------------------------------
-- 3. Invariant de bouclage
-- -----------------------------------------------------------------------------
-- La somme des lignes doit égaler le montant réparti, au franc près. Un écart
-- d'un seul franc signale une erreur d'arrondi : le contrôle est donc exact,
-- et il s'exécute à la validation, quand la répartition est censée être figée.

create or replace function app.verifier_bouclage_dividendes()
returns trigger
language plpgsql
security definer
set search_path = public, app, extensions
as $$
declare
  v_somme     bigint;
  v_attendu   bigint;
begin
  if new.statut not in ('validee', 'payee') then
    return new;
  end if;
  if old.statut in ('validee', 'payee') then
    return new;
  end if;

  select coalesce(sum(montant_brut_fcfa), 0) into v_somme
    from dividendes where distribution_id = new.id;

  v_attendu := coalesce(new.montant_reparti_fcfa, 0);

  if v_somme <> v_attendu then
    raise exception
      'Bouclage rompu : somme des lignes % FCFA, montant réparti % FCFA (écart de %).',
      v_somme, v_attendu, v_somme - v_attendu
      using errcode = 'check_violation';
  end if;

  -- Article 35.3 : interdiction de distribuer si les capitaux propres
  -- deviennent inférieurs au capital augmenté des réserves non distribuables.
  if new.capitaux_propres_fcfa - new.montant_distribue_fcfa
     < (select capital_fcfa from societe limit 1) + new.reserves_non_distribuables_fcfa
  then
    raise exception
      'Distribution interdite : les capitaux propres tomberaient sous le capital augmenté des réserves non distribuables (statuts, art. 35.3).'
      using errcode = 'check_violation';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_distributions_bouclage on distributions;
create trigger trg_distributions_bouclage
  before update on distributions
  for each row execute function app.verifier_bouclage_dividendes();

-- Une campagne validée fige ses lignes : ni ajout, ni retrait, ni modification
-- de montant. Seul le suivi du paiement reste ouvert.
create or replace function app.proteger_lignes_dividende()
returns trigger
language plpgsql
security definer
set search_path = public, app, extensions
as $$
declare
  v_statut text;
  v_id     uuid := coalesce(new.distribution_id, old.distribution_id);
begin
  select statut into v_statut from distributions where id = v_id;

  if v_statut in ('validee', 'payee') then
    if tg_op = 'DELETE' then
      raise exception 'Campagne validée : aucune ligne de dividende ne peut être retirée.'
        using errcode = 'restrict_violation';
    end if;
    if tg_op = 'INSERT' then
      raise exception 'Campagne validée : aucune ligne de dividende ne peut être ajoutée.'
        using errcode = 'restrict_violation';
    end if;
    if new.montant_brut_fcfa <> old.montant_brut_fcfa
       or new.actions <> old.actions
       or new.montant_net_fcfa <> old.montant_net_fcfa then
      raise exception 'Campagne validée : les montants ne peuvent plus être modifiés.'
        using errcode = 'restrict_violation';
    end if;
  end if;

  return coalesce(new, old);
end;
$$;

drop trigger if exists trg_dividendes_proteger on dividendes;
create trigger trg_dividendes_proteger
  before insert or update or delete on dividendes
  for each row execute function app.proteger_lignes_dividende();

-- Protéger les lignes ne suffit pas : supprimer la campagne les emporterait en
-- cascade. Une distribution validée ou payée engage la société envers ses
-- actionnaires — elle s'annule par un changement de statut motivé, jamais par
-- une suppression.
create or replace function app.proteger_distribution()
returns trigger
language plpgsql
as $$
begin
  if old.statut in ('validee', 'payee') then
    raise exception
      'Distribution % (%) : une campagne validée ou payée ne peut être supprimée. Portez son statut à « annulee » avec un motif.',
      old.numero, old.statut
      using errcode = 'restrict_violation';
  end if;
  return old;
end;
$$;

drop trigger if exists trg_distributions_no_delete on distributions;
create trigger trg_distributions_no_delete
  before delete on distributions
  for each row execute function app.proteger_distribution();

-- -----------------------------------------------------------------------------
-- 4. Calcul de la réserve légale (art. 35.2)
-- -----------------------------------------------------------------------------

create or replace function app.dotation_reserve_legale(
  p_benefice_net bigint,
  p_pertes_anterieures bigint,
  p_reserve_existante bigint
)
returns bigint
language plpgsql
stable
as $$
declare
  v_base     bigint;
  v_plafond  bigint;
  v_manque   bigint;
begin
  -- Le prélèvement porte sur le bénéfice net diminué des pertes antérieures.
  v_base := greatest(p_benefice_net - p_pertes_anterieures, 0);
  if v_base = 0 then
    return 0;
  end if;

  -- Plafond : un cinquième du capital social.
  select capital_fcfa / 5 into v_plafond from societe limit 1;

  v_manque := greatest(v_plafond - p_reserve_existante, 0);
  if v_manque = 0 then
    return 0;   -- la réserve légale est déjà au plafond
  end if;

  -- Dix pour cent de la base, sans dépasser ce qui manque au plafond.
  return least(v_base / 10, v_manque);
end;
$$;

comment on function app.dotation_reserve_legale(bigint, bigint, bigint) is
  'Dotation à la réserve légale : 10 % du bénéfice net diminué des pertes, plafonnée au cinquième du capital (statuts art. 35.2).';

-- -----------------------------------------------------------------------------
-- 5. Vues
-- -----------------------------------------------------------------------------

create or replace view v_distributions as
select
  d.*,
  (select count(*) from dividendes l where l.distribution_id = d.id)                    as nb_beneficiaires,
  (select coalesce(sum(montant_brut_fcfa), 0) from dividendes l
    where l.distribution_id = d.id)                                                     as total_brut_fcfa,
  (select coalesce(sum(montant_net_fcfa), 0) from dividendes l
    where l.distribution_id = d.id)                                                     as total_net_fcfa,
  (select coalesce(sum(retenue_source_fcfa), 0) from dividendes l
    where l.distribution_id = d.id)                                                     as total_retenue_fcfa,
  (select count(*) from dividendes l where l.distribution_id = d.id and l.statut = 'paye') as nb_payes,
  a.numero as assemblee_numero,
  r.numero_ordre as resolution_numero,
  r.adoptee as resolution_adoptee,
  us.nom_complet as soumis_par_nom,
  uv.nom_complet as valide_par_nom
from distributions d
left join assemblees a   on a.id = d.assemblee_id
left join resolutions r  on r.id = d.resolution_id
left join utilisateurs us on us.id = d.soumis_par
left join utilisateurs uv on uv.id = d.valide_par;

comment on view v_distributions is 'Campagnes enrichies des totaux effectivement répartis.';

-- -----------------------------------------------------------------------------
-- 6. Sécurité
-- -----------------------------------------------------------------------------

do $$
declare
  t text;
  roles_supabase boolean := exists (select 1 from pg_roles where rolname = 'anon');
begin
  foreach t in array array['distributions', 'dividendes'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    if roles_supabase then
      execute format('revoke all on public.%I from anon, authenticated', t);
    end if;
  end loop;

  if roles_supabase then
    execute 'revoke all on public.v_distributions from anon, authenticated';
    execute 'revoke all on sequence public.seq_numero_distribution from anon, authenticated';
  end if;
end;
$$;
