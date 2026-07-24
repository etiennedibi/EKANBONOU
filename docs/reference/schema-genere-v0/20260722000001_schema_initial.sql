-- =====================================================================================
-- Migration 20260722000001 : schema initial Ekanbonou SA
-- -------------------------------------------------------------------------------------
-- PROBLEME
--   Ekanbonou SA (societe anonyme de droit OHADA, Benin) doit tenir un registre des
--   titres nominatifs opposable (art. 744-1, 746-1, 746-2 AUSCGIE), calculer des
--   participations et des dividendes exacts, organiser ses assemblees generales et
--   produire des documents legaux. Aucun de ces objets ne tolere une donnee mutable
--   en place : le registre doit etre continu, signe, non reordonnable et auditable.
--
-- SOLUTION
--   1. Un GRAND LIVRE DE TITRES append-only en partie double (registry.movements /
--      registry.movement_lines) sur des comptes-titres. La position d un actionnaire
--      n est jamais stockee comme verite : elle est derivee par agregation, mise en
--      cache dans une vue materialisee et verifiee par une fonction d invariant.
--   2. Bitemporalite stricte : operation_date (acte) <= effective_date (inscription
--      en compte, qui opere le transfert de propriete) et recorded_at (temps de
--      transaction). Toute correction est une CONTRE-PASSATION, jamais un UPDATE.
--   3. Numero d ordre continu par societe (art. 746-1 6°) + chainage de hachage
--      SHA-256 sur les mouvements et sur le journal d audit.
--   4. Separation des schemas : la Data API Supabase n expose que `public`, laisse
--      volontairement vide ici. Les schemas metier ne sont accessibles que par le
--      backend NestJS (connexion Postgres directe) ou par des vues publiques ajoutees
--      dans une migration ulterieure.
--   5. RLS activee et FORCEE sur toutes les tables, SANS policy : le comportement par
--      defaut est donc DENY. Les policies sont posees par la migration RLS dediee.
--
-- IDEMPOTENTE : rejouable sans erreur (CREATE ... IF NOT EXISTS, CREATE OR REPLACE,
--               DROP TRIGGER IF EXISTS ... CREATE TRIGGER, ON CONFLICT DO NOTHING).
--
-- CONVENTIONS
--   - Identifiants de code et de base en anglais, commentaires en francais.
--   - snake_case, tables au pluriel, referentiels dans le schema `ref`.
--   - PK uuid v4 `gen_random_uuid()` + identifiant metier lisible la ou un document
--     legal doit le porter (parties.party_ref, movements.movement_ref).
--   - Horodatage `timestamptz` systematique + created_at / updated_at / created_by /
--     updated_by.
--   - MONTANTS : `bigint` en unites entieres de XOF, suffixe `_xof`. Justification :
--     le franc CFA BCEAO a un exposant decimal 0 (pas de centime) et l AUSCGIE impose
--     un montant nominal « exprime en nombre entier » (art. 387 et 750). Un
--     numeric(20,2) introduirait deux decimales juridiquement inexistantes et une
--     tentation d arrondi. Aucun float/double dans tout le schema.
--   - Domaines de valeurs : varchar + CHECK, ou table `ref_*`. AUCUN type ENUM
--     Postgres (voir docs/02-modele-donnees.md, section « Enums vs CHECK »).
-- =====================================================================================

-- Bornes d execution : CLAUDE.md § Migrations impose `set lock_timeout` en tete de
-- CHAQUE migration. Un ALTER TABLE sans borne d attente s empile derriere une
-- transaction longue et fait tomber toutes les requetes suivantes. Ce fichier est
-- explicitement rejouable et execute des ALTER TABLE ADD CONSTRAINT ainsi que
-- 90+ ALTER TABLE ... ENABLE/FORCE ROW LEVEL SECURITY, tous preneurs d ACCESS EXCLUSIVE.
set lock_timeout      = '3s';
set statement_timeout = '0';
set client_min_messages = warning;
set search_path = public, extensions;

-- =====================================================================================
-- 0. EXTENSIONS
-- =====================================================================================
create extension if not exists pgcrypto   with schema extensions;  -- digest(), hmac()
create extension if not exists btree_gist with schema extensions;  -- EXCLUDE (uuid =, range &&)
create extension if not exists pg_trgm    with schema extensions;  -- recherche floue sur les noms
create extension if not exists unaccent   with schema extensions;  -- normalisation des noms

-- =====================================================================================
-- 1. SCHEMAS
-- =====================================================================================
create schema if not exists app;        -- fonctions helper (RLS, utilitaires)
create schema if not exists ref;        -- referentiels stables
create schema if not exists authz;      -- identites applicatives, roles, permissions
create schema if not exists core;       -- societe, capital, actionnaires (parties)
create schema if not exists registry;   -- registre des titres nominatifs (ledger)
create schema if not exists dividend;   -- distributions et paiements
create schema if not exists assembly;   -- assemblees generales, votes, PV
create schema if not exists docs;       -- documents generes et televerses
create schema if not exists notify;     -- notifications e-mail / SMS
create schema if not exists audit;      -- journaux append-only chaines

comment on schema app      is 'Fonctions helper transverses (contexte utilisateur, RLS, utilitaires immuables).';
comment on schema ref      is 'Referentiels stables et peu volumineux (pays, devises, types de piece, banques).';
comment on schema authz    is 'Identites applicatives, roles, permissions, delegations. Jamais expose a la Data API.';
comment on schema core     is 'Societe emettrice, parametres statutaires, capital, actionnaires et leurs attributs.';
comment on schema registry is 'Registre des titres nominatifs : ledger append-only en partie double (art. 746-1 AUSCGIE).';
comment on schema dividend is 'Moteur de dividendes : affectation du resultat, distributions, lignes, paiements, exports.';
comment on schema assembly is 'Assemblees generales : convocations, presence, procurations, scrutins, proces-verbaux.';
comment on schema docs     is 'Referentiel documentaire : documents generes et televerses, empreintes, retention.';
comment on schema notify   is 'Notifications multicanal (e-mail, SMS) : gabarits, preferences, envois, livraisons.';
comment on schema audit    is 'Journaux append-only chaines par hachage : evenements metier et evenements de connexion.';

-- =====================================================================================
-- 2. HELPERS DE BASE (independants des tables)
-- =====================================================================================

-- unaccent() n est pas IMMUTABLE : on fige le dictionnaire pour pouvoir indexer et
-- generer des colonnes de recherche.
do $wrap$
declare v_schema text;
begin
  select n.nspname into v_schema
    from pg_extension e join pg_namespace n on n.oid = e.extnamespace
   where e.extname = 'unaccent';
  execute format(
    $f$create or replace function app.immutable_unaccent(p_text text)
       returns text language sql immutable parallel safe strict as
       $q$ select %I.unaccent(%L::regdictionary, p_text) $q$;$f$,
    v_schema, v_schema || '.unaccent');
end
$wrap$;

comment on function app.immutable_unaccent(text) is
  'Enveloppe IMMUTABLE de unaccent(), requise pour les colonnes generees et les index trigram.';

-- Normalisation de recherche : minuscules, sans accent, espaces compactes.
create or replace function app.searchable(p_text text)
returns text language sql immutable parallel safe as
$$ select nullif(regexp_replace(lower(app.immutable_unaccent(coalesce(p_text, ''))), '\s+', ' ', 'g'), '') $$;

comment on function app.searchable(text) is
  'Forme normalisee (minuscule, sans accent, espaces compactes) utilisee par les index de recherche.';

-- Identite de l appelant. DEUX sources, CHACUNE gardee par le role de connexion.
--   1. `request.jwt.claims`->>'sub' : depose par PostgREST apres verification de la
--      signature du jeton. ATTENTION : cote base, c est un GUC de session ORDINAIRE.
--      Sa signature n est PAS verifiee par PostgreSQL. Toute session pouvant executer
--      cette fonction pourrait donc usurper une identite par
--      `SET request.jwt.claims = '{"sub":"...","aal":"aal2"}'`. Il n est par consequent
--      honore QUE si la connexion arrive effectivement par PostgREST (roles
--      authenticator / authenticated / anon / service_role) ou par un superutilisateur.
--   2. `app.user_id` : GUC pose par SET LOCAL, honore QUE pour le role backend dedie
--      (app_backend) ou un superutilisateur (migration, job psql).
-- Poser LES DEUX dans la meme session est refuse : c est la signature d une tentative
-- de confusion de contexte, jamais un usage legitime.
-- Aucun `exception when others` : un contexte illisible doit REMONTER, pas ouvrir la
-- porte en renvoyant NULL (fail-closed, CLAUDE.md § 5 invariant 12).
create or replace function app.current_user_id()
returns uuid language plpgsql stable security definer set search_path = '' as
$$
declare v_raw text; v_claims text; v_postgrest boolean; v_backend boolean;
begin
  v_claims := nullif(current_setting('request.jwt.claims', true), '');
  v_raw    := nullif(current_setting('app.user_id', true), '');

  if v_claims is not null and v_raw is not null then
    raise exception
      'Contexte d appelant ambigu : request.jwt.claims ET app.user_id sont tous deux positionnes dans la meme session.'
      using errcode = 'insufficient_privilege';
  end if;

  select exists (select 1 from pg_catalog.pg_roles r
                  where r.rolname = current_user
                    and (r.rolname in ('authenticator','authenticated','anon','service_role')
                         or r.rolsuper)),
         exists (select 1 from pg_catalog.pg_roles r
                  where r.rolname = current_user
                    and (r.rolname = 'app_backend' or r.rolsuper))
    into v_postgrest, v_backend;

  if v_claims is not null then
    if not v_postgrest then
      raise exception
        'request.jwt.claims n est honore que sur une connexion PostgREST : le role % ne peut pas se declarer porteur d un jeton.',
        current_user
        using errcode = 'insufficient_privilege';
    end if;
    return nullif(v_claims::jsonb ->> 'sub', '')::uuid;
  end if;

  if v_raw is not null then
    if not v_backend then
      raise exception
        'app.user_id n est honore que pour le role app_backend ou un superutilisateur : le role % ne peut pas se declarer acteur.',
        current_user
        using errcode = 'insufficient_privilege';
    end if;
    return v_raw::uuid;
  end if;

  return null;
exception when invalid_text_representation then
  raise exception
    'Contexte d appelant illisible : request.jwt.claims ou app.user_id ne porte pas un UUID exploitable.'
    using errcode = 'invalid_parameter_value';
end
$$;

comment on function app.current_user_id() is
  'UUID de l utilisateur authentifie (auth.users.id). request.jwt.claims n est honore que pour les roles PostgREST (sa signature n est PAS verifiee par PostgreSQL : c est un simple GUC de session), app.user_id que pour app_backend ou un superutilisateur. Les deux sources posees simultanement = exception. NULL si contexte technique non identifie.';

-- Le niveau d assurance suit EXACTEMENT la meme garde de role que l identite : sans
-- elle, `SET request.jwt.claims = ''{"aal":"aal2"}''` suffirait a contourner tout
-- step-up depuis n importe quelle session. Sur connexion directe (backend NestJS, qui
-- valide lui-meme le jeton avant d ouvrir sa transaction), le relais est le GUC
-- `app.aal`, honore au meme titre et sous la meme garde que `app.user_id`.
create or replace function app.current_aal()
returns text language plpgsql stable security definer set search_path = '' as
$$
declare v_claims text; v_gu text;
begin
  v_claims := nullif(current_setting('request.jwt.claims', true), '');
  v_gu     := nullif(current_setting('app.aal', true), '');

  if v_claims is not null
     and exists (select 1 from pg_catalog.pg_roles r
                  where r.rolname = current_user
                    and (r.rolname in ('authenticator','authenticated','anon','service_role')
                         or r.rolsuper))
  then
    return v_claims::jsonb ->> 'aal';
  end if;

  if v_gu is not null
     and exists (select 1 from pg_catalog.pg_roles r
                  where r.rolname = current_user
                    and (r.rolname = 'app_backend' or r.rolsuper))
  then
    return v_gu;
  end if;

  return null;   -- niveau d assurance non prouve = aucun step-up
exception when invalid_text_representation then
  return null;   -- claims malformes = aucun niveau d assurance prouve
end
$$;

comment on function app.current_aal() is
  'Niveau d assurance (aal1 / aal2). Lu dans request.jwt.claims UNIQUEMENT sur une connexion PostgREST, ou dans le GUC app.aal UNIQUEMENT pour app_backend / superutilisateur. Toute autre session obtient NULL : aucun step-up ne peut y etre auto-declare.';

create or replace function app.is_aal2()
returns boolean language sql stable security definer set search_path = '' as
$$ select coalesce(app.current_aal() = 'aal2', false) $$;

-- Horodatage de modification.
-- updated_by porte un authz.user_accounts.id (et non un auth.users.id) : c est la cle
-- referencee par toutes les colonnes d acteur du schema (operations.submitted_by,
-- movement_signatures.signer_user_id...). Melanger les deux rendait tout ecran
-- « modifie par » silencieusement vide.
-- L acteur n est JAMAIS repris de la valeur fournie par l appelant : sans cela, tout
-- ecran « modifie par » devient falsifiable par un simple UPDATE ... SET updated_by.
-- A defaut de contexte applicatif, la colonne conserve sa valeur PRECEDENTE (old),
-- ce qui est un aveu d absence de contexte, pas une signature usurpee.
create or replace function app.touch_updated_at()
returns trigger language plpgsql as
$$
begin
  new.updated_at := now();
  new.updated_by := coalesce(app.current_account_id(), old.updated_by);
  return new;
end
$$;

comment on function app.touch_updated_at() is
  'Trigger BEFORE UPDATE : rafraichit updated_at et DERIVE updated_by du contexte applicatif (authz.user_accounts.id). La valeur fournie par l appelant est ignoree. Prerequis : la table porte updated_at ET updated_by (controle app.assert_touch_columns()).';

-- Garde-fou de cablage. app.touch_updated_at() affecte new.updated_by : montee sur une
-- table depourvue de cette colonne, elle leve « record "new" has no field "updated_by" »
-- (42703) A L EXECUTION, donc au premier UPDATE en production et jamais au deploiement.
-- Cette fonction transforme l erreur differee en echec de migration.
create or replace function app.assert_touch_columns()
returns table (table_schema name, table_name name, missing_column text)
language sql stable as
$$
  select n.nspname, c.relname, m.col
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
    join pg_proc p on p.oid = t.tgfoid
    cross join lateral (values ('updated_at'), ('updated_by')) as m(col)
   where not t.tgisinternal
     and p.proname = 'touch_updated_at'
     and not exists (select 1 from pg_attribute a
                      where a.attrelid = c.oid and a.attname = m.col
                        and a.attnum > 0 and not a.attisdropped)
$$;

comment on function app.assert_touch_columns() is
  'Controle de coherence : toute table portant un trigger app.touch_updated_at() doit posseder updated_at ET updated_by. Doit renvoyer ZERO ligne ; execute en fin de migration et en CI.';

-- Blocage generique des tables append-only.
create or replace function app.forbid_mutation()
returns trigger language plpgsql as
$$
begin
  raise exception
    'Table % : append-only. UPDATE et DELETE interdits ; corriger par contre-passation ou evenement compensatoire.',
    tg_table_schema || '.' || tg_table_name
    using errcode = 'restrict_violation';
end
$$;

comment on function app.forbid_mutation() is
  'Trigger BEFORE UPDATE OR DELETE : rend une table strictement append-only (registre, audit, urne).';

create or replace function app.sha256(p_input text)
returns bytea language sql immutable parallel safe strict as
$$ select extensions.digest(convert_to(p_input, 'UTF8'), 'sha256') $$;

comment on function app.sha256(text) is 'SHA-256 d une chaine UTF-8. Utilise par les chainages de hachage.';

-- Drapeaux d exploitation. VOLONTAIREMENT une table et non un GUC de session :
-- `current_setting('app.maintenance_mode')` est positionnable par la session elle-meme,
-- donc un interrupteur de crise que la session visee peut eteindre. Ici la valeur est
-- partagee, journalisable et soumise a la RLS.
create table if not exists app.runtime_flags (
  flag_code   varchar(60)  primary key,
  enabled     boolean      not null default false,
  reason      text,
  changed_at  timestamptz  not null default now(),
  changed_by  uuid
);
comment on table app.runtime_flags is
  'Kill-switches d exploitation (maintenance_mode, blocage des exports, gel des ecritures). Une session ordinaire ne peut pas les surcharger : ils ne sont pas des parametres de session.';

insert into app.runtime_flags (flag_code, enabled, reason) values
  ('maintenance_mode', false, 'Bloque les ecritures metier pendant une restauration ou un incident.')
on conflict (flag_code) do nothing;

-- =====================================================================================
-- 3. SCHEMA ref : REFERENTIELS
-- =====================================================================================

create table if not exists ref.countries (
  code          char(2)      primary key,
  code_iso3     char(3)      not null,
  label_fr      varchar(120) not null,
  phone_prefix  varchar(6)   not null,
  active        boolean      not null default true
);
comment on table  ref.countries is 'Pays ISO 3166-1. Sert aux adresses, nationalites et residences fiscales.';
comment on column ref.countries.phone_prefix is 'Indicatif E.164 sans le +, ex. 229 pour le Benin.';

create table if not exists ref.currencies (
  code      char(3)     primary key,
  label_fr  varchar(80) not null,
  exponent  smallint    not null check (exponent between 0 and 4),
  active    boolean     not null default true
);
comment on table  ref.currencies is 'Devises. Ekanbonou opere exclusivement en XOF (exposant 0).';
comment on column ref.currencies.exponent is 'Nombre de decimales de l unite mineure. XOF = 0 : les montants sont des entiers.';

create table if not exists ref.identity_document_types (
  code            varchar(30)  primary key,
  label_fr        varchar(120) not null,
  applies_to      varchar(2)   not null default 'PP' check (applies_to in ('PP','PM','*')),
  requires_expiry boolean      not null default true,
  active          boolean      not null default true
);
comment on table ref.identity_document_types is 'Types de piece d identite ou d immatriculation acceptes (CNI, passeport, RCCM...).';

create table if not exists ref.banks (
  id            uuid         primary key default gen_random_uuid(),
  country_code  char(2)      not null references ref.countries(code),
  code          varchar(20)  not null,
  label_fr      varchar(160) not null,
  bic           varchar(11),
  active        boolean      not null default true,
  constraint banks_country_code_unique unique (country_code, code)
);
comment on table ref.banks is 'Etablissements bancaires de reglement des dividendes.';

create table if not exists ref.document_types (
  code             varchar(50)  primary key,
  label_fr         varchar(160) not null,
  legal_basis      varchar(200),
  is_generated     boolean      not null default true,
  retention_years  smallint,
  active           boolean      not null default true
);
comment on table  ref.document_types is 'Typologie documentaire : attestation, certificat, registre, PV, rapport, piece KYC...';
comment on column ref.document_types.legal_basis is 'Article AUSCGIE ou texte fondant l obligation, ex. « art. 535 AUSCGIE ».';
comment on column ref.document_types.retention_years is 'NULL = conservation illimitee (obligation OHADA) ; sinon duree en annees.';

create table if not exists ref.withholding_rates (
  id            uuid         primary key default gen_random_uuid(),
  code          varchar(40)  not null,
  label_fr      varchar(160) not null,
  rate          numeric(6,4) not null check (rate >= 0 and rate <= 1),
  validity      daterange    not null,
  legal_basis   varchar(200),
  constraint withholding_rates_code_period_excl
    exclude using gist (code with =, validity with &&)
);
comment on table  ref.withholding_rates is 'Bareme IRCM Benin (7 % cote UEMOA, 10 % joint-venture, 15 % droit commun), versionne dans le temps.';
comment on column ref.withholding_rates.rate is 'Taux en fraction de 1 (0.1500 = 15 %). Le montant retenu est calcule et arrondi LIGNE PAR LIGNE.';

create index if not exists idx_banks_country on ref.banks (country_code);

-- =====================================================================================
-- 4. SCHEMA authz : IDENTITES, ROLES, PERMISSIONS
-- =====================================================================================

create table if not exists authz.roles (
  code           varchar(40)  primary key,
  label_fr       varchar(120) not null,
  description    text,
  is_privileged  boolean      not null default true,
  requires_aal2  boolean      not null default true,
  created_at     timestamptz  not null default now()
);
comment on table  authz.roles is 'Profils applicatifs. 6 profils du cahier des charges + role de conformite.';
comment on column authz.roles.is_privileged is 'TRUE = profil non-actionnaire (acces au registre d autrui). Impose MFA TOTP.';

create table if not exists authz.permissions (
  code        varchar(80)  primary key,
  domain      varchar(40)  not null,
  label_fr    varchar(160) not null,
  is_sensitive boolean     not null default false
);
comment on table  authz.permissions is 'Permissions atomiques, nommees domaine.ressource.verbe (ex. dividend.distribution.validate).';
comment on column authz.permissions.is_sensitive is 'TRUE = exige un step-up AAL2 et une journalisation systematique.';

create table if not exists authz.role_permissions (
  role_code        varchar(40) not null references authz.roles(code) on delete cascade,
  permission_code  varchar(80) not null references authz.permissions(code) on delete cascade,
  primary key (role_code, permission_code)
);
comment on table authz.role_permissions is 'Matrice roles x permissions : SOURCE DE VERITE UNIQUE, exportee vers le package TypeScript @ekanbonou/authz et vers les tests pgTAP.';

create table if not exists authz.user_accounts (
  id                    uuid         primary key default gen_random_uuid(),
  auth_user_id          uuid         not null unique,
  party_id              uuid,
  phone_e164            varchar(20)  not null,
  phone_verified_at     timestamptz,
  email                 varchar(190),
  display_name          varchar(160) not null,
  status                varchar(30)  not null default 'active'
                        check (status in ('pending','active','self_service_frozen','phone_stale','suspended','closed')),
  mfa_totp_enrolled_at  timestamptz,
  last_login_at         timestamptz,
  last_password_changed_at timestamptz,
  failed_login_streak   integer      not null default 0,
  locked_until          timestamptz,
  created_at            timestamptz  not null default now(),
  updated_at            timestamptz  not null default now(),
  created_by            uuid,
  updated_by            uuid,
  constraint user_accounts_phone_e164_format check (phone_e164 ~ '^\+[1-9][0-9]{6,14}$')
);
comment on table  authz.user_accounts is 'Compte applicatif adosse a auth.users. Le telephone est un IDENTIFIANT DE CONNEXION revocable, jamais la cle d identite.';
comment on column authz.user_accounts.party_id is 'Actionnaire rattache (NULL pour les profils internes). Cle d identite reelle.';
comment on column authz.user_accounts.phone_e164 is
  'Numero E.164, IDENTIFIANT DE CONNEXION : unique parmi les comptes non clos (user_accounts_phone_active_unique). La regex de la contrainte est un GARDE-FOU DE FORME (presence du +, plage de longueur E.164), PAS un controle de validite : la validite se verifie exclusivement par libphonenumber-js dans packages/shared, avec des metadonnees posterieures a novembre 2024 (CLAUDE.md invariant 14). Benin : +229 01 XX XX XX XX depuis le 30/11/2024.';
comment on column authz.user_accounts.status is 'self_service_frozen : dormance > 180 j, re-KYC agent obligatoire. phone_stale : numero injoignable en campagne de reconciliation ; degrade en LECTURE SEULE (voir app.current_account_id).';

create table if not exists authz.user_roles (
  id            uuid        primary key default gen_random_uuid(),
  user_id       uuid        not null references authz.user_accounts(id) on delete cascade,
  role_code     varchar(40) not null references authz.roles(code),
  scope         jsonb       not null default '{}'::jsonb,
  valid_from    timestamptz not null default now(),
  valid_until   timestamptz,
  granted_by    uuid        references authz.user_accounts(id),
  approved_by   uuid        references authz.user_accounts(id),
  revoked_at    timestamptz,
  revoked_by    uuid        references authz.user_accounts(id),
  created_at    timestamptz not null default now(),
  constraint user_roles_period_valid check (valid_until is null or valid_until > valid_from),
  -- Maker/checker COMPOSE. La forme naive `approved_by <> granted_by` s evalue a NULL
  -- - donc SATISFAITE - des que granted_by est nul : une attribution sans attributeur
  -- s auto-approuverait. CLAUDE.md § 5 invariant 11.
  constraint user_roles_granted_by_required check (granted_by is not null),
  constraint user_roles_maker_checker
    check (approved_by is null
           or (granted_by is not null
               and approved_by <> granted_by
               and approved_by <> user_id
               and granted_by <> user_id))
);
comment on table  authz.user_roles is 'Attribution de role bornee dans le temps. valid_until aligne sur la duree du mandat pour le commissaire aux comptes. Une attribution NON CONTRESIGNEE (approved_by is null) est enregistree mais ne confere AUCUN droit : app.current_user_roles() et app.has_permission() la filtrent.';
comment on column authz.user_roles.scope is 'Portee optionnelle (ex. {"company_id":"..."}). Reserve a une future multi-societe.';
comment on constraint user_roles_maker_checker on authz.user_roles is 'Separation des pouvoirs : celui qui attribue ne valide pas, et aucun des deux n est le beneficiaire.';

-- Unicite du role ACTIF : ne porte que sur les attributions effectivement contresignees,
-- de sorte qu une demande non approuvee ne bloque pas la regularisation.
create unique index if not exists user_roles_active_unique
  on authz.user_roles (user_id, role_code) where revoked_at is null and approved_by is not null;

-- Interdiction d auto-attribution de role. FAIL-CLOSED : acteur inconnu = refus,
-- AVANT toute autre verification (CLAUDE.md § 5 invariant 12). Couvre l INSERT, la
-- reaffectation par UPDATE et la re-activation d une attribution revoquee.
create or replace function authz.forbid_self_role_grant()
returns trigger language plpgsql as
$$
declare v_actor uuid;
begin
  v_actor := app.current_user_id();
  if v_actor is null then
    raise exception
      'Attribution de role sans acteur identifie : contexte applicatif absent (SET LOCAL app.user_id ou JWT requis).'
      using errcode = 'insufficient_privilege';
  end if;

  if exists (select 1 from authz.user_accounts ua
              where ua.id = new.user_id and ua.auth_user_id = v_actor)
  then
    raise exception 'Auto-attribution de role interdite : un role se recoit d un tiers habilite.'
      using errcode = 'insufficient_privilege';
  end if;

  if tg_op = 'UPDATE' then
    if exists (select 1 from authz.user_accounts ua
                where ua.id = old.user_id and ua.auth_user_id = v_actor)
    then
      raise exception 'Modification par le beneficiaire de sa propre attribution de role interdite.'
        using errcode = 'insufficient_privilege';
    end if;
    if old.user_id <> new.user_id then
      raise exception 'Le beneficiaire d une attribution de role ne peut pas etre reaffecte : revoquer puis reattribuer.'
        using errcode = 'restrict_violation';
    end if;
    if old.revoked_at is not null and new.revoked_at is null then
      raise exception 'Re-activation d une attribution revoquee interdite : creer une nouvelle attribution contresignee.'
        using errcode = 'restrict_violation';
    end if;
  end if;

  return new;
end
$$;

drop trigger if exists trg_user_roles_no_self_grant on authz.user_roles;
create trigger trg_user_roles_no_self_grant
  before insert or update on authz.user_roles
  for each row execute function authz.forbid_self_role_grant();

-- Modification d un identifiant d authentification par un TIERS : maker/checker en base
-- (CLAUDE.md § 5 invariant 17). Ni le soumetteur ni le validateur ne peuvent etre le
-- compte cible ; l Auth Admin API est interdite hors de ce flux.
create table if not exists authz.credential_change_requests (
  id                 uuid        primary key default gen_random_uuid(),
  target_user_id     uuid        not null references authz.user_accounts(id) on delete restrict,
  change_type        varchar(20) not null check (change_type in ('PHONE','PASSWORD','MFA_REMOVAL','EMAIL')),
  old_value_hmac     bytea,
  new_value_hmac     bytea,
  justification      text        not null,
  requested_by       uuid        not null references authz.user_accounts(id) on delete restrict,
  requested_at       timestamptz not null default now(),
  approved_by        uuid        references authz.user_accounts(id) on delete restrict,
  approved_at        timestamptz,
  cooling_off_until  timestamptz,
  applied_at         timestamptz,
  cancelled_at       timestamptz,
  cancel_reason      varchar(200),
  status             varchar(20) not null default 'requested'
                     check (status in ('requested','approved','applied','rejected','cancelled')),
  notified_old_channel_at timestamptz,
  notified_backup_email_at timestamptz,
  created_at         timestamptz not null default now(),
  constraint credential_changes_maker_checker
    check (approved_by is null
           or (approved_by <> requested_by
               and approved_by <> target_user_id)),
  constraint credential_changes_requester_not_target check (requested_by <> target_user_id),
  constraint credential_changes_approved_required
    check (status not in ('approved','applied') or (approved_by is not null and approved_at is not null)),
  constraint credential_changes_applied_after_cooling
    check (applied_at is null or cooling_off_until is null or applied_at >= cooling_off_until)
);
comment on table authz.credential_change_requests is
  'Changement de numero, reinitialisation de mot de passe et suppression de facteur MFA operes depuis le back-office. Soumetteur <> validateur <> titulaire, notification sur l ANCIEN canal, delai de refroidissement annulable. Le parcours self-service du titulaire ne passe pas par cette table.';

create index if not exists idx_credential_changes_target    on authz.credential_change_requests (target_user_id, status);
create index if not exists idx_credential_changes_requester on authz.credential_change_requests (requested_by);
create index if not exists idx_credential_changes_approver  on authz.credential_change_requests (approved_by);

create table if not exists authz.delegations (
  id             uuid        primary key default gen_random_uuid(),
  delegator_id   uuid        not null references authz.user_accounts(id),
  delegate_id    uuid        not null references authz.user_accounts(id),
  purpose        varchar(60) not null
                 check (purpose in ('REGISTRY_SIGNATURE','MEETING_CHAIR','APPROVAL','READ_ONLY')),
  document_id    uuid,
  valid_from     timestamptz not null,
  valid_until    timestamptz not null,
  revoked_at     timestamptz,
  created_at     timestamptz not null default now(),
  created_by     uuid,
  constraint delegations_distinct check (delegator_id <> delegate_id),
  constraint delegations_period   check (valid_until > valid_from)
);
comment on table  authz.delegations is 'Delegations bornees. REGISTRY_SIGNATURE materialise la delegation de signature du representant legal (art. 746-1 in fine AUSCGIE).';

create table if not exists authz.mfa_backup_codes (
  id          uuid        primary key default gen_random_uuid(),
  user_id     uuid        not null references authz.user_accounts(id) on delete cascade,
  code_hash   text        not null,
  used_at     timestamptz,
  created_at  timestamptz not null default now()
);
comment on table authz.mfa_backup_codes is 'Codes de secours TOTP (Supabase n en fournit pas). Hachage Argon2id cote applicatif, usage unique.';

create table if not exists authz.sessions (
  id                uuid        primary key default gen_random_uuid(),
  user_id           uuid        not null references authz.user_accounts(id) on delete cascade,
  device_id         varchar(64),
  aal               varchar(10) not null default 'aal1' check (aal in ('aal1','aal2')),
  ip                inet,
  user_agent        text,
  started_at        timestamptz not null default now(),
  last_seen_at      timestamptz not null default now(),
  expires_at        timestamptz not null,
  revoked_at        timestamptz,
  revoked_reason    varchar(80)
);
comment on table authz.sessions is 'Sessions applicatives (time-box 8 h, inactivite 15 min pour les profils privilegies). Utilisee pour la non-repudiation des votes.';

create index if not exists idx_user_accounts_party        on authz.user_accounts (party_id);
-- Le numero est l identifiant de CONNEXION : sans unicite, « numero + mot de passe ->
-- compte » n est pas deterministe et un second compte cree sur le numero d un
-- actionnaire existant devient un vecteur de prise de controle. Les comptes clos sont
-- exclus pour permettre la reattribution d un numero apres cloture definitive.
create unique index if not exists user_accounts_phone_active_unique
  on authz.user_accounts (phone_e164) where status <> 'closed';
create index if not exists idx_user_accounts_phone        on authz.user_accounts (phone_e164);
create index if not exists idx_user_roles_user            on authz.user_roles (user_id);
create index if not exists idx_user_roles_role            on authz.user_roles (role_code);
create index if not exists idx_delegations_delegate       on authz.delegations (delegate_id);
create index if not exists idx_delegations_delegator      on authz.delegations (delegator_id);
create index if not exists idx_mfa_backup_codes_user      on authz.mfa_backup_codes (user_id);
create index if not exists idx_sessions_user              on authz.sessions (user_id);
create index if not exists idx_sessions_active            on authz.sessions (user_id, expires_at) where revoked_at is null;

