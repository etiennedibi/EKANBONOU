-- =====================================================================================
-- Migration 20260722000002 : securite en base — roles Postgres, complement du
--                            catalogue de permissions, policies RLS par profil,
--                            garde-fous d'immuabilite et controle final fail-closed.
-- -------------------------------------------------------------------------------------
-- PROBLEME
--   20260722000001_schema_initial.sql active ENABLE + FORCE ROW LEVEL SECURITY sur les
--   87 tables des 9 schemas metier SANS poser une seule policy (section 18 de ce
--   fichier). Le comportement resultant est donc DENY TOTAL : ni le back-office ni
--   l'actionnaire ne peuvent lire quoi que ce soit. Le socle est sur, mais inutilisable.
--   Il manque la couche qui exprime la PORTEE des lignes : qui voit quelles lignes.
--
--   Le registre d'Ekanbonou SA cumule trois regimes : donnees a caractere personnel
--   (loi beninoise 2017-20, Livre V, APDP), donnees financieres nominatives, et
--   obligations societaires OHADA (registre des titres nominatifs, art. 746-1 AUSCGIE).
--   Une autorisation vivant uniquement dans NestJS laisserait la base sans defense en
--   profondeur : la fuite d'une seule cle donnerait acces integral au registre.
--
-- SOLUTION
--   1. La verite d'autorisation vit dans Postgres. Ce fichier ne cree AUCUNE primitive
--      d'identite : il reutilise celles de la migration de schema (app.current_user_id,
--      app.current_aal, app.is_aal2, app.current_account_id, app.current_shareholder_id,
--      app.has_permission) et n'ajoute que app.current_party_ids(), necessaire au
--      demembrement, a l'indivision et a la representation des personnes morales.
--   2. `authenticated` n'obtient QUE des droits SELECT filtres par RLS. Aucun
--      INSERT/UPDATE/DELETE. Les ecritures passent par des fonctions SECURITY DEFINER
--      appartenant a `app_writer`. `app_backend` n'est PAS membre de `app_writer` :
--      un SET ROLE depuis la connexion applicative ne donne aucun droit d'ecriture.
--   3. Les tables de la matrice d'habilitations sont lisibles par un role dedie
--      `app_authz_reader`, proprietaire des helpers d'autorisation. La garantie ne
--      repose donc PAS sur le fait que le role de deploiement soit BYPASSRLS.
--   4. Aucune tolerance au nommage : app.secure_table et app.ensure_policy LEVENT une
--      exception si la table n'existe pas. Un nom faux fait echouer la migration.
--   5. Un bloc de controle final verifie, sur la liste canonique des schemas metier
--      declaree une seule fois (app.business_schemas()), que chaque table ET chaque
--      partition porte RLS + FORCE RLS + au moins une policy de lecture.
--
--   Idempotente : rejouable sans erreur (CREATE OR REPLACE, DROP POLICY IF EXISTS,
--   ON CONFLICT DO NOTHING, DO $$ ... $$ gardes).
--
-- REFERENCES : docs/04-securite-habilitations.md (matrice d'habilitations, sections 2,
--   3 et 5). AUSCGIE art. 133-1, 133-2, 135, 143, 146, 244, 518, 520, 521, 525, 526,
--   532, 533, 534, 535, 538, 540, 541, 546, 581-585, 718, 744-1, 746-1, 746-2, 773, 775.
--   Loi beninoise 2017-20 modifiee, Livre V.
-- =====================================================================================

-- Piege n.1 d'indisponibilite : ce fichier prend un ACCESS EXCLUSIVE LOCK par table
-- (ALTER TABLE ... FORCE RLS, GRANT, REVOKE). Sans lock_timeout, il attend derriere une
-- transaction longue et fait s'empiler toutes les requetes suivantes. La migration etant
-- idempotente, un echec de verrou se traite par un simple rejeu.
--
-- EXECUTION EN TRANSACTION UNIQUE — EXIGENCE, PAS PREFERENCE. Le runner d'ADR-010 doit
-- envelopper ce fichier dans un seul BEGIN / COMMIT. Aucune etape ne desactive
-- durablement un controle : la section 5 (seed du catalogue de permissions) leve
-- temporairement FORCE ROW LEVEL SECURITY sur authz.permissions et
-- authz.role_permissions, mais la leve, l'insertion et le retablissement sont enfermes
-- dans UN SEUL bloc DO — donc dans une seule instruction, atomique : un echec quelconque
-- annule aussi la desactivation. La matrice d'habilitations ne peut donc jamais rester
-- sans FORCE RLS, meme si le fichier est interrompu.
set lock_timeout = '3s';
set statement_timeout = '600s';
set client_min_messages = warning;

-- =====================================================================================
-- 0. GARDE-FOU D'ORDONNANCEMENT — la migration de schema doit preceder
--    Sans ce controle, appliquer ce fichier sur une base vide poserait zero policy,
--    n'emettrait aucune erreur, et le bloc de controle final passerait au vert sur un
--    ensemble vide : le pire des faux positifs de securite.
-- =====================================================================================
do $precondition$
declare v_tables integer;
begin
  if to_regclass('authz.user_accounts') is null
     or to_regclass('core.parties')      is null
     or to_regclass('registry.movements') is null
     or to_regclass('assembly.ballots')  is null
     or to_regclass('audit.events')      is null then
    raise exception
      'SCHEMA_NOT_MIGRATED: 20260722000001_schema_initial.sql doit etre applique AVANT les policies.'
      using errcode = 'undefined_table';
  end if;

  select count(*) into v_tables
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where c.relkind in ('r','p')
     and n.nspname in ('ref','authz','core','registry','dividend','assembly','docs','notify','audit');

  -- EGALITE STRICTE, jamais un seuil. Un `< 80` avec un message « 83 attendues » laissait
  -- passer une base amputee de sept tables sans rien dire : c'est exactement le faux
  -- positif que ce garde-fou existe pour empecher. Le compte reel du schema livre est 87
  -- (ref 6, authz 9, core 21, registry 18, dividend 7, assembly 16, docs 3, notify 4,
  -- audit 3). Ce chiffre est verifie par le test pgTAP rls_coverage.sql.
  if v_tables <> 87 then
    raise exception
      'SCHEMA_NOT_MIGRATED: % tables metier trouvees, 87 attendues (ref 6, authz 9, core 21, registry 18, dividend 7, assembly 16, docs 3, notify 4, audit 3). Migration de schema incomplete ou divergente.', v_tables
      using errcode = 'undefined_table';
  end if;
end
$precondition$;

-- =====================================================================================
-- 1. LISTE CANONIQUE DES SCHEMAS METIER — declaree UNE SEULE FOIS
--    Reutilisee par les GRANT USAGE, par ALTER DEFAULT PRIVILEGES et par le bloc de
--    controle final. Une divergence entre ces trois usages est ainsi impossible.
-- =====================================================================================
create or replace function app.business_schemas()
returns text[] language sql immutable parallel safe as
$$ select array['ref','authz','core','registry','dividend','assembly','docs','notify','audit'] $$;

comment on function app.business_schemas() is
  'Liste canonique des schemas porteurs de tables metier. Source unique partagee par les GRANT, les privileges par defaut et le controle final de couverture RLS.';

-- =====================================================================================
-- 2. ROLES POSTGRES
--    app_backend      : identite de connexion de NestJS. NOINHERIT, soumise a la RLS.
--                       Cree SANS LOGIN : le mot de passe est pose hors depot par le
--                       runbook (ALTER ROLE app_backend WITH LOGIN PASSWORD '...').
--    app_writer       : proprietaire des fonctions SECURITY DEFINER d'ecriture metier.
--                       Aucune connexion. Seul role portant des policies d'ecriture.
--    app_authz_reader : proprietaire des helpers d'autorisation. Seul role autorise a
--                       lire authz.* sous FORCE RLS.
--    Aucun de ces roles n'est BYPASSRLS.
--
--    app_backend n'est DELIBEREMENT PAS membre de app_writer : une fonction
--    SECURITY DEFINER appartenant a app_writer s'execute deja avec les droits de
--    app_writer, seul GRANT EXECUTE est necessaire. L'appartenance ouvrirait un
--    `SET ROLE app_writer` a toute injection SQL ou tout process NestJS compromis.
-- =====================================================================================
do $roles$
begin
  if not exists (select 1 from pg_roles where rolname = 'app_backend') then
    create role app_backend nologin noinherit;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'app_writer') then
    create role app_writer nologin noinherit;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'app_authz_reader') then
    create role app_authz_reader nologin noinherit;
  end if;
  -- Roles Supabase absents d'un Postgres nu (CI pgTAP) : crees pour que les GRANT et
  -- les policies `to authenticated` soient posables partout de facon identique.
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin noinherit;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin noinherit;
  end if;
end
$roles$;

comment on role app_backend is
  'Identite de connexion NestJS. Soumise a la RLS. Fait SET LOCAL ROLE authenticated + set_config(''request.jwt.claims'', ...) par requete. N''est PAS membre de app_writer.';
comment on role app_writer is
  'Proprietaire des fonctions SECURITY DEFINER d''ecriture metier. Seul role portant des policies INSERT/UPDATE. Aucun role capable de LOGIN ne doit en etre membre (verifie en section 17).';
comment on role app_authz_reader is
  'Proprietaire des helpers d''autorisation. Seul role dote de SELECT sur authz.roles / permissions / role_permissions / user_roles / user_accounts sous FORCE RLS.';

grant authenticated to app_backend;

-- Le role qui applique la migration doit etre membre de app_authz_reader pour lui
-- transferer la propriete des helpers.
do $member$
begin
  execute format('grant app_authz_reader to %I', current_user);
end
$member$;

-- Usage des schemas. Aucun schema metier n'est expose par PostgREST
-- (Dashboard > API > Exposed schemas = `public` uniquement, qui reste vide).
do $usage$
declare s text;
begin
  foreach s in array app.business_schemas() || array['app'] loop
    execute format('revoke all on schema %I from public, anon', s);
    execute format('grant usage on schema %I to authenticated, app_backend, app_writer, app_authz_reader', s);
  end loop;
end
$usage$;

-- =====================================================================================
-- 3. PRIMITIVES D'IDENTITE
--    AUCUNE fonction d'identite n'est creee ici. Les policies s'appuient exclusivement
--    sur celles de 20260722000001 :
--      app.current_user_id()        auth.users.id, lu depuis le GUC app.user_id (chemin
--                                   NestJS en connexion directe) PUIS depuis
--                                   request.jwt.claims (chemin PostgREST). Les deux
--                                   canaux donnent le meme resultat : c'est la propriete
--                                   que le test pgTAP rls_identity_channels.sql verifie.
--      app.current_aal()            claim aal
--      app.is_aal2()                aal = 'aal2'
--      app.current_account_id()     authz.user_accounts.id
--      app.current_shareholder_id() authz.user_accounts.party_id (deterministe :
--                                   auth_user_id est UNIQUE, aucun `limit 1` arbitraire)
--      app.has_permission(text)     unique point de verite d'autorisation
--
--    Un SEUL ajout : app.current_party_ids(). L'actionnaire n'est pas toujours une seule
--    partie : il peut representer legalement une personne morale actionnaire. Et une
--    meme partie porte plusieurs comptes-titres (pleine propriete, usufruit, nue-
--    propriete, quote-part indivise) : le cloisonnement se fait donc par jointure sur
--    registry.securities_accounts.holder_party_id, jamais par un identifiant unique.
-- =====================================================================================

create or replace function app.current_party_ids()
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(distinct pid), '{}'::uuid[])
    from (
      select ua.party_id as pid
        from authz.user_accounts ua
       where ua.auth_user_id = app.current_user_id()
         and ua.status in ('active','phone_stale')
         and ua.party_id is not null
      union
      select lr.entity_party_id
        from core.legal_representatives lr
        join authz.user_accounts ua on ua.party_id = lr.person_party_id
       where ua.auth_user_id = app.current_user_id()
         and ua.status in ('active','phone_stale')
         and lr.valid_from <= current_date
         and (lr.valid_until is null or lr.valid_until > current_date)
    ) s
$$;

comment on function app.current_party_ids() is
  'Ensemble des core.parties.id que l''appelant peut lire en propre : sa partie, plus les personnes morales dont il est representant legal en cours de validite. Les policies self-service s''ecrivent `party_id in (select unnest(app.current_party_ids()))` — forme sous-requete, evaluee UNE fois en InitPlan et non une fois par ligne. Un porteur de plusieurs comptes-titres (pleine propriete + usufruit + nue-propriete + quote-part indivise) est couvert par jointure sur le compte, jamais par un identifiant unique.';

-- Statut de compte reellement digne du self-service. `phone_stale` est produit par la
-- campagne de reconciliation trimestrielle : le numero est injoignable ou non attribue,
-- c'est-a-dire exactement la population a risque de recyclage (menace T2). Il conserve la
-- lecture de ses donnees courantes, mais il est EXCLU des tables PII les plus sensibles
-- (piece d'identite, RIB, situation fiscale) tant que la re-preuve n'a pas eu lieu : la
-- degradation est portee en base, pas seulement par NestJS.
create or replace function app.is_self_service_trusted()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from authz.user_accounts ua
     where ua.auth_user_id = app.current_user_id()
       and ua.status = 'active')
$$;

comment on function app.is_self_service_trusted() is
  'Vrai si le compte de l''appelant est en statut `active`. Faux pour `phone_stale`, `self_service_frozen`, `suspended`, `pending`, `closed`. Utilise par les policies self-service des tables PII sensibles : la degradation d''un numero injoignable reduit la portee RLS, elle n''est pas qu''applicative.';

-- Indivisions auxquelles l'appelant participe. Ce helper existe pour une raison
-- technique precise : une policy sur registry.undivided_shares qui interrogerait
-- registry.undivided_shares (pour voir les co-indivisaires) declencherait
-- « infinite recursion detected in policy for relation ». Le passage par une fonction
-- SECURITY DEFINER appartenant a app_authz_reader coupe le cycle, puisque la policy
-- appliquee a ce role est inconditionnelle.
-- Declare AVANT app.current_account_scope(), qui l'appelle : le corps d'une fonction SQL
-- est valide a la creation (check_function_bodies), l'ordre n'est donc pas cosmetique.
create or replace function app.current_undivided_ids()
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(distinct us.undivided_id), '{}'::uuid[])
    from registry.undivided_shares us
   where us.party_id = any (app.current_party_ids())
$$;

comment on function app.current_undivided_ids() is
  'Indivisions dont l''appelant est indivisaire. Permet a chaque indivisaire de voir les quotes-parts de SON indivision (elles determinent le partage du dividende et la designation du mandataire unique) sans creer de recursion de policy.';

-- Comptes-titres visibles par l'appelant. Factorise la jointure la plus frequente du
-- fichier et evite de la reecrire dans une douzaine de policies.
--
-- TROIS ROUTES, PAS UNE. Le schema livre ne connait que trois natures de droit :
-- `PP`, `NP`, `IND` (check de registry.securities_accounts.right_nature). Il n'existe
-- AUCUN compte-titres `US` : une quotite demembree porte UN seul compte, ouvert au nom du
-- NU-PROPRIETAIRE, et l'usufruitier est identifie par registry.dismemberments. Filtrer
-- sur le seul holder_party_id rendait donc l'usufruitier aveugle sur la position dont il
-- exerce pourtant le droit de vote en AGO et percoit le dividende : R42 et R48 etaient
-- contredits par le schema. De meme, le titulaire d'un compte indivis est le mandataire
-- du moment : les indivisaires doivent voir le compte de LEUR indivision.
create or replace function app.current_account_scope()
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(distinct aid), '{}'::uuid[])
    from (
      -- 1. comptes dont l'appelant est le titulaire inscrit (PP, NP, et IND pour le
      --    mandataire en fonction).
      select sa.id as aid
        from registry.securities_accounts sa
       where sa.holder_party_id = any (app.current_party_ids())
      union
      -- 2. quotites demembrees dont l'appelant est USUFRUITIER (aucun compte n'est ouvert
      --    a son nom : le routage passe par registry.dismemberments).
      select sa.id
        from registry.securities_accounts sa
        join registry.dismemberments d on d.id = sa.dismemberment_id
       where d.usufructuary_party_id = any (app.current_party_ids())
      union
      -- 3. comptes indivis des indivisions auxquelles l'appelant participe, meme s'il
      --    n'en est pas (ou plus) le mandataire.
      select sa.id
        from registry.securities_accounts sa
       where sa.undivided_id = any (app.current_undivided_ids())
    ) s
