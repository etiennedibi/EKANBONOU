-- =============================================================================
-- EKANBONOU SA — Volet association : prêts aux membres
-- =============================================================================
-- Modèle financier (décisions de l'association) :
--   - Intérêt SIMPLE sur le capital : intérêt total = capital accordé × taux.
--     Le taux est forfaitaire (appliqué une fois, pas par mois). Principal et
--     intérêt sont répartis à parts égales sur les échéances, le reste de la
--     division entière tombant sur la dernière échéance (le total est exact).
--   - Pénalité de retard = pourcentage du montant échu impayé, PAR mois de
--     retard. Elle est calculée à la volée (comme les arriérés), jamais figée.
--   - Le prêt transite par la caisse générale : décaissement = sortie,
--     remboursement = recette. Tout est append-only et tracé.
--
-- Le taux et la pénalité sont FIGÉS sur le prêt au moment de l'accord : changer
-- le paramétrage global n'altère jamais un prêt déjà consenti.
--
-- Montants en bigint FCFA. Taux en numeric (fraction : 0.05 = 5 %).
-- Idempotente.
-- =============================================================================

set lock_timeout = '3s';

-- -----------------------------------------------------------------------------
-- 1. Paramètres financiers (valeurs par défaut, une seule ligne)
-- -----------------------------------------------------------------------------

create table if not exists parametres_financiers (
  id                     boolean primary key default true check (id),  -- ligne unique
  plafond_pret_fcfa      bigint  not null default 0 check (plafond_pret_fcfa >= 0),
  duree_max_pret_mois    int     not null default 12 check (duree_max_pret_mois > 0),
  taux_interet_pret      numeric(6,4) not null default 0 check (taux_interet_pret >= 0),
  taux_penalite_retard   numeric(6,4) not null default 0 check (taux_penalite_retard >= 0),
  conditions_pret        text,
  updated_at             timestamptz not null default now(),
  updated_by             uuid references utilisateurs(id)
);

comment on table parametres_financiers is
  'Paramètres par défaut des prêts. Chaque prêt fige les valeurs qu''il utilise : ces paramètres ne sont que des défauts à l''instruction.';

insert into parametres_financiers (id) values (true) on conflict (id) do nothing;

-- -----------------------------------------------------------------------------
-- 2. Prêts
-- -----------------------------------------------------------------------------

create sequence if not exists seq_numero_pret start 1;

create table if not exists prets (
  id                   uuid primary key default extensions.uuid_generate_v4(),
  numero               text not null unique,             -- PRET-2026-000001

  actionnaire_id       uuid not null references actionnaires(id) on delete restrict,
  objet                text,                             -- motif de la demande
  montant_demande_fcfa bigint not null check (montant_demande_fcfa > 0),

  -- Cycle de vie : demande → approuve → decaisse ; ou rejete / annule.
  -- « en retard » et « soldé » sont DÉRIVÉS (cf. v_pret_situation), pas stockés.
  statut               text not null default 'demande' check (statut in (
                         'demande', 'approuve', 'decaisse', 'rejete', 'annule'
                       )),

  -- Renseignés à l'accord.
  montant_accorde_fcfa bigint check (montant_accorde_fcfa >= 0),
  duree_mois           int check (duree_mois > 0),
  taux_interet         numeric(6,4) check (taux_interet >= 0),      -- figé
  taux_penalite        numeric(6,4) check (taux_penalite >= 0),     -- figé
  interet_total_fcfa   bigint check (interet_total_fcfa >= 0),
  montant_total_du_fcfa bigint check (montant_total_du_fcfa >= 0),  -- capital + intérêt

  date_demande         date not null default current_date,
  date_decision        date,
  decide_par           uuid references utilisateurs(id),
  motif_rejet          text,

  date_decaissement    date,
  date_premiere_echeance date,
  decaisse_par         uuid references utilisateurs(id),
  operation_caisse_id  uuid references operations_caisse(id),       -- sortie de décaissement

  saisi_par            uuid references utilisateurs(id),
  created_at           timestamptz not null default now(),

  -- Cohérence : un prêt décaissé porte ses conditions et son échéancier.
  constraint pret_accord_complet check (
    statut <> 'decaisse' or (
      montant_accorde_fcfa is not null and duree_mois is not null and
      taux_interet is not null and montant_total_du_fcfa is not null and
      date_decaissement is not null and date_premiere_echeance is not null
    )
  ),
  constraint pret_rejet_motive check (statut <> 'rejete' or motif_rejet is not null)
);

comment on table prets is
  'Prêts consentis aux membres. Le décaissement génère un échéancier immuable et une sortie de caisse.';

create index if not exists idx_prets_actionnaire on prets (actionnaire_id, date_demande desc);
create index if not exists idx_prets_statut on prets (statut);

create or replace function app.numeroter_pret()
returns trigger language plpgsql as $$
begin
  if new.numero is null or new.numero = '' then
    new.numero := 'PRET-' || to_char(coalesce(new.date_demande, current_date), 'YYYY') || '-'
                  || lpad(nextval('seq_numero_pret')::text, 6, '0');
  end if;
  return new;
end;
$$;

drop trigger if exists trg_prets_numero on prets;
create trigger trg_prets_numero before insert on prets
  for each row execute function app.numeroter_pret();

-- -----------------------------------------------------------------------------
-- 3. Échéancier — généré au décaissement, immuable ensuite
-- -----------------------------------------------------------------------------

create table if not exists echeances_pret (
  id             uuid primary key default extensions.uuid_generate_v4(),
  pret_id        uuid not null references prets(id) on delete restrict,
  numero_echeance int  not null,
  date_echeance  date not null,
  principal_fcfa bigint not null check (principal_fcfa >= 0),
  interet_fcfa   bigint not null check (interet_fcfa >= 0),
  montant_fcfa   bigint not null check (montant_fcfa > 0),
  created_at     timestamptz not null default now(),

  unique (pret_id, numero_echeance)
);

comment on table echeances_pret is
  'Échéancier de remboursement. Généré au décaissement, jamais modifié : le paiement se suit par imputation des remboursements (cf. app.echeancier_pret).';

create index if not exists idx_echeances_pret on echeances_pret (pret_id, numero_echeance);

drop trigger if exists trg_echeances_no_update on echeances_pret;
create trigger trg_echeances_no_update before update on echeances_pret
  for each row execute function app.interdire_modification();

-- -----------------------------------------------------------------------------
-- 4. Remboursements — append-only
-- -----------------------------------------------------------------------------

create sequence if not exists seq_numero_remboursement start 1;

create table if not exists remboursements_pret (
  id                  uuid primary key default extensions.uuid_generate_v4(),
  numero_recu         text not null unique,             -- REM-2026-000001

  pret_id             uuid not null references prets(id) on delete restrict,
  montant_fcfa        bigint not null check (montant_fcfa > 0),
  date_remboursement  date not null,
  mode                text not null default 'especes' check (mode in (
                        'especes', 'mobile_money', 'virement', 'cheque', 'autre'
                      )),
  observation         text,

  operation_caisse_id uuid references operations_caisse(id),   -- recette liée

  statut              text not null default 'actif' check (statut in ('actif', 'annule')),
  annule_motif        text,
  annule_at           timestamptz,
  annule_par          uuid references utilisateurs(id),

  saisi_par           uuid references utilisateurs(id),
  created_at          timestamptz not null default now(),

  constraint remboursement_annule_motive check (statut <> 'annule' or annule_motif is not null)
);

comment on table remboursements_pret is
  'Remboursements de prêt. Partiels et multiples admis. Annulation par statut + recette de caisse inverse, jamais suppression.';

create index if not exists idx_remboursements_pret on remboursements_pret (pret_id, date_remboursement desc);
create index if not exists idx_remboursements_actifs on remboursements_pret (pret_id) where statut = 'actif';

create or replace function app.numeroter_remboursement()
returns trigger language plpgsql as $$
begin
  if new.numero_recu is null or new.numero_recu = '' then
    new.numero_recu := 'REM-' || to_char(new.date_remboursement, 'YYYY') || '-'
                       || lpad(nextval('seq_numero_remboursement')::text, 6, '0');
  end if;
  return new;
end;
$$;

drop trigger if exists trg_remboursements_numero on remboursements_pret;
create trigger trg_remboursements_numero before insert on remboursements_pret
  for each row execute function app.numeroter_remboursement();

drop trigger if exists trg_remboursements_no_delete on remboursements_pret;
create trigger trg_remboursements_no_delete before delete on remboursements_pret
  for each row execute function app.interdire_modification();

-- -----------------------------------------------------------------------------
-- 5. Fonctions de calcul
-- -----------------------------------------------------------------------------

-- Échéancier théorique d'un prêt (intérêt simple, parts égales, reste sur la
-- dernière échéance). Fonction pure : sert au décaissement ET à la simulation.
create or replace function app.calculer_echeancier(
  p_montant bigint, p_taux numeric, p_duree int, p_date_premiere date
)
returns table (
  numero_echeance int, date_echeance date,
  principal_fcfa bigint, interet_fcfa bigint, montant_fcfa bigint
)
language plpgsql immutable as $$
declare
  v_int_total   bigint := round(p_montant * p_taux)::bigint;
  v_princ_base  bigint := p_montant / p_duree;
  v_int_base    bigint := v_int_total / p_duree;
  v_princ_reste bigint := p_montant - v_princ_base * p_duree;
  v_int_reste   bigint := v_int_total - v_int_base * p_duree;
  i int; v_p bigint; v_i bigint;