drop trigger if exists trg_user_accounts_touch on authz.user_accounts;
create trigger trg_user_accounts_touch before update on authz.user_accounts
  for each row execute function app.touch_updated_at();

-- FK vers auth.users : posee seulement si le schema auth de Supabase existe
-- (permet d executer ce fichier sur un Postgres nu, pour les tests).
do $auth$
begin
  if exists (select 1 from information_schema.tables
              where table_schema = 'auth' and table_name = 'users')
     and not exists (select 1 from pg_constraint where conname = 'user_accounts_auth_user_id_fkey')
  then
    alter table authz.user_accounts
      add constraint user_accounts_auth_user_id_fkey
      foreign key (auth_user_id) references auth.users(id) on delete restrict;
  end if;
end
$auth$;

-- =====================================================================================
-- 5. SCHEMA core (1/3) : SOCIETE, STATUTS, EXERCICES, CATEGORIES D ACTIONS
-- =====================================================================================

create table if not exists core.companies (
  id                     uuid         primary key default gen_random_uuid(),
  legal_name             varchar(200) not null,
  trade_name             varchar(120),
  legal_form             varchar(30)  not null default 'SA' check (legal_form in ('SA','SAU')),
  rccm_number            varchar(60)  not null,
  rccm_registry          varchar(120) not null default 'Tribunal de Commerce de Cotonou',
  rccm_registered_on     date,
  tax_id                 varchar(40),
  head_office_address    text         not null,
  head_office_city       varchar(120) not null,
  head_office_country    char(2)      not null references ref.countries(code),
  currency_code          char(3)      not null default 'XOF' references ref.currencies(code),
  fiscal_year_end_month  smallint     not null default 12 check (fiscal_year_end_month between 1 and 12),
  fiscal_year_end_day    smallint     not null default 31 check (fiscal_year_end_day between 1 and 31),
  is_public_offering     boolean      not null default false,
  is_listed              boolean      not null default false,
  incorporation_date     date,
  language_code          char(2)      not null default 'fr',
  created_at             timestamptz  not null default now(),
  updated_at             timestamptz  not null default now(),
  created_by             uuid,
  updated_by             uuid,
  constraint companies_rccm_unique unique (rccm_number)
);
comment on table  core.companies is 'Societe emettrice. Le modele est mono-societe en exploitation mais porte company_id partout (isolation RLS et evolutivite).';
comment on column core.companies.is_public_offering is 'Appel public a l epargne : porte le capital minimum de 10 000 000 a 100 000 000 FCFA (art. 824 AUSCGIE) et impose 2 CAC + 2 suppleants (art. 702).';
comment on column core.companies.language_code is 'Langue des documents opposables. Le francais resulte du droit beninois, non de l AUSCGIE.';

-- Parametres statutaires versionnes : les statuts changent, un calcul retroactif doit
-- utiliser la version en vigueur a la date de valeur (art. 2 AUSCGIE : les statuts ne
-- derogent que la ou l Acte l autorise expressement).
create table if not exists core.statutory_parameters (
  id                            uuid      primary key default gen_random_uuid(),
  company_id                    uuid      not null references core.companies(id) on delete restrict,
  validity                      daterange not null,
  notarial_deed_reference       varchar(160) not null,
  allows_postal_vote            boolean   not null default false,
  allows_remote_participation   boolean   not null default false,
  uses_record_date_j3           boolean   not null default false,
  has_approval_clause           boolean   not null default false,
  approval_body                 varchar(20) check (approval_body in ('BOARD','AGO')),
  has_preemption_clause         boolean   not null default false,
  has_inalienability_clause     boolean   not null default false,
  inalienability_until          date,
  double_voting_rights_enabled  boolean   not null default false,
  double_voting_seniority       interval  not null default interval '2 years',
  vote_cap_per_shareholder      bigint,
  first_dividend_rate           numeric(9,6),
  board_governance              varchar(30) not null default 'BOARD'
                                check (board_governance in ('BOARD','GENERAL_MANAGER')),
  created_at                    timestamptz not null default now(),
  created_by                    uuid,
  constraint statutory_parameters_period_excl
    exclude using gist (company_id with =, validity with &&),
  constraint statutory_parameters_approval_body
    check (not has_approval_clause or approval_body is not null),
  constraint statutory_parameters_inalienability_max_10y
    check (not has_inalienability_clause or inalienability_until is not null),
  -- art. 544 : le delai de 2 ans est un PLANCHER d ordre public. Les statuts ne peuvent
  -- que l allonger. Sans ce CHECK, une valeur de 6 mois est acceptee et produit des
  -- votes doubles illegaux, silencieusement, dans registry.voting_rights_asof().
  constraint statutory_parameters_double_voting_floor
    check (double_voting_seniority >= interval '2 years'),
  constraint statutory_parameters_vote_cap_positive
    check (vote_cap_per_shareholder is null or vote_cap_per_shareholder > 0)
);
comment on table  core.statutory_parameters is 'Options statutaires reellement ouvertes par l AUSCGIE (« les statuts peuvent »). Aucun quorum ni aucune majorite n y figure : ils sont non paramétrables.';
comment on column core.statutory_parameters.allows_postal_vote is 'art. 133-1 : le vote par correspondance n est licite QUE si les statuts le prevoient.';
comment on column core.statutory_parameters.allows_remote_participation is 'art. 133-2 : participation a distance avec VOTE ORAL. Ne pas confondre avec un vote par clic.';
comment on column core.statutory_parameters.uses_record_date_j3 is 'art. 541 : record date au 3e jour ouvre precedant l assemblee a 00h00 locale, si les statuts le prevoient.';
comment on column core.statutory_parameters.vote_cap_per_shareholder is
  'art. 543 : plafonnement du nombre de voix par actionnaire, valable seulement s il est impose a TOUTES les actions. Applique par registry.voting_rights_asof() au niveau ACTIONNAIRE (toutes categories confondues), avec repartition au prorata entre categories. INOPPOSABLE en AGE (art. 552) : la fonction ne l applique pas lorsque p_meeting_type = ''AGE''.';
comment on column core.statutory_parameters.double_voting_seniority is
  'art. 544 : duree d inscription nominative ouvrant le vote double. PLANCHER d ordre public a 2 ans, les statuts ne peuvent que l allonger (contrainte statutory_parameters_double_voting_floor).';
comment on column core.statutory_parameters.first_dividend_rate is 'art. 145 : premier dividende, calcule comme un interet sur le montant LIBERE (jamais sur le nominal).';

create table if not exists core.fiscal_years (
  id                        uuid        primary key default gen_random_uuid(),
  company_id                uuid        not null references core.companies(id) on delete restrict,
  label                     varchar(20) not null,
  opens_on                  date        not null,
  closes_on                 date        not null,
  status                    varchar(20) not null default 'open'
                            check (status in ('open','closed','approved','filed')),
  net_result_xof            bigint,
  retained_earnings_xof     bigint,
  prior_losses_xof          bigint,
  equity_xof                bigint,
  legal_reserve_xof         bigint,
  non_distributable_reserves_xof bigint,
  ago_planned_on            date,
  ago_held_on               date,
  accounts_approved_on      date,
  rccm_filed_on             date,
  judicial_extension_until  date,
  ago_statutory_deadline    date generated always as ((closes_on + interval '6 months')::date) stored,
  dividend_payment_deadline date generated always as ((closes_on + interval '9 months')::date) stored,
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now(),
  created_by                uuid,
  updated_by                uuid,
  constraint fiscal_years_label_unique unique (company_id, label),
  constraint fiscal_years_period       check (closes_on > opens_on)
);
comment on table  core.fiscal_years is 'Exercices sociaux et echeancier legal calcule (art. 140, 146, 269, 548 AUSCGIE).';
comment on column core.fiscal_years.ago_statutory_deadline is 'art. 548 : AGO annuelle dans les 6 mois de la cloture, sauf prorogation judiciaire.';
comment on column core.fiscal_years.dividend_payment_deadline is 'art. 146 : mise en paiement du dividende au plus tard 9 mois apres la cloture.';
comment on column core.fiscal_years.non_distributable_reserves_xof is 'art. 143 : aucune distribution si capitaux propres < capital + reserves non distribuables.';

create table if not exists core.share_classes (
  id          uuid        primary key default gen_random_uuid(),
  company_id  uuid        not null references core.companies(id) on delete restrict,
  code        varchar(20) not null,
  label_fr    varchar(120) not null,
  is_preferred boolean    not null default false,
  created_at  timestamptz not null default now(),
  constraint share_classes_code_unique unique (company_id, code)
);
comment on table  core.share_classes is 'Categories d actions (art. 13 11° AUSCGIE). ORD = actions ordinaires ; les actions de preference relevent des art. 755 et 778-1.';

create table if not exists core.share_class_versions (
  id                        uuid         primary key default gen_random_uuid(),
  share_class_id            uuid         not null references core.share_classes(id) on delete restrict,
  validity                  daterange    not null,
  nominal_value_xof         bigint       not null check (nominal_value_xof > 0),
  -- « Chaque action donne droit a une voix au moins » : hors mecanisme du vote double
  -- (porte par double_vote_eligible), les seules valeurs licites sont 1 et 0, cette
  -- derniere etant reservee aux actions de preference sans droit de vote (art. 778-1).
  votes_per_share           numeric(8,4) not null default 1 check (votes_per_share in (0, 1)),
  double_vote_eligible      boolean      not null default false,
  dividend_rank             smallint     not null default 100,
  preferred_dividend_rate   numeric(9,6),
  is_cumulative             boolean      not null default false,
  carries_arrears           boolean      not null default false,
  has_preemptive_right      boolean      not null default true,
  conversion_ratio_num      bigint,
  conversion_ratio_den      bigint,
  redeemable                boolean      not null default false,
  statutes_reference        varchar(160) not null,
  created_at                timestamptz  not null default now(),
  created_by                uuid,
  constraint share_class_versions_period_excl
    exclude using gist (share_class_id with =, validity with &&),
  constraint share_class_versions_ratio
    check ((conversion_ratio_num is null) = (conversion_ratio_den is null)
           and (conversion_ratio_num is null or (conversion_ratio_num > 0 and conversion_ratio_den > 0)))
);
comment on table  core.share_class_versions is 'Droits attaches a une categorie, VERSIONNES. Interdiction absolue de lire la version « courante » pour un calcul retroactif.';
comment on column core.share_class_versions.nominal_value_xof is 'art. 387 et 750 : montant nominal librement fixe mais exprime en NOMBRE ENTIER. D ou bigint et non numeric.';
comment on column core.share_class_versions.votes_per_share is
  '0 = action de preference SANS droit de vote : n est licite que si core.share_classes.is_preferred (trigger core.check_share_class_version_rules) et dans la limite de la moitie du capital (art. 778-1), controlee par core.assert_preferred_share_cap().';
comment on column core.share_class_versions.dividend_rank is '1 = servi en premier. Ordre des tranches du moteur de dividendes.';

-- Une categorie sans droit de vote doit etre declaree categorie de preference : la
-- regle vit sur core.share_classes, elle ne peut donc pas etre un CHECK de colonne.
create or replace function core.check_share_class_version_rules()
returns trigger language plpgsql as
$$
declare v_preferred boolean;
begin
  select sc.is_preferred into v_preferred
    from core.share_classes sc where sc.id = new.share_class_id;
  if new.votes_per_share = 0 and not coalesce(v_preferred, false) then
    raise exception
      'Categorie % : votes_per_share = 0 reserve aux actions de PREFERENCE (art. 778-1). Une action ordinaire donne droit a une voix au moins.',
      new.share_class_id using errcode = 'check_violation';
  end if;
  return new;
end
$$;

drop trigger if exists trg_share_class_versions_rules on core.share_class_versions;
create trigger trg_share_class_versions_rules
  before insert or update on core.share_class_versions
  for each row execute function core.check_share_class_version_rules();

create table if not exists core.capital_operations (
  id                      uuid        primary key default gen_random_uuid(),
  company_id              uuid        not null references core.companies(id) on delete restrict,
  operation_type          varchar(30) not null
                          check (operation_type in ('CONSTITUTION','INCREASE_CASH','INCREASE_KIND',
                                                    'INCREASE_CAPITALISATION','REDUCTION','SPLIT',
                                                    'REVERSE_SPLIT','TREASURY_CANCELLATION')),
  decided_by_meeting_id   uuid,
  minutes_reference       varchar(120),
  decided_on              date        not null,
  effective_date          date        not null,
  realisation_deadline    date generated always as ((decided_on + interval '3 years')::date) stored,
  delegation_expires_on   date,
  ratio_num               bigint,
  ratio_den               bigint,
  nominal_before_xof      bigint,
  nominal_after_xof       bigint,
  amount_xof              bigint,
  premium_xof             bigint      not null default 0,
  fractional_handling     varchar(20) check (fractional_handling in ('SALE','CASH_COMPENSATION','ROUND_DOWN')),
  below_minimum_remedy    varchar(30)
                          check (below_minimum_remedy in ('CAPITAL_INCREASE','FORM_TRANSFORMATION','DISSOLUTION')),
  remedy_reference        varchar(200),
  auditor_report_id       uuid,
  notarial_deed_reference varchar(160),
  status                  varchar(20) not null default 'decided'
                          check (status in ('decided','in_progress','completed','lapsed','cancelled')),
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now(),
  created_by              uuid,
  updated_by              uuid,
  constraint capital_operations_ratio
    check ((ratio_num is null) = (ratio_den is null)
           and (ratio_num is null or (ratio_num > 0 and ratio_den > 0))),
  constraint capital_operations_dates check (effective_date >= decided_on)
);
comment on table  core.capital_operations is 'Operations sur capital (art. 564-638). Ne modifient JAMAIS les quantites passees : elles generent des mouvements reels dans registry.movements.';
comment on column core.capital_operations.realisation_deadline is 'art. 571 : l augmentation doit etre realisee dans les 3 ans de l AG qui l a decidee.';
comment on column core.capital_operations.delegation_expires_on is 'art. 567-1 : delegation de competence au conseil, duree maximale 24 mois.';
comment on column core.capital_operations.fractional_handling is 'Traitement des rompus. Doit produire une ligne explicite, sinon l invariant de quantite casse.';
comment on column core.capital_operations.below_minimum_remedy is
  'art. 387 / 664 / 824 : une REDUCTION amenant le capital sous le minimum legal n est licite que si elle s accompagne d une augmentation regularisatrice, d une transformation de forme sociale ou d une dissolution. Le blocage dur est ici, a la DECISION, et non sur le cache core.capital_history.';

create table if not exists core.capital_history (
  id                   uuid        primary key default gen_random_uuid(),
  company_id           uuid        not null references core.companies(id) on delete restrict,
  effective_date       date        not null,
  capital_operation_id uuid        references core.capital_operations(id),
  shares_outstanding   bigint      not null check (shares_outstanding >= 0),
  subscribed_capital_xof bigint    not null check (subscribed_capital_xof >= 0),
  paid_up_capital_xof  bigint      not null check (paid_up_capital_xof >= 0),
  source               varchar(20) not null default 'derived' check (source in ('derived','declared')),
  below_legal_minimum  boolean     not null default false,
  computed_at          timestamptz not null default now(),
  constraint capital_history_unique unique (company_id, effective_date),
  constraint capital_history_paid_up_le_subscribed check (paid_up_capital_xof <= subscribed_capital_xof)
);
comment on table  core.capital_history is 'Serie temporelle du capital, alimentee par recalcul depuis le ledger (source = derived). Cache verifiable, jamais source de verite : il ENREGISTRE la realite, il ne la refuse jamais.';
comment on column core.capital_history.below_legal_minimum is
  'QUALIFICATION, pas rejet. Capital souscrit sous le minimum de l art. 387 (10 000 000 FCFA) ou 824 (100 000 000 si APE). Remonte par core.v_legal_alerts (CAPITAL_BELOW_MINIMUM). Refuser l insertion ferait PLANTER le job nocturne de recalcul exactement dans la situation ou l alerte est utile - capital tombe sous le minimum, liquidation, reprise d historique anterieur a une augmentation regularisatrice.';

create index if not exists idx_statutory_parameters_company on core.statutory_parameters (company_id);
create index if not exists idx_fiscal_years_company         on core.fiscal_years (company_id, closes_on desc);
create index if not exists idx_share_classes_company        on core.share_classes (company_id);
create index if not exists idx_share_class_versions_class   on core.share_class_versions (share_class_id);
create index if not exists idx_capital_operations_company   on core.capital_operations (company_id, effective_date desc);
create index if not exists idx_capital_operations_meeting   on core.capital_operations (decided_by_meeting_id);
create index if not exists idx_capital_history_company      on core.capital_history (company_id, effective_date desc);

drop trigger if exists trg_companies_touch on core.companies;
create trigger trg_companies_touch before update on core.companies
  for each row execute function app.touch_updated_at();
drop trigger if exists trg_fiscal_years_touch on core.fiscal_years;
create trigger trg_fiscal_years_touch before update on core.fiscal_years
  for each row execute function app.touch_updated_at();
drop trigger if exists trg_capital_operations_touch on core.capital_operations;
create trigger trg_capital_operations_touch before update on core.capital_operations
  for each row execute function app.touch_updated_at();

-- Capital minimum (art. 387 / 824) : DEUX dispositifs distincts et non interchangeables.
--   (1) Sur le CACHE core.capital_history : QUALIFICATION. Le job de recalcul doit
--       pouvoir enregistrer un capital sous le minimum - c est precisement le cas ou
--       l alerte sert. Un rejet ferait diverger silencieusement le cache du ledger.
--   (2) Sur la DECISION core.capital_operations de type REDUCTION : BLOCAGE DUR, sauf
--       operation de regularisation ou de transformation associee.
create or replace function core.minimum_capital_xof(p_company_id uuid)
returns bigint language sql stable as
$$
  select case when c.is_public_offering or c.is_listed then 100000000::bigint else 10000000::bigint end
    from core.companies c where c.id = p_company_id
$$;
comment on function core.minimum_capital_xof(uuid) is
  'Capital social minimum applicable : 10 000 000 FCFA (art. 387), 100 000 000 en cas d appel public a l epargne ou de cotation (art. 824).';

create or replace function core.flag_capital_minimum()
returns trigger language plpgsql as
$$
begin
  new.below_legal_minimum :=
    new.subscribed_capital_xof < core.minimum_capital_xof(new.company_id);
  return new;
end
$$;
comment on function core.flag_capital_minimum() is
  'BEFORE INSERT OR UPDATE sur core.capital_history : qualifie la ligne au lieu de la refuser. L alerte bloquante vit dans core.v_legal_alerts (CAPITAL_BELOW_MINIMUM), a cote de EQUITY_BELOW_HALF_CAPITAL.';

drop trigger if exists trg_capital_history_minimum on core.capital_history;
create trigger trg_capital_history_minimum
  before insert or update on core.capital_history
  for each row execute function core.flag_capital_minimum();

create or replace function core.check_capital_reduction()
returns trigger language plpgsql as
$$
declare v_min bigint; v_current bigint; v_after bigint;
begin
  if new.operation_type <> 'REDUCTION' or new.status = 'cancelled' then
    return new;
  end if;
  v_min := core.minimum_capital_xof(new.company_id);

  select ch.subscribed_capital_xof into v_current
    from core.capital_history ch
   where ch.company_id = new.company_id
     and ch.effective_date <= new.effective_date
   order by ch.effective_date desc
   limit 1;

  if v_current is null then
    return new;                        -- aucun historique : rien a comparer
  end if;
  v_after := v_current - coalesce(new.amount_xof, 0);

  if v_after < v_min and new.below_minimum_remedy is null then
    raise exception
      'Reduction de capital portant le capital souscrit a % FCFA, sous le minimum legal de % FCFA (art. 387 / 824 AUSCGIE), sans operation de regularisation ni de transformation associee. Renseigner below_minimum_remedy et remedy_reference.',
      v_after, v_min
      using errcode = 'check_violation';
  end if;
  return new;
end
$$;

drop trigger if exists trg_capital_operations_reduction on core.capital_operations;
create trigger trg_capital_operations_reduction
  before insert or update on core.capital_operations
  for each row execute function core.check_capital_reduction();

-- =====================================================================================
-- 6. SCHEMA core (2/3) : ACTIONNAIRES (heritage table de base + tables specialisees)
-- =====================================================================================

-- Compteur du reference metier lisible ACT-YYYY-NNNNN, par societe et par annee.
create table if not exists core.party_ref_counters (
  company_id  uuid     not null references core.companies(id) on delete restrict,
  ref_year    smallint not null,
  last_seq    integer  not null default 0,
  primary key (company_id, ref_year)
);
comment on table core.party_ref_counters is 'Compteur transactionnel du numero d actionnaire. Verrou de ligne : deux creations concurrentes ne peuvent pas obtenir le meme numero.';

create table if not exists core.parties (
  id                 uuid         primary key default gen_random_uuid(),
  company_id         uuid         not null references core.companies(id) on delete restrict,
  party_ref          varchar(20)  not null,
  party_type         varchar(2)   not null check (party_type in ('PP','PM')),
  display_name       varchar(200) not null,
  search_name        text generated always as (app.searchable(display_name)) stored,
  status             varchar(20)  not null default 'active'
                     check (status in ('draft','active','suspended','deceased','dissolved','anonymised')),
  is_company_itself  boolean      not null default false,
  kyc_status         varchar(20)  not null default 'pending'
                     check (kyc_status in ('pending','verified','rejected','expired')),
  kyc_verified_at    timestamptz,
  kyc_verified_by    uuid,
  pep_flag           boolean      not null default false,
  notes              text,
  anonymised_at      timestamptz,
  retention_until    date,
  -- Conservation illimitee = attribut DERIVE de la qualite d actionnaire, jamais un
  -- defaut. La conserver par defaut pour un conjoint, un heritier, un mandataire ou un
  -- representant legal - qui n ont aucune obligation OHADA de conservation - est une
  -- retention sans base legale (regime APDP, loi beninoise 2017-20).
  legal_hold         boolean      not null default false,
  created_at         timestamptz  not null default now(),
  updated_at         timestamptz  not null default now(),
  created_by         uuid,
  updated_by         uuid,
  constraint parties_ref_unique unique (company_id, party_ref)
);
comment on table  core.parties is 'Table de base de toute personne connue du registre : actionnaire, mandataire, creancier nanti, representant legal, la societe elle-meme (auto-detention).';
comment on column core.parties.party_ref is 'Identifiant metier lisible figurant sur les documents legaux, format ACT-2026-00042. Jamais une cle d API.';
comment on column core.parties.search_name is 'Colonne generee normalisee (minuscule, sans accent) indexee en trigram pour la recherche du registre.';
comment on column core.parties.is_company_itself is 'TRUE pour la personne morale emettrice : porte le compte AUTODETENTION (art. 640, 542 AUSCGIE).';
comment on column core.parties.legal_hold is
  'TRUE = conservation imposee (registre OHADA). ATTRIBUT DERIVE : positionne a TRUE par core.refresh_party_legal_hold() des qu un compte-titres non solde existe pour la partie, repasse a FALSE avec calcul de retention_until a la cloture. Bloque core.anonymise_party().';

create or replace function core.assign_party_ref()
returns trigger language plpgsql as
$$
declare v_year smallint; v_seq integer;
begin
  if new.party_ref is not null and new.party_ref <> '' then
    return new;
  end if;
  v_year := extract(year from coalesce(new.created_at, now()))::smallint;
  insert into core.party_ref_counters as c (company_id, ref_year, last_seq)
  values (new.company_id, v_year, 1)
  on conflict (company_id, ref_year) do update set last_seq = c.last_seq + 1
  returning c.last_seq into v_seq;
  new.party_ref := 'ACT-' || v_year::text || '-' || lpad(v_seq::text, 5, '0');
  return new;
end
$$;

drop trigger if exists trg_parties_assign_ref on core.parties;
create trigger trg_parties_assign_ref before insert on core.parties
  for each row execute function core.assign_party_ref();

drop trigger if exists trg_parties_touch on core.parties;
create trigger trg_parties_touch before update on core.parties
  for each row execute function app.touch_updated_at();

create table if not exists core.natural_persons (
  party_id           uuid         primary key references core.parties(id) on delete restrict,
  last_name          varchar(120) not null,
  first_names        varchar(160) not null,
  maiden_name        varchar(120),
  birth_date         date,
  birth_place        varchar(160),
  nationality        char(2)      references ref.countries(code),
  gender             varchar(1)   check (gender in ('M','F','X')),
  profession         varchar(120),
  marital_regime     varchar(40),
  deceased_on        date,
  succession_status  varchar(20)  check (succession_status in ('open','settled')),
  created_at         timestamptz  not null default now(),
  updated_at         timestamptz  not null default now()
);
comment on table  core.natural_persons is 'Specialisation « personne physique » (1-1 avec core.parties).';
comment on column core.natural_persons.marital_regime is 'Necessaire pour l art. 765 : la liquidation de communaute entre epoux court-circuite agrement et preemption.';
comment on column core.natural_persons.deceased_on is 'Ouvre la succession : les clauses d agrement, de preemption et d inalienabilite deviennent inopposables (art. 765).';

create table if not exists core.legal_entities (
  party_id            uuid         primary key references core.parties(id) on delete restrict,
  legal_name          varchar(200) not null,
  legal_form          varchar(60),
  rccm_number         varchar(60),
  tax_id              varchar(40),
  incorporation_date  date,
  incorporation_country char(2)    references ref.countries(code),
  business_sector     varchar(120),
  ubo_declared_at     timestamptz,
  created_at          timestamptz  not null default now(),
  updated_at          timestamptz  not null default now()
);
comment on table  core.legal_entities is 'Specialisation « personne morale » (1-1 avec core.parties).';
comment on column core.legal_entities.ubo_declared_at is 'Declaration des beneficiaires effectifs (dispositif LBC/FT UEMOA, hors AUSCGIE). HYPOTHESE A VALIDER : modalites beninoises non verifiees.';

-- Synchronisation du libelle affichable depuis la table specialisee.
create or replace function core.sync_display_name()
returns trigger language plpgsql as
$$
declare v_name text;
begin
  if tg_table_name = 'natural_persons' then
    v_name := upper(new.last_name) || ' ' || new.first_names;
  else
    v_name := new.legal_name;
  end if;
  update core.parties set display_name = left(v_name, 200), updated_at = now()
   where id = new.party_id and display_name is distinct from left(v_name, 200);
  return new;
end
$$;

drop trigger if exists trg_natural_persons_display on core.natural_persons;
create trigger trg_natural_persons_display after insert or update on core.natural_persons
  for each row execute function core.sync_display_name();
drop trigger if exists trg_legal_entities_display on core.legal_entities;
create trigger trg_legal_entities_display after insert or update on core.legal_entities
  for each row execute function core.sync_display_name();

create table if not exists core.legal_representatives (
  id                uuid        primary key default gen_random_uuid(),
  entity_party_id   uuid        not null references core.parties(id) on delete restrict,
  person_party_id   uuid        not null references core.parties(id) on delete restrict,
  role              varchar(60) not null,
  can_vote          boolean     not null default true,
  document_id       uuid,
  valid_from        date        not null,
  valid_until       date,
  created_at        timestamptz not null default now(),
  created_by        uuid,
  constraint legal_representatives_distinct check (entity_party_id <> person_party_id),
  constraint legal_representatives_period   check (valid_until is null or valid_until > valid_from)
);
comment on table core.legal_representatives is 'Representants legaux d une personne morale actionnaire : qui signe, qui vote en assemblee pour son compte.';

create table if not exists core.related_parties (
  id                uuid        primary key default gen_random_uuid(),
  party_id          uuid        not null references core.parties(id) on delete restrict,
  related_party_id  uuid        not null references core.parties(id) on delete restrict,
  relation          varchar(30) not null
                    check (relation in ('SPOUSE','ASCENDANT','DESCENDANT','HEIR','LEGATEE','GUARDIAN','MANDATARY')),
  proof_document_id uuid,
  valid_from        date        not null default current_date,
  valid_until       date,
  created_at        timestamptz not null default now(),
  created_by        uuid,
  constraint related_parties_distinct check (party_id <> related_party_id),
  constraint related_parties_unique   unique (party_id, related_party_id, relation)
);
comment on table  core.related_parties is 'Ayants droit et liens familiaux. Alimente l aiguillage de l art. 765 : succession, liquidation de communaute, cession au conjoint / ascendant / descendant echappent a tout agrement, preemption ou inalienabilite.';

create table if not exists core.addresses (
  id            uuid         primary key default gen_random_uuid(),
  party_id      uuid         not null references core.parties(id) on delete restrict,
  address_type  varchar(20)  not null default 'DOMICILE'
                check (address_type in ('DOMICILE','MAILING','REGISTERED_OFFICE','TAX')),
  line1         varchar(200) not null,
  line2         varchar(200),
  postal_code   varchar(20),
  city          varchar(120) not null,
  region        varchar(120),
  country_code  char(2)      not null references ref.countries(code),
  is_primary    boolean      not null default true,
  valid_from    date         not null default current_date,
  valid_until   date,
  created_at    timestamptz  not null default now(),
  created_by    uuid
);
comment on table  core.addresses is 'Adresses horodatees. Le domicile est une mention obligatoire du registre (art. 746-1 2° AUSCGIE) : il ne doit jamais etre ecrase, seulement clos et remplace.';

create unique index if not exists addresses_primary_unique
  on core.addresses (party_id, address_type) where is_primary and valid_until is null;

create table if not exists core.contact_points (
  id                    uuid         primary key default gen_random_uuid(),
  party_id              uuid         not null references core.parties(id) on delete restrict,
  channel               varchar(10)  not null check (channel in ('PHONE','EMAIL','FAX','POSTAL')),
  value                 varchar(190) not null,
  is_primary            boolean      not null default true,
  verified_at           timestamptz,
  verification_method   varchar(30),
  econvocation_consent_at timestamptz,
  econvocation_consent_document_id uuid,
  consent_revoked_at    timestamptz,
  valid_from            timestamptz  not null default now(),
  valid_until           timestamptz,
  created_at            timestamptz  not null default now(),
  created_by            uuid,
  constraint contact_points_phone_format
    check (channel <> 'PHONE' or value ~ '^\+[1-9][0-9]{6,14}$')
);
comment on table  core.contact_points is 'Coordonnees de contact. Un canal e-mail ou telecopie n est utilisable pour une convocation que si econvocation_consent_at est renseigne.';
comment on column core.contact_points.econvocation_consent_at is 'art. 518 : accord ECRIT PREALABLE de l actionnaire, revocable a tout moment par LRAR (consent_revoked_at). Sans lui, la convocation electronique est irreguliere et l assemblee annulable.';
comment on column core.contact_points.value is 'Telephone stocke en E.164 strict. La normalisation pays-consciente est faite par l application (libphonenumber-js, metadonnees posterieures a nov. 2024).';

create table if not exists core.phone_history (
  id          uuid        primary key default gen_random_uuid(),
  party_id    uuid        not null references core.parties(id) on delete restrict,
  phone_e164  varchar(20) not null,
  valid_from  timestamptz not null,
  valid_until timestamptz,
  reason      varchar(60) not null
              check (reason in ('INITIAL','SELF_SERVICE_CHANGE','AGENT_CHANGE','NUMBERING_MIGRATION','RECYCLED','STALE')),
  created_at  timestamptz not null default now(),
  created_by  uuid
);
comment on table core.phone_history is 'Historique des numeros. Si un numero deja vu reapparait pour un autre actionnaire, alerte et blocage : les operateurs beninois recyclent les numeros dormants.';

create index if not exists idx_phone_history_number on core.phone_history (phone_e164);

create table if not exists core.identity_documents (
  id                  uuid        primary key default gen_random_uuid(),
  party_id            uuid        not null references core.parties(id) on delete restrict,
  document_type_code  varchar(30) not null references ref.identity_document_types(code),
  number_ciphertext   bytea       not null,
  number_bidx         bytea       not null,
  number_last4        varchar(4),
  key_version         smallint    not null default 1,
  issuing_country     char(2)     references ref.countries(code),
  issued_on           date,
  expires_on          date,
  scan_document_id    uuid,
  status              varchar(20) not null default 'pending'
                      check (status in ('pending','verified','rejected','expired')),
  verified_at         timestamptz,
  verified_by         uuid,
  deleted_at          timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  created_by          uuid,
  updated_by          uuid
);
comment on table  core.identity_documents is 'Pieces d identite. Le numero est chiffre en enveloppe cote NestJS (AES-256-GCM, DEK issue d un KMS externe) : la base ne voit jamais le clair.';
comment on column core.identity_documents.number_bidx is 'Index aveugle HMAC-SHA256 du numero normalise : permet l unicite et la detection de doublons sans exposer la valeur.';
comment on column core.identity_documents.key_version is 'Version de cle KEK, pour une rotation progressive par job de re-chiffrement.';