$$;

comment on function app.current_account_scope() is
  'Comptes-titres rattaches a l''appelant par les TROIS routes reelles du schema : titulaire inscrit (right_nature PP, NP, IND), usufruitier d''une quotite demembree via registry.dismemberments, et indivisaire via registry.undivided_shares. Il n''existe pas de nature de droit `US` : le demembrement ne dedouble pas la position. Portee des policies sur lots, movement_lines, numbered_holdings, encumbrances et payment_defaults.';

-- La migration de schema a revoque EXECUTE sur TOUTES les fonctions du schema `app`
-- pour anon, authenticated et service_role. Sans le GRANT ci-dessous, aucune policy ne
-- pourrait evaluer son predicat : toutes les lectures echoueraient sur
-- « permission denied for function ». Liste fermee, explicite, revue en ADR.
do $helpergrants$
declare f text;
begin
  foreach f in array array[
    'app.current_user_id()',
    'app.current_aal()',
    'app.is_aal2()',
    'app.current_account_id()',
    'app.current_shareholder_id()',
    'app.current_user_roles()',
    'app.current_user_role()',
    'app.has_role(text)',
    'app.has_permission(text)',
    'app.is_maintenance_mode()',
    'app.current_party_ids()',
    'app.current_account_scope()',
    'app.current_undivided_ids()',
    'app.is_self_service_trusted()'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, app_backend, app_writer, app_authz_reader', f);
  end loop;
end
$helpergrants$;

revoke all on function app.business_schemas() from public, anon;

-- Les helpers d'autorisation lisent authz.* qui est en FORCE ROW LEVEL SECURITY.
-- SECURITY DEFINER ne contourne PAS la RLS : sous FORCE RLS le proprietaire de la table
-- y est lui aussi soumis. La lecture ne fonctionne donc que parce que le proprietaire
-- des helpers est app_authz_reader, a qui la section 6 accorde SELECT et une policy
-- dediee. Elle ne repose sur aucun attribut BYPASSRLS implicite du role de deploiement.
do $owner$
declare f text;
begin
  foreach f in array array[
    'app.current_user_id()',
    'app.current_account_id()',
    'app.current_shareholder_id()',
    'app.current_user_roles()',
    'app.has_permission(text)',
    'app.current_party_ids()',
    'app.current_account_scope()',
    'app.current_undivided_ids()',
    'app.is_self_service_trusted()'
  ] loop
    execute format('alter function %s owner to app_authz_reader', f);
  end loop;
end
$owner$;

-- =====================================================================================
-- 4. HELPERS DE MIGRATION — verrouillage d'une table et pose de policy
--    AUCUNE tolerance a l'absence de table : un nom faux fait echouer la migration
--    immediatement, avec le nom fautif. La degradation en NOTICE laissait passer des
--    policies silencieusement ignorees.
-- =====================================================================================

create or replace function app.secure_table(
  p_schema        text,
  p_table         text,
  p_writer_grants text default 'insert'   -- 'insert' | 'insert, update' | 'none'
)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_oid   oid := to_regclass(format('%I.%I', p_schema, p_table));
  v_roles text;
begin
  if v_oid is null then
    raise exception 'RLS_UNKNOWN_TABLE: %.% n''existe pas. Corriger le nom, ne pas ignorer.',
      p_schema, p_table using errcode = 'undefined_table';
  end if;

  execute format('alter table %I.%I enable row level security', p_schema, p_table);
  execute format('alter table %I.%I force  row level security', p_schema, p_table);

  select string_agg(quote_ident(rolname), ', ')
    into v_roles
    from pg_roles
   where rolname in ('anon','authenticated','service_role','app_backend','app_writer','app_authz_reader');

  execute format('revoke all on table %I.%I from public', p_schema, p_table);
  if v_roles is not null then
    execute format('revoke all on table %I.%I from %s', p_schema, p_table, v_roles);
  end if;

  execute format('grant select on table %I.%I to authenticated', p_schema, p_table);

  if p_writer_grants is not null and p_writer_grants <> 'none' then
    execute format('grant select, %s on table %I.%I to app_writer', p_writer_grants, p_schema, p_table);
  else
    execute format('grant select on table %I.%I to app_writer', p_schema, p_table);
  end if;

  -- POLICY DE LECTURE POUR app_writer — indispensable, pas cosmetique.
  -- Sous RLS, une policy `FOR INSERT` ou `FOR UPDATE` n'autorise PAS un SELECT ordinaire.
  -- Sans la policy ci-dessous, tout `SELECT` execute sous app_writer renvoyait ZERO
  -- LIGNE, et les triggers poses par ce fichier — qui lisent d'autres tables — devenaient
  -- faux SANS LEVER : forbid_secret_ballot_identity() ne voyait plus resolutions.secret_ballot
  -- (fail-OPEN sur le secret du scrutin), detect_phone_recycling() ne voyait plus
  -- core.phone_history (fail-OPEN sur le recyclage), enforce_scrutineer_certification()
  -- et enforce_minutes_completeness() levaient TOUJOURS (aucun PV signable), et
  -- enforce_proxy_mandate() neutralisait silencieusement tous les controles de l'art. 538.
  -- app_writer est NOLOGIN et le controle 18.d interdit qu'un role capable de LOGIN en
  -- soit membre, transitivement : le risque d'ouverture est nul.
  perform app.ensure_policy(p_schema, p_table,
    format('%s_%s_writer_read', p_schema, p_table), 'select', 'app_writer', $p$true$p$);
end
$$;

comment on function app.secure_table(text, text, text) is
  'ENABLE + FORCE RLS, revocation totale puis GRANT SELECT cible. Pose systematiquement la policy de lecture de app_writer, sans laquelle les triggers SECURITY DEFINER lisent zero ligne et degenerent en fail-open. Leve si la table n''existe pas : fail closed sur une erreur de nommage.';

create or replace function app.ensure_policy(
  p_schema text,
  p_table  text,
  p_name   text,
  p_cmd    text,          -- select | insert | update | delete | all
  p_roles  text,          -- ex. 'authenticated' ou 'app_writer'
  p_using  text default null,
  p_check  text default null
)
returns void
language plpgsql
set search_path = ''
as $$
declare v_sql text;
begin
  if to_regclass(format('%I.%I', p_schema, p_table)) is null then
    raise exception 'RLS_UNKNOWN_TABLE: policy "%" impossible, %.% n''existe pas.',
      p_name, p_schema, p_table using errcode = 'undefined_table';
  end if;

  execute format('drop policy if exists %I on %I.%I', p_name, p_schema, p_table);

  v_sql := format('create policy %I on %I.%I for %s to %s', p_name, p_schema, p_table, p_cmd, p_roles);
  if p_using is not null then
    v_sql := v_sql || format(' using (%s)', p_using);
  end if;
  if p_check is not null then
    v_sql := v_sql || format(' with check (%s)', p_check);
  end if;

  execute v_sql;
end
$$;

comment on function app.ensure_policy(text, text, text, text, text, text, text) is
  'Pose idempotente d''une policy. Leve si la table n''existe pas. Tous les appels d''helper dans les predicats sont encapsules en (select ...) : Postgres les evalue alors en InitPlan UNE fois par requete, et non une fois par ligne examinee.';

revoke all on function app.secure_table(text, text, text)                        from public, anon, authenticated;
revoke all on function app.ensure_policy(text, text, text, text, text, text, text) from public, anon, authenticated;

-- =====================================================================================
-- 5. COMPLEMENT DU CATALOGUE DE PERMISSIONS
--    La matrice roles x permissions est seedee par 20260722000001 (section 17) et reste
--    la SOURCE UNIQUE exportee vers @ekanbonou/authz par codegen. Les codes ci-dessous
--    manquaient a ce seed alors que la matrice d'habilitations (docs/04, section 2) les
--    exige. Ils sont ajoutes ici, idempotents.
--
--    > ANOMALIE ANO-2026-001 (destinataire : architecte-donnees, echeance : fin lot L1)
--      Ces lignes doivent etre repliees dans le seed de 20260722000001 pour que le
--      catalogue reste porte par un seul fichier. Tant que la consolidation n'est pas
--      faite, le codegen doit lire la TABLE authz.role_permissions, jamais un fichier.
--
--    Deux choix explicites de la matrice sont materialises par une ABSENCE :
--      - SYSTEM_ADMIN ne recoit AUCUNE permission metier (ni shareholder.record.read,
--        ni registry.register.read, ni pii.read, ni audit.log.read, ni meeting.read).
--        C'est la contre-mesure centrale contre la menace interne T5.
--      - ni la certification de la feuille de presence ni le depouillement officiel ne
--        sont des permissions de ROLE : ce sont des actes du BUREAU de l'assemblee
--        (art. 533), controles par rattachement a `assembly.meetings.chair_party_id`,
--        `scrutineer1/2_party_id` et `secretary_party_id` (section 12).
--        `vote.count.official` reste seedee sur CEO, mais uniquement comme droit d'acces
--        a l'ECRAN de depouillement : elle n'est jamais une condition suffisante.
-- =====================================================================================
-- authz.permissions et authz.role_permissions sont deja en FORCE ROW LEVEL SECURITY et
-- SANS policy : sous FORCE, le proprietaire lui-meme est refuse. Le seed du schema
-- initial contournait le probleme en s'executant AVANT l'activation ; ici il faut lever
-- explicitement le FORCE le temps de l'insertion, puis le retablir.
--
-- LE TOUT DANS UN SEUL BLOC DO, ET C'EST LA TOUTE LA QUESTION. Trois instructions
-- separees (no force / insert / force) laissaient, entre la premiere et la troisieme, une
-- fenetre pendant laquelle la MATRICE D'HABILITATIONS elle-meme etait sans FORCE RLS :
-- une interruption a cet instant — et ce fichier pose `lock_timeout = '3s'`, donc
-- l'interruption est un evenement attendu — laissait la matrice modifiable par son
-- proprietaire hors policy. Enfermees dans un bloc DO, les trois operations forment UNE
-- SEULE instruction : un echec quelconque annule aussi la desactivation. La garantie ne
-- depend plus de la promesse que le runner enveloppe le fichier dans une transaction.
do $seedperms$
begin
  alter table authz.permissions      no force row level security;
  alter table authz.role_permissions no force row level security;

  insert into authz.permissions (code, domain, label_fr, is_sensitive) values
  ('authz.matrix.read',            'authz',    'Lire la matrice roles x permissions',                 false),
  ('ops.maintenance',              'ops',      'Activer ou lever le mode maintenance',                true),
  ('dividend.distribution.read',   'dividend', 'Consulter les distributions et les montants nominatifs', true),
  ('meeting.read',                 'meeting',  'Consulter les assemblees, resolutions, PV et feuilles de presence', false),
  ('vote.count.official',          'meeting',  'Lancer le depouillement officiel (bureau de l''assemblee)', true),
  ('vote.recount.verify',          'meeting',  'Relancer un recomptage independant en lecture seule (CAC, huissier)', true),
  ('registry.encumbrance.register','registry', 'Inscrire un nantissement, un sequestre ou une saisie', true),
  ('registry.encumbrance.release', 'registry', 'Donner mainlevee d''un grevement',                    true),
  ('notify.message.send',          'notify',   'Declencher un envoi de notification',                 false),
  ('notify.message.replay',        'notify',   'Rejouer un envoi de notification en echec',           false),
  ('notify.security_alert.replay', 'notify',   'Rejouer une alerte de securite',                      true),
  ('dividend.summary.read',        'dividend', 'Consulter les agregats de dividendes SANS detail nominatif', false)
  on conflict (code) do nothing;

  insert into authz.role_permissions (role_code, permission_code) values
  -- Direction generale : validation, signature, lecture etendue, depouillement officiel.
  ('CEO','authz.matrix.read'),            ('CEO','dividend.distribution.validate'),
  ('CEO','dividend.distribution.read'),   ('CEO','meeting.read'),
  ('CEO','meeting.manage'),               ('CEO','vote.count.official'),
  ('CEO','pii.read'),                     ('CEO','export.mass.approve'),
  ('CEO','registry.encumbrance.release'),
  -- Direction financiere.
  ('FINANCE','dividend.distribution.read'), ('FINANCE','meeting.read'),
  ('FINANCE','pii.read'),
  -- Secretariat general : profil MAKER.
  ('SECRETARY','meeting.read'),             ('SECRETARY','pii.read'),
  ('SECRETARY','registry.encumbrance.register'),
  ('SECRETARY','notify.message.send'),      ('SECRETARY','notify.message.replay'),
  ('SECRETARY','export.mass.request'),
  -- Responsable du registre : profil CHECKER.
  ('REGISTRY_MANAGER','meeting.read'),      ('REGISTRY_MANAGER','registry.encumbrance.release'),
  ('REGISTRY_MANAGER','authz.matrix.read'),
  -- Commissaire aux comptes : consultation seule, mais etendue (art. 718).
  ('AUDITOR','dividend.distribution.read'), ('AUDITOR','meeting.read'),
  ('AUDITOR','vote.recount.verify'),        ('AUDITOR','authz.matrix.read'),
  ('AUDITOR','pii.read'),
  -- Responsable conformite.
  ('COMPLIANCE','meeting.read'),            ('COMPLIANCE','authz.matrix.read'),
  -- Administrateur systeme : exploitation seulement. AUCUNE donnee metier.
  ('SYSTEM_ADMIN','authz.matrix.read'),     ('SYSTEM_ADMIN','ops.maintenance'),
  ('SYSTEM_ADMIN','notify.security_alert.replay'),
  -- Secretariat general : AGREGATS de dividendes uniquement (restriction R20). Il ne
  -- recoit deliberement PAS `dividend.distribution.read`, qui ouvrirait le detail
  -- nominatif. Le support de la restriction est la fonction dividend.summary_for_role()
  -- posee en section 11, pas une policy de lignes : la RLS ne sait pas restituer un
  -- agregat sans les lignes qui le composent.
  ('SECRETARY','dividend.summary.read'),
  ('CEO','dividend.summary.read'),          ('FINANCE','dividend.summary.read'),
  ('AUDITOR','dividend.summary.read'),      ('COMPLIANCE','dividend.summary.read')
  on conflict do nothing;

  alter table authz.permissions      force row level security;
  alter table authz.role_permissions force row level security;
end
$seedperms$;

-- =====================================================================================
-- 6. SCHEMA ref — referentiels non nominatifs
--    Lecture ouverte a tout compte authentifie : pays, devises, banques, types de piece
--    et de document, taux de retenue. Aucune donnee personnelle.
-- =====================================================================================
do $ref$
declare t text;
begin
  foreach t in array array['countries','currencies','identity_document_types','banks',
                           'document_types','withholding_rates'] loop
    perform app.secure_table('ref', t, 'insert, update');
    perform app.ensure_policy('ref', t, format('ref_%s_read', t), 'select', 'authenticated',
      $p$(select app.current_user_id()) is not null$p$);
    perform app.ensure_policy('ref', t, format('ref_%s_write', t), 'insert', 'app_writer',
      null, $p$true$p$);
    perform app.ensure_policy('ref', t, format('ref_%s_update', t), 'update', 'app_writer',
      $p$true$p$, $p$true$p$);
  end loop;
end
$ref$;

-- =====================================================================================
-- 7. SCHEMA authz — habilitations
--    Lecture de la matrice : porteurs de authz.matrix.read uniquement.
--    Lecture par app_authz_reader : indispensable aux helpers sous FORCE RLS.
--    Ecriture : app_writer, avec des predicats reels (pas de `with check (true)`).
-- =====================================================================================
select app.secure_table('authz', 'roles',            'none');
select app.secure_table('authz', 'permissions',      'none');
select app.secure_table('authz', 'role_permissions', 'none');
select app.secure_table('authz', 'user_accounts',    'insert, update');
select app.secure_table('authz', 'user_roles',       'insert, update');
select app.secure_table('authz', 'delegations',      'insert, update');
select app.secure_table('authz', 'mfa_backup_codes', 'insert, update');
select app.secure_table('authz', 'sessions',         'insert, update');
select app.secure_table('authz', 'credential_change_requests', 'insert, update');

-- Lecture technique par les helpers. C'est ce GRANT + cette policy, et non un attribut
-- BYPASSRLS, qui font fonctionner app.has_permission().
do $authzread$
declare t text;
begin
  foreach t in array array['roles','permissions','role_permissions','user_accounts',
                           'user_roles','delegations'] loop
    execute format('grant select on table authz.%I to app_authz_reader', t);
    perform app.ensure_policy('authz', t, format('authz_%s_helper_read', t),
      'select', 'app_authz_reader', $p$true$p$);
  end loop;
end
$authzread$;

select app.ensure_policy('authz','roles','authz_roles_read','select','authenticated',
  $p$(select app.has_permission('authz.matrix.read'))$p$);
select app.ensure_policy('authz','permissions','authz_permissions_read','select','authenticated',
  $p$(select app.has_permission('authz.matrix.read'))$p$);
select app.ensure_policy('authz','role_permissions','authz_role_permissions_read','select','authenticated',
  $p$(select app.has_permission('authz.matrix.read'))$p$);

-- Chacun voit son propre compte ; l'administrateur d'habilitations voit les comptes,
-- jamais la PII metier (qui vit dans core.*, ou il n'a aucune permission).
select app.ensure_policy('authz','user_accounts','authz_user_accounts_read','select','authenticated',
  $p$auth_user_id = (select app.current_user_id())
     or (select app.has_permission('authz.role.grant'))
     or (select app.has_permission('authz.role.approve'))$p$);
select app.ensure_policy('authz','user_accounts','authz_user_accounts_write','insert','app_writer',
  null, $p$true$p$);
select app.ensure_policy('authz','user_accounts','authz_user_accounts_update','update','app_writer',
  $p$true$p$, $p$true$p$);

select app.ensure_policy('authz','user_roles','authz_user_roles_read','select','authenticated',
  $p$user_id = (select app.current_account_id())
     or (select app.has_permission('authz.matrix.read'))$p$);
-- Barriere en base contre l'auto-attribution ET contre l'usurpation de l'attributeur.
-- `granted_by` / `approved_by` sont des colonnes LIBREMENT ECRITES : les contraindre
-- seulement l'une par rapport a l'autre laisse un acteur unique produire une attribution
-- « contresignee » en y inscrivant l'identifiant d'un collegue. Le liage a l'appelant
-- authentifie est donc pose ici, en base, et non dans NestJS.
select app.ensure_policy('authz','user_roles','authz_user_roles_write','insert','app_writer',
  null, $p$user_id is not null
          and user_id <> (select app.current_account_id())
          and granted_by = (select app.current_account_id())
          and (approved_by is null or approved_by = (select app.current_account_id()))$p$);
select app.ensure_policy('authz','user_roles','authz_user_roles_revoke','update','app_writer',
  $p$true$p$, $p$user_id <> (select app.current_account_id())
               and (approved_by is null or approved_by = (select app.current_account_id()))
               and (revoked_by is null or revoked_by = (select app.current_account_id()))$p$);

-- Colonnes reelles : delegator_id / delegate_id / purpose. Il n'existe ni
-- delegate_user_id ni role_id.
--
-- CHEMIN D'ELEVATION DE PRIVILEGE A PART ENTIERE. Une delegation `REGISTRY_SIGNATURE`
-- confere immediatement le pouvoir de signer les ecritures du registre (art. 746-1 in
-- fine) : registry.check_movement_signature() ne verifie que le `purpose`, la periode et
-- `revoked_at`. Le seul `delegator_id <> delegate_id` d'origine n'interdisait donc pas a
-- un acteur de SE designer lui-meme delegataire — barriere pourtant posee sur
-- authz.user_roles. Les deux extremites sont desormais interdites a l'appelant.
select app.ensure_policy('authz','delegations','authz_delegations_read','select','authenticated',
  $p$delegate_id  = (select app.current_account_id())
     or delegator_id = (select app.current_account_id())
     or (select app.has_permission('authz.matrix.read'))$p$);
select app.ensure_policy('authz','delegations','authz_delegations_write','insert','app_writer',
  null, $p$delegator_id <> delegate_id
          and delegate_id  <> (select app.current_account_id())
          and delegator_id <> (select app.current_account_id())$p$);
select app.ensure_policy('authz','delegations','authz_delegations_revoke','update','app_writer',
  $p$true$p$, $p$delegator_id <> delegate_id
               and delegate_id <> (select app.current_account_id())$p$);

-- Demandes de changement d'identifiant de connexion (invariant 17). La table etait en
-- FORCE RLS SANS AUCUNE POLICY : deny total, donc le maker/checker de changement de
-- numero, de mot de passe et de retrait de facteur MFA n'avait aucun support lisible et
-- le flux documente en 3.1 et 4.7 etait mort en base.
select app.ensure_policy('authz','credential_change_requests','authz_credential_changes_read','select','authenticated',
  $p$target_user_id = (select app.current_account_id())
     or requested_by = (select app.current_account_id())
     or approved_by  = (select app.current_account_id())
     or (select app.has_permission('authz.role.grant'))
     or ((select app.has_permission('audit.log.read')) and (select app.is_aal2()))$p$);
select app.ensure_policy('authz','credential_change_requests','authz_credential_changes_write','insert','app_writer',
  null, $p$requested_by = (select app.current_account_id())
          and target_user_id <> requested_by
          and btrim(coalesce(justification, '')) <> ''$p$);
select app.ensure_policy('authz','credential_change_requests','authz_credential_changes_update','update','app_writer',
  $p$true$p$, $p$target_user_id <> requested_by
               and (approved_by is null or approved_by = (select app.current_account_id()))
               and (approved_by is null or (approved_by <> requested_by and approved_by <> target_user_id))$p$);

-- Codes de secours : chacun ne voit que les siens, et ils sont haches (Argon2id).
select app.ensure_policy('authz','mfa_backup_codes','authz_mfa_backup_codes_read','select','authenticated',
  $p$user_id = (select app.current_account_id())$p$);
select app.ensure_policy('authz','mfa_backup_codes','authz_mfa_backup_codes_write','insert','app_writer',
  null, $p$true$p$);
select app.ensure_policy('authz','mfa_backup_codes','authz_mfa_backup_codes_update','update','app_writer',
  $p$true$p$, $p$true$p$);

select app.ensure_policy('authz','sessions','authz_sessions_read','select','authenticated',
  $p$user_id = (select app.current_account_id())
     or ((select app.has_permission('audit.log.read')) and (select app.is_aal2()))$p$);
select app.ensure_policy('authz','sessions','authz_sessions_write','insert','app_writer',
  null, $p$true$p$);
select app.ensure_policy('authz','sessions','authz_sessions_update','update','app_writer',
  $p$true$p$, $p$true$p$);

-- Fail-open corrige : le trigger d'auto-attribution de la migration de schema ne se
-- declenche que si app.current_user_id() est non nul. Dans un contexte batch, un job
-- pg_cron ou une connexion poolee ou le SET LOCAL a ete oublie, il ne protege rien.
-- Ce trigger complementaire REFUSE l'ecriture en l'absence de contexte d'appelant.
create or replace function authz.require_actor_on_role_grant()
returns trigger language plpgsql set search_path = '' as
$$
begin
  if app.current_user_id() is null then
    raise exception
      'ROLE_GRANT_WITHOUT_ACTOR: attribution de role impossible sans contexte d''appelant identifie (SET LOCAL app.user_id ou request.jwt.claims).'
      using errcode = 'insufficient_privilege';
  end if;
  if new.user_id is null then
    raise exception 'ROLE_GRANT_WITHOUT_TARGET: user_id obligatoire.'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end
$$;

drop trigger if exists trg_user_roles_require_actor on authz.user_roles;
create trigger trg_user_roles_require_actor
  before insert or update on authz.user_roles
  for each row execute function authz.require_actor_on_role_grant();

comment on function authz.require_actor_on_role_grant() is
  'Complement de authz.forbid_self_role_grant() : celui-ci ne leve que si un acteur est identifie. Sans acteur, l''auto-attribution passait. Refus explicite ici — fail closed.';

-- ---------------------------------------------------------------------------
-- 7 bis. AMORCAGE — la premiere habilitation
--   Sans ce point d'entree, le systeme est livre NON DEMARRABLE : aucune ligne de
--   authz.user_accounts ni de authz.user_roles n'est ensemencee par les deux migrations,
--   et trois verrous cumules interdisent la premiere attribution :
--     (1) trg_user_roles_require_actor refuse tout INSERT sans app.current_user_id() ;
--     (2) la policy d'INSERT exige user_id <> app.current_account_id() et
--         granted_by = app.current_account_id() — NULL sans contexte, donc refus ;
--     (3) sous FORCE RLS, le proprietaire lui-meme est refuse faute de policy.
--   La seule issue etait de desactiver un controle a la main, ce que CLAUDE.md § 3
--   soumet a une validation humaine tracee. Cette fonction remplace ce contournement par
--   une procedure ECRITE, a usage unique, journalisable et revocable.
--
--   TROIS comptes, pas un. authz.user_roles impose approved_by <> granted_by,
--   approved_by <> user_id et granted_by <> user_id : une habilitation effective exige
--   donc trois personnes distinctes. L'amorcage cross-attribue les trois comptes
--   fondateurs (chacun est attribue par le deuxieme et contresigne par le troisieme) :
--   personne ne s'attribue ni ne se contresigne son propre role.
create or replace function authz.bootstrap_founding_admins(
  p_first  jsonb,   -- {"auth_user_id":"…","phone_e164":"+229…","display_name":"…","role_code":"SYSTEM_ADMIN"}
  p_second jsonb,
  p_third  jsonb,
  p_reason text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_in   jsonb[] := array[p_first, p_second, p_third];
  v_ids  uuid[]  := '{}';
  v_j    jsonb;
  v_id   uuid;
  i      integer;
begin
  if btrim(coalesce(p_reason, '')) = '' then
    raise exception 'BOOTSTRAP_WITHOUT_REASON: motif obligatoire (reference du proces-verbal de nomination ou du runbook).'
      using errcode = 'check_violation';
  end if;

  if exists (select 1 from authz.user_roles) then
    raise exception
      'BOOTSTRAP_ALREADY_DONE: authz.user_roles porte deja au moins une attribution. L''amorcage est a usage UNIQUE ; toute habilitation ulterieure passe par le maker/checker ordinaire.'
      using errcode = 'restrict_violation';
  end if;

  foreach v_j in array v_in loop
    if v_j->>'auth_user_id' is null or v_j->>'phone_e164' is null
       or v_j->>'display_name' is null or v_j->>'role_code' is null then
      raise exception 'BOOTSTRAP_INCOMPLETE_ACCOUNT: auth_user_id, phone_e164, display_name et role_code sont obligatoires pour chacun des trois comptes fondateurs.'
        using errcode = 'check_violation';
    end if;
    if not exists (select 1 from authz.roles r where r.code = v_j->>'role_code') then
      raise exception 'BOOTSTRAP_UNKNOWN_ROLE: role % inconnu de authz.roles.', v_j->>'role_code'
        using errcode = 'foreign_key_violation';
    end if;
  end loop;

  -- Toute la sequence est enfermee dans CE corps de fonction : un echec quelconque
  -- annule aussi bien les lignes creees que la levee temporaire des garde-fous.
  alter table authz.user_accounts no force row level security;
  alter table authz.user_roles    no force row level security;
  alter table authz.user_roles    disable trigger trg_user_roles_require_actor;

  for i in 1..3 loop
    v_j := v_in[i];
    insert into authz.user_accounts (auth_user_id, phone_e164, display_name, status)
    values ((v_j->>'auth_user_id')::uuid, v_j->>'phone_e164', v_j->>'display_name', 'active')
    on conflict (auth_user_id) do nothing;

    select ua.id into v_id from authz.user_accounts ua
     where ua.auth_user_id = (v_j->>'auth_user_id')::uuid;
    v_ids := v_ids || v_id;
  end loop;

  if v_ids[1] = v_ids[2] or v_ids[2] = v_ids[3] or v_ids[1] = v_ids[3] then
    raise exception 'BOOTSTRAP_ACCOUNTS_NOT_DISTINCT: les trois comptes fondateurs doivent etre distincts (approved_by <> granted_by <> user_id).'
      using errcode = 'check_violation';
  end if;

  -- Cross-attribution : 1 par 2 contresigne par 3, 2 par 3 contresigne par 1,
  -- 3 par 1 contresigne par 2.
  insert into authz.user_roles (user_id, role_code, granted_by, approved_by) values
    (v_ids[1], p_first ->>'role_code', v_ids[2], v_ids[3]),
    (v_ids[2], p_second->>'role_code', v_ids[3], v_ids[1]),
    (v_ids[3], p_third ->>'role_code', v_ids[1], v_ids[2]);

  alter table authz.user_roles    enable trigger trg_user_roles_require_actor;
  alter table authz.user_roles    force row level security;
  alter table authz.user_accounts force row level security;

  raise notice 'BOOTSTRAP_DONE: trois comptes fondateurs habilites. Motif : %. Journaliser authz.role.granted (severite critical) pour chacun depuis le runbook.', p_reason;
end
$$;

comment on function authz.bootstrap_founding_admins(jsonb, jsonb, jsonb, text) is
  'Amorcage a USAGE UNIQUE de la matrice d''habilitations : cree les trois comptes fondateurs et les cross-attribue de sorte qu''aucun ne s''attribue ni ne se contresigne son propre role. Refuse de s''executer des que authz.user_roles porte une ligne. Appelee par le runbook de mise en service, jamais par l''application. Le retablissement de FORCE RLS et du trigger est dans le meme corps de fonction, donc atomique.';

revoke all on function authz.bootstrap_founding_admins(jsonb, jsonb, jsonb, text)
  from public, anon, authenticated, app_backend, app_writer;

-- =====================================================================================
-- 8. SCHEMA core (1/2) — societe, statuts, exercices, categories, capital
--    Referentiel societaire non nominatif : lecture ouverte aux comptes rattaches a une
--    partie ET au back-office. L'administrateur systeme, qui n'a ni partie ni
--    permission metier, ne lit rien.
-- =====================================================================================
do $corepub$
declare t text;
begin
  foreach t in array array['companies','statutory_parameters','fiscal_years',
                           'share_classes','share_class_versions'] loop
    perform app.secure_table('core', t, 'insert, update');
    perform app.ensure_policy('core', t, format('core_%s_read', t), 'select', 'authenticated',
      $p$(select app.current_shareholder_id()) is not null
         or (select app.has_permission('registry.register.read'))
         or (select app.has_permission('meeting.read'))
         or (select app.has_permission('document.read'))$p$);
    perform app.ensure_policy('core', t, format('core_%s_write', t), 'insert', 'app_writer',
      null, $p$true$p$);
    perform app.ensure_policy('core', t, format('core_%s_update', t), 'update', 'app_writer',
      $p$true$p$, $p$true$p$);
  end loop;
end
$corepub$;

-- Les parametres statutaires sont VERSIONNES par daterange : un changement de statuts
-- cree une version, il n'ecrase jamais la precedente. Un UPDATE fausserait tout calcul
-- retroactif (quorum, vote double, premier dividende) et echapperait au maker/checker.
create or replace function core.forbid_statutory_parameters_update()
returns trigger language plpgsql set search_path = '' as
$$
begin
  raise exception
    'STATUTORY_PARAMETERS_APPEND_ONLY: les parametres statutaires sont versionnes. Creer une nouvelle version datee, ne jamais modifier une version en vigueur.'
    using errcode = 'restrict_violation';
end
$$;

drop trigger if exists trg_statutory_parameters_append_only on core.statutory_parameters;
create trigger trg_statutory_parameters_append_only
  before update or delete on core.statutory_parameters
  for each row execute function core.forbid_statutory_parameters_update();

-- Coherence : puisque l'UPDATE est structurellement interdit, la policy d'ecriture
-- correspondante est retiree et le privilege revoque. Une policy qui autorise ce qu'un
-- trigger refuse est un piege a relecture.
drop policy if exists core_statutory_parameters_update on core.statutory_parameters;
revoke update on table core.statutory_parameters from app_writer;

-- core.capital_history : serie NON nominative (date, actions en circulation, capital
-- souscrit et libere). C'est l'« evolution du capital » que la matrice ouvre a
-- l'actionnaire (R32). Aucune identite d'actionnaire n'y figure.
select app.secure_table('core', 'capital_history', 'insert');
select app.ensure_policy('core','capital_history','core_capital_history_read','select','authenticated',
  $p$(select app.current_shareholder_id()) is not null
     or (select app.has_permission('registry.register.read'))$p$);
select app.ensure_policy('core','capital_history','core_capital_history_write','insert','app_writer',
  null, $p$true$p$);

-- core.capital_operations : decisions d'emission, de reduction, d'annulation, montants
-- et references d'actes. Reserve au back-office. L'actionnaire lit l'agregat
-- ci-dessus, jamais le detail des operations (R32).
select app.secure_table('core', 'capital_operations', 'insert, update');
select app.ensure_policy('core','capital_operations','core_capital_operations_read','select','authenticated',
  $p$(select app.has_permission('registry.register.read'))$p$);
select app.ensure_policy('core','capital_operations','core_capital_operations_write','insert','app_writer',
  null, $p$true$p$);
select app.ensure_policy('core','capital_operations','core_capital_operations_update','update','app_writer',
  $p$true$p$, $p$true$p$);

select app.secure_table('core', 'party_ref_counters', 'insert, update');
select app.ensure_policy('core','party_ref_counters','core_party_ref_counters_read','select','authenticated',
  $p$(select app.has_permission('shareholder.record.read'))$p$);
select app.ensure_policy('core','party_ref_counters','core_party_ref_counters_write','insert','app_writer',
  null, $p$true$p$);
select app.ensure_policy('core','party_ref_counters','core_party_ref_counters_update','update','app_writer',
  $p$true$p$, $p$true$p$);

-- =====================================================================================
-- 9. SCHEMA core (2/2) — actionnaires et donnees a caractere personnel
--    core.parties remplace la table « shareholders » : c'est la table de base de toute
--    personne connue du registre (actionnaire, usufruitier, nu-proprietaire,
--    indivisaire, mandataire d'indivision, creancier nanti, representant legal).
--    L'administrateur systeme n'a AUCUNE permission ici.
-- =====================================================================================
select app.secure_table('core', 'parties', 'insert, update');
select app.ensure_policy('core','parties','core_parties_read_own','select','authenticated',
  $p$id in (select unnest(app.current_party_ids()))$p$);
select app.ensure_policy('core','parties','core_parties_read_staff','select','authenticated',
  $p$(select app.has_permission('shareholder.record.read'))
     or (select app.has_permission('registry.register.read'))$p$);
select app.ensure_policy('core','parties','core_parties_write','insert','app_writer',
  null, $p$true$p$);
select app.ensure_policy('core','parties','core_parties_update','update','app_writer',
  $p$true$p$, $p$true$p$);
-- Aucune policy DELETE : la suppression physique d'une partie inscrite au registre est
-- impossible (art. 746-1, 746-2). L'archivage se fait par anonymisation.

do $coreparty$
declare t text;
begin
  -- Tables specialisees et attributs rattaches a une partie par `party_id`.
  foreach t in array array['natural_persons','legal_entities','addresses','contact_points'] loop
    perform app.secure_table('core', t, 'insert, update');
    perform app.ensure_policy('core', t, format('core_%s_read_own', t), 'select', 'authenticated',
      $p$party_id in (select unnest(app.current_party_ids()))$p$);
    perform app.ensure_policy('core', t, format('core_%s_read_staff', t), 'select', 'authenticated',
      $p$(select app.has_permission('shareholder.record.read'))$p$);
    perform app.ensure_policy('core', t, format('core_%s_write', t), 'insert', 'app_writer',
      null, $p$true$p$);
    perform app.ensure_policy('core', t, format('core_%s_update', t), 'update', 'app_writer',
      $p$true$p$, $p$true$p$);
  end loop;

  -- PII sensibles : piece d'identite, situation fiscale, RIB. Lecture par le
  -- back-office soumise a `pii.read` ET a l'AAL2 (TOTP verifie) — restriction R7.
  foreach t in array array['identity_documents','tax_profiles','bank_accounts'] loop
    perform app.secure_table('core', t, 'insert, update');
    perform app.ensure_policy('core', t, format('core_%s_read_own', t), 'select', 'authenticated',
      $p$party_id in (select unnest(app.current_party_ids()))$p$);
    perform app.ensure_policy('core', t, format('core_%s_read_staff', t), 'select', 'authenticated',
      $p$(select app.has_permission('pii.read')) and (select app.is_aal2())$p$);
    perform app.ensure_policy('core', t, format('core_%s_write', t), 'insert', 'app_writer',
      null, $p$true$p$);
    perform app.ensure_policy('core', t, format('core_%s_update', t), 'update', 'app_writer',
      $p$true$p$, $p$true$p$);
  end loop;
end
$coreparty$;

-- Historique des numeros : jamais lisible par l'actionnaire (il y verrait le numero
-- d'un tiers en cas de recyclage). Lecture PII + AAL2 uniquement.
select app.secure_table('core', 'phone_history', 'insert');
select app.ensure_policy('core','phone_history','core_phone_history_read','select','authenticated',
  $p$(select app.has_permission('pii.read')) and (select app.is_aal2())$p$);
select app.ensure_policy('core','phone_history','core_phone_history_write','insert','app_writer',
  null, $p$true$p$);

-- Detection du recyclage de numero : un numero deja attribue a une AUTRE partie ne peut
-- pas etre reattribue sans decision explicite. Controle en base, comme annonce par la
-- section 4.8 c du document de securite.
create or replace function core.detect_phone_recycling()
returns trigger language plpgsql set search_path = '' as
$$
declare v_other uuid;
begin
  select ph.party_id into v_other
    from core.phone_history ph
   where ph.phone_e164 = new.phone_e164
     and ph.party_id <> new.party_id
   limit 1;

  if v_other is not null and new.reason <> 'RECYCLED' then
    raise exception
      'PHONE_NUMBER_RECYCLED: le numero % a deja ete attribue a une autre partie. Blocage automatique : re-KYC agent obligatoire, puis reprise avec reason = RECYCLED.',
      new.phone_e164
      using errcode = 'unique_violation';
  end if;
  return new;
end
$$;

drop trigger if exists trg_phone_history_recycling on core.phone_history;
create trigger trg_phone_history_recycling
  before insert on core.phone_history
  for each row execute function core.detect_phone_recycling();

-- Liens de representation et liens familiaux : visibles de la partie concernee et du
-- back-office. Ils conditionnent le vote des personnes morales et les exemptions
-- d'agrement de l'art. 765.
do $corelinks$
declare t text;
begin
  perform app.secure_table('core', 'legal_representatives', 'insert, update');
  perform app.ensure_policy('core','legal_representatives','core_legal_representatives_read','select','authenticated',
    $p$entity_party_id in (select unnest(app.current_party_ids()))
       or person_party_id in (select unnest(app.current_party_ids()))
       or (select app.has_permission('shareholder.record.read'))$p$);
  perform app.ensure_policy('core','legal_representatives','core_legal_representatives_write','insert','app_writer',
    null, $p$true$p$);
  perform app.ensure_policy('core','legal_representatives','core_legal_representatives_update','update','app_writer',
    $p$true$p$, $p$true$p$);

  perform app.secure_table('core', 'related_parties', 'insert, update');
  perform app.ensure_policy('core','related_parties','core_related_parties_read','select','authenticated',
    $p$party_id in (select unnest(app.current_party_ids()))
       or related_party_id in (select unnest(app.current_party_ids()))
       or (select app.has_permission('shareholder.record.read'))$p$);
  perform app.ensure_policy('core','related_parties','core_related_parties_write','insert','app_writer',
    null, $p$true$p$);
  perform app.ensure_policy('core','related_parties','core_related_parties_update','update','app_writer',
    $p$true$p$, $p$true$p$);
end
$corelinks$;

-- =====================================================================================
-- 10. SCHEMA registry — comptes-titres, ledger, demembrement, indivision, grevements
--     Le cloisonnement se fait par COMPTE-TITRES, jamais par un identifiant unique
--     d'actionnaire : une meme partie porte simultanement de la pleine propriete, de
--     l'usufruit, de la nue-propriete et des quotes-parts indivises.
-- =====================================================================================
select app.secure_table('registry', 'securities_accounts', 'insert, update');
select app.ensure_policy('registry','securities_accounts','registry_accounts_read_own','select','authenticated',
  $p$holder_party_id in (select unnest(app.current_party_ids()))$p$);
select app.ensure_policy('registry','securities_accounts','registry_accounts_read_staff','select','authenticated',
  $p$(select app.has_permission('registry.register.read'))$p$);
select app.ensure_policy('registry','securities_accounts','registry_accounts_write','insert','app_writer',
  null, $p$true$p$);
select app.ensure_policy('registry','securities_accounts','registry_accounts_update','update','app_writer',
  $p$true$p$, $p$true$p$);

-- LE registre des titres nominatifs. Append-only strict : art. 135 (interdiction
-- d'addition, de suppression, d'interversion) et numero d'ordre continu de l'art.
-- 746-1. Les triggers d'immuabilite sont poses par la migration de schema
-- (trg_movements_immutable, trg_movement_lines_immutable) : ne pas les dupliquer.
select app.secure_table('registry', 'movements', 'insert');
select app.ensure_policy('registry','movements','registry_movements_read_own','select','authenticated',
  $p$transferor_party_id in (select unnest(app.current_party_ids()))
     or transferee_party_id in (select unnest(app.current_party_ids()))$p$);
select app.ensure_policy('registry','movements','registry_movements_read_staff','select','authenticated',
  $p$(select app.has_permission('registry.register.read'))$p$);
select app.ensure_policy('registry','movements','registry_movements_append','insert','app_writer',
  null, $p$true$p$);
-- Aucune policy UPDATE ni DELETE : append-only.

select app.secure_table('registry', 'movement_lines', 'insert');
select app.ensure_policy('registry','movement_lines','registry_movement_lines_read_own','select','authenticated',
  $p$account_id in (select unnest(app.current_account_scope()))$p$);
select app.ensure_policy('registry','movement_lines','registry_movement_lines_read_staff','select','authenticated',
  $p$(select app.has_permission('registry.register.read'))$p$);
select app.ensure_policy('registry','movement_lines','registry_movement_lines_append','insert','app_writer',
  null, $p$true$p$);

do $regseal$
declare t text;
begin
  foreach t in array array['movement_seals','movement_signatures','registry_counters',
                           'position_snapshots','numbered_holdings'] loop
    perform app.secure_table('registry', t, 'insert');
    perform app.ensure_policy('registry', t, format('registry_%s_read', t), 'select', 'authenticated',
      $p$(select app.has_permission('registry.register.read'))$p$);
    perform app.ensure_policy('registry', t, format('registry_%s_append', t), 'insert', 'app_writer',
      null, $p$true$p$);
  end loop;
end
$regseal$;

-- Position par lot : anciennete d'inscription nominative (vote double, art. 544/752) et
-- fraction liberee (art. 389, 775).
select app.secure_table('registry', 'lots', 'insert, update');
select app.ensure_policy('registry','lots','registry_lots_read_own','select','authenticated',
  $p$account_id in (select unnest(app.current_account_scope()))$p$);
select app.ensure_policy('registry','lots','registry_lots_read_staff','select','authenticated',
  $p$(select app.has_permission('registry.register.read'))$p$);
select app.ensure_policy('registry','lots','registry_lots_write','insert','app_writer',
  null, $p$true$p$);
select app.ensure_policy('registry','lots','registry_lots_update','update','app_writer',
  $p$true$p$, $p$true$p$);

-- DEMEMBREMENT — usufruit / nue-propriete.
--   L'usufruitier ET le nu-proprietaire lisent la ligne qui les concerne : elle porte le
--   routage des droits (vote AGO, vote AGE, dividende, reserves, DPS), donc l'un doit
--   pouvoir verifier ce que l'autre exerce. art. 581-585 pour le DPS.
select app.secure_table('registry', 'dismemberments', 'insert, update');
select app.ensure_policy('registry','dismemberments','registry_dismemberments_read_own','select','authenticated',
  $p$usufructuary_party_id in (select unnest(app.current_party_ids()))
     or bare_owner_party_id in (select unnest(app.current_party_ids()))$p$);
select app.ensure_policy('registry','dismemberments','registry_dismemberments_read_staff','select','authenticated',
  $p$(select app.has_permission('registry.register.read'))$p$);
select app.ensure_policy('registry','dismemberments','registry_dismemberments_write','insert','app_writer',
  null, $p$usufructuary_party_id <> bare_owner_party_id$p$);
select app.ensure_policy('registry','dismemberments','registry_dismemberments_update','update','app_writer',
  $p$true$p$, $p$usufructuary_party_id <> bare_owner_party_id$p$);

-- INDIVISION — la position vote EN BLOC par un mandataire unique.
select app.secure_table('registry', 'undivided_ownerships', 'insert, update');
select app.ensure_policy('registry','undivided_ownerships','registry_undivided_read_own','select','authenticated',
  $p$mandatary_party_id in (select unnest(app.current_party_ids()))
     or id in (select unnest(app.current_undivided_ids()))$p$);
select app.ensure_policy('registry','undivided_ownerships','registry_undivided_read_staff','select','authenticated',
  $p$(select app.has_permission('registry.register.read'))$p$);
select app.ensure_policy('registry','undivided_ownerships','registry_undivided_write','insert','app_writer',
  null, $p$true$p$);
select app.ensure_policy('registry','undivided_ownerships','registry_undivided_update','update','app_writer',
  $p$true$p$, $p$true$p$);

-- Chaque indivisaire voit les quotes-parts de l'indivision a laquelle il appartient :
-- elles determinent le partage du dividende et la designation du mandataire.
select app.secure_table('registry', 'undivided_shares', 'insert, update');
select app.ensure_policy('registry','undivided_shares','registry_undivided_shares_read_own','select','authenticated',
  $p$undivided_id in (select unnest(app.current_undivided_ids()))$p$);
select app.ensure_policy('registry','undivided_shares','registry_undivided_shares_read_staff','select','authenticated',
  $p$(select app.has_permission('registry.register.read'))$p$);
select app.ensure_policy('registry','undivided_shares','registry_undivided_shares_write','insert','app_writer',
  null, $p$true$p$);
select app.ensure_policy('registry','undivided_shares','registry_undivided_shares_update','update','app_writer',
  $p$true$p$, $p$true$p$);

-- GREVEMENTS — nantissement, sequestre, saisie.
--   Un grevement n'est PAS un mouvement de quantite : il ne deplace jamais les titres,
--   il bloque la cessibilite. Il s'inscrit puis se LEVE (released_on) : le regime
--   append-only du registre ne s'y applique donc pas. L'UPDATE est ouvert a app_writer,
--   mais la mainlevee est bornee ci-dessous par un trigger : seules les colonnes de
--   levee et de consentement peuvent bouger.
select app.secure_table('registry', 'encumbrances', 'insert, update');
select app.ensure_policy('registry','encumbrances','registry_encumbrances_read_own','select','authenticated',
  $p$grantor_party_id in (select unnest(app.current_party_ids()))
     or creditor_party_id in (select unnest(app.current_party_ids()))
     or account_id in (select unnest(app.current_account_scope()))$p$);
select app.ensure_policy('registry','encumbrances','registry_encumbrances_read_staff','select','authenticated',
  $p$(select app.has_permission('registry.register.read'))$p$);
select app.ensure_policy('registry','encumbrances','registry_encumbrances_write','insert','app_writer',
  null, $p$true$p$);
select app.ensure_policy('registry','encumbrances','registry_encumbrances_release','update','app_writer',
  $p$true$p$, $p$true$p$);

create or replace function registry.restrict_encumbrance_update()
returns trigger language plpgsql set search_path = '' as
$$
begin
  if new.company_id          is distinct from old.company_id
     or new.account_id       is distinct from old.account_id
     or new.encumbrance_type is distinct from old.encumbrance_type
     or new.creditor_party_id is distinct from old.creditor_party_id
     or new.grantor_party_id  is distinct from old.grantor_party_id
     or new.encumbered_quantity is distinct from old.encumbered_quantity
     or new.share_numbers     is distinct from old.share_numbers
     or new.declared_on       is distinct from old.declared_on
     or new.registration_movement_id is distinct from old.registration_movement_id then
    raise exception
      'ENCUMBRANCE_IMMUTABLE_CORE: seules la mainlevee (released_on, release_movement_id), le consentement de la societe (company_consent_on, deemed_consent_on, project_notified_on) et les conventions de vote et de fruits sont modifiables. Une erreur d''inscription se corrige par mainlevee puis nouvelle inscription.'
      using errcode = 'restrict_violation';
  end if;

  if old.released_on is not null and new.released_on is distinct from old.released_on then
    raise exception 'ENCUMBRANCE_ALREADY_RELEASED: mainlevee deja donnee le %.', old.released_on
      using errcode = 'restrict_violation';
  end if;

  if new.released_on is not null and old.released_on is null
     and new.release_movement_id is null then
    raise exception
      'ENCUMBRANCE_RELEASE_WITHOUT_ENTRY: la mainlevee doit etre constatee par une ecriture au registre (art. 746-1). Renseigner release_movement_id.'
      using errcode = 'restrict_violation';
  end if;
  return new;
end
$$;

drop trigger if exists trg_encumbrances_restricted_update on registry.encumbrances;
create trigger trg_encumbrances_restricted_update
  before update on registry.encumbrances
  for each row execute function registry.restrict_encumbrance_update();

comment on function registry.restrict_encumbrance_update() is
  'Distingue le MOUVEMENT (append-only, art. 135 et 746-1) du GREVEMENT (inscription puis mainlevee, art. 746-1 et 773). Sans cette distinction, un nantissement ne pourrait jamais etre leve et le registre resterait indefiniment greve.';

-- Defaut de liberation : donnee nominative sensible (elle designe l'actionnaire
-- defaillant et suspend ses droits, art. 775). Jamais lisible par les autres
-- actionnaires.
select app.secure_table('registry', 'payment_defaults', 'insert, update');
select app.ensure_policy('registry','payment_defaults','registry_payment_defaults_read_own','select','authenticated',
  $p$account_id in (select unnest(app.current_account_scope()))$p$);
select app.ensure_policy('registry','payment_defaults','registry_payment_defaults_read_staff','select','authenticated',
  $p$(select app.has_permission('registry.register.read'))$p$);
select app.ensure_policy('registry','payment_defaults','registry_payment_defaults_write','insert','app_writer',
  null, $p$true$p$);
select app.ensure_policy('registry','payment_defaults','registry_payment_defaults_update','update','app_writer',
  $p$true$p$, $p$true$p$);

-- Agrement de cession (art. 765-3 a 771-1-1). Le cedant voit son dossier ; il ne prend
-- pas part au vote (art. 766) — exclusion portee par assembly.vote_exclusions.
select app.secure_table('registry', 'transfer_approvals', 'insert, update');
select app.ensure_policy('registry','transfer_approvals','registry_transfer_approvals_read_own','select','authenticated',
  $p$transferor_party_id in (select unnest(app.current_party_ids()))
     or transferee_party_id in (select unnest(app.current_party_ids()))$p$);
select app.ensure_policy('registry','transfer_approvals','registry_transfer_approvals_read_staff','select','authenticated',
  $p$(select app.has_permission('registry.register.read'))$p$);
select app.ensure_policy('registry','transfer_approvals','registry_transfer_approvals_write','insert','app_writer',
  null, $p$true$p$);
select app.ensure_policy('registry','transfer_approvals','registry_transfer_approvals_update','update','app_writer',
  $p$true$p$, $p$true$p$);

-- Sas maker/checker.
select app.secure_table('registry', 'operations', 'insert, update');
select app.ensure_policy('registry','operations','registry_operations_read','select','authenticated',
  $p$created_by = (select app.current_account_id())
     or submitted_by = (select app.current_account_id())
     or (select app.has_permission('registry.register.read'))
     or (select app.has_permission('dividend.distribution.read'))
     or (select app.has_permission('audit.log.read'))$p$);
select app.ensure_policy('registry','operations','registry_operations_write','insert','app_writer',
  null, $p$created_by is not null$p$);
select app.ensure_policy('registry','operations','registry_operations_update','update','app_writer',
  $p$true$p$, $p$true$p$);

select app.secure_table('registry', 'operation_validations', 'insert');
select app.ensure_policy('registry','operation_validations','registry_operation_validations_read','select','authenticated',
  $p$validator_id = (select app.current_account_id())
     or (select app.has_permission('registry.register.read'))
     or (select app.has_permission('audit.log.read'))$p$);
select app.ensure_policy('registry','operation_validations','registry_operation_validations_write','insert','app_writer',
  null, $p$true$p$);

-- Maker/checker : les CHECK de la migration de schema comparent validated_by a
-- submitted_by. Si submitted_by est NULL, `validated_by <> submitted_by` vaut NULL et la
-- contrainte est satisfaite : une operation sans soumettant identifie pouvait etre
-- validee par n'importe qui. Refus explicite ici.
create or replace function registry.enforce_operation_actors()
returns trigger language plpgsql set search_path = '' as
$$
begin
  if new.status in ('submitted','validated','applied') and new.submitted_by is null then
    raise exception
      'MAKER_CHECKER_VIOLATION: operation en statut % sans soumettant identifie. submitted_by est obligatoire des la soumission.', new.status
      using errcode = 'insufficient_privilege';
  end if;
  if new.status in ('validated','applied') and new.validated_by is null then
    raise exception 'MAKER_CHECKER_VIOLATION: validation sans validateur identifie.'
      using errcode = 'insufficient_privilege';
  end if;
  if new.validated_by is not null and new.validated_by = new.submitted_by then
    raise exception 'MAKER_CHECKER_VIOLATION: le validateur ne peut pas etre le soumettant.'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end
$$;

drop trigger if exists trg_operations_actors on registry.operations;
create trigger trg_operations_actors
  before insert or update on registry.operations
  for each row execute function registry.enforce_operation_actors();

-- ---------------------------------------------------------------------------
-- 10 bis. Lecture technique complementaire pour les helpers d'autorisation
--   app.current_party_ids() lit core.legal_representatives (representation d'une
--   personne morale actionnaire), app.current_account_scope() lit
--   registry.securities_accounts et app.current_undivided_ids() lit
--   registry.undivided_shares. Ces trois tables sont en FORCE RLS : sans GRANT ni policy
--   dedies, les helpers renverraient un tableau vide et TOUTES les policies self-service
--   se fermeraient silencieusement. app_authz_reader est NOLOGIN, n'a aucun droit
--   d'ecriture, et la migration lui retire l'appartenance du role de deploiement en
--   section 19.
-- ---------------------------------------------------------------------------
do $helperread$
declare r record;
begin
  for r in select * from (values ('core','legal_representatives'),
                                 ('registry','securities_accounts'),
                                 ('registry','undivided_shares')) as t(sch, tbl)
  loop
    execute format('grant select on table %I.%I to app_authz_reader', r.sch, r.tbl);
    perform app.ensure_policy(r.sch, r.tbl, format('%s_%s_helper_read', r.sch, r.tbl),
      'select', 'app_authz_reader', $p$true$p$);
  end loop;
end
$helperread$;

-- =====================================================================================
-- 11. SCHEMA dividend — affectation du resultat, distributions, paiements
--     Le beneficiaire reel d'une ligne n'est pas toujours le plein proprietaire :
--     `capacity` distingue FULL_OWNER, USUFRUCTUARY, BARE_OWNER, PLEDGE_CREDITOR et
--     UNDIVIDED_MANDATARY. La portee suit donc beneficiary_party_id, pas le compte seul.
-- =====================================================================================
select app.secure_table('dividend', 'profit_allocations', 'insert, update');
select app.ensure_policy('dividend','profit_allocations','dividend_allocations_read','select','authenticated',
  $p$(select app.has_permission('dividend.distribution.read'))
     or (select app.has_permission('audit.log.read'))$p$);
select app.ensure_policy('dividend','profit_allocations','dividend_allocations_write','insert','app_writer',
  null, $p$true$p$);
select app.ensure_policy('dividend','profit_allocations','dividend_allocations_update','update','app_writer',
  $p$true$p$, $p$true$p$);

select app.secure_table('dividend', 'distributions', 'insert, update');
select app.ensure_policy('dividend','distributions','dividend_distributions_read_staff','select','authenticated',
  $p$(select app.has_permission('dividend.distribution.read'))
     or (select app.has_permission('audit.log.read'))$p$);
-- L'actionnaire voit une distribution des lors qu'il y a un droit.
select app.ensure_policy('dividend','distributions','dividend_distributions_read_own','select','authenticated',
  $p$exists (select 1 from dividend.dividend_lines dl
              where dl.distribution_id = distributions.id
                and dl.beneficiary_party_id in (select unnest(app.current_party_ids())))$p$);
select app.ensure_policy('dividend','distributions','dividend_distributions_write','insert','app_writer',
  null, $p$true$p$);
select app.ensure_policy('dividend','distributions','dividend_distributions_update','update','app_writer',
  $p$true$p$, $p$true$p$);

select app.secure_table('dividend', 'distribution_tranches', 'insert, update');
select app.ensure_policy('dividend','distribution_tranches','dividend_tranches_read','select','authenticated',
  $p$(select app.has_permission('dividend.distribution.read'))
     or (select app.has_permission('audit.log.read'))
     or exists (select 1 from dividend.dividend_lines dl
                 where dl.tranche_id = distribution_tranches.id
                   and dl.beneficiary_party_id in (select unnest(app.current_party_ids())))$p$);
select app.ensure_policy('dividend','distribution_tranches','dividend_tranches_write','insert','app_writer',
  null, $p$true$p$);
select app.ensure_policy('dividend','distribution_tranches','dividend_tranches_update','update','app_writer',
  $p$true$p$, $p$true$p$);

select app.secure_table('dividend', 'dividend_lines', 'insert');
select app.ensure_policy('dividend','dividend_lines','dividend_lines_read_own','select','authenticated',
  $p$beneficiary_party_id in (select unnest(app.current_party_ids()))$p$);
select app.ensure_policy('dividend','dividend_lines','dividend_lines_read_staff','select','authenticated',
  $p$(select app.has_permission('dividend.distribution.read'))
     or (select app.has_permission('audit.log.read'))$p$);
select app.ensure_policy('dividend','dividend_lines','dividend_lines_append','insert','app_writer',
  null, $p$true$p$);

-- Reglements : la colonne de rattachement est `beneficiary_party_id` sur payments et
-- `party_id` sur payment_slips. Les deux tables sont donc traitees separement, sans
-- generique.
select app.secure_table('dividend', 'payments', 'insert, update');
select app.ensure_policy('dividend','payments','dividend_payments_read_own','select','authenticated',
  $p$beneficiary_party_id in (select unnest(app.current_party_ids()))$p$);
select app.ensure_policy('dividend','payments','dividend_payments_read_staff','select','authenticated',
  $p$(select app.has_permission('dividend.distribution.read'))
     or (select app.has_permission('dividend.payment.execute'))
     or (select app.has_permission('audit.log.read'))$p$);
select app.ensure_policy('dividend','payments','dividend_payments_write','insert','app_writer',
  null, $p$true$p$);
select app.ensure_policy('dividend','payments','dividend_payments_update','update','app_writer',
  $p$true$p$, $p$true$p$);

select app.secure_table('dividend', 'payment_slips', 'insert, update');
select app.ensure_policy('dividend','payment_slips','dividend_payment_slips_read_own','select','authenticated',
  $p$party_id in (select unnest(app.current_party_ids()))$p$);
select app.ensure_policy('dividend','payment_slips','dividend_payment_slips_read_staff','select','authenticated',
  $p$(select app.has_permission('dividend.distribution.read'))
     or (select app.has_permission('document.read'))
     or (select app.has_permission('audit.log.read'))$p$);
select app.ensure_policy('dividend','payment_slips','dividend_payment_slips_write','insert','app_writer',
  null, $p$true$p$);
select app.ensure_policy('dividend','payment_slips','dividend_payment_slips_update','update','app_writer',
  $p$true$p$, $p$true$p$);

select app.secure_table('dividend', 'accounting_exports', 'insert, update');
select app.ensure_policy('dividend','accounting_exports','dividend_accounting_exports_read','select','authenticated',
  $p$(select app.has_permission('dividend.export.accounting'))
     or (select app.has_permission('audit.log.read'))$p$);
select app.ensure_policy('dividend','accounting_exports','dividend_accounting_exports_write','insert','app_writer',
  null, $p$exported_by is not null$p$);
select app.ensure_policy('dividend','accounting_exports','dividend_accounting_exports_update','update','app_writer',
  $p$true$p$, $p$approved_by is null or approved_by <> exported_by$p$);

-- =====================================================================================
-- 12. SCHEMA assembly — assemblees generales, scrutin, proces-verbaux
--     Droit de communication de l'art. 526 : borne aux TROIS DERNIERS EXERCICES. La
--     borne est portee par la policy elle-meme, pas par une vue publique optionnelle :
--     le chemin d'acces reel est NestJS en connexion directe apres SET LOCAL ROLE
--     authenticated, il n'emprunte aucune vue de `public`.
-- =====================================================================================

-- Assemblees : lisibles du back-office habilite, et de l'actionnaire convoque, present,
-- ou pour les assemblees closes des trois derniers exercices.
select app.secure_table('assembly', 'meetings', 'insert, update');
select app.ensure_policy('assembly','meetings','assembly_meetings_read_staff','select','authenticated',
  $p$(select app.has_permission('meeting.read'))
     or (select app.has_permission('meeting.manage'))
     or (select app.has_permission('audit.log.read'))$p$);
-- NB : cette policy NE reference PAS assembly.attendance_entries. La policy « art. 526 »
-- de attendance_entries interroge assembly.meetings ; une reference croisee produirait
-- « infinite recursion detected in policy for relation ». Le cycle est coupe ici, du
-- cote le moins couteux : etre convoque suffit a voir l'assemblee.
select app.ensure_policy('assembly','meetings','assembly_meetings_read_shareholder','select','authenticated',
  $p$exists (select 1 from assembly.convocations c
              where c.meeting_id = meetings.id
                and c.party_id in (select unnest(app.current_party_ids())))
     or (meetings.status = 'closed'
         and meetings.fiscal_year_id in (
               select fy.id from core.fiscal_years fy
                where fy.company_id = meetings.company_id
                  and fy.status in ('closed','approved','filed')
                order by fy.closes_on desc
                limit 3))$p$);
select app.ensure_policy('assembly','meetings','assembly_meetings_write','insert','app_writer',
  null, $p$true$p$);
select app.ensure_policy('assembly','meetings','assembly_meetings_update','update','app_writer',
  $p$true$p$, $p$true$p$);

-- Delai de convocation (art. 518) : 15 jours au moins sur premiere convocation, 6 jours
-- au moins sur convocations suivantes. La migration de schema controle le delai a la
-- RECEPTION, convocation par convocation. Ce controle-ci porte sur la DATE D'ENVOI de la
-- campagne : il rend impossible de fixer une assemblee a moins de 15 (ou 6) jours de
-- l'envoi des convocations, avant meme d'avoir une preuve de reception.
create or replace function assembly.enforce_convocation_lead_time()
returns trigger language plpgsql set search_path = '' as
$$
declare v_min integer;
begin
  if new.convocation_sent_on is null then
    if new.status in ('convened','open','closed') then
      raise exception
        'CONVOCATION_NOT_SENT: une assemblee ne peut passer au statut % sans date d''envoi des convocations (art. 518 AUSCGIE).', new.status
        using errcode = 'check_violation';
    end if;
    return new;
  end if;

  v_min := case when new.convocation_rank = 1 then 15 else 6 end;

  if new.scheduled_at::date - new.convocation_sent_on < v_min then
    raise exception
      'CONVOCATION_LEAD_TIME: assemblee prevue le %, convocations envoyees le % : % jours au moins sont exiges sur convocation de rang % (art. 518 AUSCGIE). Ce delai est distinct du droit de communication prealable de l''art. 525.',
      new.scheduled_at::date, new.convocation_sent_on, v_min, new.convocation_rank
      using errcode = 'check_violation';
  end if;
  return new;
end
$$;

drop trigger if exists trg_meetings_convocation_lead_time on assembly.meetings;
create trigger trg_meetings_convocation_lead_time
  before insert or update on assembly.meetings
  for each row execute function assembly.enforce_convocation_lead_time();

comment on function assembly.enforce_convocation_lead_time() is
  'art. 518 : 15 jours au moins avant l''assemblee sur premiere convocation, 6 jours au moins sur convocations suivantes. Regle bloquante et testable ; le rang de convocation est enregistre dans meetings.convocation_rank.';

-- Ordre du jour et resolutions : meme portee que l'assemblee.
do $assemblyagenda$
declare t text;
begin
  foreach t in array array['agenda_items','resolutions','vote_exclusions'] loop
    perform app.secure_table('assembly', t, 'insert, update');
    perform app.ensure_policy('assembly', t, format('assembly_%s_read', t), 'select', 'authenticated',
      $p$(select app.has_permission('meeting.read'))
         or (select app.has_permission('meeting.manage'))
         or (select app.has_permission('audit.log.read'))$p$);
    perform app.ensure_policy('assembly', t, format('assembly_%s_write', t), 'insert', 'app_writer',
      null, $p$true$p$);
    perform app.ensure_policy('assembly', t, format('assembly_%s_update', t), 'update', 'app_writer',
      $p$true$p$, $p$true$p$);
  end loop;
end
$assemblyagenda$;

-- L'actionnaire lit l'ordre du jour et les resolutions des assemblees qu'il peut voir.
select app.ensure_policy('assembly','agenda_items','assembly_agenda_items_read_shareholder','select','authenticated',
  $p$exists (select 1 from assembly.meetings m where m.id = agenda_items.meeting_id)$p$);
select app.ensure_policy('assembly','resolutions','assembly_resolutions_read_shareholder','select','authenticated',
  $p$exists (select 1 from assembly.meetings m where m.id = resolutions.meeting_id)$p$);

-- Convocation individuelle et sa preuve de reception (art. 518).
select app.secure_table('assembly', 'convocations', 'insert, update');
select app.ensure_policy('assembly','convocations','assembly_convocations_read_own','select','authenticated',
  $p$party_id in (select unnest(app.current_party_ids()))$p$);
select app.ensure_policy('assembly','convocations','assembly_convocations_read_staff','select','authenticated',
  $p$(select app.has_permission('meeting.read'))
     or (select app.has_permission('meeting.manage'))
     or (select app.has_permission('audit.log.read'))$p$);
select app.ensure_policy('assembly','convocations','assembly_convocations_write','insert','app_writer',
  null, $p$true$p$);
select app.ensure_policy('assembly','convocations','assembly_convocations_update','update','app_writer',
  $p$true$p$, $p$true$p$);

-- Canal de convocation LEGALE : l'art. 518 enumere limitativement l'insertion dans un
-- journal d'annonces legales, la lettre au porteur contre recepisse, la lettre
-- recommandee avec avis de reception, la telecopie et le courrier electronique sous
-- reserve du consentement ecrit prealable. Le SMS et la notification push n'y figurent
-- PAS : ce sont des canaux de courtoisie, portes par notify.messages, jamais l'unique
-- support d'une convocation. La contrainte CHECK du schema limite deja `channel` a la
-- liste legale ; ce commentaire fixe la doctrine associee.
comment on column assembly.convocations.channel is
  'Canal de convocation LEGALE, limite aux modes de l''art. 518 AUSCGIE : JAL, remise en main propre contre recepisse, lettre recommandee AR, courriel ou telecopie sous consentement ecrit prealable. Le SMS et la notification push relevent de notify.messages (courtoisie) et ne peuvent jamais etre l''unique support d''une convocation.';

-- Procurations (art. 538).
select app.secure_table('assembly', 'proxies', 'insert, update');
select app.ensure_policy('assembly','proxies','assembly_proxies_read_own','select','authenticated',
  $p$principal_party_id in (select unnest(app.current_party_ids()))
     or agent_party_id in (select unnest(app.current_party_ids()))$p$);
select app.ensure_policy('assembly','proxies','assembly_proxies_read_staff','select','authenticated',
  $p$(select app.has_permission('meeting.manage'))
     or (select app.has_permission('meeting.read'))
     or (select app.has_permission('audit.log.read'))$p$);
select app.ensure_policy('assembly','proxies','assembly_proxies_write','insert','app_writer',
  null, $p$principal_party_id <> agent_party_id$p$);
select app.ensure_policy('assembly','proxies','assembly_proxies_update','update','app_writer',
  $p$true$p$, $p$principal_party_id <> agent_party_id$p$);

-- Contraintes REELLES du mandat de representation (art. 538) : un mandat vaut pour une
-- seule assemblee, ou pour deux (une ordinaire et une extraordinaire) tenues le meme
-- jour ou dans un delai de sept jours. La coherence entre le type d'assemblee vise et
-- l'assemblee concernee est verifiee ici.
create or replace function assembly.enforce_proxy_mandate()
returns trigger language plpgsql set search_path = '' as
$$
declare v_d1 date; v_t1 text; v_d2 date; v_t2 text;
begin
  if new.meeting_id is null then
    return new;
  end if;

  select m.scheduled_at::date, m.meeting_type into v_d1, v_t1
    from assembly.meetings m where m.id = new.meeting_id;

  if v_t1 is not null and new.meeting_type_covered <> 'MIXED' and v_t1 <> new.meeting_type_covered then
    raise exception
      'PROXY_SCOPE_MISMATCH: mandat donne pour une assemblee % alors que l''assemblee visee est de type % (art. 538 AUSCGIE).',
      new.meeting_type_covered, v_t1
      using errcode = 'check_violation';
  end if;

  if new.second_meeting_id is not null then
    select m.scheduled_at::date, m.meeting_type into v_d2, v_t2
      from assembly.meetings m where m.id = new.second_meeting_id;

    if v_d2 - v_d1 > 7 or v_d1 - v_d2 > 7 then
      raise exception
        'PROXY_TWO_MEETINGS_WINDOW: un mandat ne peut couvrir deux assemblees que si elles se tiennent le meme jour ou dans un delai de sept jours (art. 538 AUSCGIE). Ecart constate : % jours.',
        abs(v_d2 - v_d1)
        using errcode = 'check_violation';
    end if;

    if v_t1 = v_t2 then
      raise exception
        'PROXY_TWO_MEETINGS_KIND: le mandat double vise UNE assemblee ordinaire ET UNE assemblee extraordinaire, pas deux assemblees de meme nature (art. 538 AUSCGIE).'
        using errcode = 'check_violation';
    end if;
  end if;

  if new.signed_on > v_d1 then
    raise exception 'PROXY_SIGNED_AFTER_MEETING: mandat signe le %, posterieur a l''assemblee du %.',
      new.signed_on, v_d1 using errcode = 'check_violation';
  end if;
  return new;
end
$$;

drop trigger if exists trg_proxies_mandate on assembly.proxies;
create trigger trg_proxies_mandate
  before insert or update on assembly.proxies
  for each row execute function assembly.enforce_proxy_mandate();

comment on function assembly.enforce_proxy_mandate() is
  'Contraintes verifiables de l''art. 538 : coherence entre l''assemblee visee et l''assemblee concernee, mandat double AGO/AGE dans une fenetre de sept jours, anteriorite de la signature. La formule « Bon pour pouvoir » n''est PAS une mention legale OHADA : elle reste un avertissement parametrable par les statuts, jamais un motif de rejet automatique.';

select app.secure_table('assembly', 'proxy_resolutions', 'insert');
select app.ensure_policy('assembly','proxy_resolutions','assembly_proxy_resolutions_read','select','authenticated',
  $p$exists (select 1 from assembly.proxies p
              where p.id = proxy_resolutions.proxy_id
                and (p.principal_party_id in (select unnest(app.current_party_ids()))
                     or p.agent_party_id in (select unnest(app.current_party_ids()))))
     or (select app.has_permission('meeting.manage'))
     or (select app.has_permission('audit.log.read'))$p$);
select app.ensure_policy('assembly','proxy_resolutions','assembly_proxy_resolutions_write','insert','app_writer',
  null, $p$true$p$);

-- FEUILLE DE PRESENCE (art. 532). Elle porte l'identite de chaque actionnaire present ou
-- represente AVEC son nombre d'actions et de voix : c'est une reconstitution complete de
-- la repartition du capital. Elle n'est donc PAS ouverte a tout compte authentifie.
--   - le bureau et le back-office habilite y accedent en permanence ;
--   - l'actionnaire y accede pour les assemblees CLOSES des trois derniers exercices
--     (art. 526), et pour sa propre ligne ;
--   - l'administrateur systeme n'y accede jamais (aucune permission metier seedee).
select app.secure_table('assembly', 'attendance_entries', 'insert, update');
select app.ensure_policy('assembly','attendance_entries','assembly_attendance_read_own','select','authenticated',
  $p$party_id in (select unnest(app.current_party_ids()))
     or principal_party_id in (select unnest(app.current_party_ids()))$p$);
select app.ensure_policy('assembly','attendance_entries','assembly_attendance_read_staff','select','authenticated',
  $p$(select app.has_permission('meeting.manage'))
     or (select app.has_permission('vote.count.official'))
     or (select app.has_permission('vote.recount.verify'))
     or (select app.has_permission('audit.log.read'))$p$);
select app.ensure_policy('assembly','attendance_entries','assembly_attendance_read_art526','select','authenticated',
  $p$(select app.current_shareholder_id()) is not null
     and exists (select 1 from assembly.meetings m
                  where m.id = attendance_entries.meeting_id
                    and m.status = 'closed'
                    and m.fiscal_year_id in (
                          select fy.id from core.fiscal_years fy
                           where fy.company_id = m.company_id
                             and fy.status in ('closed','approved','filed')
                           order by fy.closes_on desc
                           limit 3))$p$);
select app.ensure_policy('assembly','attendance_entries','assembly_attendance_write','insert','app_writer',
  null, $p$true$p$);
select app.ensure_policy('assembly','attendance_entries','assembly_attendance_update','update','app_writer',
  $p$true$p$, $p$true$p$);

-- CERTIFICATION DE LA FEUILLE DE PRESENCE (art. 533 et 534).
--   Seule regle du dispositif dont l'inobservation est expressement sanctionnee par la
--   NULLITE des deliberations. La certification est reservee aux DEUX actionnaires
--   designes scrutateurs de l'assemblee : ni le secretaire, ni le president, ni le
--   secretariat general ne peuvent la porter.
select app.secure_table('assembly', 'attendance_certifications', 'insert');
select app.ensure_policy('assembly','attendance_certifications','assembly_attendance_cert_read','select','authenticated',
  $p$(select app.has_permission('meeting.read'))
     or (select app.has_permission('meeting.manage'))
     or (select app.has_permission('audit.log.read'))
     or scrutineer_party_id in (select unnest(app.current_party_ids()))$p$);
select app.ensure_policy('assembly','attendance_certifications','assembly_attendance_cert_write','insert','app_writer',
  null, $p$true$p$);

create or replace function assembly.enforce_scrutineer_certification()
returns trigger language plpgsql set search_path = '' as
$$
declare v_s1 uuid; v_s2 uuid; v_secretary uuid;
begin
  select m.scrutineer1_party_id, m.scrutineer2_party_id, m.secretary_party_id
    into v_s1, v_s2, v_secretary
    from assembly.meetings m where m.id = new.meeting_id;

  if v_s1 is null or v_s2 is null then
    raise exception
      'BUREAU_INCOMPLETE: le bureau de l''assemblee doit comporter DEUX scrutateurs designes avant toute certification (art. 533 AUSCGIE).'
      using errcode = 'insufficient_privilege';
  end if;

  if new.scrutineer_party_id not in (v_s1, v_s2) then
    raise exception
      'ATTENDANCE_CERTIFICATION_FORBIDDEN: la feuille de presence est certifiee sincere et veritable par les DEUX SCRUTATEURS designes (art. 533 et 534 AUSCGIE). Le secretaire et le secretariat general ne peuvent pas la certifier : l''omission de cette formalite entraine la NULLITE des deliberations.'
      using errcode = 'insufficient_privilege';
  end if;

  if new.scrutineer_party_id = v_secretary then
    raise exception
      'ATTENDANCE_CERTIFICATION_FORBIDDEN: le secretaire de seance ne peut pas etre scrutateur certificateur (art. 533 AUSCGIE).'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end
$$;

drop trigger if exists trg_attendance_certifications_scrutineer on assembly.attendance_certifications;
create trigger trg_attendance_certifications_scrutineer
  before insert on assembly.attendance_certifications
  for each row execute function assembly.enforce_scrutineer_certification();

select app.secure_table('assembly', 'quorum_computations', 'insert');
select app.ensure_policy('assembly','quorum_computations','assembly_quorum_read','select','authenticated',
  $p$(select app.current_shareholder_id()) is not null
     or (select app.has_permission('meeting.read'))
     or (select app.has_permission('meeting.manage'))
     or (select app.has_permission('audit.log.read'))$p$);
select app.ensure_policy('assembly','quorum_computations','assembly_quorum_write','insert','app_writer',
  null, $p$true$p$);

-- URNE. Le schema livre ne porte AUCUNE identite sur assembly.ballots : seulement un
-- voter_token. La correspondance bulletin <-> emargement vit dans une table SEPAREE,
-- assembly.ballot_identities, presente uniquement pour les resolutions NON secretes.
-- Le secret du vote est donc structurel, pas declaratif.
--   Lecture des bulletins : uniquement APRES cloture du scrutin, et jamais en mode
--   secret. Les resultats agreges restent lisibles de tous.
select app.secure_table('assembly', 'ballots', 'insert');
select app.ensure_policy('assembly','ballots','assembly_ballots_read_after_close','select','authenticated',
  $p$((select app.has_permission('vote.count.official'))
      or (select app.has_permission('vote.recount.verify'))
      or (select app.has_permission('audit.log.read')))
     and exists (select 1 from assembly.resolutions r
                  where r.id = ballots.resolution_id
                    and r.status in ('closed','adopted','rejected')
                    and not r.secret_ballot)$p$);
select app.ensure_policy('assembly','ballots','assembly_ballots_append','insert','app_writer',
  null, $p$true$p$);

select app.secure_table('assembly', 'ballot_identities', 'insert');
select app.ensure_policy('assembly','ballot_identities','assembly_ballot_identities_read','select','authenticated',
  $p$((select app.has_permission('vote.count.official'))
      or (select app.has_permission('vote.recount.verify'))
      or (select app.has_permission('audit.log.read')))
     and exists (select 1 from assembly.resolutions r
                  where r.id = ballot_identities.resolution_id
                    and r.status in ('closed','adopted','rejected')
                    and not r.secret_ballot)$p$);
select app.ensure_policy('assembly','ballot_identities','assembly_ballot_identities_append','insert','app_writer',
  null, $p$true$p$);

-- Garde-fou du secret : aucune ligne de correspondance ne peut exister pour une
-- resolution en scrutin secret.
create or replace function assembly.forbid_secret_ballot_identity()
returns trigger language plpgsql set search_path = '' as
$$
declare v_secret boolean;
begin
  select r.secret_ballot into v_secret
    from assembly.resolutions r where r.id = new.resolution_id;
  if coalesce(v_secret, false) then
    raise exception
      'SECRET_BALLOT_IDENTITY_FORBIDDEN: une resolution en scrutin secret ne peut porter aucune correspondance bulletin <-> emargement. L''anti-double-vote est assure par l''unicite de l''emargement, pas par l''identification du bulletin.'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end
$$;

drop trigger if exists trg_ballot_identities_secret on assembly.ballot_identities;
create trigger trg_ballot_identities_secret
  before insert on assembly.ballot_identities
  for each row execute function assembly.forbid_secret_ballot_identity();

-- Resultats agreges par resolution : lisibles de tout actionnaire et du back-office.
select app.secure_table('assembly', 'resolution_results', 'insert');
select app.ensure_policy('assembly','resolution_results','assembly_results_read','select','authenticated',
  $p$(select app.current_shareholder_id()) is not null
     or (select app.has_permission('meeting.read'))
     or (select app.has_permission('meeting.manage'))
     or (select app.has_permission('audit.log.read'))$p$);
select app.ensure_policy('assembly','resolution_results','assembly_results_write','insert','app_writer',
  null, $p$true$p$);

select app.secure_table('assembly', 'technical_incidents', 'insert, update');
select app.ensure_policy('assembly','technical_incidents','assembly_incidents_read','select','authenticated',
  $p$(select app.has_permission('meeting.read'))
     or (select app.has_permission('meeting.manage'))
     or (select app.has_permission('audit.log.read'))
     or (select app.current_shareholder_id()) = any (affected_party_ids)$p$);
select app.ensure_policy('assembly','technical_incidents','assembly_incidents_write','insert','app_writer',
  null, $p$true$p$);
select app.ensure_policy('assembly','technical_incidents','assembly_incidents_update','update','app_writer',
  $p$true$p$, $p$true$p$);

-- PROCES-VERBAUX. Les brouillons sont reserves a la redaction et a l'audit ; les PV
-- SIGNES sont ouverts a l'actionnaire dans la limite des trois derniers exercices
-- (art. 526).
select app.secure_table('assembly', 'minutes', 'insert, update');
select app.ensure_policy('assembly','minutes','assembly_minutes_read_staff','select','authenticated',
  $p$(select app.has_permission('meeting.manage'))
     or (select app.has_permission('meeting.minutes.sign'))
     or (select app.has_permission('meeting.read'))
     or (select app.has_permission('audit.log.read'))$p$);
select app.ensure_policy('assembly','minutes','assembly_minutes_read_art526','select','authenticated',
  $p$(select app.current_shareholder_id()) is not null
     and minutes.status in ('signed','archived')
     and exists (select 1 from assembly.meetings m
                  where m.id = minutes.meeting_id
                    and m.fiscal_year_id in (
                          select fy.id from core.fiscal_years fy
                           where fy.company_id = m.company_id
                             and fy.status in ('closed','approved','filed')
                           order by fy.closes_on desc
                           limit 3))$p$);
select app.ensure_policy('assembly','minutes','assembly_minutes_write','insert','app_writer',
  null, $p$true$p$);
select app.ensure_policy('assembly','minutes','assembly_minutes_update','update','app_writer',
  $p$status in ('draft','ready')$p$, $p$true$p$);

select app.secure_table('assembly', 'minutes_signatures', 'insert');
select app.ensure_policy('assembly','minutes_signatures','assembly_minutes_signatures_read','select','authenticated',
  $p$(select app.has_permission('meeting.read'))
     or (select app.has_permission('meeting.manage'))
     or (select app.has_permission('audit.log.read'))
     or party_id in (select unnest(app.current_party_ids()))$p$);
select app.ensure_policy('assembly','minutes_signatures','assembly_minutes_signatures_write','insert','app_writer',
  null, $p$true$p$);

-- Immuabilite du PV signe (art. 135 : etabli, signe, archive, sans blanc ni alteration).
-- La colonne de statut est verifiee explicitement AVANT la creation du trigger : sans
-- cette verification, PL/pgSQL ne resoudrait `old.status` qu'a l'execution et le premier
-- UPDATE reel echouerait avec « record "old" has no field ». Fail closed, pas un NOTICE.
do $minutes$
begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'assembly' and table_name = 'minutes'
                    and column_name = 'status') then
    raise exception
      'MINUTES_IMMUTABILITY_UNAVAILABLE: assembly.minutes.status absente, le garde-fou d''immuabilite du PV signe (art. 135 AUSCGIE) ne peut pas etre pose.'
      using errcode = 'undefined_column';
  end if;

  execute $ddl$
    create or replace function assembly.forbid_signed_minutes_mutation()
    returns trigger language plpgsql set search_path = '' as
    $fn$
    begin
      if tg_op = 'DELETE' then
        raise exception 'MINUTES_IMMUTABLE: un proces-verbal ne peut pas etre supprime (art. 135 AUSCGIE).'
          using errcode = 'restrict_violation';
      end if;
      if old.status in ('signed','archived') then
        raise exception 'MINUTES_IMMUTABLE: proces-verbal en statut %, modification interdite (art. 135 AUSCGIE). Corriger par un PV rectificatif versionne.', old.status
          using errcode = 'restrict_violation';
      end if;
      return new;
    end
    $fn$;
  $ddl$;

  execute 'drop trigger if exists trg_minutes_immutable on assembly.minutes';
  execute 'create trigger trg_minutes_immutable
             before update or delete on assembly.minutes
             for each row execute function assembly.forbid_signed_minutes_mutation()';
end
$minutes$;

-- Cloture du PV : impossible tant que la feuille de presence n'est pas certifiee par
-- DEUX scrutateurs distincts (art. 534, nullite) et tant qu'une des dix mentions de
-- l'art. 535 est vide.
create or replace function assembly.enforce_minutes_completeness()
returns trigger language plpgsql set search_path = '' as
$$
declare v_certifications integer; v_missing text[] := '{}';
begin
  if new.status not in ('signed','archived') then
    return new;
  end if;

  select count(distinct ac.scrutineer_party_id) into v_certifications
    from assembly.attendance_certifications ac
   where ac.meeting_id = new.meeting_id;

  if v_certifications < 2 then
    raise exception
      'ATTENDANCE_NOT_CERTIFIED: % certification(s) de scrutateur sur 2 exigees. Le proces-verbal ne peut pas etre cloture : l''art. 534 AUSCGIE sanctionne expressement par la NULLITE des deliberations le defaut de certification de la feuille de presence par les scrutateurs.',
      v_certifications
      using errcode = 'insufficient_privilege';
  end if;

  -- Les dix mentions de l'art. 535. Date, lieu et nature de l'assemblee, ordre du jour,
  -- texte des resolutions et resultat des votes sont derives des tables dediees ; les
  -- mentions redactionnelles sont portees par les colonnes ci-dessous.
  if coalesce(btrim(new.convocation_mode), '')    = '' then v_missing := v_missing || 'mode de convocation'; end if;
  if coalesce(btrim(new.bureau_composition), '')  = '' then v_missing := v_missing || 'composition du bureau'; end if;
  if coalesce(btrim(new.quorum_statement), '')    = '' then v_missing := v_missing || 'quorum'; end if;
  if coalesce(btrim(new.documents_presented), '') = '' then v_missing := v_missing || 'documents et rapports presentes'; end if;
  if coalesce(btrim(new.debates_summary), '')     = '' then v_missing := v_missing || 'resume des debats'; end if;
  if coalesce(btrim(new.body), '')                = '' then v_missing := v_missing || 'texte des resolutions'; end if;

  if exists (select 1 from assembly.technical_incidents ti where ti.meeting_id = new.meeting_id)
     and coalesce(btrim(new.incidents_statement), '') = '' then
    v_missing := v_missing || 'incidents techniques (art. 535 al. 3)';
  end if;

  if not exists (select 1 from assembly.resolution_results rr
                  join assembly.resolutions r on r.id = rr.resolution_id
                 where r.meeting_id = new.meeting_id) then
    v_missing := v_missing || 'resultat des votes par resolution';
  end if;

  if array_length(v_missing, 1) is not null then
    raise exception
      'MINUTES_INCOMPLETE: mention(s) obligatoire(s) de l''art. 535 AUSCGIE manquante(s) : %.',
      array_to_string(v_missing, ', ')
      using errcode = 'check_violation';
  end if;
  return new;
end
$$;

drop trigger if exists trg_minutes_completeness on assembly.minutes;
create trigger trg_minutes_completeness
  before insert or update on assembly.minutes
  for each row execute function assembly.enforce_minutes_completeness();

comment on function assembly.enforce_minutes_completeness() is
  'Cloture d''un PV : deux certifications de scrutateurs distincts (art. 533, 534) et les dix mentions de l''art. 535, dont les incidents techniques de l''art. 535 al. 3 en cas de participation a distance.';

-- =====================================================================================
-- 13. SCHEMA docs — referentiel documentaire et exports de masse
-- =====================================================================================
select app.secure_table('docs', 'documents', 'insert, update');
select app.ensure_policy('docs','documents','docs_documents_read_own','select','authenticated',
  $p$party_id in (select unnest(app.current_party_ids())) and scan_status = 'clean' and deleted_at is null$p$);
select app.ensure_policy('docs','documents','docs_documents_read_corporate','select','authenticated',
  $p$party_id is null
     and scan_status = 'clean'
     and deleted_at is null
     and (select app.current_shareholder_id()) is not null$p$);
select app.ensure_policy('docs','documents','docs_documents_read_staff','select','authenticated',
  $p$(select app.has_permission('document.read'))$p$);
select app.ensure_policy('docs','documents','docs_documents_write','insert','app_writer',
  null, $p$true$p$);
select app.ensure_policy('docs','documents','docs_documents_update','update','app_writer',
  $p$true$p$, $p$true$p$);

select app.secure_table('docs', 'document_accesses', 'insert');
select app.ensure_policy('docs','document_accesses','docs_document_accesses_read','select','authenticated',
  $p$user_id = (select app.current_account_id())
     or ((select app.has_permission('audit.log.read')) and (select app.is_aal2()))$p$);
select app.ensure_policy('docs','document_accesses','docs_document_accesses_append','insert','app_writer',
  null, $p$true$p$);

-- L'export de masse est le risque n.1 d'exfiltration : demande motivee, validation par
-- un second profil habilite, execution asynchrone, URL signee courte, marquage canari.
select app.secure_table('docs', 'export_requests', 'insert, update');
select app.ensure_policy('docs','export_requests','docs_export_requests_read','select','authenticated',
  $p$requested_by = (select app.current_account_id())
     or (select app.has_permission('export.mass.approve'))
     or (select app.has_permission('audit.log.read'))$p$);
select app.ensure_policy('docs','export_requests','docs_export_requests_write','insert','app_writer',
  null, $p$requested_by = (select app.current_account_id())
          and btrim(coalesce(justification, '')) <> ''$p$);
select app.ensure_policy('docs','export_requests','docs_export_requests_update','update','app_writer',
  $p$true$p$, $p$approved_by is null or approved_by <> requested_by$p$);

-- =====================================================================================
-- 14. SCHEMA notify — notifications de courtoisie
--     A ne jamais confondre avec la convocation legale (assembly.convocations) : le SMS
--     et la notification push ne figurent pas parmi les modes de l'art. 518.
-- =====================================================================================
select app.secure_table('notify', 'templates', 'insert, update');
select app.ensure_policy('notify','templates','notify_templates_read','select','authenticated',
  $p$(select app.has_permission('notify.message.send'))
     or (select app.has_permission('meeting.manage'))
     or (select app.has_permission('audit.log.read'))$p$);
select app.ensure_policy('notify','templates','notify_templates_write','insert','app_writer',
  null, $p$true$p$);
select app.ensure_policy('notify','templates','notify_templates_update','update','app_writer',
  $p$true$p$, $p$true$p$);

select app.secure_table('notify', 'preferences', 'insert, update');
select app.ensure_policy('notify','preferences','notify_preferences_read_own','select','authenticated',
  $p$party_id in (select unnest(app.current_party_ids()))$p$);
select app.ensure_policy('notify','preferences','notify_preferences_read_staff','select','authenticated',
  $p$(select app.has_permission('notify.message.send'))
     or (select app.has_permission('audit.log.read'))$p$);
select app.ensure_policy('notify','preferences','notify_preferences_write','insert','app_writer',
  null, $p$true$p$);
select app.ensure_policy('notify','preferences','notify_preferences_update','update','app_writer',
  $p$true$p$, $p$true$p$);

select app.secure_table('notify', 'messages', 'insert, update');
select app.ensure_policy('notify','messages','notify_messages_read_own','select','authenticated',
  $p$recipient_party_id in (select unnest(app.current_party_ids()))
     or recipient_user_id = (select app.current_account_id())$p$);
select app.ensure_policy('notify','messages','notify_messages_read_staff','select','authenticated',
  $p$(select app.has_permission('notify.message.send'))
     or (select app.has_permission('notify.message.replay'))
     or (select app.has_permission('meeting.manage'))
     or (select app.has_permission('audit.log.read'))$p$);
select app.ensure_policy('notify','messages','notify_messages_write','insert','app_writer',
  null, $p$true$p$);
select app.ensure_policy('notify','messages','notify_messages_update','update','app_writer',
  $p$true$p$, $p$true$p$);

select app.secure_table('notify', 'delivery_events', 'insert');
select app.ensure_policy('notify','delivery_events','notify_delivery_events_read','select','authenticated',
  $p$exists (select 1 from notify.messages m
              where m.id = delivery_events.message_id
                and (m.recipient_party_id in (select unnest(app.current_party_ids()))
                     or m.recipient_user_id = (select app.current_account_id())))
     or (select app.has_permission('notify.message.send'))
     or (select app.has_permission('audit.log.read'))$p$);
select app.ensure_policy('notify','delivery_events','notify_delivery_events_append','insert','app_writer',
  null, $p$true$p$);

-- =====================================================================================
-- 15. SCHEMA audit — journaux immuables
--     Lecture reservee au commissaire aux comptes et au responsable conformite.
--     L'administrateur systeme n'a AUCUN droit ici : c'est la contre-mesure principale
--     contre la menace interne T5. Ecriture : app_writer, en INSERT seul.
-- =====================================================================================
select app.secure_table('audit', 'events',        'insert');
select app.secure_table('audit', 'login_events',  'insert');
select app.secure_table('audit', 'chain_anchors', 'insert');

select app.ensure_policy('audit','events','audit_events_read','select','authenticated',
  $p$(select app.has_permission('audit.log.read')) and (select app.is_aal2())$p$);
-- Predicat reel a l'insertion : l'acteur declare doit etre l'acteur reel (ou NULL pour un
-- batch), et l'horodatage doit etre celui de l'ecriture. Un evenement forge et antidate
-- est refuse en base, pas seulement par convention applicative.
select app.ensure_policy('audit','events','audit_events_append','insert','app_writer',
  null, $p$(actor_user_id is null or actor_user_id = (select app.current_user_id()))
          and occurred_at between now() - interval '5 seconds' and now() + interval '5 seconds'$p$);

select app.ensure_policy('audit','login_events','audit_login_events_read_own','select','authenticated',
  $p$user_id = (select app.current_account_id())
     or user_id = (select app.current_user_id())$p$);
select app.ensure_policy('audit','login_events','audit_login_events_read_staff','select','authenticated',
  $p$(select app.has_permission('audit.log.read')) and (select app.is_aal2())$p$);
select app.ensure_policy('audit','login_events','audit_login_events_append','insert','app_writer',
  null, $p$true$p$);

-- Les ancres (racine de Merkle signee, publiee en stockage WORM) sont deliberement
-- lisibles par TOUT compte authentifie, administrateur systeme compris : c'est
-- precisement ce qui rend la preuve d'integrite verifiable par n'importe qui, y compris
-- contre l'exploitant. Elles ne contiennent aucune donnee nominative.
select app.ensure_policy('audit','chain_anchors','audit_chain_anchors_read','select','authenticated',
  $p$(select app.current_user_id()) is not null$p$);
select app.ensure_policy('audit','chain_anchors','audit_chain_anchors_append','insert','app_writer',
  null, $p$true$p$);

-- Immuabilite au niveau des PRIVILEGES, en plus des triggers app.forbid_mutation()
-- deja poses par la migration de schema.
do $auditrevoke$
declare t text; v_roles text;
begin
  select string_agg(quote_ident(rolname), ', ') into v_roles
    from pg_roles
   where rolname in ('anon','authenticated','service_role','app_backend','app_writer','app_authz_reader');

  foreach t in array array['events','login_events','chain_anchors'] loop
    execute format('revoke update, delete, truncate on audit.%I from public', t);
    if v_roles is not null then
      execute format('revoke update, delete, truncate on audit.%I from %s', t, v_roles);
    end if;
  end loop;
end
$auditrevoke$;

-- Partitionnement declaratif de audit.events par annee : ENABLE / FORCE RLS ne se
-- propagent PAS aux partitions, et les policies du parent ne s'appliquent qu'aux
-- requetes adressees au parent. Toute partition doit donc etre securisee a sa creation.
create or replace function audit.create_events_partition(p_year integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_name text := format('events_%s', p_year);
begin
  if to_regclass(format('audit.%I', v_name)) is null then
    execute format(
      'create table audit.%I partition of audit.events for values from (%L) to (%L)',
      v_name,
      make_timestamptz(p_year, 1, 1, 0, 0, 0),
      make_timestamptz(p_year + 1, 1, 1, 0, 0, 0));
  end if;

  perform app.secure_table('audit', v_name, 'insert');
  perform app.ensure_policy('audit', v_name, format('audit_%s_read', v_name), 'select', 'authenticated',
    $p$(select app.has_permission('audit.log.read')) and (select app.is_aal2())$p$);
  perform app.ensure_policy('audit', v_name, format('audit_%s_append', v_name), 'insert', 'app_writer',
    null, $p$true$p$);
  execute format('revoke update, delete, truncate on audit.%I from public', v_name);
end
$$;

comment on function audit.create_events_partition(integer) is
  'Unique voie de creation d''une partition annuelle de audit.events. Pose systematiquement ENABLE + FORCE RLS, les REVOKE et les policies : une partition creee a la main echapperait au controle final et rendrait le journal lisible en clair.';

revoke all on function audit.create_events_partition(integer) from public, anon, authenticated;

-- =====================================================================================
-- 16. STORAGE
--     Tous les buckets sont prives. Les policies portent sur le premier segment de
--     chemin = identifiant de partie. Les pieces d'identite ne sont JAMAIS servies par
--     URL signee : proxy NestJS avec re-verification d'autorisation et journalisation
--     dans docs.document_accesses.
--
--     LIMITE ASSUMEE : storage.objects appartient a supabase_storage_admin et n'est PAS
--     en FORCE ROW LEVEL SECURITY. Son proprietaire contourne donc ces policies. La
--     mesure compensatoire est organisationnelle (acces au projet Supabase sous
--     break-glass, journalisation, export SIEM) et doit rester ecrite comme telle.
-- =====================================================================================
do $storage$
begin
  if to_regclass('storage.objects') is null then
    raise notice 'storage.objects absent (instance locale sans Storage) : policies Storage ignorees.';
    return;
  end if;

  -- Une policy n'accorde aucun privilege : sans ces GRANT, le pipeline de quarantaine
  -- ne peut rien ecrire.
  execute 'grant select, insert on table storage.objects to app_writer';
  execute 'grant select on table storage.objects to authenticated';

  if to_regclass('storage.buckets') is not null then
    execute 'grant select on table storage.buckets to authenticated, app_writer';
    -- Aucun bucket public, jamais. Idempotent.
    execute $upd$update storage.buckets set public = false where public$upd$;
  end if;

  execute 'drop policy if exists "shareholder reads own documents" on storage.objects';
  execute $pol$
    create policy "shareholder reads own documents"
      on storage.objects for select to authenticated
      using (
        bucket_id = 'documents'
        and ((storage.foldername(name))[1])::uuid in (select unnest(app.current_party_ids()))
      )
  $pol$;

  execute 'drop policy if exists "staff reads documents" on storage.objects';
  execute $pol$
    create policy "staff reads documents"
      on storage.objects for select to authenticated
      using (
        bucket_id = 'documents'
        and (select app.has_permission('document.read'))
        and (select app.is_aal2())
      )
  $pol$;

  -- Trois policies distinctes, nommees d'apres leur bucket reel. Le pipeline antivirus
  -- ne peut supprimer que dans la quarantaine ; il ne peut jamais effacer une piece
  -- d'identite ni un document promu (le PITR Supabase ne couvre pas Storage).
  execute 'drop policy if exists "quarantine writer only" on storage.objects';

  execute 'drop policy if exists "writer manages quarantine" on storage.objects';
  execute $pol$
    create policy "writer manages quarantine"
      on storage.objects for all to app_writer
      using (bucket_id = 'quarantine')
      with check (bucket_id = 'quarantine')
  $pol$;

  execute 'drop policy if exists "writer appends documents" on storage.objects';
  execute $pol$
    create policy "writer appends documents"
      on storage.objects for insert to app_writer
      with check (bucket_id = 'documents')
  $pol$;

  execute 'drop policy if exists "writer reads documents" on storage.objects';
  execute $pol$
    create policy "writer reads documents"
      on storage.objects for select to app_writer
      using (bucket_id in ('documents','identity'))
  $pol$;

  execute 'drop policy if exists "writer appends identity" on storage.objects';
  execute $pol$
    create policy "writer appends identity"
      on storage.objects for insert to app_writer
      with check (bucket_id = 'identity')
  $pol$;

  -- Aucune policy sur le bucket 'identity' pour authenticated : acces exclusivement par
  -- proxy NestJS journalise.
end
$storage$;

-- =====================================================================================
-- 17. PRIVILEGES PAR DEFAUT SUR LES OBJETS FUTURS
--     ALTER DEFAULT PRIVILEGES sans clause FOR ROLE ne s'applique qu'aux objets crees
--     par le role courant. La clause est donc posee explicitement pour chaque role
--     susceptible de creer des objets. Ce n'est qu'une ceinture : la vraie protection
--     contre l'erosion est le bloc de controle final (section 18) rejoue en CI apres
--     TOUTES les migrations.
-- =====================================================================================
-- Vues et vues materialisees : la RLS ne s'y applique PAS. Une vue s'execute par defaut
-- avec les droits de son proprietaire (`security_invoker` desactive) ; le proprietaire
-- des migrations est BYPASSRLS sur Supabase. Une vue de schema metier accessible a
-- `authenticated` contournerait donc l'integralite des policies ci-dessus. Elles sont
-- revoquees en bloc, et le controle final refuse toute reapparition d'un droit.
do $views$
declare r record;
begin
  for r in
    select n.nspname, c.relname
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where c.relkind in ('v','m')
       and n.nspname = any (app.business_schemas())
  loop
    execute format('revoke all on %I.%I from public, anon, authenticated', r.nspname, r.relname);
  end loop;
end
$views$;

do $defpriv$
declare s text; r text;
begin
  foreach s in array app.business_schemas() loop
    foreach r in array array['postgres','supabase_admin','app_writer','app_authz_reader'] loop
      if exists (select 1 from pg_roles where rolname = r) then
        execute format('alter default privileges for role %I in schema %I revoke all on tables    from public, anon, authenticated', r, s);
        execute format('alter default privileges for role %I in schema %I revoke all on sequences from public, anon, authenticated', r, s);
        execute format('alter default privileges for role %I in schema %I revoke all on functions from public, anon', r, s);
      end if;
    end loop;
  end loop;
end
$defpriv$;

-- =====================================================================================
-- 18. CONTROLE FINAL — fail closed
--     Echoue la migration si :
--       a. un schema metier attendu ne contient aucune table (liste desynchronisee) ;
--       b. une table ou une PARTITION d'un schema metier n'a pas RLS activee ET forcee ;
--       c. une table n'a aucune policy, ou aucune policy de lecture ;
--       d. un role capable de LOGIN est membre de app_writer ;
--       e. un droit residuel subsiste pour anon.
--     Ce meme bloc est rejoue en CI par le test pgTAP rls_coverage.sql APRES toutes les
--     migrations : une migration ulterieure creant une table non protegee fait rougir la
--     CI, pas seulement celle-ci.
-- =====================================================================================
do $control$
declare
  v_missing  text;
  v_empty    text;
  v_login    text;
  v_anon     integer;
  v_views    text;
  v_secdef   text;
begin
  -- a. schemas vides
  select string_agg(s, ', ')
    into v_empty
    from unnest(app.business_schemas()) s
   where not exists (
     select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = s and c.relkind in ('r','p'));

  if v_empty is not null then
    raise exception
      'RLS_COVERAGE_FAILURE: schema(s) metier sans aucune table : %. La liste app.business_schemas() est desynchronisee du schema reel.', v_empty
      using errcode = 'raise_exception';
  end if;

  -- b + c. couverture RLS, tables ET partitions
  select string_agg(format('%s.%s (%s)', n.nspname, c.relname,
           case
             when not c.relrowsecurity      then 'RLS desactivee'
             when not c.relforcerowsecurity then 'FORCE RLS absent'
             when not exists (select 1 from pg_policies p
                               where p.schemaname = n.nspname and p.tablename = c.relname)
                                            then 'aucune policy'
             else 'aucune policy de lecture'
           end), e'\n  ')
    into v_missing
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
   where c.relkind in ('r','p')
     and n.nspname = any (app.business_schemas())
     and (
          not c.relrowsecurity
       or not c.relforcerowsecurity
       or not exists (select 1 from pg_policies p
                       where p.schemaname = n.nspname and p.tablename = c.relname)
       or not exists (select 1 from pg_policies p
                       where p.schemaname = n.nspname and p.tablename = c.relname
                         and p.cmd in ('SELECT','ALL'))
     );

  if v_missing is not null then
    raise exception E'RLS_COVERAGE_FAILURE: tables metier non protegees :\n  %', v_missing
      using errcode = 'raise_exception';
  end if;

  -- d. aucun role capable de LOGIN ne doit pouvoir endosser app_writer
  select string_agg(r.rolname, ', ')
    into v_login
    from pg_auth_members m
    join pg_roles r on r.oid = m.member
    join pg_roles w on w.oid = m.roleid
   where w.rolname = 'app_writer'
     and r.rolcanlogin;

  if v_login is not null then
    raise exception
      'WRITER_ROLE_REACHABLE: role(s) capable(s) de LOGIN membre(s) de app_writer : %. Un SET ROLE depuis la connexion applicative contournerait toutes les fonctions SECURITY DEFINER.', v_login
      using errcode = 'insufficient_privilege';
  end if;

  -- e. aucun droit residuel pour anon
  select count(*) into v_anon
    from information_schema.role_table_grants g
   where g.grantee = 'anon'
     and g.table_schema = any (app.business_schemas());

  if v_anon > 0 then
    raise exception 'ANON_RESIDUAL_GRANTS: % privilege(s) residuel(s) accorde(s) a anon sur les schemas metier.', v_anon
      using errcode = 'insufficient_privilege';
  end if;

  -- f. aucune vue de schema metier accessible sans security_invoker
  select string_agg(format('%s.%s', n.nspname, c.relname), ', ')
    into v_views
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
   where c.relkind in ('v','m')
     and n.nspname = any (app.business_schemas() || array['public'])
     and has_table_privilege('authenticated', c.oid, 'select')
     and not coalesce(
           (select o = 'security_invoker=true'
              from unnest(coalesce(c.reloptions, '{}')) o
             where o like 'security_invoker=%'
             limit 1), false);

  if v_views is not null then
    raise exception
      'VIEW_BYPASSES_RLS: vue(s) lisible(s) par authenticated sans security_invoker : %. Une vue s''execute avec les droits de son proprietaire et contourne toutes les policies.', v_views
      using errcode = 'insufficient_privilege';
  end if;

  -- g. aucun SECURITY DEFINER du schema `app` sans search_path fixe
  select string_agg(p.proname, ', ')
    into v_secdef
    from pg_proc p
   where p.pronamespace = 'app'::regnamespace
     and p.prosecdef
     and p.proconfig is null;

  if v_secdef is not null then
    raise exception
      'SECDEF_WITHOUT_SEARCH_PATH: fonction(s) SECURITY DEFINER sans SET search_path dans le schema app : %. Detournement possible par un schema temporaire.', v_secdef
      using errcode = 'insufficient_privilege';
  end if;
end
$control$;

-- ---------------------------------------------------------------------------
-- 19. Retrait de l'appartenance temporaire a app_authz_reader
--     Le role de deploiement n'en avait besoin que pour transferer la propriete des
--     helpers (section 3). Il ne doit pas conserver une voie d'acces permanente en
--     lecture aux tables d'habilitation. Le rejeu de la migration la re-accorde puis la
--     retire : l'idempotence est preservee.
-- ---------------------------------------------------------------------------
do $unmember$
begin
  execute format('revoke app_authz_reader from %I', current_user);
end
$unmember$;

-- =====================================================================================
-- ANOMALIES OUVERTES PAR CE FICHIER (a traiter hors de sa zone de propriete)
--
--   ANO-2026-001 (architecte-donnees) — replier le complement de catalogue de la
--     section 5 dans le seed de 20260722000001, pour que la matrice roles x permissions
--     reste portee par un seul fichier.
--
--   ANO-2026-002 (architecte-donnees) — core.bank_accounts.holder_name et
--     core.tax_profiles.tax_id sont stockes EN CLAIR alors que la section 6.2 du
--     document de securite les classe en donnees a chiffrer. Ajouter les colonnes
--     chiffrees et l'index aveugle, puis migrer.
--
--   ANO-2026-003 (architecte-donnees) — core.bank_accounts.account_bidx n'a aucun index
--     UNIQUE : la detection de doublon de RIB annoncee comme controle LBC/FT n'est pas
--     techniquement en place. Poser
--     `create unique index on core.bank_accounts (account_bidx) where deleted_at is null`.
--
--   ANO-2026-004 (architecte-donnees) — assembly.proxies porte la contrainte
--     `proxies_mandate_form check (status <> 'validated' or bon_pour_pouvoir)`. La
--     formule « Bon pour pouvoir » est une convention de redaction heritee du droit civil
--     francais, pas une mention legale de l'art. 538 AUSCGIE : ce controle bloquant
--     rejette des procurations valables et fausse le quorum. La contrainte doit devenir
--     un avertissement parametrable par les statuts.
--
--   ANO-2026-005 (architecte-donnees) — assembly.agenda_items.origin documente une
--     echelle degressive « 5 %, 3 % ou 0,50 % du capital selon son montant » pour
--     l'inscription d'un projet de resolution. C'est une regle de droit francais
--     (art. R.225-71 du code de commerce). L'art. 520 AUSCGIE retient un SEUIL UNIQUE de
--     5 % du capital social. Corriger le commentaire et le moteur d'AG.
--
--   ANO-2026-006 (architecte-donnees) — le commentaire de
--     assembly.attendance_certifications affirme que les art. 532 et 533 ne rendent les
--     deliberations qu'« annulables ». Cette gradation n'existe pas dans l'AUSCGIE :
--     l'art. 534 prevoit expressement la nullite, et hors disposition expresse la
--     nullite ne peut pas etre prononcee (art. 244). Supprimer la comparaison.
--
--   ANO-2026-008 (architecte-donnees) — audit.events n'est PAS une table partitionnee
--     dans le schema livre. audit.create_events_partition() est donc pour l'instant une
--     utilite inerte : elle ne pourra s'executer qu'une fois audit.events convertie en
--     table partitionnee par RANGE sur occurred_at. Tant que la conversion n'est pas
--     faite, la retention de 24 mois en ligne annoncee par la section 7.7 du document de
--     securite n'est pas outillee.
--
--   ANO-2026-007 (architecte-donnees) — il n'existe aucune table de parametres
--     d'exploitation : les seuils de seconde validation (montant de dividendes,
--     pourcentage du capital, taille d'export) et le drapeau de mode maintenance n'ont
--     pas de support. app.is_maintenance_mode() lit un GUC de session et renvoie false
--     par defaut : le mode maintenance ne peut donc etre ni active durablement ni
--     verifie. Creer une table `core.operational_parameters` versionnee, append-only,
--     sous maker/checker, et rebrancher le helper dessus.
-- -------------------------------------------------------------------------------------
-- Verification post-migration (a executer manuellement) :
--
--   select n.nspname, c.relname, c.relkind, c.relrowsecurity, c.relforcerowsecurity,
--          (select count(*) from pg_policies p
--            where p.schemaname = n.nspname and p.tablename = c.relname) as policies
--     from pg_class c join pg_namespace n on n.oid = c.relnamespace
--    where c.relkind in ('r','p') and n.nspname = any (app.business_schemas())
--    order by 1, 2;
--
--   -- Aucun SECURITY DEFINER sans search_path fixe dans le schema app :
--   select proname from pg_proc
--    where prosecdef and proconfig is null and pronamespace = 'app'::regnamespace;
--
--   -- Aucun role applicatif en BYPASSRLS :
--   select rolname from pg_roles where rolbypassrls and rolname not in ('postgres','supabase_admin');
--
--   -- Aucun bucket Storage public :
--   select id from storage.buckets where public;
-- =====================================================================================