begin
  for i in 1..p_duree loop
    v_p := v_princ_base + case when i = p_duree then v_princ_reste else 0 end;
    v_i := v_int_base   + case when i = p_duree then v_int_reste   else 0 end;
    numero_echeance := i;
    date_echeance   := (p_date_premiere + ((i - 1) || ' month')::interval)::date;
    principal_fcfa  := v_p;
    interet_fcfa    := v_i;
    montant_fcfa    := v_p + v_i;
    return next;
  end loop;
end;
$$;

-- État détaillé de l'échéancier d'un prêt à une date : imputation des
-- remboursements (les plus anciennes échéances d'abord) et pénalité de retard.
create or replace function app.echeancier_pret(p_pret uuid, p_as_of date default current_date)
returns table (
  numero_echeance int, date_echeance date,
  principal_fcfa bigint, interet_fcfa bigint, montant_fcfa bigint,
  paye_fcfa bigint, restant_fcfa bigint, penalite_fcfa bigint, statut text
)
language plpgsql stable as $$
declare
  v_taux_pen numeric;
  v_paye     bigint;
  r record;
  v_cum      bigint := 0;
  v_cum_prec bigint := 0;
  v_alloue   bigint;
  v_restant  bigint;
  v_mois     int;
begin
  select p.taux_penalite into v_taux_pen from prets p where p.id = p_pret;
  -- Colonnes qualifiées : les paramètres OUT (montant_fcfa…) portent les mêmes
  -- noms que des colonnes, ce qui rendrait une référence nue ambiguë.
  select coalesce(sum(rp.montant_fcfa), 0) into v_paye
    from remboursements_pret rp where rp.pret_id = p_pret and rp.statut = 'actif';

  for r in select e.numero_echeance, e.date_echeance, e.principal_fcfa, e.interet_fcfa, e.montant_fcfa
             from echeances_pret e where e.pret_id = p_pret
             order by e.numero_echeance loop
    v_cum_prec := v_cum;
    v_cum := v_cum + r.montant_fcfa;
    v_alloue  := greatest(0, least(v_paye, v_cum) - v_cum_prec);   -- part imputée à cette échéance
    v_restant := r.montant_fcfa - v_alloue;

    penalite_fcfa := 0;
    if v_restant > 0 and r.date_echeance < p_as_of then
      v_mois := greatest(1, (extract(year from age(p_as_of, r.date_echeance)) * 12
                             + extract(month from age(p_as_of, r.date_echeance)))::int);
      penalite_fcfa := round(v_restant * coalesce(v_taux_pen, 0) * v_mois)::bigint;
    end if;

    numero_echeance := r.numero_echeance;
    date_echeance   := r.date_echeance;
    principal_fcfa  := r.principal_fcfa;
    interet_fcfa    := r.interet_fcfa;
    montant_fcfa    := r.montant_fcfa;
    paye_fcfa       := v_alloue;
    restant_fcfa    := v_restant;
    statut := case
      when v_restant <= 0 then 'paye'
      when v_alloue > 0 then 'partiel'
      when r.date_echeance < p_as_of then 'en_retard'
      else 'a_venir' end;
    return next;
  end loop;
end;
$$;

comment on function app.echeancier_pret(uuid, date) is
  'Échéancier d''un prêt avec imputation des remboursements et pénalité de retard, calculés à p_as_of.';

-- -----------------------------------------------------------------------------
-- 6. Vue de situation des prêts
-- -----------------------------------------------------------------------------

create or replace view v_pret_situation as
select
  p.id            as pret_id,
  p.numero,
  p.actionnaire_id,
  a.matricule,
  a.nom,
  a.prenoms,
  a.raison_sociale,
  p.statut,
  p.objet,
  p.montant_demande_fcfa,
  p.montant_accorde_fcfa,
  p.duree_mois,
  p.taux_interet,
  p.interet_total_fcfa,
  p.montant_total_du_fcfa,
  p.date_demande,
  p.date_decaissement,
  coalesce(e.penalite, 0)                              as penalite_fcfa,
  coalesce(p.montant_total_du_fcfa, 0) - coalesce(e.restant, 0) as total_rembourse_fcfa,
  coalesce(e.restant, 0) + coalesce(e.penalite, 0)     as solde_fcfa,
  coalesce(e.en_retard, 0)                             as echeances_en_retard,
  e.prochaine_echeance,
  case
    when p.statut in ('demande', 'approuve', 'rejete', 'annule') then p.statut
    when coalesce(e.restant, 0) + coalesce(e.penalite, 0) <= 0 then 'solde'
    when coalesce(e.en_retard, 0) > 0 then 'en_retard'
    else 'en_cours'
  end as etat
from prets p
join actionnaires a on a.id = p.actionnaire_id
left join lateral (
  select
    coalesce(sum(restant_fcfa), 0)                        as restant,
    coalesce(sum(penalite_fcfa), 0)                       as penalite,
    count(*) filter (where statut = 'en_retard')          as en_retard,
    min(date_echeance) filter (where restant_fcfa > 0)    as prochaine_echeance
  from app.echeancier_pret(p.id, current_date)
) e on p.statut = 'decaisse';

comment on view v_pret_situation is
  'Situation par prêt : dû, remboursé, pénalité, solde, retard et état dérivé (en_cours/en_retard/solde/…).';

-- -----------------------------------------------------------------------------
-- 7. Sécurité
-- -----------------------------------------------------------------------------

do $$
declare
  t text;
  roles_supabase boolean := exists (select 1 from pg_roles where rolname = 'anon');
begin
  foreach t in array array[
    'parametres_financiers', 'prets', 'echeances_pret', 'remboursements_pret'
  ]
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    if roles_supabase then
      execute format('revoke all on public.%I from anon, authenticated', t);
    end if;
  end loop;

  if roles_supabase then
    execute 'revoke all on public.v_pret_situation from anon, authenticated';
    execute 'revoke all on sequence public.seq_numero_pret from anon, authenticated';
    execute 'revoke all on sequence public.seq_numero_remboursement from anon, authenticated';
  end if;
end;
$$;