create unique index if not exists identity_documents_bidx_unique
  on core.identity_documents (document_type_code, number_bidx) where deleted_at is null;
create index if not exists idx_identity_documents_deleted
  on core.identity_documents (deleted_at) where deleted_at is not null;

create table if not exists core.tax_profiles (
  id                   uuid         primary key default gen_random_uuid(),
  party_id             uuid         not null references core.parties(id) on delete restrict,
  residence_country    char(2)      not null references ref.countries(code),
  tax_id               varchar(40),
  withholding_rate_id  uuid         references ref.withholding_rates(id),
  treaty_reference     varchar(120),
  exempt               boolean      not null default false,
  exemption_reference  varchar(160),
  valid_from           date         not null default current_date,
  valid_until          date,
  created_at           timestamptz  not null default now(),
  created_by           uuid
);
comment on table core.tax_profiles is 'Situation fiscale : determine le taux de retenue a la source applique LIGNE PAR LIGNE dans dividend.dividend_lines.';

create table if not exists core.bank_accounts (
  id                  uuid         primary key default gen_random_uuid(),
  party_id            uuid         not null references core.parties(id) on delete restrict,
  bank_id             uuid         references ref.banks(id),
  holder_name         varchar(200) not null,
  account_ciphertext  bytea        not null,
  account_bidx        bytea        not null,
  account_last4       varchar(4)   not null,
  key_version         smallint     not null default 1,
  currency_code       char(3)      not null default 'XOF' references ref.currencies(code),
  payment_method      varchar(20)  not null default 'TRANSFER'
                      check (payment_method in ('TRANSFER','MOBILE_MONEY','CHEQUE','CASH')),
  is_default          boolean      not null default true,
  verified_at         timestamptz,
  verified_by         uuid,
  deleted_at          timestamptz,
  created_at          timestamptz  not null default now(),
  updated_at          timestamptz  not null default now(),
  created_by          uuid,
  updated_by          uuid
);
comment on table  core.bank_accounts is 'Coordonnees bancaires de reglement des dividendes. Seuls les 4 derniers caracteres sont en clair.';
comment on column core.bank_accounts.account_bidx is 'Index aveugle HMAC : detecte deux actionnaires declarant le meme RIB (signal LBC/FT) sans exposer le RIB.';

create unique index if not exists bank_accounts_default_unique
  on core.bank_accounts (party_id) where is_default and deleted_at is null;

create index if not exists idx_parties_company            on core.parties (company_id);
create index if not exists idx_parties_status             on core.parties (company_id, status);
create index if not exists idx_parties_search_trgm        on core.parties using gin (search_name extensions.gin_trgm_ops);
create index if not exists idx_natural_persons_last_name  on core.natural_persons (last_name);
create index if not exists idx_legal_representatives_ent  on core.legal_representatives (entity_party_id);
create index if not exists idx_legal_representatives_per  on core.legal_representatives (person_party_id);
create index if not exists idx_related_parties_party      on core.related_parties (party_id);
create index if not exists idx_related_parties_related    on core.related_parties (related_party_id);
create index if not exists idx_addresses_party            on core.addresses (party_id);
create index if not exists idx_contact_points_party       on core.contact_points (party_id, channel);
create index if not exists idx_contact_points_value       on core.contact_points (value);
create index if not exists idx_phone_history_party        on core.phone_history (party_id);
create index if not exists idx_identity_documents_party   on core.identity_documents (party_id);
create index if not exists idx_tax_profiles_party         on core.tax_profiles (party_id);
create index if not exists idx_tax_profiles_rate          on core.tax_profiles (withholding_rate_id);
create index if not exists idx_bank_accounts_party        on core.bank_accounts (party_id);
create index if not exists idx_bank_accounts_bank         on core.bank_accounts (bank_id);

drop trigger if exists trg_identity_documents_touch on core.identity_documents;
create trigger trg_identity_documents_touch before update on core.identity_documents
  for each row execute function app.touch_updated_at();
drop trigger if exists trg_bank_accounts_touch on core.bank_accounts;
create trigger trg_bank_accounts_touch before update on core.bank_accounts
  for each row execute function app.touch_updated_at();

do $fk$
begin
  if not exists (select 1 from pg_constraint where conname = 'user_accounts_party_id_fkey') then
    alter table authz.user_accounts
      add constraint user_accounts_party_id_fkey
      foreign key (party_id) references core.parties(id) on delete restrict;
  end if;
end
$fk$;

-- ---------------------------------------------------------------------------
-- 6 bis. IMPORT DE MASSE (cahier des charges § 4.A « import et export des donnees »)
--   L export etait modelise (docs.export_requests), l import ne l etait pas : la
--   permission shareholder.import existait sans lot, sans lignes rejetees, sans
--   rapport d exception. Or la migration des numeros beninois a 10 chiffres impose
--   precisement un rapport d exception traite MANUELLEMENT, jamais un rattrapage
--   automatique (CLAUDE.md § 7).
-- ---------------------------------------------------------------------------
create table if not exists core.import_batches (
  id                uuid        primary key default gen_random_uuid(),
  company_id        uuid        not null references core.companies(id) on delete restrict,
  import_kind       varchar(40) not null
                    check (import_kind in ('SHAREHOLDERS','POSITIONS','BANK_ACCOUNTS','PHONE_MIGRATION','TAX_PROFILES')),
  source_label      varchar(200) not null,
  source_document_id uuid,
  file_sha256       bytea       not null,
  mapping           jsonb       not null default '{}'::jsonb,
  dry_run           boolean     not null default true,
  rows_total        integer     not null default 0 check (rows_total >= 0),
  rows_accepted     integer     not null default 0 check (rows_accepted >= 0),
  rows_rejected     integer     not null default 0 check (rows_rejected >= 0),
  status            varchar(20) not null default 'draft'
                    check (status in ('draft','submitted','validated','running','completed','failed','cancelled')),
  requested_by      uuid        not null references authz.user_accounts(id) on delete restrict,
  submitted_by      uuid        references authz.user_accounts(id) on delete restrict,
  validated_by      uuid        references authz.user_accounts(id) on delete restrict,
  validated_at      timestamptz,
  started_at        timestamptz,
  finished_at       timestamptz,
  report_document_id uuid,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  created_by        uuid,
  updated_by        uuid,
  constraint import_batches_counts check (rows_accepted + rows_rejected <= rows_total),
  constraint import_batches_submitter check (status = 'draft' or submitted_by is not null),
  constraint import_batches_maker_checker
    check (validated_by is null
           or (submitted_by is not null and validated_by <> submitted_by)),
  constraint import_batches_validated_required
    check (status not in ('validated','running','completed')
           or (submitted_by is not null and validated_by is not null))
);
comment on table core.import_batches is
  'Lot d import. Maker/checker comme pour les exports : un import de masse ecrit dans le registre des actionnaires, il ne peut pas etre le fait d une seule personne. dry_run = true produit le rapport d exception sans ecrire.';

create table if not exists core.import_rejections (
  id            bigint generated always as identity primary key,
  batch_id      uuid        not null references core.import_batches(id) on delete cascade,
  source_line   integer     not null,
  reason_code   varchar(60) not null,
  reason_detail text,
  raw_payload   jsonb       not null default '{}'::jsonb,
  resolved_at   timestamptz,
  resolved_by   uuid        references authz.user_accounts(id) on delete restrict,
  resolution    text,
  created_at    timestamptz not null default now()
);
comment on table core.import_rejections is
  'Rapport d exception ligne a ligne. raw_payload conserve la charge utile brute pour permettre la reprise manuelle. Aucun rattrapage automatique n est autorise en cas de doute sur l identite du titulaire.';

create index if not exists idx_import_batches_company   on core.import_batches (company_id, status);
create index if not exists idx_import_batches_requester on core.import_batches (requested_by);
create index if not exists idx_import_batches_submitter on core.import_batches (submitted_by);
create index if not exists idx_import_batches_validator on core.import_batches (validated_by);
create index if not exists idx_import_rejections_batch  on core.import_rejections (batch_id, source_line);
create index if not exists idx_import_rejections_open   on core.import_rejections (batch_id) where resolved_at is null;
create index if not exists idx_import_rejections_resolver on core.import_rejections (resolved_by);

drop trigger if exists trg_import_batches_touch on core.import_batches;
create trigger trg_import_batches_touch before update on core.import_batches
  for each row execute function app.touch_updated_at();

-- ---------------------------------------------------------------------------
-- 6 ter. RECYCLAGE DE NUMERO (RG-30)
--   core.phone_history etait purement declarative : son commentaire annoncait un
--   blocage, aucun objet ne l implementait. Le trigger ci-dessous refuse un numero
--   deja historise pour une AUTRE partie et alimente l historique automatiquement.
-- ---------------------------------------------------------------------------
create or replace function core.guard_phone_recycling()
returns trigger language plpgsql as
$$
declare v_party uuid; v_other uuid;
begin
  if tg_op = 'UPDATE' and new.phone_e164 is not distinct from old.phone_e164 then
    return new;
  end if;
  v_party := new.party_id;

  select ph.party_id into v_other
    from core.phone_history ph
   where ph.phone_e164 = new.phone_e164
     and ph.reason <> 'NUMBERING_MIGRATION'
     and (v_party is null or ph.party_id <> v_party)
   limit 1;

  if v_other is not null then
    raise exception
      'Numero % deja historise pour un autre actionnaire : recyclage d un numero dormant probable (RG-30). Traitement manuel obligatoire, aucun rattrapage automatique.',
      new.phone_e164
      using errcode = 'unique_violation';
  end if;

  if v_party is not null then
    if tg_op = 'UPDATE' then
      update core.phone_history ph
         set valid_until = now()
       where ph.party_id = v_party and ph.phone_e164 = old.phone_e164 and ph.valid_until is null;
    end if;
    insert into core.phone_history (party_id, phone_e164, valid_from, reason)
    values (v_party, new.phone_e164, now(),
            case when tg_op = 'INSERT' then 'INITIAL' else 'AGENT_CHANGE' end);
  end if;
  return new;
end
$$;
comment on function core.guard_phone_recycling() is
  'RG-30 : le numero de telephone est un identifiant de connexion revocable. Toute reapparition d un numero historise pour un autre party_id est refusee et alimente l historique. Seule la migration de numerotation (NUMBERING_MIGRATION) est exemptee.';

drop trigger if exists trg_user_accounts_phone_guard on authz.user_accounts;
create trigger trg_user_accounts_phone_guard
  before insert or update of phone_e164, party_id on authz.user_accounts
  for each row execute function core.guard_phone_recycling();

-- =====================================================================================
-- 7. SCHEMA registry (1/3) : COMPTES-TITRES ET LEDGER APPEND-ONLY
-- =====================================================================================

create table if not exists registry.securities_accounts (
  id              uuid        primary key default gen_random_uuid(),
  company_id      uuid        not null references core.companies(id) on delete restrict,
  account_type    varchar(20) not null
                  check (account_type in ('ISSUANCE','HOLDING','TREASURY','CANCELLATION','ESCROW','TRANSIT')),
  share_class_id  uuid        not null references core.share_classes(id) on delete restrict,
  holder_party_id uuid        references core.parties(id) on delete restrict,
  right_nature    varchar(3)  not null default 'PP' check (right_nature in ('PP','NP','IND')),
  dismemberment_id uuid,
  undivided_id    uuid,
  label           varchar(160),
  opened_on       date        not null default current_date,
  closed_on       date,
  created_at      timestamptz not null default now(),
  created_by      uuid,
  constraint securities_accounts_holder_rule
    check ((account_type in ('ISSUANCE','CANCELLATION')) = (holder_party_id is null)),
  constraint securities_accounts_nature_rule
    check (right_nature = 'PP' or account_type = 'HOLDING'),
  -- UNE quotite = UN compte. Le demembrement ne dedouble pas la position : le compte
  -- est ouvert au nom du NU-PROPRIETAIRE et dismemberment_id route les droits.
  constraint securities_accounts_dismemberment_rule
    check ((right_nature = 'NP') = (dismemberment_id is not null)),
  -- Le titulaire d un compte indivis est le MANDATAIRE de l indivision au moment de
  -- l ouverture ; la liste opposable des coindivisaires est registry.undivided_shares,
  -- restituee au registre par registry.v_undivided_holders.
  constraint securities_accounts_undivided_rule
    check ((right_nature = 'IND') = (undivided_id is not null)),
  -- Cles composites : permettent aux lignes du ledger de reference le COUPLE
  -- (compte, categorie) et (compte, societe), et non deux colonnes independantes.
  constraint securities_accounts_id_class_unique   unique (id, share_class_id),
  constraint securities_accounts_id_company_unique unique (id, company_id)
);
comment on table  registry.securities_accounts is
  'Comptes-titres. ISSUANCE porte la contrepartie NEGATIVE de toutes les actions creees ; l invariant « somme des positions = actions emises » devient une consequence mecanique de l equilibre de chaque ecriture.';
comment on column registry.securities_accounts.account_type is
  'ISSUANCE (solde <= 0), HOLDING / TREASURY / ESCROW / TRANSIT (solde >= 0), CANCELLATION (solde >= 0, titres annules).';
comment on column registry.securities_accounts.right_nature is
  'PP plein proprietaire, NP nu-proprietaire (compte demembre), IND indivision. Il n existe PAS de compte « US » : le demembrement ne cree pas un second compte sur la meme quotite - cela doublerait le capital dans tout agregat et ferait echouer l equilibre en partie double. Le compte demembre est ouvert au nom du nu-proprietaire, l usufruitier est identifie par registry.dismemberments et le routage AGO / AGE / dividende / reserves / DPS est une DONNEE de cette table.';
comment on column registry.securities_accounts.dismemberment_id is
  'Obligatoire et exclusif si right_nature = NP. Attribut de ROUTAGE DE DROITS, pas de detention : la quotite reste entiere sur le compte.';
comment on column registry.securities_accounts.holder_party_id is
  'Titulaire inscrit. Pour un compte IND : le mandataire unique de l indivision (art. 538 al. 4 et pratique du registre) ; les coindivisaires et leurs quotes-parts sont dans registry.undivided_shares.';

create unique index if not exists securities_accounts_issuance_unique
  on registry.securities_accounts (company_id, share_class_id)
  where account_type = 'ISSUANCE';
create unique index if not exists securities_accounts_cancellation_unique
  on registry.securities_accounts (company_id, share_class_id)
  where account_type = 'CANCELLATION';
create unique index if not exists securities_accounts_holding_unique
  on registry.securities_accounts (company_id, share_class_id, holder_party_id, right_nature,
                                   coalesce(dismemberment_id, '00000000-0000-0000-0000-000000000000'::uuid),
                                   coalesce(undivided_id,    '00000000-0000-0000-0000-000000000000'::uuid))
  where account_type in ('HOLDING','TREASURY','ESCROW','TRANSIT');

-- Compteur du numero d ordre du registre (art. 746-1 6°), un par societe.
create table if not exists registry.registry_counters (
  company_id  uuid   primary key references core.companies(id) on delete restrict,
  last_number bigint not null default 0
);
comment on table registry.registry_counters is
  'Compteur transactionnel verrouille par societe. Serialise les ecritures : garantit l ordre du chainage de hachage ET la continuite du numero d ordre. Un trou ne peut resulter que d un ROLLBACK ; registry.detect_registry_gaps() les detecte.';

create table if not exists registry.movements (
  id                    uuid        primary key default gen_random_uuid(),
  company_id            uuid        not null references core.companies(id) on delete restrict,
  registry_no           bigint      not null,
  movement_ref          varchar(20) not null,
  nature                varchar(30) not null check (nature in (
                          'EMISSION_INITIALE','AUGMENTATION_NUMERAIRE','AUGMENTATION_NATURE',
                          'AUGMENTATION_INCORPORATION','SOUSCRIPTION','LIBERATION','CESSION',
                          'TRANSFERT','DONATION','SUCCESSION','CONVERSION_CATEGORIE',
                          'DIVISION_NOMINAL','REGROUPEMENT_NOMINAL','REDUCTION_CAPITAL',
                          'ANNULATION','RACHAT_PROPRE','NANTISSEMENT','MAINLEVEE_NANTISSEMENT',
                          'SEQUESTRE','MAINLEVEE_SEQUESTRE','DEMEMBREMENT','REUNION_USUFRUIT',
                          'CONTREPASSATION')),
  operation_date        date        not null,
  effective_date        date        not null,
  notified_to_company_on date,
  opposable_company_on  date,
  opposable_third_on    date,
  recorded_at           timestamptz not null default clock_timestamp(),
  recorded_by           uuid        not null,
  transferor_party_id   uuid        references core.parties(id),
  transferee_party_id   uuid        references core.parties(id),
  share_class_id        uuid        references core.share_classes(id),
  quantity              bigint,
  nominal_value_xof     bigint,
  unit_price_xof        bigint,
  total_price_xof       bigint,
  capital_operation_id  uuid        references core.capital_operations(id),
  operation_id          uuid,
  deed_reference        varchar(160),
  deed_formality        varchar(30) check (deed_formality in
                          ('BAILIFF_SERVICE','ACKNOWLEDGED_RECEIPT','NOTARIAL_ACCEPTANCE','DEPOSIT_CERTIFICATE')),
  document_id           uuid,
  document_sha256       bytea,
  keeps_seniority       boolean     not null default false,
  reverses_movement_id  uuid        unique references registry.movements(id),
  reversal_reason       text,
  comment               text,
  previous_hash         bytea       not null,
  hash                  bytea       not null,
  constraint movements_registry_no_unique unique (company_id, registry_no),
  constraint movements_id_company_unique  unique (id, company_id),
  constraint movements_ref_unique         unique (company_id, movement_ref),
  constraint movements_dates_coherent     check (operation_date <= effective_date),
  constraint movements_reversal_reason    check (reverses_movement_id is null or reversal_reason is not null),
  constraint movements_reversal_nature    check ((nature = 'CONTREPASSATION') = (reverses_movement_id is not null)),
  constraint movements_quantity_positive  check (quantity is null or quantity > 0),
  -- Les SIX mentions de l art. 746-1 ne sont pas facultatives pour une ecriture
  -- TRANSLATIVE : sans elles, registry.v_legal_register produit au commissaire aux
  -- comptes un registre non conforme, silencieusement.
  constraint movements_translative_mentions
    check (nature not in ('CESSION','TRANSFERT','DONATION','SUCCESSION','RACHAT_PROPRE')
           or (transferor_party_id is not null
               and transferee_party_id is not null
               and share_class_id     is not null
               and quantity           is not null
               and nominal_value_xof  is not null)),
  -- Emissions et annulations : pas de cedant, mais categorie, quantite et nominal
  -- restent des mentions obligatoires du registre.
  constraint movements_issuance_mentions
    check (nature not in ('EMISSION_INITIALE','AUGMENTATION_NUMERAIRE','AUGMENTATION_NATURE',
                          'AUGMENTATION_INCORPORATION','ANNULATION','REDUCTION_CAPITAL')
           or (share_class_id is not null and quantity is not null and nominal_value_xof is not null)),
  -- LE SAS MAKER/CHECKER N EST PAS OPTIONNEL. Sans cette contrainte, un unique
  -- detenteur de registry.movement.submit inscrivait directement une CESSION dans le
  -- registre, sans soumission ni validation : registry.operations n aurait ete qu une
  -- table de confort. Seuls les GREVEMENTS - purement declaratifs, sans deplacement de
  -- quantite - en sont dispenses.
  constraint movements_operation_required
    check (nature in ('NANTISSEMENT','MAINLEVEE_NANTISSEMENT','SEQUESTRE','MAINLEVEE_SEQUESTRE')
           or operation_id is not null)
);
comment on table  registry.movements is
  'En-tete du registre des titres nominatifs : un fait juridique date, numerote, chaine par hachage et CONTRE-PASSABLE. Aucun UPDATE, aucun DELETE. Fondement : art. 746-1 (numero d ordre continu, mentions obligatoires) et 746-2 (signature des inscriptions, declaration des dirigeants sur la tenue du registre). L art. 135 - registre special cote et paraphe - vise les PROCES-VERBAUX d assemblee, PAS le registre des titres nominatifs : voir assembly.minutes.';
comment on column registry.movements.registry_no is 'art. 746-1 6° : numero d ordre continu par societe, non reutilisable.';
comment on column registry.movements.movement_ref is 'Reference lisible portee par les documents : MVT-00000123.';
comment on column registry.movements.operation_date is 'Date de l acte constatant l operation (art. 763-1 : la cession doit etre constatee par ecrit).';
comment on column registry.movements.effective_date is
  'Date d effet = date de l inscription en compte, qui OPERE le transfert de propriete (art. 744-1). Ne jamais utiliser la date de signature de l acte.';
comment on column registry.movements.notified_to_company_on is 'art. 744-1 : date a laquelle l accord des parties a ete notifie a la societe emettrice.';
comment on column registry.movements.opposable_company_on is 'art. 763-1 : date d accomplissement de la formalite rendant la cession opposable a la societe.';
comment on column registry.movements.opposable_third_on is 'art. 763-1 : opposabilite aux tiers = formalite + publicite au RCCM.';
comment on column registry.movements.nominal_value_xof is 'art. 746-1 4° : valeur nominale des titres transferes, figee au moment de l ecriture.';
comment on column registry.movements.keeps_seniority is
  'art. 545 : succession, liquidation de communaute ou donation entre vifs au conjoint / parent au degre successible conservent l anciennete acquise pour le vote double.';
comment on column registry.movements.reverses_movement_id is
  'Contre-passation : ecriture INVERSE (memes comptes, quantites opposees, MEME date d effet). Le statut d un mouvement est derive, jamais stocke.';
comment on column registry.movements.hash is 'sha256(previous_hash || charge utile canonique). Chaine ordonnee par registry_no.';

create table if not exists registry.movement_lines (
  id                  bigint generated always as identity primary key,
  movement_id         uuid   not null references registry.movements(id) on delete restrict,
  company_id          uuid   not null references core.companies(id) on delete restrict,
  account_id          uuid   not null references registry.securities_accounts(id) on delete restrict,
  share_class_id      uuid   not null references core.share_classes(id) on delete restrict,
  quantity            bigint not null check (quantity <> 0),
  share_numbers       int8range,
  unit_price_xof      bigint check (unit_price_xof is null or unit_price_xof >= 0),
  paid_up_delta_xof   bigint not null default 0,
  lot_id              uuid,
  line_no             smallint not null default 1,
  -- La categorie de la LIGNE doit etre celle du COMPTE. Sans cette cle composite, le
  -- controle d equilibre groupe sur movement_lines.share_class_id tandis que
  -- positions_asof() groupe sur securities_accounts.share_class_id : deux attributions
  -- de categorie divergentes, une ecriture equilibree acceptee au COMMIT et un
  -- invariant I3 definitivement faux sur une table append-only, donc incorrigible.
  constraint movement_lines_account_class_fkey
    foreign key (account_id, share_class_id)
    references registry.securities_accounts(id, share_class_id) on delete restrict,
  -- Aucune ligne inter-societes : le compte et l en-tete doivent porter la meme societe.
  constraint movement_lines_movement_company_fkey
    foreign key (movement_id, company_id)
    references registry.movements(id, company_id) on delete restrict,
  constraint movement_lines_account_company_fkey
    foreign key (account_id, company_id)
    references registry.securities_accounts(id, company_id) on delete restrict
);
comment on table  registry.movement_lines is
  'Postings signes de la partie double. La somme des quantites d une ecriture vaut ZERO, PAR CATEGORIE : une conversion se decompose en annulation de l ancienne categorie + emission de la nouvelle. Les cles composites (account_id, share_class_id) et (*, company_id) rendent une ligne incoherente REJETEE A L INSERT, et non detectee a posteriori.';
comment on column registry.movement_lines.company_id is
  'Redondant par construction avec movements.company_id et securities_accounts.company_id : c est precisement ce qui permet aux deux cles composites d interdire toute ligne inter-societes.';
comment on column registry.movement_lines.quantity is 'Nombre d actions, signe. Debit du cedant negatif, credit du cessionnaire positif.';
comment on column registry.movement_lines.share_numbers is 'Plage de numeros de titres [debut, fin). Optionnelle mais recommandee ; unicite garantie par registry.numbered_holdings.';
comment on column registry.movement_lines.paid_up_delta_xof is 'Variation de la fraction liberee portee par la ligne (art. 389 : quart minimum a la souscription, solde sous 3 ans).';

create table if not exists registry.movement_seals (
  movement_id  uuid        primary key references registry.movements(id) on delete restrict,
  lines_count  smallint    not null,
  lines_sha256 bytea       not null,
  sealed_at    timestamptz not null default clock_timestamp()
);
comment on table registry.movement_seals is
  'Empreinte des lignes d une ecriture, calculee au COMMIT par le trigger differe. Complete le chainage de l en-tete, qui ne peut pas inclure des lignes inserees apres lui.';

create table if not exists registry.movement_signatures (
  id                  uuid        primary key default gen_random_uuid(),
  movement_id         uuid        not null references registry.movements(id) on delete restrict,
  signer_user_id      uuid        not null references authz.user_accounts(id),
  signer_party_id     uuid        references core.parties(id),
  signer_capacity     varchar(30) not null
                      check (signer_capacity in ('LEGAL_REPRESENTATIVE','DELEGATE')),
  delegation_id       uuid        references authz.delegations(id),
  signed_at           timestamptz not null default clock_timestamp(),
  signed_payload_sha256 bytea     not null,
  signature           bytea       not null,
  signature_algorithm varchar(30) not null,
  aal                 varchar(10),
  session_id          uuid        references authz.sessions(id),
  constraint movement_signatures_unique   unique (movement_id),
  constraint movement_signatures_delegate check (signer_capacity <> 'DELEGATE' or delegation_id is not null),
  -- Une « signature » sans signature n est qu une ligne de journal : elle ne prouve
  -- rien au commissaire aux comptes et rend l art. 746-1 in fine purement decoratif.
  constraint movement_signatures_material check (length(signature) > 0)
);
comment on table  registry.movement_signatures is
  'art. 746-1 in fine : TOUTE ecriture du registre doit etre signee par le representant legal ou son delegue. Une ecriture non signee existe mais n est pas produite au commissaire aux comptes.';
comment on column registry.movement_signatures.delegation_id is 'Tracabilite de la delegation (notaire, avocat, conseil juridique) exigee par l art. 746-1 al. 1.';

