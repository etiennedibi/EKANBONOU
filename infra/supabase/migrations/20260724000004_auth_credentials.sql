-- =============================================================================
-- EKANBONOU SA — Identifiants de connexion (téléphone + mot de passe)
-- =============================================================================
-- Le cahier des charges impose l'authentification par NUMÉRO DE TÉLÉPHONE et
-- MOT DE PASSE. L'API NestJS porte l'authentification : hachage Argon2id,
-- verrouillage progressif, jetons JWT.
--
-- Supabase Auth n'est pas utilisé à ce stade : son parcours téléphone exige un
-- fournisseur SMS configuré, non encore fourni. La colonne auth_user_id reste
-- en place pour permettre la bascule ultérieure sans changement de modèle.
--
-- Idempotente.
-- =============================================================================

set lock_timeout = '3s';

alter table utilisateurs
  add column if not exists mot_de_passe_hash      text,
  add column if not exists mot_de_passe_maj_at    timestamptz,
  add column if not exists doit_changer_mdp       boolean not null default false,
  add column if not exists tentatives_echouees    smallint not null default 0,
  add column if not exists verrouille_jusqu_a     timestamptz,
  add column if not exists telephone_verifie      boolean not null default false;

comment on column utilisateurs.mot_de_passe_hash is
  'Empreinte Argon2id. Jamais le mot de passe en clair, jamais un hash rapide (MD5, SHA).';
comment on column utilisateurs.doit_changer_mdp is
  'Vrai après création par un administrateur : changement imposé à la première connexion.';
comment on column utilisateurs.verrouille_jusqu_a is
  'Verrouillage progressif après échecs répétés. Null = compte non verrouillé.';

-- Recherche du compte à la connexion : un seul index, sur le téléphone.
create index if not exists idx_utilisateurs_telephone on utilisateurs (telephone);

-- -----------------------------------------------------------------------------
-- Familles de jetons de rafraîchissement
-- -----------------------------------------------------------------------------
-- Un refresh token est à usage unique. Sa rotation crée un nouveau jeton dans
-- la même famille ; la réutilisation d'un jeton déjà consommé révoque toute la
-- famille (signal de vol de jeton).

create table if not exists refresh_tokens (
  id              uuid primary key default extensions.uuid_generate_v4(),
  famille_id      uuid not null,
  utilisateur_id  uuid not null references utilisateurs(id) on delete cascade,

  token_hash      text not null unique,          -- SHA-256 du jeton, jamais le jeton
  expire_at       timestamptz not null,

  consomme_at     timestamptz,
  revoque_at      timestamptz,
  motif_revocation text,

  adresse_ip      inet,
  user_agent      text,

  created_at      timestamptz not null default now()
);

comment on table refresh_tokens is
  'Jetons de rafraîchissement à usage unique. La réutilisation d''un jeton consommé révoque sa famille.';

create index if not exists idx_refresh_famille  on refresh_tokens (famille_id);
create index if not exists idx_refresh_user     on refresh_tokens (utilisateur_id);
create index if not exists idx_refresh_actifs   on refresh_tokens (utilisateur_id)
  where consomme_at is null and revoque_at is null;

alter table refresh_tokens enable row level security;
alter table refresh_tokens force row level security;

-- Les rôles anon et authenticated n'existent que sur Supabase. Le retrait est
-- conditionnel pour que la migration tourne aussi sur un Postgres nu (tests, CI).
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on refresh_tokens from anon, authenticated';
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- Codes OTP (vérification du numéro, réinitialisation)
-- -----------------------------------------------------------------------------

create table if not exists otp_codes (
  id              uuid primary key default extensions.uuid_generate_v4(),
  telephone       text not null,
  code_hash       text not null,                 -- jamais le code en clair
  usage           text not null check (usage in ('verification_telephone','reinitialisation_mdp','operation_sensible')),

  expire_at       timestamptz not null,
  consomme_at     timestamptz,
  tentatives      smallint not null default 0,

  created_at      timestamptz not null default now()
);

comment on table otp_codes is
  'Codes à usage unique envoyés par SMS. Stockés hachés, expiration courte, nombre de tentatives borné.';

create index if not exists idx_otp_telephone on otp_codes (telephone, usage, created_at desc);
create index if not exists idx_otp_actifs    on otp_codes (telephone) where consomme_at is null;

alter table otp_codes enable row level security;
alter table otp_codes force row level security;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on otp_codes from anon, authenticated';
  end if;
end;
$$;