-- ---------------------------------------------------------------------------
-- 7.1 Numerotation, chainage, immuabilite
-- ---------------------------------------------------------------------------
-- Charge utile canonique d un maillon du registre. Extraite pour etre appelee A LA FOIS
-- par le trigger de scellement ET par le verificateur : sans cette fonction unique, le
-- verificateur ne peut que constater la continuite du chainage, jamais recalculer le
-- hash - toute alteration de la charge utile resterait « valide ».
-- Couvre TOUTES les colonnes juridiquement porteuses, y compris celles d opposabilite
-- (art. 763-1), de rattachement (operation, operation sur capital, document) et
-- d anciennete pour le vote double (art. 545).
create or replace function registry.movement_payload(p_m registry.movements)
returns text language sql immutable parallel safe as
$$
  select concat_ws('|',
    p_m.company_id::text, p_m.registry_no::text, p_m.movement_ref, p_m.nature,
    p_m.operation_date::text, p_m.effective_date::text,
    coalesce(p_m.notified_to_company_on::text, ''),
    coalesce(p_m.opposable_company_on::text, ''),
    coalesce(p_m.opposable_third_on::text, ''),
    -- INDEPENDANT DU FUSEAU DE SESSION. to_char(timestamptz, text) est STABLE, pas
    -- IMMUTABLE : son resultat depend du GUC TimeZone. Scelle par le backend en
    -- Africa/Porto-Novo puis recalcule par un psql en UTC, il produisait
    -- payload_valid = false sur la TOTALITE du registre - un verdict « registre
    -- falsifie » purement artefactuel. La normalisation en UTC rend la charge utile
    -- reellement immuable : timezone(text, timestamptz) et to_char(timestamp, text)
    -- sont l un et l autre IMMUTABLE.
    to_char(p_m.recorded_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    coalesce(p_m.recorded_by::text, ''),
    coalesce(p_m.transferor_party_id::text, ''), coalesce(p_m.transferee_party_id::text, ''),
    coalesce(p_m.share_class_id::text, ''), coalesce(p_m.quantity::text, ''),
    coalesce(p_m.nominal_value_xof::text, ''), coalesce(p_m.unit_price_xof::text, ''),
    coalesce(p_m.total_price_xof::text, ''),
    coalesce(p_m.capital_operation_id::text, ''), coalesce(p_m.operation_id::text, ''),
    coalesce(p_m.deed_reference, ''), coalesce(p_m.deed_formality, ''),
    coalesce(p_m.document_id::text, ''),
    coalesce(encode(p_m.document_sha256, 'hex'), ''),
    case when p_m.keeps_seniority then '1' else '0' end,
    coalesce(p_m.reverses_movement_id::text, ''), coalesce(p_m.reversal_reason, ''),
    coalesce(p_m.comment, ''))
$$;

comment on function registry.movement_payload(registry.movements) is
  'Serialisation canonique et IMMUTABLE d une ecriture. Source unique du hachage : appelee par registry.seal_movement() et par registry.verify_hash_chain(). Toute colonne absente d ici est modifiable sans casser la chaine - c est pourquoi elle couvre l integralite des colonnes juridiquement porteuses.';

create or replace function registry.seal_movement()
returns trigger language plpgsql as
$$
declare v_prev bytea; v_ok boolean;
begin
  -- Numero d ordre : verrou de ligne sur le compteur de la societe.
  -- INCONDITIONNEL. Si l appelant fournissait registry_no, aucun verrou n etait pris et
  -- deux transactions concurrentes lisaient le meme previous_hash : deux maillons
  -- freres, fourche indetectable par un controle de continuite.
  if new.registry_no is not null then
    raise exception
      'registry_no est attribue par la base (compteur verrouille, art. 746-1 6°) : il ne peut pas etre fourni par l appelant.'
      using errcode = 'restrict_violation';
  end if;
  insert into registry.registry_counters as c (company_id, last_number)
  values (new.company_id, 1)
  on conflict (company_id) do update set last_number = c.last_number + 1
  returning c.last_number into new.registry_no;

  -- Reference lisible et temps de transaction : derives, jamais fournis. recorded_at
  -- porte la dimension « temps de transaction » de la bitemporalite, sur laquelle
  -- repose positions_asof(p_known_at) : la laisser surchargeable la falsifie.
  new.movement_ref := 'MVT-' || lpad(new.registry_no::text, 8, '0');
  new.recorded_at  := clock_timestamp();
  -- L acteur est DERIVE du contexte, jamais repris de l appelant : recorded_by entre
  -- dans le hachage, une valeur fournie serait une signature usurpee scellee comme
  -- authentique. Fail-closed : pas de contexte, pas d ecriture.
  new.recorded_by  := app.current_account_id();
  if new.recorded_by is null then
    raise exception
      'Ecriture au registre sans acteur identifie : le contexte applicatif est absent (JWT PostgREST ou SET LOCAL app.user_id sous le role app_backend).'
      using errcode = 'insufficient_privilege';
  end if;

  -- L operation referencee doit exister, appartenir a la meme societe, etre REELLEMENT
  -- passee par le sas : soumise, validee, et par deux personnes distinctes. La seule FK
  -- accepterait une operation en brouillon ou rejetee.
  if new.operation_id is not null then
    select true into v_ok
      from registry.operations o
     where o.id = new.operation_id
       and o.company_id = new.company_id
       and o.status in ('validated','applied')
       and o.submitted_by is not null
       and o.validated_by is not null
       and o.validated_by <> o.submitted_by;
    if not coalesce(v_ok, false) then
      raise exception
        'Ecriture rattachee a l operation % : operation inexistante, d une autre societe, non validee, ou validee par son propre soumetteur (maker/checker, CLAUDE.md § 5 invariant 11).',
        new.operation_id
        using errcode = 'insufficient_privilege';
    end if;
  end if;

  -- Contre-passation : memes date d effet que l ecriture corrigee, et pas de
  -- contre-passation d une contre-passation (RG-03 / decision D3).
  if new.reverses_movement_id is not null then
    perform 1
       from registry.movements o
      where o.id = new.reverses_movement_id
        and o.company_id = new.company_id
        and o.effective_date = new.effective_date
        and o.nature <> 'CONTREPASSATION';
    if not found then
      raise exception
        'Contre-passation invalide : l ecriture corrigee doit appartenir a la meme societe, porter LA MEME date d effet (%) et ne pas etre elle-meme une CONTREPASSATION.',
        new.effective_date
        using errcode = 'check_violation';
    end if;
  end if;

  select m.hash into v_prev
    from registry.movements m
   where m.company_id = new.company_id
   order by m.registry_no desc
   limit 1;
  v_prev := coalesce(v_prev, app.sha256('EKANBONOU-REGISTRY-GENESIS/' || new.company_id::text));

  new.previous_hash := v_prev;
  new.hash := extensions.digest(
    v_prev || convert_to(registry.movement_payload(new), 'UTF8'), 'sha256');
  return new;
end
$$;

comment on function registry.seal_movement() is
  'BEFORE INSERT sur registry.movements : attribue INCONDITIONNELLEMENT le numero d ordre (verrou de ligne = serialisation par societe), la reference lisible et l horodatage de transaction, verifie la coherence d une contre-passation, puis scelle le maillon de la chaine de hachage.';

drop trigger if exists trg_movements_seal on registry.movements;
create trigger trg_movements_seal before insert on registry.movements
  for each row execute function registry.seal_movement();

drop trigger if exists trg_movements_immutable on registry.movements;
create trigger trg_movements_immutable before update or delete on registry.movements
  for each row execute function app.forbid_mutation();
drop trigger if exists trg_movement_lines_immutable on registry.movement_lines;
create trigger trg_movement_lines_immutable before update or delete on registry.movement_lines
  for each row execute function app.forbid_mutation();
drop trigger if exists trg_movement_seals_immutable on registry.movement_seals;
create trigger trg_movement_seals_immutable before update or delete on registry.movement_seals
  for each row execute function app.forbid_mutation();
drop trigger if exists trg_movement_signatures_immutable on registry.movement_signatures;
create trigger trg_movement_signatures_immutable before update or delete on registry.movement_signatures
  for each row execute function app.forbid_mutation();

-- Signature d une ecriture (art. 746-1 in fine) : la FK seule accepterait une
-- delegation expiree, revoquee ou d un autre objet, un signataire depourvu du droit de
-- signer, et un niveau d assurance faible alors que le role CEO est requires_aal2.
create or replace function registry.check_movement_signature()
returns trigger language plpgsql as
$$
declare v_ok boolean; v_actor uuid;
begin
  -- SIGNATAIRE ET NIVEAU D ASSURANCE DERIVES DU CONTEXTE, jamais recus en colonnes.
  -- Sans cela, tout role capable d ecrire dans cette table fabriquait une signature
  -- attribuee au PDG, avec un `aal` auto-declare : le step-up etait decoratif.
  v_actor := app.current_account_id();
  if v_actor is null then
    raise exception
      'Signature d une ecriture du registre sans acteur identifie : contexte applicatif absent.'
      using errcode = 'insufficient_privilege';
  end if;
  if new.signer_user_id is not null and new.signer_user_id <> v_actor then
    raise exception
      'Le signataire declare (%) n est pas l auteur de l insertion (%) : une signature ne se depose pas pour autrui.',
      new.signer_user_id, v_actor
      using errcode = 'insufficient_privilege';
  end if;
  new.signer_user_id := v_actor;
  new.aal            := app.current_aal();

  if new.aal is distinct from 'aal2' then
    raise exception
      'Signature d une ecriture du registre sans step-up : aal = %, « aal2 » exige (art. 746-1 in fine, profil signataire requires_aal2).',
      coalesce(new.aal, 'absent')
      using errcode = 'insufficient_privilege';
  end if;

  if new.signer_capacity = 'DELEGATE' then
    select true into v_ok
      from authz.delegations d
     where d.id = new.delegation_id
       and d.purpose = 'REGISTRY_SIGNATURE'
       and d.delegate_id = new.signer_user_id
       and d.revoked_at is null
       and new.signed_at >= d.valid_from
       and new.signed_at <  d.valid_until;
    if not coalesce(v_ok, false) then
      raise exception
        'Delegation de signature invalide : purpose <> REGISTRY_SIGNATURE, delegataire different du signataire, delegation revoquee ou hors periode de validite (art. 746-1 al. 1).'
        using errcode = 'insufficient_privilege';
    end if;
  end if;

  -- Le SIGNATAIRE - et non l appelant - doit detenir la permission de signer.
  select true into v_ok
    from authz.user_roles ur
    join authz.role_permissions rp on rp.role_code = ur.role_code
   where ur.user_id = new.signer_user_id
     and rp.permission_code = 'registry.movement.sign'
     and ur.revoked_at is null
     and ur.approved_by is not null
     and ur.valid_from <= new.signed_at
     and (ur.valid_until is null or ur.valid_until > new.signed_at)
   limit 1;
  if not coalesce(v_ok, false) then
    raise exception
      'Le signataire % ne detient pas la permission registry.movement.sign a la date de signature.',
      new.signer_user_id
      using errcode = 'insufficient_privilege';
  end if;

  return new;
end
$$;

drop trigger if exists trg_movement_signatures_check on registry.movement_signatures;
create trigger trg_movement_signatures_check
  before insert on registry.movement_signatures
  for each row execute function registry.check_movement_signature();

-- ---------------------------------------------------------------------------
-- 7.2 INVARIANTS : equilibre par ecriture ET par categorie, solde jamais negatif
--     a AUCUNE date de valeur. Triggers CONTRAINTE differes : ils s executent au
--     COMMIT, ce qui autorise l insertion des lignes une par une et rend le
--     controle insensible a l ordre d insertion.
-- ---------------------------------------------------------------------------
-- Une ecriture SCELLEE ne recoit plus de ligne. Sans ce garde-fou, il suffisait
-- d ajouter dans une transaction ULTERIEURE une paire de lignes equilibree : le
-- controle d equilibre repassait, le sceau restait celui de l etat initial (il est
-- lui-meme append-only, donc non rattrapable) et les positions, droits de vote et
-- dividendes derives changeaient sans casser ni le sceau ni la chaine de hachage.
create or replace function registry.forbid_lines_on_sealed_movement()
returns trigger language plpgsql as
$$
begin
  if exists (select 1 from registry.movement_seals s where s.movement_id = new.movement_id) then
    raise exception
      'Ecriture % deja scellee : aucune ligne ne peut lui etre ajoutee. Corriger par CONTREPASSATION puis nouvelle ecriture (RG-03).',
      new.movement_id
      using errcode = 'restrict_violation';
  end if;
  return new;
end
$$;

drop trigger if exists trg_movement_lines_sealed on registry.movement_lines;
create trigger trg_movement_lines_sealed
  before insert on registry.movement_lines
  for each row execute function registry.forbid_lines_on_sealed_movement();

-- ECRITURE SANS AUCUNE LIGNE. Tous les controles d integrite (equilibre, coherence
-- en-tete / ledger, symetrie de contre-passation, scellement) sont portes par des
-- triggers poses sur movement_lines : une ecriture depourvue de ligne n en declenchait
-- AUCUN. On pouvait donc inscrire une CESSION translative, numerotee, chainee, affichee
-- dans registry.v_legal_register avec toutes les mentions de l art. 746-1 - et sans le
-- moindre effet au ledger. Le registre produit au commissaire aux comptes mentait, et
-- assert_registry_invariant() restait coherent puisque aucune position n avait bouge.
-- Seuls les GREVEMENTS sont legitimement sans ligne : ils bloquent la cessibilite, ils
-- ne deplacent pas de titres (RG-04). Ils recoivent alors un sceau EXPLICITE a zero
-- ligne, sans quoi des lignes pourraient leur etre ajoutees plus tard.
create or replace function registry.check_movement_has_lines()
returns trigger language plpgsql as
$$
declare v_count integer;
begin
  select count(*) into v_count
    from registry.movement_lines l where l.movement_id = new.id;

  if v_count > 0 then
    return null;
  end if;

  if new.nature not in ('NANTISSEMENT','MAINLEVEE_NANTISSEMENT','SEQUESTRE','MAINLEVEE_SEQUESTRE') then
    raise exception
      'Ecriture % de nature % sans aucune ligne de ledger : elle produirait une mention au registre legal sans effet sur les positions. Seuls les grevements (RG-04) sont sans ligne.',
      new.id, new.nature
      using errcode = 'check_violation';
  end if;

  insert into registry.movement_seals (movement_id, lines_count, lines_sha256)
  values (new.id, 0, app.sha256(''))
  on conflict (movement_id) do nothing;
  return null;
end
$$;

comment on function registry.check_movement_has_lines() is
  'Controle differe sur registry.movements : toute ecriture autre qu un grevement doit porter au moins une ligne de ledger. Un grevement recoit un sceau explicite a zero ligne, qui ferme definitivement l ecriture.';

drop trigger if exists trg_movements_have_lines on registry.movements;
create constraint trigger trg_movements_have_lines
  after insert on registry.movements
  deferrable initially deferred
  for each row execute function registry.check_movement_has_lines();

-- DEDUPLICATION DES CONTROLES DIFFERES.
--   Un CONSTRAINT TRIGGER ne peut etre que FOR EACH ROW (contrainte du moteur) : sans
--   garde, une ecriture de n lignes declenche n agregations sur l integralite de
--   l ecriture, soit un cout O(n^2) paye AU COMMIT, verrous tenus. La ligne de plus
--   petit id porte le controle pour toute l ecriture ; les autres sortent
--   immediatement. Le complement indispensable est le trigger ci-dessus : aucune ligne
--   ne peut arriver apres le scellement, donc aucun controle ne peut etre esquive.
--   (Une table temporaire de session serait un anti-pattern ici : Supavisor en mode
--   transaction les interdit.)
create or replace function registry.is_first_line_of_movement(p_movement_id uuid, p_line_id bigint)
returns boolean language sql stable as
$$
  select p_line_id = (select min(l.id) from registry.movement_lines l
                       where l.movement_id = p_movement_id)
$$;

create or replace function registry.check_movement_balance()
returns trigger language plpgsql as
$$
declare r record; v_count smallint; v_digest bytea;
        v_header_qty bigint; v_lines_qty bigint;
        v_seal_digest bytea; v_seal_count smallint;
begin
  if not registry.is_first_line_of_movement(new.movement_id, new.id) then
    return null;                       -- controle deja porte par la premiere ligne
  end if;

  for r in
    select l.share_class_id, sum(l.quantity) as total
      from registry.movement_lines l
     where l.movement_id = new.movement_id
     group by l.share_class_id
     having sum(l.quantity) <> 0
  loop
    raise exception
      'Ecriture % desequilibree sur la categorie % : somme des quantites = % (attendu 0).',
      new.movement_id, r.share_class_id, r.total
      using errcode = 'check_violation';
  end loop;

  -- Coherence en-tete / ledger. movements.quantity est la mention figee produite au
  -- commissaire aux comptes par registry.v_legal_register : si elle diverge de la
  -- somme des lignes, le document opposable ment. C est exactement la double source de
  -- verite que la decision D1 elimine cote positions.
  select m.quantity into v_header_qty
    from registry.movements m where m.id = new.movement_id;
  if v_header_qty is not null then
    select coalesce(sum(l.quantity), 0) into v_lines_qty
      from registry.movement_lines l
     where l.movement_id = new.movement_id and l.quantity > 0;
    if v_lines_qty <> v_header_qty then
      raise exception
        'Ecriture % : la mention d en-tete quantity = % ne correspond pas au ledger (somme des quantites creditees = %).',
        new.movement_id, v_header_qty, v_lines_qty
        using errcode = 'check_violation';
    end if;
  end if;

  -- Contre-passation : lignes EXACTEMENT opposees, compte par compte et categorie par
  -- categorie. RG-03 et la decision D3 fondent tout le modele de correction sur cette
  -- symetrie ; rien ne la verifiait.
  for r in
    select coalesce(a.account_id, b.account_id)         as account_id,
           coalesce(a.share_class_id, b.share_class_id) as share_class_id,
           coalesce(a.total, 0)                         as reversal_total,
           coalesce(b.total, 0)                         as origin_total
      from (select l.account_id, l.share_class_id, sum(l.quantity) as total
              from registry.movement_lines l
             where l.movement_id = new.movement_id
             group by l.account_id, l.share_class_id) a
      full join (select l.account_id, l.share_class_id, sum(l.quantity) as total
                   from registry.movement_lines l
                   join registry.movements m on m.id = l.movement_id
                  where m.id = (select mm.reverses_movement_id from registry.movements mm
                                 where mm.id = new.movement_id)
                  group by l.account_id, l.share_class_id) b
        on b.account_id = a.account_id and b.share_class_id = a.share_class_id
     where exists (select 1 from registry.movements mm
                    where mm.id = new.movement_id and mm.reverses_movement_id is not null)
       and coalesce(a.total, 0) <> -coalesce(b.total, 0)
  loop
    raise exception
      'Contre-passation % non symetrique sur le compte % / categorie % : % au lieu de % (RG-03 : quantites opposees sur les MEMES comptes).',
      new.movement_id, r.account_id, r.share_class_id, r.reversal_total, -r.origin_total
      using errcode = 'check_violation';
  end loop;

  -- Scellement des lignes.
  select count(*)::smallint,
         extensions.digest(convert_to(coalesce(string_agg(
           concat_ws(':', l.account_id::text, l.share_class_id::text, l.quantity::text,
                          coalesce(l.share_numbers::text, ''), coalesce(l.unit_price_xof::text, ''),
                          l.paid_up_delta_xof::text),
           '|' order by l.id), ''), 'UTF8'), 'sha256')
    into v_count, v_digest
    from registry.movement_lines l
   where l.movement_id = new.movement_id;

  select s.lines_count, s.lines_sha256 into v_seal_count, v_seal_digest
    from registry.movement_seals s where s.movement_id = new.movement_id;

  if v_seal_digest is null then
    insert into registry.movement_seals (movement_id, lines_count, lines_sha256)
    values (new.movement_id, v_count, v_digest);
  elsif v_seal_digest <> v_digest or v_seal_count <> v_count then
    raise exception
      'Ecriture % : le sceau existant (% lignes) ne correspond plus au contenu (% lignes). Les lignes d une ecriture scellee ne peuvent pas etre completees.',
      new.movement_id, v_seal_count, v_count
      using errcode = 'restrict_violation';
  end if;

  return null;
end
$$;

comment on function registry.check_movement_balance() is
  'Controle differe UNIQUE par ecriture (deduplique sur la premiere ligne) : equilibre par categorie, coherence de la mention d en-tete quantity avec le ledger, symetrie exacte d une contre-passation, puis scellement des lignes. Un sceau divergent leve une exception au lieu d etre ignore.';

drop trigger if exists trg_movement_lines_balance on registry.movement_lines;
create constraint trigger trg_movement_lines_balance
  after insert on registry.movement_lines
  deferrable initially deferred
  for each row execute function registry.check_movement_balance();

-- Solde jamais negatif A AUCUNE DATE DE VALEUR. Le controle est BORNE : on calcule le
-- solde acquis avant la plus ancienne date d effet touchee par l ecriture, puis on ne
-- rejoue la fonction fenetre que sur la queue de la serie. Un rescan integral de
-- l historique a chaque ligne rendait le compte ISSUANCE - qui concentre par
-- construction toutes les emissions - quadratique.
create or replace function registry.check_account_running_balance()
returns trigger language plpgsql as
$$
declare v_type text; v_min bigint; v_max bigint; v_from date; v_base bigint;
begin
  if new.id <> (select min(l.id) from registry.movement_lines l
                 where l.movement_id = new.movement_id and l.account_id = new.account_id)
  then
    return null;                       -- controle deja porte pour ce couple (ecriture, compte)
  end if;

  select a.account_type into v_type
    from registry.securities_accounts a where a.id = new.account_id;

  select min(m.effective_date) into v_from
    from registry.movement_lines l
    join registry.movements m on m.id = l.movement_id
   where l.movement_id = new.movement_id and l.account_id = new.account_id;

  select coalesce(sum(l.quantity), 0) into v_base
    from registry.movement_lines l
    join registry.movements m on m.id = l.movement_id
   where l.account_id = new.account_id and m.effective_date < v_from;

  select min(cum), max(cum) into v_min, v_max
    from (
      select v_base + sum(l.quantity) over (order by m.effective_date, m.registry_no, l.id) as cum
        from registry.movement_lines l
        join registry.movements m on m.id = l.movement_id
       where l.account_id = new.account_id
         and m.effective_date >= v_from
    ) t;

  v_min := least(coalesce(v_min, v_base), v_base);
  v_max := greatest(coalesce(v_max, v_base), v_base);

  if v_type = 'ISSUANCE' then
    if v_max > 0 then
      raise exception 'Compte EMISSION % : solde positif (%) a une date de valeur intermediaire.',
        new.account_id, v_max using errcode = 'check_violation';
    end if;
  else
    if v_min < 0 then
      raise exception
        'Compte % : solde negatif (%) a une date de valeur intermediaire. Une ecriture antidatee ne peut pas rendre une position negative dans le passe.',
        new.account_id, v_min using errcode = 'check_violation';
    end if;
  end if;
  return null;
end
$$;

comment on function registry.check_account_running_balance() is
  'Controle par fonction fenetre sur la serie chronologique du compte, BORNEE a partir de la plus ancienne date d effet touchee : un mouvement antidate (succession declaree 8 mois apres le deces) peut rendre un solde negatif a une date intermediaire alors que le solde final reste positif. Deduplique par couple (ecriture, compte).';

drop trigger if exists trg_movement_lines_solde on registry.movement_lines;
create constraint trigger trg_movement_lines_solde
  after insert on registry.movement_lines
  deferrable initially deferred
  for each row execute function registry.check_account_running_balance();

create index if not exists idx_securities_accounts_company on registry.securities_accounts (company_id);
create index if not exists idx_securities_accounts_holder  on registry.securities_accounts (holder_party_id);
create index if not exists idx_securities_accounts_class   on registry.securities_accounts (share_class_id);
create index if not exists idx_movements_company_effective on registry.movements (company_id, effective_date, registry_no);
create index if not exists idx_movements_recorded          on registry.movements (company_id, recorded_at);
create index if not exists idx_movements_transferor        on registry.movements (transferor_party_id);
create index if not exists idx_movements_transferee        on registry.movements (transferee_party_id);
create index if not exists idx_movements_class             on registry.movements (share_class_id);
create index if not exists idx_movements_capital_operation on registry.movements (capital_operation_id);
create index if not exists idx_movements_operation         on registry.movements (operation_id);
create index if not exists idx_movements_reverses          on registry.movements (reverses_movement_id);
create index if not exists idx_movement_lines_movement     on registry.movement_lines (movement_id, id);
create index if not exists idx_movement_lines_account      on registry.movement_lines (account_id, id);
-- Couvre le controle de solde borne : (compte -> mouvement -> date d effet).
create index if not exists idx_movement_lines_account_mvt  on registry.movement_lines (account_id, movement_id);
create index if not exists idx_movement_lines_company      on registry.movement_lines (company_id);
create index if not exists idx_movement_lines_class        on registry.movement_lines (share_class_id);
create index if not exists idx_movement_lines_lot          on registry.movement_lines (lot_id);
create index if not exists idx_movement_signatures_signer  on registry.movement_signatures (signer_user_id);
create index if not exists idx_movement_signatures_deleg   on registry.movement_signatures (delegation_id);
create index if not exists idx_movement_signatures_session on registry.movement_signatures (session_id);

-- =====================================================================================
-- 8. SCHEMA registry (2/3) : LOTS, NUMEROS, DEMEMBREMENT, GREVEMENTS, WORKFLOWS
-- =====================================================================================

create table if not exists registry.lots (
  id                  uuid   primary key default gen_random_uuid(),
  account_id          uuid   not null references registry.securities_accounts(id) on delete restrict,
  initial_quantity    bigint not null check (initial_quantity > 0),
  registered_since    date   not null,
  dividend_entitlement_date date not null,
  nominal_value_xof   bigint not null check (nominal_value_xof > 0),
  paid_up_xof         bigint not null default 0 check (paid_up_xof >= 0),
  cost_basis_xof      bigint,
  origin_movement_id  uuid   not null references registry.movements(id) on delete restrict,
  closed_at           timestamptz,
  created_at          timestamptz not null default now(),
  constraint lots_paid_up_le_nominal check (paid_up_xof <= nominal_value_xof * initial_quantity)
);
comment on table  registry.lots is
  'Lots de titres homogenes. Indispensables au vote double (anciennete continue au nominatif), au prorata temporis et a la fraction liberee. Convention d imputation en sortie : FIFO, figee dans le code.';
comment on column registry.lots.registered_since is
  'art. 544 / 752 : point de depart du delai de 2 ans d inscription nominative ouvrant le droit de vote double. Reinitialise a tout transfert de propriete sauf cas de l art. 545.';
comment on column registry.lots.dividend_entitlement_date is 'Date de jouissance : borne inferieure du prorata temporis dans le moteur de dividendes.';
comment on column registry.lots.paid_up_xof is
  'Montant total libere du lot. Base du premier dividende (art. 145 : interet sur le montant LIBERE, pas sur le nominal).';

do $fk$
begin
  if not exists (select 1 from pg_constraint where conname = 'movement_lines_lot_id_fkey') then
    alter table registry.movement_lines
      add constraint movement_lines_lot_id_fkey
      foreign key (lot_id) references registry.lots(id) on delete restrict;
  end if;
end
$fk$;

create table if not exists registry.numbered_holdings (
  id                bigint generated always as identity primary key,
  company_id        uuid      not null references core.companies(id) on delete restrict,
  account_id        uuid      not null references registry.securities_accounts(id) on delete restrict,
  share_class_id    uuid      not null references core.share_classes(id) on delete restrict,
  share_numbers     int8range not null,
  period            daterange not null,
  entry_movement_id uuid      not null references registry.movements(id) on delete restrict,
  exit_movement_id  uuid      references registry.movements(id) on delete restrict,
  constraint numbered_holdings_no_overlap
    exclude using gist (company_id with =, share_class_id with =, share_numbers with &&, period with &&)
);
comment on table registry.numbered_holdings is
  'Detention par NUMEROS de titres, bitemporelle. La contrainte d exclusion GiST rend impossible qu un meme numero appartienne a deux comptes a la meme date : garantie par le moteur, pas par un trigger applicatif, donc sure en concurrence sans niveau SERIALIZABLE.';

create table if not exists registry.dismemberments (
  id                     uuid        primary key default gen_random_uuid(),
  company_id             uuid        not null references core.companies(id) on delete restrict,
  usufructuary_party_id  uuid        not null references core.parties(id) on delete restrict,
  bare_owner_party_id    uuid        not null references core.parties(id) on delete restrict,
  origin                 varchar(30) not null
                         check (origin in ('DONATION','SUCCESSION','TEMPORARY_TRANSFER','CONTRACT')),
  starts_on              date        not null,
  ends_on                date,
  vote_ago_holder        varchar(20) not null default 'USUFRUCTUARY'
                         check (vote_ago_holder in ('USUFRUCTUARY','BARE_OWNER')),
  vote_age_holder        varchar(20) not null default 'BARE_OWNER'
                         check (vote_age_holder in ('USUFRUCTUARY','BARE_OWNER')),
  dividend_holder        varchar(20) not null default 'USUFRUCTUARY'
                         check (dividend_holder in ('USUFRUCTUARY','BARE_OWNER')),
  reserves_holder        varchar(20) not null default 'BARE_OWNER'
                         check (reserves_holder in ('USUFRUCTUARY','BARE_OWNER')),
  preemptive_right_holder varchar(20) not null default 'BARE_OWNER'
                         check (preemptive_right_holder in ('USUFRUCTUARY','BARE_OWNER')),
  statutes_reference     varchar(160),
  deed_document_id       uuid,
  created_at             timestamptz not null default now(),
  created_by             uuid,
  constraint dismemberments_distinct check (usufructuary_party_id <> bare_owner_party_id),
  constraint dismemberments_period   check (ends_on is null or ends_on > starts_on)
);
comment on table  registry.dismemberments is
  'Usufruit / nue-propriete. UN SEUL compte-titres porte la quotite demembree (right_nature = NP, titulaire = nu-proprietaire) : ouvrir deux comptes sur la meme quotite doublerait le capital dans tout agregat et rendrait l ecriture d ouverture impossible a equilibrer. Le routage des droits est une DONNEE, pas une regle codee en dur : il depend du type d assemblee (vote_ago_holder / vote_age_holder), des statuts et, pour la distribution de RESERVES, d un regime distinct (quasi-usufruit). registry.voting_rights_asof() lit cette table pour attribuer la voix au titulaire designe.';
comment on column registry.dismemberments.preemptive_right_holder is
  'art. 581-585 : a defaut d accord le DPS appartient au nu-proprietaire ; l usufruitier peut s y substituer si le nu-proprietaire n a ni souscrit ni vendu 8 jours au moins avant l expiration du delai.';

create table if not exists registry.undivided_ownerships (
  id                    uuid        primary key default gen_random_uuid(),
  company_id            uuid        not null references core.companies(id) on delete restrict,
  origin                varchar(40),
  created_at            timestamptz not null default now(),
  created_by            uuid
);
comment on table registry.undivided_ownerships is
  'Indivision : la position vote EN BLOC via un mandataire unique, elle ne se repartit jamais en quotes-parts de voix. Le mandat vit dans registry.undivided_mandates (il se succede dans le temps), les quotes-parts dans registry.undivided_shares.';

-- Le mandataire d une indivision change : le porter en colonnes sur l indivision
-- interdisait toute historisation et n empechait pas deux mandats simultanes des lors
-- que l on ajoutait des lignes. Table dediee + contrainte d exclusion temporelle.
create table if not exists registry.undivided_mandates (
  id                 uuid        primary key default gen_random_uuid(),
  undivided_id       uuid        not null references registry.undivided_ownerships(id) on delete restrict,
  mandatary_party_id uuid        not null references core.parties(id) on delete restrict,
  designated_by      varchar(20) not null check (designated_by in ('AGREEMENT','COURT')),
  court_reference    varchar(200),
  starts_on          date        not null,
  ends_on            date,
  deed_document_id   uuid,
  created_at         timestamptz not null default now(),
  created_by         uuid,
  constraint undivided_mandates_period check (ends_on is null or ends_on > starts_on),
  constraint undivided_mandates_court  check (designated_by <> 'COURT' or court_reference is not null),
  constraint undivided_mandates_single_in_time
    exclude using gist (undivided_id with =,
                        daterange(starts_on, ends_on, '[)') with &&)
);
comment on table registry.undivided_mandates is
  'Mandats successifs de representation d une indivision. La contrainte d exclusion GiST rend DEUX mandataires simultanes impossibles - garantie par le moteur, pas par un commentaire.';

create table if not exists registry.undivided_shares (
  undivided_id   uuid   not null references registry.undivided_ownerships(id) on delete restrict,
  party_id       uuid   not null references core.parties(id) on delete restrict,
  share_num      bigint not null check (share_num > 0),
  share_den      bigint not null check (share_den > 0),
  primary key (undivided_id, party_id)
);
comment on table registry.undivided_shares is
  'Quotes-parts exactes des indivisaires, en fraction (jamais en pourcentage arrondi). La somme des quotes-parts d une indivision vaut EXACTEMENT 1 : sans cet invariant, la repartition d un dividende ou d un boni de liquidation n est pas testable.';

-- Somme des quotes-parts = 1. Trigger contrainte differe : les lignes d une indivision
-- s inserent une a une, la somme n a de sens qu au COMMIT.
create or replace function registry.check_undivided_shares_total()
returns trigger language plpgsql as
$$
declare v_id uuid; v_total numeric;
begin
  v_id := coalesce(new.undivided_id, old.undivided_id);
  select coalesce(sum(us.share_num::numeric / us.share_den), 0)
    into v_total
    from registry.undivided_shares us where us.undivided_id = v_id;
  if v_total <> 1 then
    raise exception
      'Indivision % : somme des quotes-parts = % (attendu exactement 1). Une indivision incomplete rend indeterminee la repartition du dividende et du boni.',
      v_id, v_total
      using errcode = 'check_violation';
  end if;
  return null;
end
$$;

drop trigger if exists trg_undivided_shares_total on registry.undivided_shares;
create constraint trigger trg_undivided_shares_total
  after insert or update or delete on registry.undivided_shares
  deferrable initially deferred
  for each row execute function registry.check_undivided_shares_total();

do $fk$
begin
  if not exists (select 1 from pg_constraint where conname = 'securities_accounts_dismemberment_fkey') then
    alter table registry.securities_accounts
      add constraint securities_accounts_dismemberment_fkey
      foreign key (dismemberment_id) references registry.dismemberments(id) on delete restrict;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'securities_accounts_undivided_fkey') then
    alter table registry.securities_accounts
      add constraint securities_accounts_undivided_fkey
      foreign key (undivided_id) references registry.undivided_ownerships(id) on delete restrict;
  end if;
end
$fk$;

create table if not exists registry.encumbrances (
  id                    uuid        primary key default gen_random_uuid(),
  company_id            uuid        not null references core.companies(id) on delete restrict,
  account_id            uuid        not null references registry.securities_accounts(id) on delete restrict,
  encumbrance_type      varchar(20) not null check (encumbrance_type in ('PLEDGE','ESCROW','SEIZURE')),
  creditor_party_id     uuid        references core.parties(id),
  grantor_party_id      uuid        not null references core.parties(id),
  encumbered_quantity   bigint      not null check (encumbered_quantity > 0),
  share_numbers         int8range,
  project_notified_on   date,
  company_consent_on    date,
  deemed_consent_on     date,
  declared_on           date        not null,
  released_on           date,
  vote_exercised_by     varchar(20) not null default 'GRANTOR'
                        check (vote_exercised_by in ('GRANTOR','CREDITOR')),
  dividend_paid_to      varchar(20) not null default 'GRANTOR'
                        check (dividend_paid_to in ('GRANTOR','CREDITOR')),
  fruits_in_collateral  boolean     not null default true,
  registration_movement_id uuid     references registry.movements(id),
  release_movement_id      uuid     references registry.movements(id),
  created_at            timestamptz not null default now(),
  created_by            uuid,
  constraint encumbrances_release_after check (released_on is null or released_on >= declared_on)
);
comment on table  registry.encumbrances is
  'Nantissement, sequestre, saisie. Un GREVEMENT, PAS un mouvement de quantite : il ne deplace jamais les titres vers le creancier, il bloque la cessibilite. Inscrit au registre (art. 746-1) et notifie a la societe (art. 773).';
comment on column registry.encumbrances.deemed_consent_on is
  'art. 773 : le consentement de la societe resulte d une acceptation OU du defaut de reponse dans les trois mois du projet notifie.';
comment on column registry.encumbrances.vote_exercised_by is 'art. 540 : le droit de vote attache a l action nantie appartient au PROPRIETAIRE, sauf convention contraire.';

create table if not exists registry.payment_defaults (
  id                    uuid        primary key default gen_random_uuid(),
  company_id            uuid        not null references core.companies(id) on delete restrict,
  account_id            uuid        not null references registry.securities_accounts(id) on delete restrict,
  lot_id                uuid        references registry.lots(id),
  called_amount_xof     bigint      not null check (called_amount_xof > 0),
  call_due_on           date        not null,
  formal_notice_sent_on date,
  formal_notice_method  varchar(30) check (formal_notice_method in ('ACKNOWLEDGED_RECEIPT','REGISTERED_MAIL')),
  rights_suspended_from date generated always as ((formal_notice_sent_on + interval '1 month')::date) stored,
  jal_publication_on    date,
  sale_started_on       date,
  cured_on              date,
  created_at            timestamptz not null default now(),
  created_by            uuid
);
comment on table  registry.payment_defaults is
  'art. 775 : defaut de liberation. UN MOIS apres une mise en demeure restee sans effet, les actions cessent de donner droit au vote, sont DEDUITES du quorum et des majorites, et voient dividende et DPS suspendus.';
comment on column registry.payment_defaults.rights_suspended_from is
  'Date calculee de suspension. Suspendre avant cette date fausse le quorum et peut constituer l infraction de l art. 891-3 (empecher un actionnaire de participer).';
comment on column registry.payment_defaults.lot_id is
  'Lot sur lequel porte le defaut. SEMANTIQUE OPPOSABLE, lue par registry.voting_rights_asof() : renseigne = seules les actions RESIDUELLES de ce lot perdent le droit de vote (art. 775, qui ne prive que les actions dont les versements exigibles n ont pas ete effectues) ; NULL = le defaut porte sur la TOTALITE du compte. Suspendre 10 000 voix pour 100 actions en defaut serait une privation illegale du droit de vote (art. 891-3).';

-- Workflow d agrement (art. 765-3 a 771-1-1) avec ses trois minuteries legales.
create table if not exists registry.transfer_approvals (
  id                        uuid        primary key default gen_random_uuid(),
  company_id                uuid        not null references core.companies(id) on delete restrict,
  transferor_party_id       uuid        not null references core.parties(id),
  transferee_party_id       uuid        not null references core.parties(id),
  share_class_id            uuid        not null references core.share_classes(id),
  quantity                  bigint      not null check (quantity > 0),
  offered_price_xof         bigint      not null check (offered_price_xof >= 0),
  clause_source             varchar(20) not null default 'STATUTORY'
                            check (clause_source in ('STATUTORY','SHAREHOLDERS_AGREEMENT')),
  exempt_reason             varchar(30)
                            check (exempt_reason in ('SUCCESSION','MATRIMONIAL_LIQUIDATION','SPOUSE','ASCENDANT','DESCENDANT')),
  requested_on              date        not null,
  decision_deadline         date generated always as ((requested_on + interval '3 months')::date) stored,
  decided_on                date,
  decision                  varchar(20) check (decision in ('GRANTED','REFUSED','DEEMED_GRANTED')),
  deciding_body             varchar(20) check (deciding_body in ('BOARD','AGO')),
  -- art. 769 : le rachat doit etre organise dans les 3 mois du refus. Comme
  -- decision_deadline, c est une MINUTERIE LEGALE, donc une colonne generee : la faire
  -- reposer sur une saisie manuelle rendrait la bascule automatique en deemed_granted
  -- dependante d un oubli d operateur.
  buyback_deadline          date generated always as ((decided_on + interval '3 months')::date) stored,
  valuation_expert_appointed_on date,
  valuation_extension_until date,
  expert_price_xof          bigint,
  transferor_withdrew_on    date,
  final_status              varchar(20) not null default 'pending'
                            check (final_status in ('pending','granted','refused','deemed_granted','withdrawn','completed','exempt')),
  movement_id               uuid        references registry.movements(id),
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now(),
  created_by                uuid,
  updated_by                uuid,
  constraint transfer_approvals_distinct check (transferor_party_id <> transferee_party_id),
  -- art. 771 : la prorogation pour expertise est de 3 mois AU PLUS.
  constraint transfer_approvals_extension_max
    check (valuation_extension_until is null
           or (decided_on is not null
               and valuation_extension_until <= (decided_on + interval '6 months')::date))
);
comment on table  registry.transfer_approvals is
  'Agrement de cession. Trois minuteries : 3 mois de silence valant agrement (art. 768), 3 mois pour organiser le rachat apres refus (art. 769), 3 mois de prorogation maximum en cas d expertise (art. 771).';
comment on column registry.transfer_approvals.exempt_reason is
  'art. 765 : succession, liquidation de communaute entre epoux, cession au conjoint / ascendant / descendant. Renseigne = le workflow est court-circuite, final_status = exempt.';
comment on column registry.transfer_approvals.clause_source is
  'STATUTORY : violation = nullite de plein droit. SHAREHOLDERS_AGREEMENT (pacte, art. 2-1) : nullite seulement si la connaissance du cessionnaire est demontree. Ne jamais annoncer une nullite automatique pour un pacte.';

-- Maker / checker generique sur les operations sensibles du registre.
create table if not exists registry.operations (
  id             uuid        primary key default gen_random_uuid(),
  company_id     uuid        not null references core.companies(id) on delete restrict,
  operation_type varchar(50) not null,
  payload        jsonb       not null default '{}'::jsonb,
  status         varchar(20) not null default 'draft'
                 check (status in ('draft','submitted','validated','rejected','applied','cancelled')),
  amount_xof     bigint,
  target_type    varchar(50),
  target_id      uuid,
  created_by     uuid        not null references authz.user_accounts(id),
  submitted_by   uuid        references authz.user_accounts(id),
  submitted_at   timestamptz,
  validated_by   uuid        references authz.user_accounts(id),
  validated_at   timestamptz,
  rejection_reason text,
  applied_at     timestamptz,
  applied_movement_id uuid   references registry.movements(id),
  idempotency_key varchar(120),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  -- Le trigger trg_operations_touch execute app.touch_updated_at(), qui affecte
  -- new.updated_by : sans cette colonne, TOUT UPDATE echoue en 42703 et le sas
  -- maker/checker - qui progresse precisement par UPDATE - est inutilisable.
  updated_by     uuid        references authz.user_accounts(id),
  -- TRIPTYQUE maker/checker (CLAUDE.md § 5 invariant 11). La forme naive
  -- `validated_by <> submitted_by` s evalue a NULL - donc SATISFAITE - des que
  -- submitted_by est nul : une operation sans soumetteur s auto-validait.
  constraint operations_submitter      check (status = 'draft' or submitted_by is not null),
  constraint operations_maker_checker
    check (validated_by is null
           or (submitted_by is not null and validated_by <> submitted_by)),
  constraint operations_validated_by
    check (status not in ('validated','applied')
           or (submitted_by is not null and validated_by is not null)),
  constraint operations_rejected_why   check (status <> 'rejected'  or rejection_reason is not null),
  constraint operations_idempotency    unique (company_id, operation_type, idempotency_key)
);
comment on table  registry.operations is
  'Sas maker/checker. Toute ecriture sensible transite ici ; seule une operation validee peut produire une ecriture immuable dans registry.movements.';
comment on constraint operations_maker_checker on registry.operations is
  'Separation des pouvoirs en BASE, pas en TypeScript : celui qui soumet ne valide pas, et un soumetteur nul ne rend pas la contrainte inoperante.';

create table if not exists registry.operation_validations (
  id             uuid        primary key default gen_random_uuid(),
  operation_id   uuid        not null references registry.operations(id) on delete cascade,
  validator_id   uuid        not null references authz.user_accounts(id),
  decision       varchar(10) not null check (decision in ('approve','reject')),
  reason         text,
  validated_at   timestamptz not null default now(),
  constraint operation_validations_unique unique (operation_id, validator_id)
);
comment on table registry.operation_validations is
  'Double validation au-dela d un seuil parametrable (montant de dividendes, pourcentage du capital). UNIQUE(op, validateur) impose des validateurs DISTINCTS.';

do $fk$
begin
  if not exists (select 1 from pg_constraint where conname = 'movements_operation_id_fkey') then
    alter table registry.movements
      add constraint movements_operation_id_fkey
      foreign key (operation_id) references registry.operations(id) on delete restrict;
  end if;
end
$fk$;

create index if not exists idx_lots_account                 on registry.lots (account_id);
create index if not exists idx_lots_origin_movement         on registry.lots (origin_movement_id);
create index if not exists idx_numbered_holdings_account    on registry.numbered_holdings (account_id);
create index if not exists idx_numbered_holdings_entry      on registry.numbered_holdings (entry_movement_id);
create index if not exists idx_numbered_holdings_exit       on registry.numbered_holdings (exit_movement_id);
create index if not exists idx_dismemberments_usufruct      on registry.dismemberments (usufructuary_party_id);
create index if not exists idx_dismemberments_bare_owner    on registry.dismemberments (bare_owner_party_id);
create index if not exists idx_dismemberments_company       on registry.dismemberments (company_id);
create index if not exists idx_undivided_ownerships_company on registry.undivided_ownerships (company_id);
create index if not exists idx_undivided_mandates_undivided on registry.undivided_mandates (undivided_id);
create index if not exists idx_undivided_mandates_mandatary on registry.undivided_mandates (mandatary_party_id);
create index if not exists idx_undivided_mandates_document  on registry.undivided_mandates (deed_document_id);
create index if not exists idx_undivided_shares_party       on registry.undivided_shares (party_id);
create index if not exists idx_encumbrances_account         on registry.encumbrances (account_id);
create index if not exists idx_encumbrances_creditor        on registry.encumbrances (creditor_party_id);
create index if not exists idx_encumbrances_grantor         on registry.encumbrances (grantor_party_id);
create index if not exists idx_encumbrances_active          on registry.encumbrances (company_id) where released_on is null;
create index if not exists idx_payment_defaults_account     on registry.payment_defaults (account_id);
create index if not exists idx_payment_defaults_open        on registry.payment_defaults (company_id) where cured_on is null;
create index if not exists idx_transfer_approvals_company   on registry.transfer_approvals (company_id, final_status);
create index if not exists idx_transfer_approvals_transferor on registry.transfer_approvals (transferor_party_id);
create index if not exists idx_transfer_approvals_transferee on registry.transfer_approvals (transferee_party_id);
create index if not exists idx_transfer_approvals_class     on registry.transfer_approvals (share_class_id);
create index if not exists idx_transfer_approvals_movement  on registry.transfer_approvals (movement_id);
create index if not exists idx_operations_company_status    on registry.operations (company_id, status);
create index if not exists idx_operations_target            on registry.operations (target_type, target_id);
create index if not exists idx_operations_movement          on registry.operations (applied_movement_id);
create index if not exists idx_operation_validations_op     on registry.operation_validations (operation_id);
create index if not exists idx_operation_validations_user   on registry.operation_validations (validator_id);

drop trigger if exists trg_transfer_approvals_touch on registry.transfer_approvals;
create trigger trg_transfer_approvals_touch before update on registry.transfer_approvals
  for each row execute function app.touch_updated_at();
drop trigger if exists trg_operations_touch on registry.operations;
create trigger trg_operations_touch before update on registry.operations
  for each row execute function app.touch_updated_at();

-- Une cession ne peut porter que sur la quotite NON grevee.
create or replace function registry.check_transferable_quantity()
returns trigger language plpgsql as
$$
declare v_encumbered bigint; v_balance bigint;
begin
  if new.quantity >= 0 then
    return null;
  end if;
  if new.id <> (select min(l.id) from registry.movement_lines l
                 where l.movement_id = new.movement_id and l.account_id = new.account_id
                   and l.quantity < 0)
  then
    return null;                       -- controle deja porte pour ce couple (ecriture, compte)
  end if;
  select coalesce(sum(e.encumbered_quantity), 0) into v_encumbered
    from registry.encumbrances e
   where e.account_id = new.account_id and e.released_on is null;
  if v_encumbered = 0 then
    return null;
  end if;
  select coalesce(sum(l.quantity), 0) into v_balance
    from registry.movement_lines l where l.account_id = new.account_id;
  if v_balance < v_encumbered then
    raise exception
      'Compte % : solde % inferieur a la quotite grevee % (nantissement ou sequestre non leve).',
      new.account_id, v_balance, v_encumbered using errcode = 'check_violation';
  end if;
  return null;
end
$$;

drop trigger if exists trg_movement_lines_encumbrance on registry.movement_lines;
create constraint trigger trg_movement_lines_encumbrance
  after insert on registry.movement_lines
  deferrable initially deferred
  for each row execute function registry.check_transferable_quantity();

-- =====================================================================================
-- 9. SCHEMA registry (3/3) : POSITIONS, CACHE, INVARIANTS, VERIFICATIONS
-- =====================================================================================

-- Restitution bitemporelle. Aucune logique d exclusion des mouvements corriges :
-- une contre-passation est elle-meme une ecriture datee d effet a l origine et
-- enregistree aujourd hui, donc le filtre sur recorded_at suffit.
create or replace function registry.positions_asof(
  p_company_id  uuid,
  p_value_date  date        default current_date,
  p_known_at    timestamptz default 'infinity'::timestamptz)
returns table (
  account_id      uuid,
  account_type    varchar(20),
  share_class_id  uuid,
  holder_party_id uuid,
  right_nature    varchar(3),
  quantity        bigint,
  paid_up_xof     bigint)
language sql stable as
$$
  select a.id, a.account_type, a.share_class_id, a.holder_party_id, a.right_nature,
         sum(l.quantity)::bigint,
         sum(l.paid_up_delta_xof)::bigint
    from registry.movement_lines l
    join registry.movements m           on m.id = l.movement_id
    join registry.securities_accounts a on a.id = l.account_id
   where m.company_id    = p_company_id
     and m.effective_date <= p_value_date
     and m.recorded_at    <= p_known_at
   group by a.id, a.account_type, a.share_class_id, a.holder_party_id, a.right_nature
  having sum(l.quantity) <> 0
$$;

comment on function registry.positions_asof(uuid, date, timestamptz) is
  'Position bitemporelle. p_known_at = infinity donne la verite courante ; une valeur passee reproduit exactement l etat du registre tel qu il etait imprime ce jour-la (opposabilite, contentieux, controle du CAC).';

create table if not exists registry.position_snapshots (
  company_id          uuid   not null references core.companies(id) on delete restrict,
  account_id          uuid   not null references registry.securities_accounts(id) on delete restrict,
  as_of               date   not null,
  quantity            bigint not null,
  paid_up_xof         bigint not null,
  last_registry_no    bigint not null,
  computed_at         timestamptz not null default now(),
  primary key (company_id, account_id, as_of)
);
comment on table registry.position_snapshots is
  'Arretes de position. CACHE RECONSTRUCTIBLE uniquement : un job quotidien recalcule depuis le ledger et alerte en cas d ecart. Jamais une source de verite.';

create materialized view if not exists registry.mv_current_positions as
  select a.company_id,
         a.id              as account_id,
         a.account_type,
         a.share_class_id,
         a.holder_party_id,
         a.right_nature,
         sum(l.quantity)::bigint            as quantity,
         sum(l.paid_up_delta_xof)::bigint   as paid_up_xof,
         max(m.effective_date)              as last_effective_date,
         max(m.registry_no)                 as last_registry_no
    from registry.movement_lines l
    join registry.movements m           on m.id = l.movement_id
    join registry.securities_accounts a on a.id = l.account_id
   where m.effective_date <= current_date
   group by a.company_id, a.id, a.account_type, a.share_class_id, a.holder_party_id, a.right_nature
  having sum(l.quantity) <> 0;

comment on materialized view registry.mv_current_positions is
  'Cache des positions a la date du jour. Rafraichi par REFRESH MATERIALIZED VIEW CONCURRENTLY apres chaque lot d ecritures et par un job. Ne jamais lire en contexte juridique : utiliser registry.positions_asof(). ATTENTION SECURITE : la RLS NE S APPLIQUE PAS aux vues materialisees. Aucun GRANT SELECT n est accorde sur cet objet a un role applicatif (voir § 18) ; il n est lisible qu au travers de vues security_invoker ou de fonctions filtrantes.';

create unique index if not exists mv_current_positions_pk
  on registry.mv_current_positions (account_id);
create index if not exists mv_current_positions_holder
  on registry.mv_current_positions (company_id, holder_party_id);
create index if not exists mv_current_positions_class
  on registry.mv_current_positions (company_id, share_class_id);

create or replace function registry.refresh_positions()
returns void language plpgsql security definer set search_path = '' as
$$
begin
  -- SECURITY DEFINER + operation lourde = porte d entree d un deni de service
  -- auto-inflige si elle reste executable par tous. Autorisation explicite.
  if not app.has_permission('registry.register.read') then
    raise exception 'Rafraichissement du cache de positions non autorise.'
      using errcode = 'insufficient_privilege';
  end if;
  refresh materialized view concurrently registry.mv_current_positions;
end
$$;

comment on function registry.refresh_positions() is
  'Rafraichissement concurrent du cache de positions. PROPRIETAIRE : le role de migration (superutilisateur du projet Supabase), volontairement distinct de app_owner - une fonction SECURITY DEFINER appartenant a app_owner serait soumise a FORCE ROW LEVEL SECURITY sur les tables du ledger et produirait un cache VIDE, silencieusement. La migration RLS doit soit conserver ce proprietaire, soit poser une policy dediee USING (true) pour le role de rafraichissement.';

-- --------------------------------------------------------------------------
-- 9.1 INVARIANT GLOBAL DU REGISTRE
--     somme(positions de detention) = actions en circulation
--                                   = -(solde EMISSION) - solde ANNULATION
-- --------------------------------------------------------------------------
create or replace function registry.assert_registry_invariant(
  p_company_id uuid,
  p_value_date date        default current_date,
  p_known_at   timestamptz default 'infinity'::timestamptz)
returns table (
  share_class_id  uuid,
  issued          bigint,
  cancelled       bigint,
  outstanding     bigint,
  held            bigint,
  is_consistent   boolean)
language plpgsql stable as
$$
begin
  return query
  with p as (
    select * from registry.positions_asof(p_company_id, p_value_date, p_known_at)
  ), agg as (
    select p.share_class_id                                                                    as cls,
           coalesce(-sum(p.quantity) filter (where p.account_type = 'ISSUANCE'), 0)::bigint     as issued,
           coalesce( sum(p.quantity) filter (where p.account_type = 'CANCELLATION'), 0)::bigint as cancelled,
           coalesce( sum(p.quantity) filter (where p.account_type in
                        ('HOLDING','TREASURY','ESCROW','TRANSIT')
                    -- Garde-fou : seules les natures de droit PORTEUSES DE QUOTITE
                    -- entrent dans le bouclage. Un compte d usufruit ouvert sur une
                    -- quotite deja portee par un compte NP compterait deux fois - c est
                    -- la raison pour laquelle il n en existe pas (voir
                    -- securities_accounts.right_nature).
                      and p.right_nature in ('PP','NP','IND')), 0)::bigint                      as held
      from p group by p.share_class_id
  )
  select a.cls, a.issued, a.cancelled, (a.issued - a.cancelled)::bigint, a.held,
         (a.issued - a.cancelled) = a.held
    from agg a;
end
$$;

comment on function registry.assert_registry_invariant(uuid, date, timestamptz) is
  'Controle d integrite du registre par categorie. is_consistent = false doit declencher une alerte bloquante : le registre ne peut pas etre produit au commissaire aux comptes.';

-- art. 778-1 : les actions de preference SANS droit de vote ne peuvent representer plus
-- de la moitie du capital. Regle d ordre public jusqu ici citee en commentaire et
-- contrainte nulle part. Appelee par le job quotidien au meme titre que
-- registry.assert_registry_invariant().
create or replace function core.assert_preferred_share_cap(
  p_company_id uuid,
  p_value_date date default current_date)
returns table (
  non_voting_capital_xof bigint,
  total_capital_xof      bigint,
  is_consistent          boolean)
language sql stable as
$$
  with p as (
    select * from registry.positions_asof(p_company_id, p_value_date, 'infinity'::timestamptz)
     where account_type in ('HOLDING','TREASURY','ESCROW','TRANSIT')
       and right_nature in ('PP','NP','IND')
  ), v as (
    select p.quantity, cv.nominal_value_xof, cv.votes_per_share
      from p
      join core.share_class_versions cv
        on cv.share_class_id = p.share_class_id and cv.validity @> p_value_date
  )
  select coalesce(sum(v.quantity * v.nominal_value_xof) filter (where v.votes_per_share = 0), 0)::bigint,
         coalesce(sum(v.quantity * v.nominal_value_xof), 0)::bigint,
         coalesce(sum(v.quantity * v.nominal_value_xof) filter (where v.votes_per_share = 0), 0) * 2
           <= coalesce(sum(v.quantity * v.nominal_value_xof), 0)
    from v
$$;

comment on function core.assert_preferred_share_cap(uuid, date) is
  'art. 778-1 : les categories a votes_per_share = 0 ne peuvent depasser la moitie du capital. is_consistent = false est une alerte bloquante : les emissions de preference sans droit de vote doivent cesser.';

create or replace function registry.detect_registry_gaps(p_company_id uuid)
returns table (missing_from bigint, missing_to bigint)
language sql stable as
$$
  with n as (
    select registry_no,
           lag(registry_no) over (order by registry_no) as prev
      from registry.movements where company_id = p_company_id)
  select prev + 1, registry_no - 1
    from n where prev is not null and registry_no - prev > 1
$$;

comment on function registry.detect_registry_gaps(uuid) is
  'Detecte les trous du numero d ordre. Un trou ne peut naitre que d un ROLLBACK apres consommation du compteur : il doit etre documente par une ecriture de constat, jamais comble.';

create or replace function registry.verify_hash_chain(p_company_id uuid)
returns table (
  registry_no    bigint,
  movement_id    uuid,
  expected_hash  bytea,
  stored_hash    bytea,
  chain_valid    boolean,
  payload_valid  boolean,
  lines_valid    boolean,
  valid          boolean)
language sql stable as
$$
  with c as (
    select m.registry_no,
           m.id,
           m.hash                                                     as stored_hash,
           extensions.digest(m.previous_hash
                             || convert_to(registry.movement_payload(m), 'UTF8'),
                             'sha256')                                as expected_hash,
           m.previous_hash = coalesce(
             lag(m.hash) over (order by m.registry_no),
             app.sha256('EKANBONOU-REGISTRY-GENESIS/' || m.company_id::text))
                                                                      as chain_valid,
           s.lines_sha256,
           -- coalesce(..., '') : une ecriture de grevement n a AUCUNE ligne et porte un
           -- sceau explicite a zero ligne (sha256 de la chaine vide). Sans le coalesce,
           -- string_agg renvoie NULL et le maillon serait declare invalide a tort.
           (select extensions.digest(convert_to(coalesce(string_agg(
                     concat_ws(':', l.account_id::text, l.share_class_id::text, l.quantity::text,
                                    coalesce(l.share_numbers::text, ''),
                                    coalesce(l.unit_price_xof::text, ''),
                                    l.paid_up_delta_xof::text),
                     '|' order by l.id), ''), 'UTF8'), 'sha256')
              from registry.movement_lines l where l.movement_id = m.id) as lines_digest
      from registry.movements m
      left join registry.movement_seals s on s.movement_id = m.id
     where m.company_id = p_company_id
  )
  select c.registry_no, c.id, c.expected_hash, c.stored_hash,
         c.chain_valid,
         (c.expected_hash = c.stored_hash)                            as payload_valid,
         (c.lines_sha256 is not distinct from c.lines_digest)         as lines_valid,
         c.chain_valid
           and (c.expected_hash = c.stored_hash)
           and (c.lines_sha256 is not distinct from c.lines_digest)   as valid
    from c
   order by c.registry_no
$$;

comment on function registry.verify_hash_chain(uuid) is
  'Verification rejouable par le commissaire aux comptes, en TROIS temps : continuite du chainage (previous_hash du maillon n = hash du maillon n-1), RECALCUL du hash depuis registry.movement_payload() - sans quoi toute alteration de la charge utile laisserait la chaine « valide » -, et recalcul du sceau des lignes. Le chainage seul ne protege pas d un superutilisateur : l ancrage externe signe (audit.chain_anchors) reste indispensable.';

-- --------------------------------------------------------------------------
-- 9.2 DROITS DE VOTE ET PARTICIPATION
-- --------------------------------------------------------------------------
-- Le corps electoral n est PAS l ensemble des titulaires de comptes : c est l ensemble
-- des titulaires du DROIT DE VOTE a la record date. Quatre routages, tous portes ici et
-- non par l applicatif, faute de quoi la fonction attribue systematiquement la voix a la
-- mauvaise personne :
--   1. DEMEMBREMENT (art. 538) : le compte est ouvert au nom du NU-PROPRIETAIRE ; le
--      titulaire de la voix depend du type d assemblee (vote_ago_holder / vote_age_holder).
--      Par defaut, AGO = usufruitier, AGE = nu-proprietaire.
--   2. INDIVISION (art. 538 al. 4) : la voix revient au MANDATAIRE EN COURS a la record
--      date, pas au mandataire inscrit a l ouverture du compte.
--   3. DEFAUT DE LIBERATION (art. 775) : seules les actions du LOT en defaut perdent le
--      droit de vote. Neutraliser tout le compte est une privation illegale (art. 891-3).
--   4. PLAFOND STATUTAIRE (art. 543) : applique au niveau ACTIONNAIRE, toutes categories
--      confondues, avec repartition au prorata - et INOPPOSABLE en AGE (art. 552).
-- Le vote double (art. 544) se calcule sur la quantite RESIDUELLE des lots encore
-- ouverts : un lot ancien integralement cede ne peut pas conferer son anciennete a un
-- lot recent du meme compte.
drop function if exists registry.voting_rights_asof(uuid, date);
drop function if exists registry.voting_rights_asof(uuid, date, varchar);

create or replace function registry.voting_rights_asof(
  p_company_id   uuid,
  p_record_date  date,
  p_meeting_type varchar default 'AGO')
returns table (
  holder_party_id      uuid,
  share_class_id       uuid,
  shares               bigint,
  votes_exercisable    bigint,
  votes_theoretical    bigint,
  suspended            boolean,
  capped               boolean)
language sql stable as
$$
  with sp as (
    select sp.* from core.statutory_parameters sp
     where sp.company_id = p_company_id and sp.validity @> p_record_date
  ), par as (
    select (select coalesce(max(s.double_voting_seniority), interval '2 years') from sp s)
             as seniority,
           coalesce((select bool_or(s.double_voting_rights_enabled) from sp s), false)
             as double_enabled,
           (select max(s.vote_cap_per_shareholder) from sp s)
             as vote_cap,
           (upper(coalesce(p_meeting_type, 'AGO')) = 'AGE')
             as is_age
  ), p as (
    select * from registry.positions_asof(p_company_id, p_record_date, 'infinity'::timestamptz)
     where account_type = 'HOLDING'
  ), lot_residual as (
    -- Quantite REELLEMENT encore detenue au titre du lot a la record date. Le lot est la
    -- maille de l anciennete (art. 544) et du defaut de liberation (art. 775).
    select lo.id                as lot_id,
           lo.account_id,
           lo.registered_since,
           lo.paid_up_xof,
           lo.nominal_value_xof,
           lo.initial_quantity,
           lo.closed_at,
           coalesce((select sum(ml.quantity)
                       from registry.movement_lines ml
                       join registry.movements mm on mm.id = ml.movement_id
                      where ml.lot_id = lo.id
                        and mm.effective_date <= p_record_date),
                    lo.initial_quantity)::bigint as residual_quantity
      from registry.lots lo
      join registry.securities_accounts sa on sa.id = lo.account_id
     where sa.company_id = p_company_id
  ), susp as (
    select pd.account_id,
           bool_or(pd.lot_id is null)                                                as whole_account,
           coalesce(sum(greatest(lr.residual_quantity, 0))
                      filter (where pd.lot_id is not null), 0)::bigint               as suspended_quantity
      from registry.payment_defaults pd
      left join lot_residual lr on lr.lot_id = pd.lot_id
     where pd.rights_suspended_from is not null
       and pd.rights_suspended_from <= p_record_date
       and pd.cured_on is null
     group by pd.account_id
  ), acc as (
    select p.account_id,
           p.share_class_id,
           p.quantity,
           cv.votes_per_share,
           cv.double_vote_eligible,
           -- Titulaire du droit de vote, apres routage.
           case
             when sa.right_nature = 'NP' and dm.id is not null then
               case when (select is_age from par)
                    then case when dm.vote_age_holder = 'USUFRUCTUARY'
                              then dm.usufructuary_party_id else dm.bare_owner_party_id end
                    else case when dm.vote_ago_holder = 'USUFRUCTUARY'
                              then dm.usufructuary_party_id else dm.bare_owner_party_id end
               end
             when sa.right_nature = 'IND' then coalesce(um.mandatary_party_id, p.holder_party_id)
             else p.holder_party_id
           end                                                                       as voter_party_id,
           coalesce(s.whole_account, false)                                          as whole_suspended,
           case when coalesce(s.whole_account, false) then p.quantity
                else least(coalesce(s.suspended_quantity, 0), p.quantity) end        as suspended_quantity,
           coalesce((select sum(greatest(lr.residual_quantity, 0))
                       from lot_residual lr
                      where lr.account_id = p.account_id
                        and lr.closed_at is null
                        and lr.residual_quantity > 0
                        and lr.registered_since <= (p_record_date - (select seniority from par))
                        and lr.paid_up_xof >= lr.nominal_value_xof * lr.initial_quantity), 0)::bigint
                                                                                     as senior_shares
      from p
      join registry.securities_accounts sa on sa.id = p.account_id
      join core.share_class_versions cv
        on cv.share_class_id = p.share_class_id and cv.validity @> p_record_date
      left join susp s on s.account_id = p.account_id
      left join registry.dismemberments dm
        on dm.id = sa.dismemberment_id
       and dm.starts_on <= p_record_date
       and (dm.ends_on is null or dm.ends_on > p_record_date)
      left join lateral (
        select m.mandatary_party_id
          from registry.undivided_mandates m
         where m.undivided_id = sa.undivided_id
           and m.starts_on <= p_record_date
           and (m.ends_on is null or m.ends_on > p_record_date)
         order by m.starts_on desc
         limit 1) um on sa.right_nature = 'IND'
  ), eff as (
    select acc.voter_party_id,
           acc.share_class_id,
           acc.quantity,
           greatest(acc.quantity - acc.suspended_quantity, 0)                        as votable_quantity,
           acc.votes_per_share,
           acc.double_vote_eligible,
           acc.senior_shares,
           (acc.suspended_quantity > 0)                                              as suspended
      from acc
  ), per_class as (
    select eff.voter_party_id,
           eff.share_class_id,
           sum(eff.quantity)::bigint                                                 as shares,
           sum((eff.votable_quantity * eff.votes_per_share)::bigint
               + case when eff.double_vote_eligible and (select double_enabled from par)
                      then least(eff.senior_shares, eff.votable_quantity) else 0 end)::bigint
                                                                                     as votes_raw,
           sum((eff.quantity * eff.votes_per_share)::bigint
               + case when eff.double_vote_eligible
                      then least(eff.senior_shares, eff.quantity) else 0 end)::bigint
                                                                                     as votes_theoretical,
           bool_or(eff.suspended)                                                    as suspended
      from eff
     group by eff.voter_party_id, eff.share_class_id
  ), per_holder as (
    select pc.voter_party_id, sum(pc.votes_raw)::bigint as total_votes
      from per_class pc group by pc.voter_party_id
  )
  select pc.voter_party_id,
         pc.share_class_id,
         pc.shares,
         -- Plafond de l art. 543 : applique APRES agregation par actionnaire, reparti au
         -- prorata entre categories et arrondi PAR DEFAUT (le plafond ne peut jamais etre
         -- depasse par un arrondi ; le residu de repartition est perdu, jamais attribue).
         case when (select vote_cap from par) is null
                or (select is_age from par)
                or ph.total_votes <= (select vote_cap from par)
                or ph.total_votes = 0
              then pc.votes_raw
              else floor(pc.votes_raw::numeric * (select vote_cap from par) / ph.total_votes)::bigint
         end                                                                         as votes_exercisable,
         pc.votes_theoretical,
         pc.suspended,
         ((select vote_cap from par) is not null
          and not (select is_age from par)
          and ph.total_votes > (select vote_cap from par))                           as capped
    from per_class pc
    join per_holder ph on ph.voter_party_id = pc.voter_party_id
$$;

comment on function registry.voting_rights_asof(uuid, date, varchar) is
  'Voix a une date d arrete, PAR TITULAIRE DU DROIT DE VOTE. p_meeting_type route la voix des quotites demembrees (art. 538 : AGO a l usufruitier, AGE au nu-proprietaire, sauf stipulation contraire portee par registry.dismemberments) et commande l inopposabilite du plafond statutaire en AGE (art. 552). Resout le mandataire EN COURS d une indivision (registry.undivided_mandates). Exclut TREASURY (art. 542, 640). Ne neutralise que les actions REELLEMENT en defaut de liberation (art. 775, imputation par lot). Vote double calcule sur la quantite residuelle des lots encore ouverts (art. 544). Publie separement les voix EXERCABLES et THEORIQUES, et signale le plafonnement.';

-- Restitution opposable des coindivisaires, annoncee par le commentaire de
-- registry.securities_accounts.holder_party_id. Le titulaire inscrit d un compte IND est
-- le MANDATAIRE : lui seul figurait dans les agregats, ce qui faussait a la fois la
-- repartition du capital et le decompte des actionnaires.
create or replace view registry.v_undivided_holders
  with (security_invoker = true, security_barrier = true) as
  select sa.company_id,
         sa.id                                       as account_id,
         sa.undivided_id,
         sa.share_class_id,
         us.party_id,
         pa.party_ref,
         pa.display_name,
         us.share_num,
         us.share_den,
         (us.share_num::numeric / us.share_den)      as share_ratio,
         um.mandatary_party_id                       as current_mandatary_party_id,
         (us.party_id = um.mandatary_party_id)       as is_current_mandatary
    from registry.securities_accounts sa
    join registry.undivided_shares us on us.undivided_id = sa.undivided_id
    join core.parties pa              on pa.id = us.party_id
    left join lateral (
      select m.mandatary_party_id
        from registry.undivided_mandates m
       where m.undivided_id = sa.undivided_id
         and m.starts_on <= current_date
         and (m.ends_on is null or m.ends_on > current_date)
       order by m.starts_on desc
       limit 1) um on true
   where sa.right_nature = 'IND'
     and sa.closed_on is null;

comment on view registry.v_undivided_holders is
  'Coindivisaires opposables d un compte indivis, leurs quotes-parts exactes et le mandataire EN COURS. Base du decompte des actionnaires et de la repartition d un dividende ou d un boni.';

-- Titulaires de DROITS EN CAPITAL, base du « nombre total d actionnaires » du tableau de
-- bord (CDC § 4.E). REGLE DE DECOMPTE EXPLICITE, sans quoi l indicateur compte le
-- mandataire d une indivision comme un actionnaire unique :
--   - compte PP  : le titulaire inscrit ;
--   - compte NP  : le NU-PROPRIETAIRE (proprietaire de la quotite ; l usufruitier a des
--                  droits de vote et de dividende, il n est pas actionnaire) ;
--   - compte IND : CHACUN des coindivisaires, une seule fois quel que soit le nombre de
--                  comptes indivis auxquels il participe.
create or replace view registry.v_shareholders_of_record
  with (security_invoker = true, security_barrier = true) as
  select sa.company_id, sa.holder_party_id as party_id
    from registry.securities_accounts sa
   where sa.account_type = 'HOLDING'
     and sa.right_nature in ('PP','NP')
     and sa.holder_party_id is not null
     and sa.closed_on is null
     and exists (select 1 from registry.movement_lines l
                  join registry.movements m on m.id = l.movement_id
                 where l.account_id = sa.id and m.effective_date <= current_date
                 group by l.account_id having sum(l.quantity) <> 0)
  union
  select uh.company_id, uh.party_id
    from registry.v_undivided_holders uh;

comment on view registry.v_shareholders_of_record is
  'Liste dedupliquee des actionnaires au sens du decompte legal : titulaires PP, nus-proprietaires des quotites demembrees, et COINDIVISAIRES (jamais le seul mandataire de l indivision).';

-- --------------------------------------------------------------------------
-- 9.3 VUES DE RESTITUTION
-- --------------------------------------------------------------------------
-- TOUTES les vues de restitution sont creees `security_invoker = true` : le defaut de
-- PostgreSQL (`false`) fait s executer la vue avec les droits de son PROPRIETAIRE - ici
-- le role de migration, BYPASSRLS sur Supabase - et contourne donc integralement la RLS
-- et le FORCE RLS des tables sous-jacentes. Des qu un GRANT SELECT est accorde sur la
-- vue (sa seule raison d etre), tout titulaire du GRANT, role SHAREHOLDER compris, lit
-- le registre nominatif complet. `security_barrier = true` empeche de surcroit qu une
-- fonction utilisateur peu couteuse soit poussee sous le predicat de securite.
create or replace view registry.v_legal_register
  with (security_invoker = true, security_barrier = true) as
  select m.company_id,
         m.registry_no                        as "numero_ordre",
         m.movement_ref,
         m.effective_date                     as "date_operation",
         m.nature,
         tr.party_ref                         as "ancien_titulaire_ref",
         tr.display_name                      as "ancien_titulaire",
         adr_o.line1 || ', ' || adr_o.city    as "ancien_titulaire_domicile",
         te.party_ref                         as "nouveau_titulaire_ref",
         te.display_name                      as "nouveau_titulaire",
         adr_n.line1 || ', ' || adr_n.city    as "nouveau_titulaire_domicile",
         sc.code                              as "categorie",
         m.nominal_value_xof                  as "valeur_nominale_xof",
         m.quantity                           as "nombre_de_titres",
         m.deed_reference,
         (sig.id is not null)                 as "ecriture_signee",
         sig.signed_at,
         (rev.id is not null)                 as "contre_passee"
    from registry.movements m
    left join core.parties tr on tr.id = m.transferor_party_id
    left join core.parties te on te.id = m.transferee_party_id
    left join core.share_classes sc on sc.id = m.share_class_id
    left join registry.movement_signatures sig on sig.movement_id = m.id
    left join registry.movements rev on rev.reverses_movement_id = m.id
    left join lateral (select a.line1, a.city from core.addresses a
                        where a.party_id = m.transferor_party_id and a.valid_until is null
                        order by a.is_primary desc limit 1) adr_o on true
    left join lateral (select a.line1, a.city from core.addresses a
                        where a.party_id = m.transferee_party_id and a.valid_until is null
                        order by a.is_primary desc limit 1) adr_n on true;

comment on view registry.v_legal_register is
  'Registre des titres nominatifs au format legal : reproduit les six mentions de l art. 746-1 (date, ancien et nouveau titulaire avec domicile, valeur nominale et nombre de titres, categorie, numero d ordre) plus l etat de signature. Base de l export PDF horodate et du controle annuel du CAC (art. 746-2).';

-- Lit registry.positions_asof() - donc les TABLES du ledger - et non la vue
-- materialisee : la RLS ne s applique JAMAIS a une vue materialisee, et une vue
-- security_invoker posee au-dessus d elle n y changerait rien. Le cout est celui d une
-- agregation du ledger ; la correction de securite n est pas negociable contre lui.
create or replace view registry.v_capital_distribution
  with (security_invoker = true, security_barrier = true) as
  select p.company_id,
         p.holder_party_id,
         pa.party_ref,
         pa.display_name,
         pa.party_type,
         sum(p.quantity)                                                   as shares,
         sum(p.quantity * cv.nominal_value_xof)::bigint                    as nominal_value_xof,
         sum(p.quantity)::numeric * 100
           / nullif(sum(sum(p.quantity)) over (partition by p.company_id), 0) as pct_capital_raw
    from core.companies c
    cross join lateral registry.positions_asof(c.id) p
    join core.parties pa on pa.id = p.holder_party_id
    join core.share_class_versions cv
      on cv.share_class_id = p.share_class_id and cv.validity @> current_date
   where p.account_type = 'HOLDING'
   group by p.company_id, p.holder_party_id, pa.party_ref, pa.display_name, pa.party_type;

comment on view registry.v_capital_distribution is
  'Repartition du capital. pct_capital_raw est un numeric NON arrondi, destine a l affichage. Pour un franchissement de seuil, comparer numerateur*100 >= seuil*denominateur en entiers, JAMAIS le pourcentage arrondi. Pour un compte indivis, la ligne porte le MANDATAIRE ; le detail des coindivisaires est dans registry.v_undivided_holders.';

-- =====================================================================================
-- 10. SCHEMA dividend : AFFECTATION DU RESULTAT, DISTRIBUTIONS, PAIEMENTS
-- =====================================================================================

create table if not exists dividend.profit_allocations (
  id                            uuid        primary key default gen_random_uuid(),
  company_id                    uuid        not null references core.companies(id) on delete restrict,
  fiscal_year_id                uuid        not null references core.fiscal_years(id) on delete restrict,
  meeting_id                    uuid,
  resolution_id                 uuid,
  net_result_xof                bigint      not null,
  prior_losses_xof              bigint      not null default 0 check (prior_losses_xof >= 0),
  retained_earnings_before_xof  bigint      not null default 0,
  legal_reserve_before_xof      bigint      not null default 0 check (legal_reserve_before_xof >= 0),
  legal_reserve_charge_xof      bigint      not null default 0 check (legal_reserve_charge_xof >= 0),
  statutory_reserves_xof        bigint      not null default 0 check (statutory_reserves_xof >= 0),
  optional_reserves_xof         bigint      not null default 0 check (optional_reserves_xof >= 0),
  distributable_profit_xof      bigint      not null,
  distributed_amount_xof        bigint      not null default 0 check (distributed_amount_xof >= 0),
  retained_earnings_after_xof   bigint      not null default 0,
  equity_after_xof              bigint,
  share_capital_xof             bigint      not null,
  non_distributable_reserves_xof bigint     not null default 0,
  status                        varchar(20) not null default 'draft'
                                check (status in ('draft','submitted','validated','approved_by_ago','cancelled')),
  submitted_by                  uuid references authz.user_accounts(id),
  validated_by                  uuid references authz.user_accounts(id),
  validated_at                  timestamptz,
  created_at                    timestamptz not null default now(),
  updated_at                    timestamptz not null default now(),
  created_by                    uuid,
  updated_by                    uuid,
  constraint profit_allocations_year_unique unique (fiscal_year_id),
  constraint profit_allocations_maker_checker check (validated_by is null or validated_by <> submitted_by)
);
comment on table  dividend.profit_allocations is
  'Affectation du resultat, sequence controlee de l art. 143 puis 546 2° puis 144 : benefice distribuable, reserve legale, reserves statutaires et facultatives, dividende, report a nouveau.';
comment on column dividend.profit_allocations.distributable_profit_xof is
  'art. 143 : resultat de l exercice + report beneficiaire - pertes anterieures - dividendes partiels regulierement distribues - sommes portees en reserve en application de la loi ou des statuts.';
comment on column dividend.profit_allocations.legal_reserve_charge_xof is
  'art. 546 2° : dotation d au moins 10 % du benefice DIMINUE DES PERTES ANTERIEURES, jusqu a ce que la reserve atteigne 20 % du capital. Une dotation calculee sur le resultat brut vicie la deliberation, qui est NULLE.';

-- Controle bloquant de la reserve legale et de la butee des capitaux propres.
create or replace function dividend.check_profit_allocation()
returns trigger language plpgsql as
$$
declare v_base bigint; v_required bigint; v_cap bigint;
begin
  v_base     := greatest(new.net_result_xof - new.prior_losses_xof, 0);
  v_cap      := (new.share_capital_xof / 5);                     -- plafond : 1/5 du capital
  v_required := least(ceil(v_base::numeric / 10)::bigint,
                      greatest(v_cap - new.legal_reserve_before_xof, 0));

  if new.legal_reserve_charge_xof < v_required then
    raise exception
      'Reserve legale insuffisante : % FCFA dotes, % FCFA exiges (10 %% de % FCFA, plafond 1/5 du capital). art. 546 2° AUSCGIE : deliberation NULLE.',
      new.legal_reserve_charge_xof, v_required, v_base
      using errcode = 'check_violation';
  end if;

  if new.equity_after_xof is not null
     and new.distributed_amount_xof > 0
     and new.equity_after_xof < new.share_capital_xof + new.non_distributable_reserves_xof
  then
    raise exception
      'Distribution interdite : capitaux propres apres distribution (%) inferieurs au capital (%) augmente des reserves non distribuables (%). art. 143 AUSCGIE : deliberation NULLE.',
      new.equity_after_xof, new.share_capital_xof, new.non_distributable_reserves_xof
      using errcode = 'check_violation';
  end if;
  return new;
end
$$;

drop trigger if exists trg_profit_allocations_check on dividend.profit_allocations;
create trigger trg_profit_allocations_check
  before insert or update on dividend.profit_allocations
  for each row execute function dividend.check_profit_allocation();

create table if not exists dividend.distributions (
  id                        uuid        primary key default gen_random_uuid(),
  company_id                uuid        not null references core.companies(id) on delete restrict,
  fiscal_year_id            uuid        not null references core.fiscal_years(id) on delete restrict,
  profit_allocation_id      uuid        references dividend.profit_allocations(id),
  reference                 varchar(30) not null,
  meeting_id                uuid,
  resolution_id             uuid,
  minutes_reference         varchar(120),
  decided_on                date        not null,
  currency_code             char(3)     not null default 'XOF' references ref.currencies(code),
  mode                      varchar(20) not null check (mode in ('DPA','ENVELOPE')),
  envelope_xof              bigint      not null check (envelope_xof >= 0),
  record_date               date        not null,
  ex_date                   date,
  payment_date              date        not null,
  remainder_to_retained_xof bigint      not null default 0 check (remainder_to_retained_xof >= 0),
  total_gross_xof           bigint      not null default 0 check (total_gross_xof >= 0),
  total_withholding_xof     bigint      not null default 0 check (total_withholding_xof >= 0),
  total_net_xof             bigint      not null default 0 check (total_net_xof >= 0),
  status                    varchar(20) not null default 'draft'
                            check (status in ('draft','computed','submitted','validated','paying','closed','cancelled')),
  submitted_by              uuid references authz.user_accounts(id),
  validated_by              uuid references authz.user_accounts(id),
  validated_at              timestamptz,
  computation_hash          bytea,
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now(),
  created_by                uuid,
  updated_by                uuid,
  constraint distributions_reference_unique unique (company_id, reference),
  constraint distributions_maker_checker    check (validated_by is null or validated_by <> submitted_by),
  constraint distributions_validated_by     check (status not in ('validated','paying','closed') or validated_by is not null)
);
comment on table  dividend.distributions is
  'Campagne de distribution. Une distribution non precedee de l approbation des etats financiers et de la constatation de sommes distribuables produit un DIVIDENDE FICTIF (art. 144), penalement sanctionne (art. 889).';
comment on column dividend.distributions.mode is
  'DPA : dividende PAR ACTION fixe par l AG (pratique OHADA dominante, aucun reliquat par beneficiaire). ENVELOPE : montant global reparti par plus forts restes.';
comment on column dividend.distributions.record_date is 'Date d arrete des positions ouvrant droit au dividende.';
comment on column dividend.distributions.computation_hash is
  'Empreinte des parametres de calcul (ledger, regles, dates). Rend le recalcul verifiable dix ans plus tard au franc pres.';

-- art. 146 : mise en paiement dans les 9 mois de la cloture, sauf prorogation judiciaire.
create or replace function dividend.check_payment_deadline()
returns trigger language plpgsql as
$$
declare v_deadline date; v_ext date;
begin
  select fy.dividend_payment_deadline, fy.judicial_extension_until
    into v_deadline, v_ext
    from core.fiscal_years fy where fy.id = new.fiscal_year_id;
  if new.payment_date > coalesce(v_ext, v_deadline) then
    raise exception
      'Mise en paiement le % au-dela du delai legal de 9 mois apres la cloture (limite %). art. 146 AUSCGIE : une prorogation judiciaire doit etre enregistree dans fiscal_years.judicial_extension_until.',
      new.payment_date, coalesce(v_ext, v_deadline)
      using errcode = 'check_violation';
  end if;
  return new;
end
$$;

drop trigger if exists trg_distributions_deadline on dividend.distributions;
create trigger trg_distributions_deadline
  before insert or update on dividend.distributions
  for each row execute function dividend.check_payment_deadline();

create table if not exists dividend.distribution_tranches (
  id                uuid        primary key default gen_random_uuid(),
  distribution_id   uuid        not null references dividend.distributions(id) on delete cascade,
  rank              smallint    not null,
  share_class_id    uuid        not null references core.share_classes(id) on delete restrict,
  tranche_type      varchar(20) not null
                    check (tranche_type in ('PREFERRED','FIRST_DIVIDEND','SUPER_DIVIDEND','ARREARS')),
  rate              numeric(9,6),
  dps_xof           bigint check (dps_xof is null or dps_xof >= 0),
  prorata_temporis  boolean     not null default false,
  basis             varchar(20) not null default 'PAID_UP_NOMINAL'
                    check (basis in ('PAID_UP_NOMINAL','NOMINAL','PER_SHARE')),
  amount_xof        bigint      not null default 0 check (amount_xof >= 0),
  constraint distribution_tranches_unique unique (distribution_id, rank, share_class_id)
);
comment on table  dividend.distribution_tranches is
  'Tranches de service, ordonnees par rang de categorie. FIRST_DIVIDEND (art. 145) se calcule comme un interet sur le montant LIBERE, base PAID_UP_NOMINAL.';

create table if not exists dividend.dividend_lines (
  id                  bigint generated always as identity primary key,
  distribution_id     uuid   not null references dividend.distributions(id) on delete restrict,
  tranche_id          uuid   not null references dividend.distribution_tranches(id) on delete restrict,
  account_id          uuid   not null references registry.securities_accounts(id) on delete restrict,
  beneficiary_party_id uuid  not null references core.parties(id) on delete restrict,
  capacity            varchar(30) not null
                      check (capacity in ('FULL_OWNER','USUFRUCTUARY','BARE_OWNER','PLEDGE_CREDITOR','UNDIVIDED_MANDATARY')),
  shares              bigint not null check (shares > 0),
  entitlement_days    integer,
  fiscal_year_days    integer,
  exact_share         numeric(38,18) not null,
  gross_xof           bigint not null check (gross_xof >= 0),
  withholding_rate    numeric(6,4) not null default 0 check (withholding_rate >= 0 and withholding_rate <= 1),
  withholding_xof     bigint not null default 0 check (withholding_xof >= 0),
  net_xof             bigint not null check (net_xof >= 0),
  residence_country   char(2) references ref.countries(code),
  tax_regime          varchar(60),
  treaty_reference    varchar(120),
  remainder_rank      integer,
  bank_account_id     uuid references core.bank_accounts(id),
  computed_at         timestamptz not null default now(),
  constraint dividend_lines_net check (net_xof = gross_xof - withholding_xof)
);
comment on table  dividend.dividend_lines is
  'Ligne beneficiaire. APPEND-ONLY : un recalcul cree une nouvelle distribution, il ne modifie jamais des lignes emises. Les actions auto-detenues (TREASURY) ne produisent AUCUNE ligne (art. 640).';
comment on column dividend.dividend_lines.exact_share is
  'Quote-part exacte avant arrondi, conservee pour l audit. Sert de cle primaire de tri dans la repartition par plus forts restes.';
comment on column dividend.dividend_lines.remainder_rank is
  'Rang d attribution de l unite mineure residuelle. Ordre de departage TOTALEMENT ordonne et stable : (reste desc, nb_actions desc, beneficiaire asc).';
comment on column dividend.dividend_lines.withholding_xof is
  'IRCM Benin, arrondi LIGNE PAR LIGNE (7 / 10 / 15 %). Arrondir sur l agregat puis repartir ferait diverger la somme des retenues de la declaration fiscale.';
comment on column dividend.dividend_lines.capacity is
  'Qui percoit reellement : usufruitier pour le benefice courant, nu-proprietaire pour les reserves, creancier nanti si les fruits sont dans l assiette, mandataire de l indivision.';

drop trigger if exists trg_dividend_lines_immutable on dividend.dividend_lines;
create trigger trg_dividend_lines_immutable before update or delete on dividend.dividend_lines
  for each row execute function app.forbid_mutation();

-- Le total des lignes doit retomber EXACTEMENT sur l enveloppe.
create or replace function dividend.check_distribution_total()
returns trigger language plpgsql as
$$
declare v_sum bigint; v_env bigint; v_rem bigint; v_mode text;
begin
  select d.envelope_xof, d.remainder_to_retained_xof, d.mode
    into v_env, v_rem, v_mode
    from dividend.distributions d where d.id = new.distribution_id;

  select coalesce(sum(dl.gross_xof), 0) into v_sum
    from dividend.dividend_lines dl where dl.distribution_id = new.distribution_id;

  if v_sum + v_rem <> v_env then
    raise exception
      'Distribution % : somme des bruts (%) + reliquat au report a nouveau (%) <> enveloppe (%). L ecart d arrondi doit etre materialise, jamais absorbe silencieusement.',
      new.distribution_id, v_sum, v_rem, v_env
      using errcode = 'check_violation';
  end if;
  return null;
end
$$;

drop trigger if exists trg_dividend_lines_total on dividend.dividend_lines;
create constraint trigger trg_dividend_lines_total
  after insert on dividend.dividend_lines
  deferrable initially deferred
  for each row execute function dividend.check_distribution_total();

create table if not exists dividend.payments (
  id                  uuid        primary key default gen_random_uuid(),
  distribution_id     uuid        not null references dividend.distributions(id) on delete restrict,
  dividend_line_id    bigint      not null references dividend.dividend_lines(id) on delete restrict,
  beneficiary_party_id uuid       not null references core.parties(id) on delete restrict,
  bank_account_id     uuid        references core.bank_accounts(id),
  payment_method      varchar(20) not null default 'TRANSFER'
                      check (payment_method in ('TRANSFER','MOBILE_MONEY','CHEQUE','CASH','OFFSET')),
  amount_xof          bigint      not null check (amount_xof >= 0),
  status              varchar(20) not null default 'pending'
                      check (status in ('pending','instructed','settled','failed','returned','unclaimed','prescribed')),
  instructed_on       date,
  settled_on          date,
  failure_reason      varchar(160),
  external_reference  varchar(120),
  slip_id             uuid,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  created_by          uuid,
  updated_by          uuid
);
comment on table  dividend.payments is
  'Reglements. Un dividende non reclame se solde par un statut, jamais par une correction de la ligne. HYPOTHESE A VALIDER : le delai de prescription des dividendes non reclames releve du droit national beninois, non de l AUSCGIE.';

create table if not exists dividend.payment_slips (
  id               uuid        primary key default gen_random_uuid(),
  distribution_id  uuid        not null references dividend.distributions(id) on delete restrict,
  party_id         uuid        not null references core.parties(id) on delete restrict,
  slip_number      varchar(30) not null,
  document_id      uuid,
  gross_xof        bigint      not null,
  withholding_xof  bigint      not null,
  net_xof          bigint      not null,
  issued_at        timestamptz not null default now(),
  issued_by        uuid,
  constraint payment_slips_number_unique unique (distribution_id, slip_number)
);
comment on table dividend.payment_slips is 'Bordereaux de dividende remis a l actionnaire (PDF horodate, empreinte dans docs.documents).';

create table if not exists dividend.accounting_exports (
  id               uuid        primary key default gen_random_uuid(),
  distribution_id  uuid        not null references dividend.distributions(id) on delete restrict,
  format           varchar(20) not null check (format in ('CSV','XLSX','SYSCOHADA','JSON')),
  period_label     varchar(20),
  line_count       integer     not null,
  total_gross_xof  bigint      not null,
  total_withholding_xof bigint not null,
  document_id      uuid,
  file_sha256      bytea       not null,
  exported_at      timestamptz not null default now(),
  exported_by      uuid        not null references authz.user_accounts(id),
  approved_by      uuid        references authz.user_accounts(id),
  watermark        varchar(64),
  constraint accounting_exports_maker_checker check (approved_by is null or approved_by <> exported_by)
);
comment on table  dividend.accounting_exports is
  'Exports comptables. Chaque export est marque individuellement (watermark) : une fuite doit pouvoir etre remontee a sa source.';

do $fk$
begin
  if not exists (select 1 from pg_constraint where conname = 'payments_slip_id_fkey') then
    alter table dividend.payments
      add constraint payments_slip_id_fkey
      foreign key (slip_id) references dividend.payment_slips(id) on delete restrict;
  end if;
end
$fk$;

create index if not exists idx_profit_allocations_company   on dividend.profit_allocations (company_id);
create index if not exists idx_profit_allocations_year      on dividend.profit_allocations (fiscal_year_id);
create index if not exists idx_profit_allocations_meeting   on dividend.profit_allocations (meeting_id);
create index if not exists idx_distributions_company        on dividend.distributions (company_id, decided_on desc);
create index if not exists idx_distributions_year           on dividend.distributions (fiscal_year_id);
create index if not exists idx_distributions_allocation     on dividend.distributions (profit_allocation_id);
create index if not exists idx_distributions_meeting        on dividend.distributions (meeting_id);
create index if not exists idx_distribution_tranches_dist   on dividend.distribution_tranches (distribution_id);
create index if not exists idx_distribution_tranches_class  on dividend.distribution_tranches (share_class_id);
create index if not exists idx_dividend_lines_distribution  on dividend.dividend_lines (distribution_id);
create index if not exists idx_dividend_lines_tranche       on dividend.dividend_lines (tranche_id);
create index if not exists idx_dividend_lines_account       on dividend.dividend_lines (account_id);
create index if not exists idx_dividend_lines_beneficiary   on dividend.dividend_lines (beneficiary_party_id);
create index if not exists idx_dividend_lines_bank          on dividend.dividend_lines (bank_account_id);
create index if not exists idx_payments_distribution        on dividend.payments (distribution_id, status);
create index if not exists idx_payments_line                on dividend.payments (dividend_line_id);
create index if not exists idx_payments_beneficiary         on dividend.payments (beneficiary_party_id);
create index if not exists idx_payments_bank                on dividend.payments (bank_account_id);
create index if not exists idx_payments_slip                on dividend.payments (slip_id);
create index if not exists idx_payment_slips_party          on dividend.payment_slips (party_id);
create index if not exists idx_accounting_exports_dist      on dividend.accounting_exports (distribution_id);
create index if not exists idx_accounting_exports_user      on dividend.accounting_exports (exported_by);

drop trigger if exists trg_profit_allocations_touch on dividend.profit_allocations;
create trigger trg_profit_allocations_touch before update on dividend.profit_allocations
  for each row execute function app.touch_updated_at();
drop trigger if exists trg_distributions_touch on dividend.distributions;
create trigger trg_distributions_touch before update on dividend.distributions
  for each row execute function app.touch_updated_at();
drop trigger if exists trg_payments_touch on dividend.payments;
create trigger trg_payments_touch before update on dividend.payments
  for each row execute function app.touch_updated_at();

-- =====================================================================================
-- 11. SCHEMA assembly : ASSEMBLEES GENERALES
-- =====================================================================================

create table if not exists assembly.meetings (
  id                      uuid        primary key default gen_random_uuid(),
  company_id              uuid        not null references core.companies(id) on delete restrict,
  fiscal_year_id          uuid        references core.fiscal_years(id),
  reference               varchar(30) not null,
  meeting_type            varchar(20) not null check (meeting_type in ('AGO','AGE','MIXED','SPECIAL')),
  special_share_class_id  uuid        references core.share_classes(id),
  convocation_rank        smallint    not null default 1 check (convocation_rank between 1 and 3),
  previous_meeting_id     uuid        references assembly.meetings(id),
  convened_by             varchar(30) not null default 'BOARD'
                          check (convened_by in ('BOARD','GENERAL_MANAGER','AUDITOR','COURT_AGENT','LIQUIDATOR')),
  convocation_sent_on     date,
  scheduled_at            timestamptz not null,
  location                varchar(200) not null,
  record_date             date        not null,
  record_date_rule        varchar(20) not null default 'MEETING_DAY'
                          check (record_date_rule in ('MEETING_DAY','T_MINUS_3_BUSINESS_DAYS')),
  status                  varchar(20) not null default 'planned'
                          check (status in ('planned','convened','open','closed','cancelled','adjourned')),
  opened_at               timestamptz,
  closed_at               timestamptz,
  chair_party_id          uuid        references core.parties(id),
  secretary_party_id      uuid        references core.parties(id),
  scrutineer1_party_id    uuid        references core.parties(id),
  scrutineer2_party_id    uuid        references core.parties(id),
  auditor_convened_on     date,
  postal_vote_enabled     boolean     not null default false,
  remote_participation_enabled boolean not null default false,
  electorate_hash         bytea,
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now(),
  created_by              uuid,
  updated_by              uuid,
  constraint meetings_reference_unique unique (company_id, reference),
  constraint meetings_special_class    check (meeting_type <> 'SPECIAL' or special_share_class_id is not null)
);
comment on table  assembly.meetings is
  'Assemblee generale ordinaire, extraordinaire, mixte ou speciale. convocation_rank porte le rang de convocation, dont dependent le delai (15 puis 6 jours, art. 518) et le quorum (art. 549, 553, 556).';
comment on column assembly.meetings.record_date is
  'art. 541 : droit de participer subordonne a l inscription au jour de l assemblee, ou au 3e jour ouvre precedent a 00h00 locale si les statuts le prevoient.';
comment on column assembly.meetings.auditor_convened_on is
  'art. 721 : le commissaire aux comptes est OBLIGATOIREMENT convoque au plus tard lors de la convocation des actionnaires. A defaut l assemblee est NULLE s il doit presenter un rapport.';
comment on column assembly.meetings.electorate_hash is
  'Scellement du corps electoral : empreinte de la liste des actionnaires et de leurs voix a la record date, publiee AVANT l ouverture du scrutin.';
comment on column assembly.meetings.postal_vote_enabled is
  'Active seulement si core.statutory_parameters.allows_postal_vote est vrai a la date de l assemblee (art. 133-1).';

create table if not exists assembly.agenda_items (
  id           uuid        primary key default gen_random_uuid(),
  meeting_id   uuid        not null references assembly.meetings(id) on delete cascade,
  position     smallint    not null,
  title        varchar(300) not null,
  description  text,
  origin       varchar(20) not null default 'CONVENER'
               check (origin in ('CONVENER','SHAREHOLDER','AUDITOR')),
  requested_by_party_id uuid references core.parties(id),
  requested_on date,
  created_at   timestamptz not null default now(),
  constraint agenda_items_position_unique unique (meeting_id, position)
);
comment on table  assembly.agenda_items is
  'Ordre du jour. art. 522 : l assemblee ne peut deliberer sur une question non inscrite (deliberation NULLE), sauf revocation et remplacement d administrateurs. art. 524 : l ordre du jour ne peut etre modifie sur 2e ni sur 3e convocation.';
comment on column assembly.agenda_items.origin is
  'SHAREHOLDER : projet inscrit par des actionnaires representant 5 %, 3 % ou 0,50 % du capital selon son montant (art. 520), adresse 10 jours au moins avant l assemblee (art. 521).';

create table if not exists assembly.resolutions (
  id                  uuid        primary key default gen_random_uuid(),
  meeting_id          uuid        not null references assembly.meetings(id) on delete cascade,
  agenda_item_id      uuid        references assembly.agenda_items(id),
  position            smallint    not null,
  reference           varchar(20) not null,
  resolution_text     text        not null,
  resolution_kind     varchar(20) not null default 'ORDINARY'
                      check (resolution_kind in ('ORDINARY','EXTRAORDINARY','SPECIAL','UNANIMOUS')),
  quorum_basis        varchar(30) not null
                      check (quorum_basis in ('VOTING_SHARES','ALL_SHARES')),
  majority_rule       varchar(20) not null
                      check (majority_rule in ('SIMPLE','TWO_THIRDS','UNANIMITY')),
  secret_ballot       boolean     not null default false,
  opens_at            timestamptz,
  closes_at           timestamptz,
  status              varchar(20) not null default 'draft'
                      check (status in ('draft','open','closed','adopted','rejected','withdrawn','void')),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  constraint resolutions_reference_unique unique (meeting_id, reference),
  constraint resolutions_position_unique  unique (meeting_id, position),
  constraint resolutions_window           check (closes_at is null or opens_at is null or closes_at > opens_at)
);
comment on table  assembly.resolutions is
  'Resolutions soumises au vote. quorum_basis et majority_rule sont NON PARAMETRABLES par l utilisateur : ils sont deduits du type de resolution et verrouilles par assembly.enforce_resolution_rules().';
comment on column assembly.resolutions.quorum_basis is
  'art. 549 : l AGO se calcule sur les actions AYANT LE DROIT DE VOTE. art. 553 et 556 : l AGE et l assemblee speciale se calculent sur LES ACTIONS. Une base unique produit un quorum faux des qu il existe des actions de preference sans droit de vote, de l auto-detention ou un defaut de liberation.';

-- Verrouillage des quorums et majorites legaux.
create or replace function assembly.enforce_resolution_rules()
returns trigger language plpgsql as
$$
begin
  if new.resolution_kind = 'ORDINARY' then
    new.quorum_basis  := 'VOTING_SHARES';
    new.majority_rule := 'SIMPLE';
  elsif new.resolution_kind in ('EXTRAORDINARY','SPECIAL') then
    new.quorum_basis  := 'ALL_SHARES';
    new.majority_rule := 'TWO_THIRDS';
  elsif new.resolution_kind = 'UNANIMOUS' then
    new.quorum_basis  := 'ALL_SHARES';
    new.majority_rule := 'UNANIMITY';
  end if;
  return new;
end
$$;

comment on function assembly.enforce_resolution_rules() is
  'Les quorums (1/4 puis aucun en AGO ; 1/2 puis 1/4 en AGE et speciale) et les majorites (voix exprimees ; deux tiers) sont d ordre public : le logiciel les impose, il ne les propose pas.';

drop trigger if exists trg_resolutions_rules on assembly.resolutions;
create trigger trg_resolutions_rules before insert or update on assembly.resolutions
  for each row execute function assembly.enforce_resolution_rules();

create table if not exists assembly.vote_exclusions (
  id             uuid        primary key default gen_random_uuid(),
  resolution_id  uuid        not null references assembly.resolutions(id) on delete cascade,
  party_id       uuid        not null references core.parties(id) on delete restrict,
  reason         varchar(40) not null
                 check (reason in ('APPROVAL_TRANSFEROR','PREEMPTIVE_RIGHT_BENEFICIARY','ASSET_SELLER','SELF_DEALING','OTHER')),
  legal_basis    varchar(60) not null,
  created_at     timestamptz not null default now(),
  created_by     uuid,
  constraint vote_exclusions_unique unique (resolution_id, party_id)
);
comment on table  assembly.vote_exclusions is
  'Exclusions AU NIVEAU DE LA RESOLUTION, jamais de l assemblee : cedant soumis a agrement (art. 766), beneficiaire d une suppression de DPS (art. 587), vendeur d un bien a la societe dans les deux ans de l immatriculation (art. 547). Leurs actions sortent du quorum ET de la majorite.';

create table if not exists assembly.convocations (
  id                   uuid        primary key default gen_random_uuid(),
  meeting_id           uuid        not null references assembly.meetings(id) on delete cascade,
  party_id             uuid        not null references core.parties(id) on delete restrict,
  recipient_role       varchar(30) not null default 'SHAREHOLDER'
                       check (recipient_role in ('SHAREHOLDER','BARE_OWNER','USUFRUCTUARY','UNDIVIDED_CO_OWNER','AUDITOR','DIRECTOR')),
  channel              varchar(20) not null
                       check (channel in ('JAL','REGISTERED_MAIL','ACKNOWLEDGED_RECEIPT','EMAIL','FAX','HAND_DELIVERY')),
  consent_contact_id   uuid        references core.contact_points(id),
  sent_at              timestamptz,
  received_at          timestamptz,
  proof_type           varchar(30)
                       check (proof_type in ('RECEIPT','POSTAL_AR','SMTP_DSN','READ_RECEIPT','JAL_TEARSHEET','SIGNATURE')),
  proof_document_id    uuid,
  bounced              boolean     not null default false,
  bounce_reason        varchar(160),
  created_at           timestamptz not null default now(),
  created_by           uuid,
  constraint convocations_unique unique (meeting_id, party_id, recipient_role)
);
comment on table  assembly.convocations is
  'Convocation individuelle et sa PREUVE DE RECEPTION. art. 518 : l avis doit PARVENIR aux actionnaires 15 jours au moins avant (6 jours sur convocations suivantes) : le delai se compte a la reception, jamais a l envoi.';
comment on column assembly.convocations.consent_contact_id is
  'Obligatoire pour EMAIL et FAX : porte l accord ecrit prealable et revocable de l actionnaire (art. 518). Sans lui, la convocation est irreguliere et l assemblee annulable.';

-- Controle du delai de convocation, a la reception.
create or replace function assembly.check_convocation_notice()
returns trigger language plpgsql as
$$
declare v_scheduled timestamptz; v_rank smallint; v_min integer; v_channel_ok boolean;
begin
  select m.scheduled_at, m.convocation_rank into v_scheduled, v_rank
    from assembly.meetings m where m.id = new.meeting_id;
  v_min := case when v_rank = 1 then 15 else 6 end;

  if new.channel in ('EMAIL','FAX') then
    select (cp.econvocation_consent_at is not null and cp.consent_revoked_at is null)
      into v_channel_ok
      from core.contact_points cp where cp.id = new.consent_contact_id;
    if not coalesce(v_channel_ok, false) then
      raise exception
        'Convocation electronique sans accord ecrit prealable valide (art. 518 AUSCGIE) : l assemblee deviendrait annulable.'
        using errcode = 'check_violation';
    end if;
  end if;

  if new.received_at is not null and new.received_at > v_scheduled - (v_min || ' days')::interval then
    raise exception
      'Convocation recue le % : delai legal de % jours avant l assemblee du % non respecte (art. 518 AUSCGIE).',
      new.received_at, v_min, v_scheduled
      using errcode = 'check_violation';
  end if;
  return new;
end
$$;

drop trigger if exists trg_convocations_notice on assembly.convocations;
create trigger trg_convocations_notice
  before insert or update on assembly.convocations
  for each row execute function assembly.check_convocation_notice();

create table if not exists assembly.proxies (
  id                   uuid        primary key default gen_random_uuid(),
  company_id           uuid        not null references core.companies(id) on delete restrict,
  principal_party_id   uuid        not null references core.parties(id) on delete restrict,
  agent_party_id       uuid        not null references core.parties(id) on delete restrict,
  meeting_id           uuid        references assembly.meetings(id),
  second_meeting_id    uuid        references assembly.meetings(id),
  scope                varchar(20) not null default 'ALL_RESOLUTIONS'
                       check (scope in ('ALL_RESOLUTIONS','LISTED_RESOLUTIONS')),
  meeting_type_covered varchar(20) not null check (meeting_type_covered in ('AGO','AGE','MIXED','SPECIAL')),
  principal_shares     bigint      not null check (principal_shares > 0),
  principal_votes      bigint      not null check (principal_votes > 0),
  bon_pour_pouvoir     boolean     not null default false,
  signed_on            date        not null,
  document_id          uuid,
  document_sha256      bytea,
  status               varchar(20) not null default 'submitted'
                       check (status in ('submitted','validated','rejected','revoked','used')),
  validated_by         uuid        references authz.user_accounts(id),
  validated_at         timestamptz,
  rejection_reason     varchar(200),
  revoked_at           timestamptz,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  created_by           uuid,
  constraint proxies_distinct     check (principal_party_id <> agent_party_id),
  constraint proxies_mandate_form check (status <> 'validated' or bon_pour_pouvoir)
);
comment on table  assembly.proxies is
  'Procurations. art. 538 : mandataire de son choix (pas necessairement actionnaire), mentions obligatoires dont la formule litterale « BON POUR POUVOIR », la date, le nombre d actions ET de droits de vote du mandant.';
comment on column assembly.proxies.second_meeting_id is
  'art. 538 : un mandat peut couvrir DEUX assemblees, une ordinaire et une extraordinaire, tenues le meme jour ou dans un delai de sept jours.';
comment on constraint proxies_mandate_form on assembly.proxies is
  'Une procuration ne peut etre validee sans la mention « Bon pour pouvoir » : controle formel bloquant.';

create table if not exists assembly.proxy_resolutions (
  proxy_id      uuid not null references assembly.proxies(id) on delete cascade,
  resolution_id uuid not null references assembly.resolutions(id) on delete cascade,
  primary key (proxy_id, resolution_id)
);
comment on table assembly.proxy_resolutions is 'Perimetre d un mandat limite (scope = LISTED_RESOLUTIONS).';

create table if not exists assembly.attendance_entries (
  id                 uuid        primary key default gen_random_uuid(),
  meeting_id         uuid        not null references assembly.meetings(id) on delete cascade,
  party_id           uuid        not null references core.parties(id) on delete restrict,
  account_id         uuid        references registry.securities_accounts(id),
  capacity           varchar(30) not null
                     check (capacity in ('FULL_OWNER','USUFRUCTUARY','BARE_OWNER','UNDIVIDED_MANDATARY','AGENT','LEGAL_REPRESENTATIVE')),
  participation_mode varchar(20) not null
                     check (participation_mode in ('PRESENT','REPRESENTED','POSTAL','REMOTE')),
  proxy_id           uuid        references assembly.proxies(id),
  principal_party_id uuid        references core.parties(id),
  shares             bigint      not null check (shares >= 0),
  votes              bigint      not null check (votes >= 0),
  signed_at          timestamptz,
  signature_method   varchar(30),
  session_id         uuid        references authz.sessions(id),
  aal                varchar(10),
  ip                 inet,
  created_at         timestamptz not null default now(),
  constraint attendance_entries_unique unique (meeting_id, party_id, capacity, principal_party_id),
  constraint attendance_entries_proxy  check (participation_mode <> 'REPRESENTED' or proxy_id is not null)
);
comment on table  assembly.attendance_entries is
  'Feuille de presence (art. 532). Quatre categories obligatoires : present, represente, participant a distance identifie, votant par correspondance. Emargee A L ENTREE EN SEANCE ; procurations et bulletins de vote par correspondance annexes A LA FIN.';
comment on column assembly.attendance_entries.votes is
  'Nombre de VOIX, distinct du nombre d actions (art. 532). Fige a la record date depuis registry.voting_rights_asof().';

create table if not exists assembly.attendance_certifications (
  id                  uuid        primary key default gen_random_uuid(),
  meeting_id          uuid        not null references assembly.meetings(id) on delete cascade,
  scrutineer_party_id uuid        not null references core.parties(id),
  certified_at        timestamptz not null default now(),
  entries_count       integer     not null,
  entries_sha256      bytea       not null,
  signature           bytea,
  constraint attendance_certifications_unique unique (meeting_id, scrutineer_party_id)
);
comment on table assembly.attendance_certifications is
  'art. 534 : la feuille de presence est CERTIFIEE SINCERE ET VERITABLE par les scrutateurs. Cette omission entraine la NULLITE des deliberations (plus severe que les art. 532 et 533, qui les rendent seulement annulables). Etape bloquante.';

create table if not exists assembly.quorum_computations (
  id                    uuid        primary key default gen_random_uuid(),
  meeting_id            uuid        not null references assembly.meetings(id) on delete cascade,
  resolution_id         uuid        references assembly.resolutions(id) on delete cascade,
  convocation_rank      smallint    not null,
  basis                 varchar(30) not null check (basis in ('VOTING_SHARES','ALL_SHARES')),
  denominator_shares    bigint      not null,
  denominator_votes     bigint      not null,
  present_shares        bigint      not null,
  present_votes         bigint      not null,
  required_num          smallint    not null,
  required_den          smallint    not null,
  quorum_met            boolean     not null,
  excluded_shares       bigint      not null default 0,
  computed_at           timestamptz not null default now(),
  computed_by           uuid,
  snapshot_sha256       bytea       not null
);
comment on table  assembly.quorum_computations is
  'Trace du calcul de quorum, RESOLUTION PAR RESOLUTION lorsque des exclusions de vote existent. Le snapshot permet de rejouer le calcul a l identique en cas de contentieux.';

create table if not exists assembly.ballots (
  id              uuid        primary key default gen_random_uuid(),
  resolution_id   uuid        not null references assembly.resolutions(id) on delete restrict,
  voter_token     bytea       not null,
  choice          varchar(10) check (choice in ('FOR','AGAINST','ABSTAIN','BLANK')),
  encrypted_choice bytea,
  zk_proof        bytea,
  weight_votes    bigint      not null check (weight_votes > 0),
  channel         varchar(20) not null
                  check (channel in ('IN_SESSION','POSTAL','REMOTE_ORAL','PROXY')),
  received_at     timestamptz not null default clock_timestamp(),
  timestamp_token bytea,
  previous_hash   bytea       not null,
  hash            bytea       not null,
  constraint ballots_token_unique  unique (resolution_id, voter_token),
  constraint ballots_choice_or_cipher check (choice is not null or encrypted_choice is not null)
);
comment on table  assembly.ballots is
  'URNE. AUCUNE cle etrangere vers l emargement : seuls les cardinaux doivent concorder. En SA OHADA le vote est normalement nominatif ; le mode secret est active resolution par resolution.';
comment on column assembly.ballots.voter_token is
  'Jeton public remis au votant. Permet la verifiabilite individuelle (l actionnaire retrouve son bulletin) sans reveler son identite en mode secret.';
comment on column assembly.ballots.channel is
  'REMOTE_ORAL : art. 133-2, les participants a distance VOTENT ORALEMENT. Le bulletin enregistre la voix constatee par le bureau, il ne resulte pas d un clic.';
comment on column assembly.ballots.received_at is
  'Horodatage de reception. En mode secret, l application doit tronquer ou publier en lot melange : une precision a la milliseconde permet la re-identification par correlation temporelle avec l emargement.';

drop trigger if exists trg_ballots_immutable on assembly.ballots;
create trigger trg_ballots_immutable before update or delete on assembly.ballots
  for each row execute function app.forbid_mutation();

create or replace function assembly.seal_ballot()
returns trigger language plpgsql as
$$
declare v_prev bytea;
begin
  perform pg_advisory_xact_lock(hashtext('ekanbonou.ballots.' || new.resolution_id::text));
  select b.hash into v_prev from assembly.ballots b
   where b.resolution_id = new.resolution_id
   order by b.received_at desc, b.id desc limit 1;
  v_prev := coalesce(v_prev, app.sha256('EKANBONOU-BALLOT-GENESIS/' || new.resolution_id::text));
  new.previous_hash := v_prev;
  new.hash := extensions.digest(
    v_prev || convert_to(concat_ws('|', new.resolution_id::text, encode(new.voter_token, 'hex'),
                                   coalesce(new.choice, ''), coalesce(encode(new.encrypted_choice, 'hex'), ''),
                                   new.weight_votes::text, new.channel), 'UTF8'), 'sha256');
  return new;
end
$$;

drop trigger if exists trg_ballots_seal on assembly.ballots;
create trigger trg_ballots_seal before insert on assembly.ballots
  for each row execute function assembly.seal_ballot();

-- Anti-double-vote en mode NOMINATIF : table de correspondance separee, presente
-- uniquement pour les resolutions non secretes.
create table if not exists assembly.ballot_identities (
  ballot_id     uuid not null primary key references assembly.ballots(id) on delete restrict,
  resolution_id uuid not null references assembly.resolutions(id) on delete restrict,
  attendance_id uuid not null references assembly.attendance_entries(id) on delete restrict,
  constraint ballot_identities_one_vote unique (resolution_id, attendance_id)
);
comment on table assembly.ballot_identities is
  'Correspondance bulletin <-> emargement pour les resolutions NON secretes (cas courant en SA fermee). Absente pour un scrutin secret : la separation urne / emargement redevient alors totale.';

create table if not exists assembly.resolution_results (
  id                uuid        primary key default gen_random_uuid(),
  resolution_id     uuid        not null references assembly.resolutions(id) on delete cascade,
  votes_for         bigint      not null default 0,
  votes_against     bigint      not null default 0,
  votes_abstain     bigint      not null default 0,
  votes_blank       bigint      not null default 0,
  votes_expressed   bigint      not null,
  majority_num      smallint    not null,
  majority_den      smallint    not null,
  adopted           boolean     not null,
  ballots_count     integer     not null,
  attendance_count  integer     not null,
  merkle_root       bytea       not null,
  computed_at       timestamptz not null default now(),
  computed_by       uuid,
  constraint resolution_results_unique unique (resolution_id),
  constraint resolution_results_expressed
    check (votes_expressed = votes_for + votes_against + votes_abstain),
  constraint resolution_results_cardinals check (ballots_count = attendance_count)
);
comment on table  assembly.resolution_results is
  'Resultat officiel. votes_expressed EXCLUT les bulletins blancs (art. 550 et 554 : il n est pas tenu compte des votes blancs). merkle_root permet un recomptage independant par le CAC ou l huissier.';
comment on constraint resolution_results_cardinals on assembly.resolution_results is
  'Controle de coherence urne / emargement : le nombre de bulletins doit egaler le nombre d emargements effectifs.';

create table if not exists assembly.technical_incidents (
  id           uuid        primary key default gen_random_uuid(),
  meeting_id   uuid        not null references assembly.meetings(id) on delete cascade,
  occurred_at  timestamptz not null,
  ended_at     timestamptz,
  severity     varchar(20) not null default 'minor' check (severity in ('minor','major','blocking')),
  description  text        not null,
  affected_party_ids uuid[],
  created_at   timestamptz not null default now(),
  created_by   uuid
);
comment on table assembly.technical_incidents is
  'art. 133-2 et 535 : les incidents techniques ayant perturbe le deroulement d une participation a distance doivent etre MENTIONNES au proces-verbal. Journalises ici et injectes automatiquement dans le PV.';

create table if not exists assembly.minutes (
  id                   uuid        primary key default gen_random_uuid(),
  meeting_id           uuid        not null references assembly.meetings(id) on delete cascade,
  register_page_from   integer,
  register_page_to     integer,
  convocation_mode     text        not null,
  bureau_composition   text        not null,
  quorum_statement     text        not null,
  documents_presented  text        not null,
  debates_summary      text        not null,
  incidents_statement  text,
  body                 text        not null,
  version              smallint    not null default 1,
  status               varchar(20) not null default 'draft'
                       check (status in ('draft','ready','signed','archived')),
  document_id          uuid,
  document_sha256      bytea,
  archived_at          timestamptz,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  created_by           uuid,
  updated_by           uuid,
  constraint minutes_version_unique unique (meeting_id, version)
);
comment on table  assembly.minutes is
  'Proces-verbal. art. 535 : date et lieu, nature, mode de convocation, ordre du jour, composition du bureau, quorum, texte des resolutions et RESULTAT DES VOTES PAR RESOLUTION, documents et rapports presentes, resume des debats, incidents techniques. Le PV ne peut etre cloture tant qu une mention est vide.';
comment on column assembly.minutes.register_page_from is
  'art. 135 : conservation sur registre special COTE ET PARAPHE par l autorite judiciaire, ou feuilles mobiles numerotees sans discontinuite. Ce regime ne s applique PAS au registre des titres nominatifs.';

create table if not exists assembly.minutes_signatures (
  id            uuid        primary key default gen_random_uuid(),
  minutes_id    uuid        not null references assembly.minutes(id) on delete cascade,
  party_id      uuid        not null references core.parties(id),
  bureau_role   varchar(20) not null check (bureau_role in ('CHAIR','SECRETARY','SCRUTINEER')),
  signed_at     timestamptz not null default now(),
  signature     bytea,
  constraint minutes_signatures_unique unique (minutes_id, party_id)
);
comment on table assembly.minutes_signatures is 'art. 535 : le PV est signe par les MEMBRES DU BUREAU (president, secretaire, deux scrutateurs).';

do $fk$
begin
  if not exists (select 1 from pg_constraint where conname = 'capital_operations_meeting_fkey') then
    alter table core.capital_operations
      add constraint capital_operations_meeting_fkey
      foreign key (decided_by_meeting_id) references assembly.meetings(id) on delete restrict;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'profit_allocations_meeting_fkey') then
    alter table dividend.profit_allocations
      add constraint profit_allocations_meeting_fkey
      foreign key (meeting_id) references assembly.meetings(id) on delete restrict;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'profit_allocations_resolution_fkey') then
    alter table dividend.profit_allocations
      add constraint profit_allocations_resolution_fkey
      foreign key (resolution_id) references assembly.resolutions(id) on delete restrict;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'distributions_meeting_fkey') then
    alter table dividend.distributions
      add constraint distributions_meeting_fkey
      foreign key (meeting_id) references assembly.meetings(id) on delete restrict;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'distributions_resolution_fkey') then
    alter table dividend.distributions
      add constraint distributions_resolution_fkey
      foreign key (resolution_id) references assembly.resolutions(id) on delete restrict;
  end if;
end
$fk$;

create index if not exists idx_meetings_company             on assembly.meetings (company_id, scheduled_at desc);
create index if not exists idx_meetings_year                on assembly.meetings (fiscal_year_id);
create index if not exists idx_meetings_class               on assembly.meetings (special_share_class_id);
create index if not exists idx_meetings_previous            on assembly.meetings (previous_meeting_id);
create index if not exists idx_agenda_items_meeting         on assembly.agenda_items (meeting_id);
create index if not exists idx_agenda_items_requester       on assembly.agenda_items (requested_by_party_id);
create index if not exists idx_resolutions_meeting          on assembly.resolutions (meeting_id);
create index if not exists idx_resolutions_agenda           on assembly.resolutions (agenda_item_id);
create index if not exists idx_vote_exclusions_resolution   on assembly.vote_exclusions (resolution_id);
create index if not exists idx_vote_exclusions_party        on assembly.vote_exclusions (party_id);
create index if not exists idx_convocations_meeting         on assembly.convocations (meeting_id);
create index if not exists idx_convocations_party           on assembly.convocations (party_id);
create index if not exists idx_convocations_contact         on assembly.convocations (consent_contact_id);
create index if not exists idx_convocations_unreceived      on assembly.convocations (meeting_id) where received_at is null;
create index if not exists idx_proxies_meeting              on assembly.proxies (meeting_id);
create index if not exists idx_proxies_second_meeting       on assembly.proxies (second_meeting_id);
create index if not exists idx_proxies_principal            on assembly.proxies (principal_party_id);
create index if not exists idx_proxies_agent                on assembly.proxies (agent_party_id);
create index if not exists idx_proxies_company              on assembly.proxies (company_id);
create index if not exists idx_proxy_resolutions_resolution on assembly.proxy_resolutions (resolution_id);
create index if not exists idx_attendance_entries_meeting   on assembly.attendance_entries (meeting_id);
create index if not exists idx_attendance_entries_party     on assembly.attendance_entries (party_id);
create index if not exists idx_attendance_entries_account   on assembly.attendance_entries (account_id);
create index if not exists idx_attendance_entries_proxy     on assembly.attendance_entries (proxy_id);
create index if not exists idx_attendance_entries_principal on assembly.attendance_entries (principal_party_id);
create index if not exists idx_attendance_entries_session   on assembly.attendance_entries (session_id);
create index if not exists idx_attendance_cert_meeting      on assembly.attendance_certifications (meeting_id);
create index if not exists idx_attendance_cert_scrutineer   on assembly.attendance_certifications (scrutineer_party_id);
create index if not exists idx_quorum_computations_meeting  on assembly.quorum_computations (meeting_id);
create index if not exists idx_quorum_computations_res      on assembly.quorum_computations (resolution_id);
create index if not exists idx_ballots_resolution           on assembly.ballots (resolution_id);
create index if not exists idx_ballot_identities_attendance on assembly.ballot_identities (attendance_id);
create index if not exists idx_technical_incidents_meeting  on assembly.technical_incidents (meeting_id);
create index if not exists idx_minutes_meeting              on assembly.minutes (meeting_id);
create index if not exists idx_minutes_signatures_party     on assembly.minutes_signatures (party_id);

drop trigger if exists trg_meetings_touch on assembly.meetings;
create trigger trg_meetings_touch before update on assembly.meetings
  for each row execute function app.touch_updated_at();
drop trigger if exists trg_minutes_touch on assembly.minutes;
create trigger trg_minutes_touch before update on assembly.minutes
  for each row execute function app.touch_updated_at();

-- =====================================================================================
-- 12. SCHEMA docs : REFERENTIEL DOCUMENTAIRE
-- =====================================================================================

create table if not exists docs.documents (
  id                  uuid         primary key default gen_random_uuid(),
  company_id          uuid         not null references core.companies(id) on delete restrict,
  document_type_code  varchar(50)  not null references ref.document_types(code),
  title               varchar(240) not null,
  party_id            uuid         references core.parties(id) on delete restrict,
  subject_type        varchar(50),
  subject_id          uuid,
  origin              varchar(20)  not null check (origin in ('GENERATED','UPLOADED')),
  language_code       char(2)      not null default 'fr',
  version             smallint     not null default 1,
  supersedes_id       uuid         references docs.documents(id),
  storage_bucket      varchar(60)  not null,
  storage_path        varchar(400) not null,
  mime_type           varchar(120) not null,
  size_bytes          bigint       not null check (size_bytes > 0),
  sha256              bytea        not null,
  is_encrypted        boolean      not null default false,
  key_version         smallint,
  scan_status         varchar(20)  not null default 'quarantine'
                      check (scan_status in ('quarantine','clean','infected','rejected')),
  scanned_at          timestamptz,
  signature_kind      varchar(20)  check (signature_kind in ('NONE','DETACHED_ED25519','PADES','RFC3161')),
  signature           bytea,
  timestamp_token     bytea,
  retention_until     date,
  legal_hold          boolean      not null default false,
  deleted_at          timestamptz,
  created_at          timestamptz  not null default now(),
  updated_at          timestamptz  not null default now(),
  created_by          uuid,
  updated_by          uuid,
  constraint documents_path_unique unique (storage_bucket, storage_path),
  constraint documents_encrypted_key check (not is_encrypted or key_version is not null)
);
comment on table  docs.documents is
  'Tout document du systeme : attestation d actionnaire, certificat de detention, registre exporte, PV, rapport annuel, etat statistique, piece d identite, procuration, acte de cession.';
comment on column docs.documents.scan_status is
  'Pipeline de quarantaine obligatoire : Supabase Storage ne scanne pas. Aucun document n est accessible tant que scan_status <> clean.';
comment on column docs.documents.retention_until is
  'NULL + legal_hold = conservation illimitee (registre, mouvements, PV, bulletins : obligation OHADA). La purge ne concerne que les donnees accessoires et procede par ANONYMISATION, jamais par DELETE.';
comment on column docs.documents.storage_path is
  'Chemin Supabase Storage. Nom de fichier en UUID, JAMAIS de PII dans le chemin. Le premier segment porte l identifiant d actionnaire pour la policy RLS de storage.objects.';

create table if not exists docs.document_accesses (
  id            bigint generated always as identity primary key,
  document_id   uuid        not null references docs.documents(id) on delete restrict,
  user_id       uuid        references authz.user_accounts(id),
  party_id      uuid        references core.parties(id),
  access_kind   varchar(20) not null
                check (access_kind in ('VIEW','DOWNLOAD','SIGNED_URL','PRINT','EXPORT')),
  purpose       varchar(160),
  ip            inet,
  user_agent    text,
  occurred_at   timestamptz not null default clock_timestamp()
);
comment on table docs.document_accesses is
  'Journal des acces documentaires. Les pieces d identite ne sont JAMAIS servies par URL signee : proxy NestJS en streaming qui reverifie l autorisation et journalise ici.';

drop trigger if exists trg_document_accesses_immutable on docs.document_accesses;
create trigger trg_document_accesses_immutable before update or delete on docs.document_accesses
  for each row execute function app.forbid_mutation();

create table if not exists docs.export_requests (
  id                uuid        primary key default gen_random_uuid(),
  company_id        uuid        not null references core.companies(id) on delete restrict,
  export_kind       varchar(40) not null,
  scope             jsonb       not null default '{}'::jsonb,
  format            varchar(20) not null check (format in ('CSV','XLSX','PDF','JSON','OCF')),
  justification     text        not null,
  requested_by      uuid        not null references authz.user_accounts(id),
  requested_at      timestamptz not null default now(),
  approved_by       uuid        references authz.user_accounts(id),
  approved_at       timestamptz,
  rejected_reason   text,
  status            varchar(20) not null default 'requested'
                    check (status in ('requested','approved','rejected','generating','delivered','expired')),
  document_id       uuid        references docs.documents(id),
  watermark         varchar(64),
  row_count         integer,
  delivered_at      timestamptz,
  url_expires_at    timestamptz,
  constraint export_requests_maker_checker check (approved_by is null or approved_by <> requested_by)
);
comment on table  docs.export_requests is
  'Exports de masse : risque numero un d exfiltration d un registre. Demande motivee, validation par un second profil habilite, execution asynchrone, livraison par URL signee courte, marquage individuel.';

create index if not exists idx_documents_company        on docs.documents (company_id, document_type_code);
create index if not exists idx_documents_party          on docs.documents (party_id);
create index if not exists idx_documents_subject        on docs.documents (subject_type, subject_id);
create index if not exists idx_documents_supersedes     on docs.documents (supersedes_id);
create index if not exists idx_documents_sha256         on docs.documents (sha256);
create index if not exists idx_documents_quarantine     on docs.documents (company_id) where scan_status <> 'clean';
create index if not exists idx_document_accesses_doc    on docs.document_accesses (document_id, occurred_at desc);
create index if not exists idx_document_accesses_user   on docs.document_accesses (user_id, occurred_at desc);
create index if not exists idx_document_accesses_party  on docs.document_accesses (party_id);
create index if not exists idx_export_requests_company  on docs.export_requests (company_id, status);
create index if not exists idx_export_requests_user     on docs.export_requests (requested_by);
create index if not exists idx_export_requests_approver on docs.export_requests (approved_by);
create index if not exists idx_export_requests_document on docs.export_requests (document_id);

drop trigger if exists trg_documents_touch on docs.documents;
create trigger trg_documents_touch before update on docs.documents
  for each row execute function app.touch_updated_at();

-- Rattachement des references documentaires posees plus haut.
do $fk$
begin
  if not exists (select 1 from pg_constraint where conname = 'movements_document_id_fkey') then
    alter table registry.movements add constraint movements_document_id_fkey
      foreign key (document_id) references docs.documents(id) on delete restrict;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'identity_documents_scan_fkey') then
    alter table core.identity_documents add constraint identity_documents_scan_fkey
      foreign key (scan_document_id) references docs.documents(id) on delete restrict;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'proxies_document_id_fkey') then
    alter table assembly.proxies add constraint proxies_document_id_fkey
      foreign key (document_id) references docs.documents(id) on delete restrict;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'minutes_document_id_fkey') then
    alter table assembly.minutes add constraint minutes_document_id_fkey
      foreign key (document_id) references docs.documents(id) on delete restrict;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'payment_slips_document_id_fkey') then
    alter table dividend.payment_slips add constraint payment_slips_document_id_fkey
      foreign key (document_id) references docs.documents(id) on delete restrict;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'accounting_exports_document_id_fkey') then
    alter table dividend.accounting_exports add constraint accounting_exports_document_id_fkey
      foreign key (document_id) references docs.documents(id) on delete restrict;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'delegations_document_id_fkey') then
    alter table authz.delegations add constraint delegations_document_id_fkey
      foreign key (document_id) references docs.documents(id) on delete restrict;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'convocations_proof_document_fkey') then
    alter table assembly.convocations add constraint convocations_proof_document_fkey
      foreign key (proof_document_id) references docs.documents(id) on delete restrict;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'dismemberments_deed_document_fkey') then
    alter table registry.dismemberments add constraint dismemberments_deed_document_fkey
      foreign key (deed_document_id) references docs.documents(id) on delete restrict;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'legal_representatives_document_fkey') then
    alter table core.legal_representatives add constraint legal_representatives_document_fkey
      foreign key (document_id) references docs.documents(id) on delete restrict;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'related_parties_proof_document_fkey') then
    alter table core.related_parties add constraint related_parties_proof_document_fkey
      foreign key (proof_document_id) references docs.documents(id) on delete restrict;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'capital_operations_auditor_report_fkey') then
    alter table core.capital_operations add constraint capital_operations_auditor_report_fkey
      foreign key (auditor_report_id) references docs.documents(id) on delete restrict;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'contact_points_consent_document_fkey') then
    alter table core.contact_points add constraint contact_points_consent_document_fkey
      foreign key (econvocation_consent_document_id) references docs.documents(id) on delete restrict;
  end if;
end
$fk$;

-- =====================================================================================
-- 13. SCHEMA notify : NOTIFICATIONS E-MAIL ET SMS
-- =====================================================================================

create table if not exists notify.templates (
  code          varchar(60)  not null,
  channel       varchar(10)  not null check (channel in ('EMAIL','SMS','PUSH','INAPP')),
  locale        char(2)      not null default 'fr',
  version       smallint     not null default 1,
  subject       varchar(240),
  body          text         not null,
  variables     jsonb        not null default '[]'::jsonb,
  is_active     boolean      not null default true,
  created_at    timestamptz  not null default now(),
  created_by    uuid,
  primary key (code, channel, locale, version)
);
comment on table  notify.templates is
  'Gabarits versionnes. Un envoi conserve la version utilisee : le contenu envoye doit rester reconstituable pour un contentieux de convocation.';

create table if not exists notify.preferences (
  id            uuid        primary key default gen_random_uuid(),
  party_id      uuid        not null references core.parties(id) on delete restrict,
  event_type    varchar(60) not null,
  channel       varchar(10) not null check (channel in ('EMAIL','SMS','PUSH','INAPP')),
  opted_in      boolean     not null default true,
  consent_at    timestamptz,
  revoked_at    timestamptz,
  updated_at    timestamptz not null default now(),
  constraint notify_preferences_unique unique (party_id, event_type, channel)
);
comment on table  notify.preferences is
  'Preferences de notification. Ne dispensent JAMAIS de l accord ecrit specifique exige par l art. 518 pour une convocation electronique, qui vit dans core.contact_points.';

create table if not exists notify.messages (
  id                uuid        primary key default gen_random_uuid(),
  company_id        uuid        not null references core.companies(id) on delete restrict,
  event_type        varchar(60) not null,
  template_code     varchar(60),
  template_version  smallint,
  channel           varchar(10) not null check (channel in ('EMAIL','SMS','PUSH','INAPP')),
  recipient_party_id uuid       references core.parties(id) on delete restrict,
  recipient_user_id uuid        references authz.user_accounts(id) on delete restrict,
  recipient_address varchar(190) not null,
  recipient_address_hmac bytea,
  subject           varchar(240),
  body_sha256       bytea       not null,
  related_type      varchar(50),
  related_id        uuid,
  status            varchar(20) not null default 'queued'
                    check (status in ('queued','sent','delivered','read','failed','bounced','suppressed')),
  provider          varchar(40),
  provider_message_id varchar(160),
  sent_at           timestamptz,
  delivered_at      timestamptz,
  failed_reason     varchar(200),
  attempts          smallint    not null default 0,
  created_at        timestamptz not null default now()
);
comment on table  notify.messages is
  'Envois. Le CORPS n est pas stocke en clair : seule son empreinte l est. Le contenu se reconstitue depuis le gabarit versionne et les variables, sans dupliquer de PII.';
comment on column notify.messages.recipient_address_hmac is
  'HMAC du destinataire pour la correlation dans les logs applicatifs, ou le numero en clair ne doit jamais apparaitre.';

create table if not exists notify.delivery_events (
  id          bigint generated always as identity primary key,
  message_id  uuid        not null references notify.messages(id) on delete restrict,
  status      varchar(20) not null,
  occurred_at timestamptz not null default clock_timestamp(),
  payload     jsonb       not null default '{}'::jsonb
);
comment on table notify.delivery_events is 'Callbacks des fournisseurs SMS / e-mail. Append-only : ils constituent la preuve de reception d une convocation (art. 518).';

drop trigger if exists trg_delivery_events_immutable on notify.delivery_events;
create trigger trg_delivery_events_immutable before update or delete on notify.delivery_events
  for each row execute function app.forbid_mutation();

create index if not exists idx_notify_preferences_party  on notify.preferences (party_id);
create index if not exists idx_notify_messages_company   on notify.messages (company_id, created_at desc);
create index if not exists idx_notify_messages_party     on notify.messages (recipient_party_id);
create index if not exists idx_notify_messages_user      on notify.messages (recipient_user_id);
create index if not exists idx_notify_messages_related   on notify.messages (related_type, related_id);
create index if not exists idx_notify_messages_pending   on notify.messages (status) where status in ('queued','failed');
create index if not exists idx_delivery_events_message   on notify.delivery_events (message_id, occurred_at desc);

-- =====================================================================================
-- 14. SCHEMA audit : JOURNAUX APPEND-ONLY CHAINES
-- =====================================================================================

create table if not exists audit.events (
  seq             bigint generated always as identity primary key,
  id              uuid        not null default gen_random_uuid(),
  occurred_at     timestamptz not null default clock_timestamp(),
  txid            xid8        not null default pg_current_xact_id(),
  company_id      uuid,
  actor_user_id   uuid,
  actor_party_id  uuid,
  actor_role      varchar(40),
  actor_ip        inet,
  user_agent      text,
  session_id      uuid,
  aal             varchar(10),
  source          varchar(20) not null default 'api'
                  check (source in ('web','api','batch','admin','db','system')),
  action          varchar(80) not null,
  module          varchar(40) not null,
  object_type     varchar(60),
  object_id       varchar(64),
  outcome         varchar(20) not null default 'success'
                  check (outcome in ('success','failure','denied')),
  severity        varchar(20) not null default 'info'
                  check (severity in ('info','notice','warning','critical')),
  amount_xof      bigint,
  reason          text,
  before_state    jsonb,
  after_state     jsonb,
  metadata        jsonb       not null default '{}'::jsonb,
  correlation_id  uuid,
  canonical_payload text      not null,
  previous_hash   bytea       not null,
  hash            bytea       not null,
  constraint events_id_unique unique (id)
);
comment on table  audit.events is
  'Journal metier UNIQUE (lectures sensibles incluses), append-only et chaine. Volontairement fusionne avec le journal financier : deux journaux a reconcilier en memoire est une dette connue du corpus de reference.';
comment on column audit.events.action is 'Verbe canonique domaine.ressource.verbe, ex. registry.movement.posted, dividend.distribution.validated.';
comment on column audit.events.canonical_payload is 'JSON canonique RFC 8785 de l evenement. C est lui, et non les colonnes, qui entre dans le hachage.';
comment on column audit.events.hash is 'sha256(previous_hash || canonical_payload). Chaine globale, serialisee par verrou consultatif transactionnel.';

create table if not exists audit.login_events (
  seq             bigint generated always as identity primary key,
  occurred_at     timestamptz not null default clock_timestamp(),
  user_id         uuid,
  identifier_hmac bytea,
  portal          varchar(30),
  event_kind      varchar(40) not null
                  check (event_kind in ('LOGIN_SUCCESS','LOGIN_FAILURE','LOGIN_BLOCKED','OTP_SENT','OTP_VERIFIED',
                                        'MFA_ENROLLED','MFA_VERIFIED','MFA_REMOVED','PASSWORD_CHANGED',
                                        'PASSWORD_RESET','PHONE_CHANGED','LOGOUT','SESSION_REVOKED','STEP_UP')),
  failure_reason  varchar(80),
  aal             varchar(10),
  ip              inet,
  ip_truncated    inet,
  user_agent      text,
  device_id       varchar(64),
  session_id      uuid,
  metadata        jsonb       not null default '{}'::jsonb
);
comment on table  audit.login_events is
  'Journal des connexions, alimente par les Auth Hooks Supabase et par la replication de auth.audit_log_entries (retention Supabase courte : 1 j en Free, 7 j en Pro).';
comment on column audit.login_events.identifier_hmac is
  'HMAC du telephone ou de l e-mail saisi. Le numero en clair ne doit jamais entrer dans un journal technique.';
comment on column audit.login_events.ip_truncated is 'IP pseudonymisee (/24) prenant le relais apres 12 mois, par minimisation.';

create table if not exists audit.chain_anchors (
  id             uuid        primary key default gen_random_uuid(),
  chain_name     varchar(40) not null check (chain_name in ('audit_events','registry_movements','ballots')),
  company_id     uuid,
  period_start   timestamptz not null,
  period_end     timestamptz not null,
  last_seq       bigint,
  last_hash      bytea       not null,
  merkle_root    bytea       not null,
  record_count   bigint      not null,
  signature      bytea       not null,
  signature_algorithm varchar(30) not null default 'Ed25519',
  key_id         varchar(80) not null,
  timestamp_token bytea,
  external_uri   text,
  created_at     timestamptz not null default clock_timestamp()
);
comment on table  audit.chain_anchors is
  'Ancrage EXTERNE des chaines de hachage : racine de Merkle signee Ed25519 avec une cle detenue dans un KMS externe, deposee en stockage WORM (S3 Object Lock Compliance) et transmise au commissaire aux comptes. Sans ancrage externe, un superutilisateur peut recalculer toute la chaine : le chainage seul ne prouve rien contre lui.';

drop trigger if exists trg_audit_events_immutable on audit.events;
create trigger trg_audit_events_immutable before update or delete on audit.events
  for each row execute function app.forbid_mutation();
drop trigger if exists trg_audit_login_events_immutable on audit.login_events;
create trigger trg_audit_login_events_immutable before update or delete on audit.login_events
  for each row execute function app.forbid_mutation();
drop trigger if exists trg_chain_anchors_immutable on audit.chain_anchors;
create trigger trg_chain_anchors_immutable before update or delete on audit.chain_anchors
  for each row execute function app.forbid_mutation();

create or replace function audit.seal_event()
returns trigger language plpgsql as
$$
declare v_prev bytea;
begin
  -- Serialise la chaine : deux INSERT concurrents lisant le meme prev_hash
  -- produiraient une fourche silencieuse, indetectable jusqu au jour du controle.
  perform pg_advisory_xact_lock(hashtext('ekanbonou.audit_chain'));

  select e.hash into v_prev from audit.events e order by e.seq desc limit 1;
  v_prev := coalesce(v_prev, app.sha256('EKANBONOU-AUDIT-GENESIS'));

  if new.canonical_payload is null or new.canonical_payload = '' then
    new.canonical_payload := concat_ws('|',
      to_char(new.occurred_at, 'YYYY-MM-DD"T"HH24:MI:SS.USOF'),
      coalesce(new.company_id::text, ''), coalesce(new.actor_user_id::text, ''),
      coalesce(new.actor_role, ''), new.action, new.module,
      coalesce(new.object_type, ''), coalesce(new.object_id, ''),
      new.outcome, coalesce(new.amount_xof::text, ''),
      coalesce(new.before_state::text, ''), coalesce(new.after_state::text, ''),
      new.metadata::text);
  end if;

  new.previous_hash := v_prev;
  new.hash := extensions.digest(v_prev || convert_to(new.canonical_payload, 'UTF8'), 'sha256');
  return new;
end
$$;

drop trigger if exists trg_audit_events_seal on audit.events;
create trigger trg_audit_events_seal before insert on audit.events
  for each row execute function audit.seal_event();

create or replace function audit.verify_chain(p_from bigint default 1, p_to bigint default null)
returns table (seq bigint, valid boolean)
language sql stable as
$$
  select e.seq,
         e.previous_hash = coalesce(lag(e.hash) over (order by e.seq),
                                    app.sha256('EKANBONOU-AUDIT-GENESIS'))
     and e.hash = extensions.digest(e.previous_hash || convert_to(e.canonical_payload, 'UTF8'), 'sha256')
    from audit.events e
   where e.seq >= p_from and (p_to is null or e.seq <= p_to)
   order by e.seq
$$;

comment on function audit.verify_chain(bigint, bigint) is
  'Verification rejouable par le commissaire aux comptes : continuite du chainage ET recalcul du hash de chaque maillon depuis sa charge utile canonique.';

create index if not exists idx_audit_events_occurred   on audit.events (occurred_at desc);
create index if not exists idx_audit_events_actor      on audit.events (actor_user_id, occurred_at desc);
create index if not exists idx_audit_events_object     on audit.events (object_type, object_id);
create index if not exists idx_audit_events_action     on audit.events (action, occurred_at desc);
create index if not exists idx_audit_events_module     on audit.events (module, occurred_at desc);
create index if not exists idx_audit_events_company    on audit.events (company_id, occurred_at desc);
create index if not exists idx_audit_events_critical   on audit.events (occurred_at desc) where severity = 'critical';
create index if not exists idx_audit_login_user        on audit.login_events (user_id, occurred_at desc);
create index if not exists idx_audit_login_kind        on audit.login_events (event_kind, occurred_at desc);
create index if not exists idx_audit_login_failures    on audit.login_events (occurred_at desc)
  where event_kind in ('LOGIN_FAILURE','LOGIN_BLOCKED');
create index if not exists idx_chain_anchors_chain     on audit.chain_anchors (chain_name, period_end desc);

-- =====================================================================================
-- 15. HELPERS RLS (dependants de authz et core)
-- =====================================================================================

create or replace function app.current_account_id()
returns uuid language sql stable security definer set search_path = '' as
$$ select ua.id from authz.user_accounts ua
    where ua.auth_user_id = app.current_user_id()
      and ua.status in ('active','phone_stale') $$;

comment on function app.current_account_id() is 'Compte applicatif de l appelant (authz.user_accounts.id).';

create or replace function app.current_shareholder_id()
returns uuid language sql stable security definer set search_path = '' as
$$ select ua.party_id from authz.user_accounts ua
    where ua.auth_user_id = app.current_user_id()
      and ua.status in ('active','phone_stale') $$;

comment on function app.current_shareholder_id() is
  'core.parties.id de l actionnaire connecte. Base de la policy self-service : USING (party_id = app.current_shareholder_id()).';

create or replace function app.current_user_roles()
returns text[] language sql stable security definer set search_path = '' as
$$
  select coalesce(array_agg(ur.role_code), '{}'::text[])
    from authz.user_roles ur
    join authz.user_accounts ua on ua.id = ur.user_id
   where ua.auth_user_id = app.current_user_id()
     and ur.revoked_at is null
     and ur.valid_from <= now()
     and (ur.valid_until is null or ur.valid_until > now())
$$;

create or replace function app.current_user_role()
returns text language sql stable as
$$ select (app.current_user_roles())[1] $$;

comment on function app.current_user_role() is
  'Premier role actif de l appelant. Conserve pour lisibilite ; preferer app.has_role() ou app.has_permission(), un utilisateur pouvant cumuler des roles.';

create or replace function app.has_role(p_role text)
returns boolean language sql stable as
$$ select p_role = any (app.current_user_roles()) $$;

create or replace function app.has_permission(p_permission text)
returns boolean language sql stable security definer set search_path = '' as
$$
  select exists (
    select 1
      from authz.user_roles ur
      join authz.user_accounts ua on ua.id = ur.user_id
      join authz.role_permissions rp on rp.role_code = ur.role_code
     where ua.auth_user_id = app.current_user_id()
       and rp.permission_code = p_permission
       and ur.revoked_at is null
       and ur.valid_from <= now()
       and (ur.valid_until is null or ur.valid_until > now()))
$$;

comment on function app.has_permission(text) is
  'Unique point d evaluation des permissions en SQL. Les policies RLS n expriment que la PORTEE des lignes ; la logique metier n est jamais dupliquee entre SQL et NestJS.';

create or replace function app.is_maintenance_mode()
returns boolean language sql stable as
$$ select coalesce(nullif(current_setting('app.maintenance_mode', true), '')::boolean, false) $$;

comment on function app.is_maintenance_mode() is
  'Drapeau de crise verifie par toutes les fonctions SECURITY DEFINER d ecriture : bloque les ecritures pendant une restauration.';

-- =====================================================================================
-- 16. VUES DU TABLEAU DE BORD
-- =====================================================================================

create or replace view core.v_dashboard_capital as
  select c.id                                                   as company_id,
         c.legal_name,
         (select count(distinct p.holder_party_id)
            from registry.mv_current_positions p
           where p.company_id = c.id and p.account_type = 'HOLDING')      as shareholders_count,
         (select coalesce(sum(p.quantity), 0)
            from registry.mv_current_positions p
           where p.company_id = c.id and p.account_type in ('HOLDING','TREASURY','ESCROW','TRANSIT')) as shares_outstanding,
         (select coalesce(sum(p.quantity * cv.nominal_value_xof), 0)::bigint
            from registry.mv_current_positions p
            join core.share_class_versions cv
              on cv.share_class_id = p.share_class_id and cv.validity @> current_date
           where p.company_id = c.id and p.account_type in ('HOLDING','TREASURY','ESCROW','TRANSIT')) as share_capital_xof,
         (select coalesce(sum(p.quantity), 0)
            from registry.mv_current_positions p
           where p.company_id = c.id and p.account_type = 'TREASURY')     as treasury_shares,
         (select coalesce(sum(d.total_gross_xof), 0)::bigint
            from dividend.distributions d
           where d.company_id = c.id and d.status in ('validated','paying','closed')) as dividends_declared_xof,
         (select coalesce(sum(pm.amount_xof), 0)::bigint
            from dividend.payments pm
            join dividend.distributions d on d.id = pm.distribution_id
           where d.company_id = c.id and pm.status = 'settled')           as dividends_paid_xof
    from core.companies c;

comment on view core.v_dashboard_capital is
  'Agregats du tableau de bord v1 : nombre d actionnaires, capital social, actions en circulation, auto-detention, dividendes declares et regles.';

create or replace view core.v_capital_evolution as
  select ch.company_id, ch.effective_date, ch.shares_outstanding,
         ch.subscribed_capital_xof, ch.paid_up_capital_xof,
         ch.subscribed_capital_xof - lag(ch.subscribed_capital_xof)
           over (partition by ch.company_id order by ch.effective_date) as delta_xof,
         co.operation_type
    from core.capital_history ch
    left join core.capital_operations co on co.id = ch.capital_operation_id
   order by ch.company_id, ch.effective_date;

comment on view core.v_capital_evolution is 'Evolution du capital : serie destinee au graphique du tableau de bord.';

create or replace view core.v_legal_alerts as
  select fy.company_id,
         'AGO_DEADLINE'::text                                          as alert_code,
         'AGO a tenir avant le ' || fy.ago_statutory_deadline::text     as message,
         fy.ago_statutory_deadline                                      as due_on,
         (fy.ago_held_on is null and fy.ago_statutory_deadline < current_date) as breached
    from core.fiscal_years fy
   where fy.status <> 'filed'
  union all
  select fy.company_id, 'DIVIDEND_DEADLINE',
         'Mise en paiement du dividende avant le ' || fy.dividend_payment_deadline::text,
         fy.dividend_payment_deadline,
         (fy.dividend_payment_deadline < current_date)
    from core.fiscal_years fy
   where fy.status in ('closed','approved')
  union all
  select fy.company_id, 'EQUITY_BELOW_HALF_CAPITAL',
         'Capitaux propres inferieurs a la moitie du capital : AGE a convoquer dans les 4 mois (art. 664)',
         (fy.accounts_approved_on + interval '4 months')::date,
         true
    from core.fiscal_years fy
   where fy.equity_xof is not null
     and fy.accounts_approved_on is not null
     and fy.equity_xof * 2 < (select coalesce(max(ch.subscribed_capital_xof), 0)
                                from core.capital_history ch where ch.company_id = fy.company_id);

comment on view core.v_legal_alerts is
  'Alertes d echeance legale : AGO a 6 mois (art. 548), dividende a 9 mois (art. 146), capitaux propres inferieurs a la moitie du capital (art. 664).';

-- =====================================================================================
-- 16 bis. COUVERTURE INDEX DES CLES ETRANGERES RESIDUELLES
--   Postgres n indexe PAS automatiquement le cote referencant d une cle etrangere.
--   Avec ON DELETE RESTRICT partout, une FK non indexee impose un seq scan a chaque
--   suppression du parent et prend un verrou plus large. Ce bloc ferme la couverture.
-- =====================================================================================
create index if not exists idx_convocations_proof_doc        on assembly.convocations (proof_document_id);
create index if not exists idx_meetings_chair                on assembly.meetings (chair_party_id);
create index if not exists idx_meetings_secretary            on assembly.meetings (secretary_party_id);
create index if not exists idx_meetings_scrutineer1          on assembly.meetings (scrutineer1_party_id);
create index if not exists idx_meetings_scrutineer2          on assembly.meetings (scrutineer2_party_id);
create index if not exists idx_minutes_document              on assembly.minutes (document_id);
create index if not exists idx_proxies_document              on assembly.proxies (document_id);
create index if not exists idx_proxies_validator             on assembly.proxies (validated_by);
create index if not exists idx_delegations_document          on authz.delegations (document_id);
create index if not exists idx_role_permissions_permission   on authz.role_permissions (permission_code);
create index if not exists idx_user_roles_approver           on authz.user_roles (approved_by);
create index if not exists idx_user_roles_granter            on authz.user_roles (granted_by);
create index if not exists idx_user_roles_revoker            on authz.user_roles (revoked_by);
create index if not exists idx_addresses_country             on core.addresses (country_code);
create index if not exists idx_bank_accounts_currency        on core.bank_accounts (currency_code);
create index if not exists idx_capital_history_operation     on core.capital_history (capital_operation_id);
create index if not exists idx_capital_operations_report     on core.capital_operations (auditor_report_id);
create index if not exists idx_companies_currency            on core.companies (currency_code);
create index if not exists idx_companies_country             on core.companies (head_office_country);
create index if not exists idx_contact_points_consent_doc    on core.contact_points (econvocation_consent_document_id);
create index if not exists idx_identity_documents_country    on core.identity_documents (issuing_country);
create index if not exists idx_identity_documents_scan       on core.identity_documents (scan_document_id);
create index if not exists idx_legal_entities_country        on core.legal_entities (incorporation_country);
create index if not exists idx_legal_representatives_doc     on core.legal_representatives (document_id);
create index if not exists idx_natural_persons_nationality   on core.natural_persons (nationality);
create index if not exists idx_related_parties_proof_doc     on core.related_parties (proof_document_id);
create index if not exists idx_tax_profiles_country          on core.tax_profiles (residence_country);
create index if not exists idx_accounting_exports_approver   on dividend.accounting_exports (approved_by);
create index if not exists idx_accounting_exports_doc        on dividend.accounting_exports (document_id);
create index if not exists idx_distributions_currency        on dividend.distributions (currency_code);
create index if not exists idx_distributions_resolution      on dividend.distributions (resolution_id);
create index if not exists idx_distributions_submitter       on dividend.distributions (submitted_by);
create index if not exists idx_distributions_validator       on dividend.distributions (validated_by);
create index if not exists idx_dividend_lines_country        on dividend.dividend_lines (residence_country);
create index if not exists idx_payment_slips_document        on dividend.payment_slips (document_id);
create index if not exists idx_profit_allocations_resolution on dividend.profit_allocations (resolution_id);
create index if not exists idx_profit_allocations_submitter  on dividend.profit_allocations (submitted_by);
create index if not exists idx_profit_allocations_validator  on dividend.profit_allocations (validated_by);
create index if not exists idx_documents_type                on docs.documents (document_type_code);
create index if not exists idx_dismemberments_deed_doc       on registry.dismemberments (deed_document_id);
create index if not exists idx_encumbrances_registration     on registry.encumbrances (registration_movement_id);
create index if not exists idx_encumbrances_release          on registry.encumbrances (release_movement_id);
create index if not exists idx_movement_signatures_party     on registry.movement_signatures (signer_party_id);
create index if not exists idx_movements_document            on registry.movements (document_id);
create index if not exists idx_numbered_holdings_class       on registry.numbered_holdings (share_class_id);
create index if not exists idx_operations_creator            on registry.operations (created_by);
create index if not exists idx_operations_submitter          on registry.operations (submitted_by);
create index if not exists idx_operations_validator          on registry.operations (validated_by);
create index if not exists idx_payment_defaults_lot          on registry.payment_defaults (lot_id);
create index if not exists idx_position_snapshots_account    on registry.position_snapshots (account_id);
create index if not exists idx_securities_accounts_dismemb   on registry.securities_accounts (dismemberment_id);
create index if not exists idx_securities_accounts_undivided on registry.securities_accounts (undivided_id);

-- =====================================================================================
-- 17. AMORCAGE DES REFERENTIELS
--     Execute AVANT l activation de FORCE ROW LEVEL SECURITY : sous FORCE RLS, le
--     proprietaire lui-meme est soumis aux policies, et aucune policy n existe encore.
-- =====================================================================================
insert into ref.currencies (code, label_fr, exponent) values
  ('XOF', 'Franc CFA BCEAO', 0)
on conflict (code) do nothing;

insert into ref.countries (code, code_iso3, label_fr, phone_prefix) values
  ('BJ','BEN','Benin','229'),
  ('CI','CIV','Cote d Ivoire','225'),
  ('TG','TGO','Togo','228'),
  ('NE','NER','Niger','227'),
  ('BF','BFA','Burkina Faso','226'),
  ('SN','SEN','Senegal','221'),
  ('ML','MLI','Mali','223'),
  ('GW','GNB','Guinee-Bissau','245'),
  ('FR','FRA','France','33')
on conflict (code) do nothing;

insert into ref.identity_document_types (code, label_fr, applies_to, requires_expiry) values
  ('CNI','Carte nationale d identite','PP',true),
  ('PASSPORT','Passeport','PP',true),
  ('RESIDENCE_PERMIT','Carte de sejour','PP',true),
  ('DRIVING_LICENCE','Permis de conduire','PP',true),
  ('RCCM','Extrait RCCM','PM',false),
  ('IFU','Identifiant fiscal unique','PM',false)
on conflict (code) do nothing;

insert into ref.document_types (code, label_fr, legal_basis, is_generated, retention_years) values
  ('SHAREHOLDER_CERTIFICATE','Attestation d actionnaire','art. 746-1 AUSCGIE',true,null),
  ('HOLDING_CERTIFICATE','Certificat de detention d actions','art. 744-1 AUSCGIE',true,null),
  ('SHAREHOLDER_REGISTER','Registre des actionnaires','art. 746-1 AUSCGIE',true,null),
  ('SHAREHOLDER_LIST','Liste des actionnaires','art. 525 4° AUSCGIE',true,null),
  ('DIRECTORS_DECLARATION','Declaration des dirigeants sur la tenue du registre','art. 746-2 AUSCGIE',true,null),
  ('ANNUAL_REPORT','Rapport annuel de gestion','art. 138 AUSCGIE',true,null),
  ('MEETING_NOTICE','Avis de convocation','art. 518-519 AUSCGIE',true,null),
  ('ATTENDANCE_SHEET','Feuille de presence','art. 532-534 AUSCGIE',true,null),
  ('MINUTES','Proces-verbal d assemblee','art. 135 et 535 AUSCGIE',true,null),
  ('PROXY_FORM','Formulaire de procuration','art. 538 AUSCGIE',true,null),
  ('DIVIDEND_SLIP','Bordereau de dividende','art. 146 AUSCGIE',true,10),
  ('ACCOUNTING_EXPORT','Export comptable','SYSCOHADA',true,10),
  ('STATISTICS_REPORT','Etat statistique',null,true,10),
  ('TRANSFER_DEED','Acte de cession','art. 763-1 AUSCGIE',false,null),
  ('IDENTITY_SCAN','Scan de piece d identite','LBC/FT',false,5),
  ('NOTARIAL_DEED','Acte notarie','art. 10 AUSCGIE',false,null),
  ('AUDITOR_REPORT','Rapport du commissaire aux comptes','art. 710-716 AUSCGIE',false,null)
on conflict (code) do nothing;

insert into ref.withholding_rates (code, label_fr, rate, validity, legal_basis) values
  ('IRCM_LISTED','IRCM - societes cotees sur une bourse agreee UEMOA',0.0700,'[2020-01-01,)','CGI Benin art. 82 et s.'),
  ('IRCM_JV','IRCM - joint-venture',0.1000,'[2020-01-01,)','CGI Benin art. 82 et s.'),
  ('IRCM_STANDARD','IRCM - droit commun',0.1500,'[2020-01-01,)','CGI Benin art. 82 et s.')
on conflict do nothing;

insert into authz.roles (code, label_fr, description, is_privileged, requires_aal2) values
  ('SYSTEM_ADMIN','Administrateur systeme','Comptes, parametrage, exploitation. AUCUN acces aux donnees metier nominatives, AUCUN droit sur audit.*.',true,true),
  ('CEO','President-Directeur General','Direction, arbitrage, signature des inscriptions au registre (art. 746-1).',true,true),
  ('FINANCE','Direction financiere','Dividendes, exports comptables, etats financiers.',true,true),
  ('SECRETARY','Secretariat general','Actionnaires, mouvements, assemblees, documents. Profil MAKER.',true,true),
  ('REGISTRY_MANAGER','Responsable du registre','Validation des operations soumises. Profil CHECKER : ne saisit pas.',true,true),
  ('AUDITOR','Commissaire aux comptes','Consultation seule etendue, registres et journaux (art. 718, 746-2). Aucun droit d ecriture.',true,true),
  ('COMPLIANCE','Responsable conformite','Lecture des journaux d audit, gestion des demandes APDP.',true,true),
  ('SHAREHOLDER','Actionnaire','Espace personnel securise : sa seule position, ses documents, son vote.',false,false)
on conflict (code) do nothing;

insert into authz.permissions (code, domain, label_fr, is_sensitive) values
  ('shareholder.record.read','shareholder','Consulter une fiche actionnaire',true),
  ('shareholder.record.write','shareholder','Creer ou modifier une fiche actionnaire',true),
  ('shareholder.import','shareholder','Importer des actionnaires en masse',true),
  ('registry.movement.submit','registry','Soumettre un mouvement de titres',true),
  ('registry.movement.validate','registry','Valider un mouvement de titres',true),
  ('registry.movement.sign','registry','Signer une ecriture du registre (art. 746-1)',true),
  ('registry.register.read','registry','Consulter le registre',false),
  ('registry.register.export','registry','Exporter le registre',true),
  ('dividend.distribution.submit','dividend','Preparer une distribution',true),
  ('dividend.distribution.validate','dividend','Valider une distribution',true),
  ('dividend.payment.execute','dividend','Executer les paiements',true),
  ('dividend.export.accounting','dividend','Produire l export comptable',true),
  ('meeting.manage','meeting','Organiser une assemblee generale',true),
  ('meeting.minutes.sign','meeting','Signer un proces-verbal',true),
  ('meeting.vote.cast','meeting','Voter en assemblee',true),
  ('document.read','document','Consulter un document',false),
  ('document.generate','document','Generer un document legal',false),
  ('audit.log.read','audit','Lire le journal d audit',true),
  ('pii.read','pii','Lire les donnees personnelles sensibles en clair',true),
  ('authz.role.grant','authz','Attribuer un role',true),
  ('authz.role.approve','authz','Valider une attribution de role',true),
  ('export.mass.request','export','Demander un export de masse',true),
  ('export.mass.approve','export','Valider un export de masse',true)
on conflict (code) do nothing;

insert into authz.role_permissions (role_code, permission_code) values
  ('SECRETARY','shareholder.record.read'), ('SECRETARY','shareholder.record.write'),
  ('SECRETARY','shareholder.import'),      ('SECRETARY','registry.movement.submit'),
  ('SECRETARY','registry.register.read'),  ('SECRETARY','meeting.manage'),
  ('SECRETARY','document.read'),           ('SECRETARY','document.generate'),
  ('REGISTRY_MANAGER','registry.movement.validate'), ('REGISTRY_MANAGER','registry.register.read'),
  ('REGISTRY_MANAGER','registry.register.export'),   ('REGISTRY_MANAGER','shareholder.record.read'),
  ('REGISTRY_MANAGER','export.mass.approve'),        ('REGISTRY_MANAGER','document.read'),
  ('CEO','registry.movement.sign'),        ('CEO','registry.register.read'),
  ('CEO','meeting.minutes.sign'),          ('CEO','document.read'),
  ('CEO','shareholder.record.read'),       ('CEO','authz.role.approve'),
  ('FINANCE','dividend.distribution.submit'), ('FINANCE','dividend.payment.execute'),
  ('FINANCE','dividend.export.accounting'),   ('FINANCE','registry.register.read'),
  ('FINANCE','document.read'),                ('FINANCE','export.mass.request'),
  ('AUDITOR','registry.register.read'),    ('AUDITOR','registry.register.export'),
  ('AUDITOR','audit.log.read'),            ('AUDITOR','document.read'),
  ('AUDITOR','shareholder.record.read'),
  ('COMPLIANCE','audit.log.read'),         ('COMPLIANCE','document.read'),
  ('SYSTEM_ADMIN','authz.role.grant'),
  ('SHAREHOLDER','document.read'),         ('SHAREHOLDER','meeting.vote.cast')
on conflict do nothing;

-- =====================================================================================
-- 18. RLS : ACTIVATION ET FORCAGE SUR TOUTES LES TABLES METIER
--     AUCUNE POLICY ICI : le comportement resultant est DENY par defaut, y compris
--     pour le proprietaire. Les policies sont posees par la migration RLS dediee,
--     generee depuis la matrice authz.role_permissions et couverte par pgTAP.
-- =====================================================================================
do $rls$
declare r record;
begin
  for r in
    select n.nspname, c.relname
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where c.relkind = 'r'
       and n.nspname in ('ref','authz','core','registry','dividend','assembly','docs','notify','audit')
  loop
    execute format('alter table %I.%I enable row level security', r.nspname, r.relname);
    execute format('alter table %I.%I force row level security',  r.nspname, r.relname);
  end loop;
end
$rls$;

-- Les schemas metier ne sont pas exposes a la Data API Supabase (qui ne sert que
-- `public`) : anon et authenticated n ont aucun droit. Le backend NestJS se connecte
-- avec un role Postgres dedie, NOINHERIT, lui aussi soumis a la RLS.
do $grants$
declare r record;
begin
  for r in select rolname from pg_roles where rolname in ('anon','authenticated','service_role') loop
    execute format('revoke all on schema ref, authz, core, registry, dividend, assembly, docs, notify, audit, app from %I', r.rolname);
    execute format('revoke all on all tables    in schema ref, authz, core, registry, dividend, assembly, docs, notify, audit from %I', r.rolname);
    execute format('revoke all on all functions in schema app from %I', r.rolname);
  end loop;
end
$grants$;

-- Immuabilite au niveau des PRIVILEGES, et pas seulement des triggers.
do $append_only$
declare r record;
begin
  for r in
    select * from (values
      ('registry','movements'), ('registry','movement_lines'), ('registry','movement_seals'),
      ('registry','movement_signatures'), ('dividend','dividend_lines'),
      ('assembly','ballots'), ('audit','events'), ('audit','login_events'),
      ('audit','chain_anchors'), ('docs','document_accesses'), ('notify','delivery_events')
    ) as t(sch, tbl)
  loop
    execute format('revoke update, delete, truncate on %I.%I from public', r.sch, r.tbl);
  end loop;
end
$append_only$;

-- =====================================================================================
-- FIN DE MIGRATION
-- Verifications post-migration (a executer manuellement) :
--   select * from registry.assert_registry_invariant('<company_id>');
--   select * from registry.detect_registry_gaps('<company_id>');
--   select count(*) from audit.verify_chain() where not valid;   -- doit valoir 0
--   select n.nspname, c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace
--    where c.relkind='r' and n.nspname in ('core','registry','dividend','assembly','docs','notify','audit','authz','ref')
--      and not c.relrowsecurity;                                  -- doit etre vide
-- =====================================================================================

