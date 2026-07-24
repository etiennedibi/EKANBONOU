-- =============================================================================
-- EKANBONOU SA — Socle : société, identités, actionnaires, registre des titres
-- =============================================================================
-- Source des paramètres : statuts du 4 juillet, Article 7.
--   Capital 50 000 000 FCFA = 5 000 actions × 10 000 FCFA de nominal,
--   toutes de même catégorie, entièrement libérées.
--   SA pluripersonnelle avec Conseil d'Administration, siège à Yamoussoukro (CI).
--   Régie par l'AUSCGIE OHADA du 30 janvier 2014.
--
-- Conventions :
--   - Montants : bigint en FCFA entier. Le XOF n'a pas de subdivision utilisée.
--     Aucun float/numeric décimal pour de l'argent.
--   - Horodatage : timestamptz systématiquement.
--   - Énumérations : text + CHECK (et non enum Postgres) pour rester évolutif.
--   - Le registre des titres est APPEND-ONLY : UPDATE et DELETE bloqués par
--     trigger. Toute correction se fait par contre-passation.
-- =============================================================================

create schema if not exists app;
comment on schema app is 'Fonctions applicatives et helpers de sécurité Ekanbonou.';

-- Le schéma « extensions » existe déjà sur Supabase ; créé ici pour permettre
-- de rejouer la migration sur un Postgres vierge (tests, CI).
create schema if not exists extensions;

create extension if not exists "uuid-ossp" with schema extensions;
create extension if not exists pgcrypto with schema extensions;
create extension if not exists pg_trgm with schema extensions;
create extension if not exists unaccent with schema extensions;

-- =============================================================================
-- 1. SOCIÉTÉ — paramètres statutaires (table singleton)
-- =============================================================================

create table if not exists societe (
  id                    uuid primary key default extensions.uuid_generate_v4(),
  singleton             boolean not null default true,

  denomination          text    not null,
  forme_juridique       text    not null,
  siege_social          text    not null,
  ville                 text    not null,
  pays                  char(2) not null default 'CI',
  rccm                  text,

  -- Capital (Article 7 des statuts)
  capital_fcfa          bigint  not null,
  nombre_actions        integer not null,
  valeur_nominale_fcfa  bigint  not null,
  devise                char(3) not null default 'XOF',

  -- Exercice social
  exercice_debut_mois   smallint not null default 1  check (exercice_debut_mois between 1 and 12),
  exercice_debut_jour   smallint not null default 1  check (exercice_debut_jour between 1 and 31),

  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),

  constraint societe_singleton_unique unique (singleton),
  constraint societe_singleton_vrai   check (singleton is true),
  -- Invariant statutaire : capital = nombre d'actions × valeur nominale
  constraint societe_capital_coherent check (capital_fcfa = nombre_actions * valeur_nominale_fcfa),
  constraint societe_montants_positifs check (capital_fcfa > 0 and nombre_actions > 0 and valeur_nominale_fcfa > 0)
);

comment on table  societe is 'Paramètres statutaires de la société. Une seule ligne (singleton).';
comment on column societe.capital_fcfa is 'Capital social en FCFA entier. Doit égaler nombre_actions × valeur_nominale_fcfa.';
comment on column societe.nombre_actions is 'Nombre total d''actions émises au capital. Plafond des positions détenues.';

-- =============================================================================
-- 2. UTILISATEURS ET RÔLES
-- =============================================================================

create table if not exists utilisateurs (
  id              uuid primary key default extensions.uuid_generate_v4(),
  auth_user_id    uuid unique,                    -- référence auth.users (Supabase)

  telephone       text not null unique,           -- E.164, ex. +2250700000123
  email           text,
  nom_complet     text not null,

  role            text not null check (role in (
                    'admin_systeme',
                    'pdg',
                    'direction_financiere',
                    'secretariat_general',
                    'commissaire_aux_comptes',
                    'actionnaire'
                  )),

  actionnaire_id  uuid,                           -- FK ajoutée après création d'actionnaires
  statut          text not null default 'actif' check (statut in ('actif','suspendu','archive')),

  mfa_actif       boolean not null default false,
  derniere_connexion_at timestamptz,

  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  created_by      uuid,
  updated_by      uuid,

  -- Un compte actionnaire DOIT être rattaché à une fiche actionnaire ;
  -- un compte interne ne doit PAS l'être.
  constraint utilisateurs_role_actionnaire check (
    (role = 'actionnaire' and actionnaire_id is not null)
    or (role <> 'actionnaire' and actionnaire_id is null)
  ),
  constraint utilisateurs_telephone_e164 check (telephone ~ '^\+[1-9][0-9]{7,14}$')
);

comment on table  utilisateurs is 'Comptes d''accès. Authentification par téléphone + mot de passe (Supabase Auth).';
comment on column utilisateurs.telephone is 'Format E.164 obligatoire. Côte d''Ivoire : +225…';
comment on column utilisateurs.mfa_actif is 'MFA TOTP. Obligatoire pour tous les rôles sauf actionnaire.';

create index if not exists idx_utilisateurs_role         on utilisateurs (role);
create index if not exists idx_utilisateurs_actionnaire  on utilisateurs (actionnaire_id);
create index if not exists idx_utilisateurs_auth_user    on utilisateurs (auth_user_id);

-- =============================================================================
-- 3. ACTIONNAIRES
-- =============================================================================

create sequence if not exists seq_numero_actionnaire start 1;

create table if not exists actionnaires (
  id                uuid primary key default extensions.uuid_generate_v4(),
  numero            text not null unique,          -- ACT-2026-00001, figure sur les documents légaux

  type_personne     text not null default 'physique' check (type_personne in ('physique','morale')),

  -- Personne physique
  nom               text not null,
  prenoms           text,
  date_naissance    date,
  lieu_naissance    text,
  nationalite       char(2),
  genre             text check (genre in ('M','F','autre')),

  -- Personne morale
  raison_sociale    text,
  rccm              text,
  representant_legal text,

  -- Coordonnées
  telephone         text,
  telephone_secondaire text,
  email             text,
  adresse           text,
  ville             text,
  pays              char(2) default 'CI',
  antenne_regionale text,                          -- présent dans le registre existant

  -- Coordonnées bancaires (paiement des dividendes)
  banque            text,
  numero_compte     text,

  -- Cycle de vie
  statut            text not null default 'actif' check (statut in (
                      'actif',        -- actionnaire en règle
                      'a_verifier',   -- importé avec anomalie, à valider par le Secrétariat Général
                      'suspendu',
                      'decede',
                      'sorti',        -- a cédé la totalité de ses actions
                      'archive'
                    )),
  motif_statut      text,
  date_entree       date,
  date_sortie       date,

  -- Traçabilité de la reprise de l'existant
  source_import     text,                          -- ex. 'LISTE DEFINITIVE 2026-07'
  reference_source  text,                          -- ex. numéro de ligne d'origine

  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  created_by        uuid references utilisateurs(id),
  updated_by        uuid references utilisateurs(id),

  constraint actionnaires_identite check (
    (type_personne = 'physique' and nom is not null)
    or (type_personne = 'morale' and raison_sociale is not null)
  ),
  constraint actionnaires_telephone_e164 check (
    telephone is null or telephone ~ '^\+[1-9][0-9]{7,14}$'
  )
);

comment on table  actionnaires is 'Fiches actionnaires. Le registre légal des actions est dans mouvements_titres.';
comment on column actionnaires.numero is 'Identifiant métier lisible, porté par les attestations et certificats.';
comment on column actionnaires.statut is '« a_verifier » = ligne importée présentant une anomalie non tranchée.';

create index if not exists idx_actionnaires_statut  on actionnaires (statut);
create index if not exists idx_actionnaires_nom     on actionnaires (nom);
create index if not exists idx_actionnaires_numero  on actionnaires (numero);
-- Recherche floue sur nom + prénoms (tolère les fautes de frappe)
create index if not exists idx_actionnaires_recherche
  on actionnaires using gin ((coalesce(nom,'') || ' ' || coalesce(prenoms,'') || ' ' || coalesce(raison_sociale,'')) extensions.gin_trgm_ops);

alter table utilisateurs
  drop constraint if exists utilisateurs_actionnaire_fk;
alter table utilisateurs
  add constraint utilisateurs_actionnaire_fk
  foreign key (actionnaire_id) references actionnaires(id) on delete restrict;

-- Attribution automatique du numéro d'actionnaire
create or replace function app.attribuer_numero_actionnaire()
returns trigger
language plpgsql
as $$
begin
  if new.numero is null or new.numero = '' then
    new.numero := 'ACT-' || to_char(now(), 'YYYY') || '-'
                  || lpad(nextval('seq_numero_actionnaire')::text, 5, '0');
  end if;
  return new;
end;
$$;

drop trigger if exists trg_actionnaires_numero on actionnaires;
create trigger trg_actionnaires_numero
  before insert on actionnaires
  for each row execute function app.attribuer_numero_actionnaire();

-- =============================================================================
-- 4. POSITIONS — solde d'actions par actionnaire
-- =============================================================================
-- Table dérivée, alimentée exclusivement par le trigger du ledger.
-- Jamais écrite directement par l'application.

create table if not exists positions (
  actionnaire_id  uuid primary key references actionnaires(id) on delete restrict,
  quantite        integer not null default 0 check (quantite >= 0),
  updated_at      timestamptz not null default now()
);

comment on table positions is
  'Solde courant par actionnaire. Dérivé de mouvements_titres, maintenu par trigger. Ne jamais écrire directement.';

create index if not exists idx_positions_quantite on positions (quantite desc);

-- =============================================================================
-- 5. REGISTRE DES TITRES — ledger append-only
-- =============================================================================
-- Les colonnes ancien_solde / quantite / nouveau_solde / nature reprennent
-- littéralement les mentions exigées par les statuts pour le registre des
-- Titres nominatifs.

create sequence if not exists seq_numero_mouvement start 1;

create table if not exists mouvements_titres (
  id                  uuid primary key default extensions.uuid_generate_v4(),
  numero              text not null unique,        -- MVT-2026-000001

  nature              text not null check (nature in (
                        'souscription',   -- entrée au capital (constitution, augmentation)
                        'cession',        -- vente entre actionnaires
                        'transfert',      -- transfert sans contrepartie financière
                        'donation',
                        'succession',
                        'annulation',     -- réduction de capital
                        'contre_passation' -- correction d'un mouvement erroné
                      )),

  -- Sens : le mouvement affecte la position de actionnaire_id
  actionnaire_id      uuid not null references actionnaires(id) on delete restrict,
  sens                text not null check (sens in ('entree','sortie')),
  quantite            integer not null check (quantite > 0),

  -- Contrepartie (cédant sur une cession, néant sur une souscription)
  contrepartie_id     uuid references actionnaires(id) on delete restrict,

  -- Mentions statutaires du registre
  ancien_solde        integer not null check (ancien_solde >= 0),
  nouveau_solde       integer not null check (nouveau_solde >= 0),

  -- Valorisation
  prix_unitaire_fcfa  bigint check (prix_unitaire_fcfa >= 0),
  montant_total_fcfa  bigint check (montant_total_fcfa >= 0),

  -- Dates : opération (accord des parties) / effet / enregistrement
  date_operation      date not null,
  date_effet          date not null,
  date_enregistrement timestamptz not null default now(),

  -- Justificatif
  reference_document  text,
  observation         text,

  -- Contre-passation : un mouvement erroné n'est jamais modifié ni supprimé,
  -- il est neutralisé par un mouvement inverse qui le référence.
  contre_passation_de uuid references mouvements_titres(id),

  created_at          timestamptz not null default now(),
  created_by          uuid references utilisateurs(id),

  constraint mvt_solde_coherent check (
    (sens = 'entree' and nouveau_solde = ancien_solde + quantite)
    or (sens = 'sortie' and nouveau_solde = ancien_solde - quantite)
  ),
  constraint mvt_contrepartie_differente check (
    contrepartie_id is null or contrepartie_id <> actionnaire_id
  ),
  constraint mvt_dates_coherentes check (date_effet >= date_operation),
  constraint mvt_montant_coherent check (
    montant_total_fcfa is null
    or prix_unitaire_fcfa is null
    or montant_total_fcfa = prix_unitaire_fcfa * quantite
  )
);

comment on table  mouvements_titres is
  'Registre des Titres nominatifs. APPEND-ONLY : UPDATE et DELETE bloqués. Corrections par contre-passation.';
comment on column mouvements_titres.ancien_solde is 'Mention statutaire : solde de l''actionnaire avant le mouvement.';
comment on column mouvements_titres.nouveau_solde is 'Mention statutaire : solde de l''actionnaire après le mouvement.';
comment on column mouvements_titres.date_effet is 'Date d''opposabilité à la société. Peut différer de la date d''opération.';

create index if not exists idx_mvt_actionnaire   on mouvements_titres (actionnaire_id, date_effet desc);
create index if not exists idx_mvt_contrepartie  on mouvements_titres (contrepartie_id) where contrepartie_id is not null;
create index if not exists idx_mvt_date_effet    on mouvements_titres (date_effet desc);
create index if not exists idx_mvt_nature        on mouvements_titres (nature);
create index if not exists idx_mvt_contre_pass   on mouvements_titres (contre_passation_de) where contre_passation_de is not null;

-- -----------------------------------------------------------------------------
-- 5.1 Immuabilité du registre
-- -----------------------------------------------------------------------------

create or replace function app.interdire_modification()
returns trigger
language plpgsql
as $$
begin
  raise exception
    'Table % : écriture append-only. % interdit. Utilisez une contre-passation.',
    tg_table_name, tg_op
    using errcode = 'restrict_violation';
end;
$$;

drop trigger if exists trg_mvt_no_update on mouvements_titres;
create trigger trg_mvt_no_update
  before update on mouvements_titres
  for each row execute function app.interdire_modification();

drop trigger if exists trg_mvt_no_delete on mouvements_titres;
create trigger trg_mvt_no_delete
  before delete on mouvements_titres
  for each row execute function app.interdire_modification();

-- -----------------------------------------------------------------------------
-- 5.2 Calcul des soldes et maintien des positions
-- -----------------------------------------------------------------------------
-- Le verrouillage de la ligne de position (FOR UPDATE) sérialise les mouvements
-- concurrents portant sur le même actionnaire : deux cessions simultanées ne
-- peuvent pas lire le même ancien_solde.

create or replace function app.appliquer_mouvement()
returns trigger
language plpgsql
security definer
set search_path = public, app, extensions
as $$
declare
  v_solde_actuel   integer;
  v_nouveau        integer;
  v_total_emis     integer;
  v_plafond        integer;
begin
  if new.numero is null or new.numero = '' then
    new.numero := 'MVT-' || to_char(now(), 'YYYY') || '-'
                  || lpad(nextval('seq_numero_mouvement')::text, 6, '0');
  end if;

  -- Verrou sur la position du bénéficiaire
  insert into positions (actionnaire_id, quantite)
    values (new.actionnaire_id, 0)
    on conflict (actionnaire_id) do nothing;

  select quantite into v_solde_actuel
    from positions
   where actionnaire_id = new.actionnaire_id
     for update;

  if new.sens = 'entree' then
    v_nouveau := v_solde_actuel + new.quantite;
  else
    v_nouveau := v_solde_actuel - new.quantite;
    if v_nouveau < 0 then
      raise exception
        'Mouvement refusé : l''actionnaire ne détient que % action(s), cession de % demandée.',
        v_solde_actuel, new.quantite
        using errcode = 'check_violation';
    end if;
  end if;

  -- Les soldes sont calculés par la base, jamais fournis par l'appelant
  new.ancien_solde  := v_solde_actuel;
  new.nouveau_solde := v_nouveau;

  update positions
     set quantite = v_nouveau, updated_at = now()
   where actionnaire_id = new.actionnaire_id;

  -- Contrepartie : mouvement miroir sur le cédant
  if new.contrepartie_id is not null and new.sens = 'entree' then
    insert into positions (actionnaire_id, quantite)
      values (new.contrepartie_id, 0)
      on conflict (actionnaire_id) do nothing;

    select quantite into v_solde_actuel
      from positions
     where actionnaire_id = new.contrepartie_id
       for update;

    if v_solde_actuel < new.quantite then
      raise exception
        'Mouvement refusé : le cédant ne détient que % action(s), cession de % demandée.',
        v_solde_actuel, new.quantite
        using errcode = 'check_violation';
    end if;

    update positions
       set quantite = v_solde_actuel - new.quantite, updated_at = now()
     where actionnaire_id = new.contrepartie_id;
  end if;

  -- Invariant capital : le total détenu ne peut excéder les actions émises
  select coalesce(sum(quantite), 0) into v_total_emis from positions;
  select nombre_actions into v_plafond from societe limit 1;

  if v_plafond is not null and v_total_emis > v_plafond then
    raise exception
      'Invariant violé : total détenu (%) supérieur aux actions émises (%).',
      v_total_emis, v_plafond
      using errcode = 'check_violation';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_mvt_appliquer on mouvements_titres;
create trigger trg_mvt_appliquer
  before insert on mouvements_titres
  for each row execute function app.appliquer_mouvement();

-- =============================================================================
-- 6. DOCUMENTS — téléversés, non éditables dans l'application
-- =============================================================================

create table if not exists documents (
  id              uuid primary key default extensions.uuid_generate_v4(),

  type_document   text not null check (type_document in (
                    'piece_identite',
                    'attestation_actionnaire',
                    'certificat_actions',
                    'acte_cession',
                    'proces_verbal',
                    'statuts',
                    'registre',
                    'rapport_annuel',
                    'bordereau_dividende',
                    'autre'
                  )),

  -- Rattachement (au moins un des deux)
  actionnaire_id  uuid references actionnaires(id) on delete restrict,
  mouvement_id    uuid references mouvements_titres(id) on delete restrict,

  nom_fichier     text not null,
  chemin_storage  text not null,                  -- bucket Supabase Storage
  type_mime       text not null,
  taille_octets   bigint not null check (taille_octets > 0),
  hash_sha256     text not null,                  -- intégrité et détection de doublon

  version         integer not null default 1,
  statut          text not null default 'actif' check (statut in ('actif','remplace','archive')),
  remplace_par    uuid references documents(id),

  date_document   date,
  conservation_jusqu_au date,                     -- durée légale de conservation

  created_at      timestamptz not null default now(),
  created_by      uuid references utilisateurs(id),

  constraint documents_rattachement check (
    actionnaire_id is not null or mouvement_id is not null
  )
);

comment on table documents is
  'Documents téléversés. L''application ne les édite pas : elle les stocke, les versionne et les sert via URL signée.';
comment on column documents.hash_sha256 is 'Empreinte du fichier : preuve d''intégrité et détection de doublon.';

create index if not exists idx_documents_actionnaire on documents (actionnaire_id) where actionnaire_id is not null;
create index if not exists idx_documents_mouvement   on documents (mouvement_id) where mouvement_id is not null;
create index if not exists idx_documents_type        on documents (type_document);
create index if not exists idx_documents_hash        on documents (hash_sha256);

-- =============================================================================
-- 7. JOURNAL D'AUDIT — append-only, chaîné par hash
-- =============================================================================
-- Un administrateur système ne peut ni modifier ni supprimer une entrée sans
-- rompre la chaîne, ce que app.verifier_chaine_audit() détecte.

create table if not exists journal_audit (
  id              bigserial primary key,

  utilisateur_id  uuid references utilisateurs(id),
  role_utilisateur text,
  action          text not null,                  -- ex. 'actionnaire.creation'
  entite          text not null,                  -- ex. 'actionnaires'
  entite_id       uuid,

  donnees_avant   jsonb,
  donnees_apres   jsonb,

  adresse_ip      inet,
  user_agent      text,

  hash_precedent  text,
  hash_courant    text not null,

  created_at      timestamptz not null default now()
);

comment on table journal_audit is
  'Journal des opérations. Append-only et chaîné par hash : toute altération rompt la chaîne.';

create index if not exists idx_audit_entite      on journal_audit (entite, entite_id);
create index if not exists idx_audit_utilisateur on journal_audit (utilisateur_id);
create index if not exists idx_audit_date        on journal_audit (created_at desc);
create index if not exists idx_audit_action      on journal_audit (action);

create or replace function app.chainer_audit()
returns trigger
language plpgsql
as $$
declare
  v_precedent text;
begin
  select hash_courant into v_precedent
    from journal_audit
   order by id desc
   limit 1;

  new.hash_precedent := v_precedent;
  new.hash_courant := encode(
    extensions.digest(
      coalesce(v_precedent, '')
      || coalesce(new.utilisateur_id::text, '')
      || new.action
      || new.entite
      || coalesce(new.entite_id::text, '')
      || coalesce(new.donnees_avant::text, '')
      || coalesce(new.donnees_apres::text, '')
      || coalesce(new.created_at, now())::text,
      'sha256'
    ),
    'hex'
  );
  return new;
end;
$$;

drop trigger if exists trg_audit_chainage on journal_audit;
create trigger trg_audit_chainage
  before insert on journal_audit
  for each row execute function app.chainer_audit();

drop trigger if exists trg_audit_no_update on journal_audit;
create trigger trg_audit_no_update
  before update on journal_audit
  for each row execute function app.interdire_modification();

drop trigger if exists trg_audit_no_delete on journal_audit;
create trigger trg_audit_no_delete
  before delete on journal_audit
  for each row execute function app.interdire_modification();

-- Vérification d'intégrité de la chaîne : renvoie les entrées corrompues
create or replace function app.verifier_chaine_audit()
returns table (id bigint, probleme text)
language plpgsql
as $$
declare
  r            record;
  v_attendu    text;
  v_precedent  text := null;
begin
  for r in select * from journal_audit order by id asc loop
    if coalesce(r.hash_precedent, '') is distinct from coalesce(v_precedent, '') then
      id := r.id; probleme := 'hash_precedent incohérent'; return next;
    end if;

    v_attendu := encode(
      extensions.digest(
        coalesce(v_precedent, '')
        || coalesce(r.utilisateur_id::text, '')
        || r.action || r.entite
        || coalesce(r.entite_id::text, '')
        || coalesce(r.donnees_avant::text, '')
        || coalesce(r.donnees_apres::text, '')
        || r.created_at::text,
        'sha256'
      ), 'hex');

    if v_attendu is distinct from r.hash_courant then
      id := r.id; probleme := 'hash_courant altéré'; return next;
    end if;

    v_precedent := r.hash_courant;
  end loop;
end;
$$;

comment on function app.verifier_chaine_audit() is
  'Rejoue la chaîne de hash du journal. Renvoie les entrées altérées. Aucun résultat = journal intègre.';

-- =============================================================================
-- 8. JOURNAL DES CONNEXIONS
-- =============================================================================

create table if not exists journal_connexions (
  id              bigserial primary key,
  utilisateur_id  uuid references utilisateurs(id),
  telephone_saisi text,
  succes          boolean not null,
  motif_echec     text,
  adresse_ip      inet,
  user_agent      text,
  created_at      timestamptz not null default now()
);

comment on table journal_connexions is 'Journal des tentatives de connexion, réussies et échouées.';

create index if not exists idx_connexions_utilisateur on journal_connexions (utilisateur_id, created_at desc);
create index if not exists idx_connexions_date        on journal_connexions (created_at desc);
create index if not exists idx_connexions_echecs      on journal_connexions (telephone_saisi, created_at desc) where succes = false;

-- =============================================================================
-- 9. IMPORTS — reprise de l'existant et traçabilité des anomalies
-- =============================================================================

create table if not exists imports (
  id                uuid primary key default extensions.uuid_generate_v4(),
  libelle           text not null,
  fichier_source    text not null,
  hash_sha256       text,

  lignes_lues       integer not null default 0,
  lignes_importees  integer not null default 0,
  lignes_anomalie   integer not null default 0,

  statut            text not null default 'en_cours' check (statut in ('simulation','en_cours','termine','echoue','annule')),

  demarre_at        timestamptz not null default now(),
  termine_at        timestamptz,
  created_by        uuid references utilisateurs(id)
);

comment on table imports is 'Lots d''import du registre existant. Permet de retracer l''origine de chaque fiche.';

create table if not exists import_anomalies (
  id              bigserial primary key,
  import_id       uuid not null references imports(id) on delete cascade,

  ligne_source    integer,
  reference_source text,

  type_anomalie   text not null check (type_anomalie in (
                    'montant_incoherent',      -- montant ≠ actions × valeur nominale
                    'actions_manquantes',      -- nombre d'actions non renseigné
                    'doublon_identite',        -- même nom + prénoms
                    'donnee_manquante',
                    'format_invalide',
                    'autre'
                  )),

  gravite         text not null default 'avertissement' check (gravite in ('bloquant','avertissement','information')),
  description     text not null,

  valeur_attendue text,
  valeur_trouvee  text,

  actionnaire_id  uuid references actionnaires(id) on delete set null,

  resolue         boolean not null default false,
  resolution      text,
  resolue_at      timestamptz,
  resolue_par     uuid references utilisateurs(id),

  created_at      timestamptz not null default now()
);

comment on table import_anomalies is
  'Anomalies relevées à l''import. Aucune donnée n''est corrigée automatiquement : chaque anomalie est tracée et résolue explicitement.';

create index if not exists idx_anomalies_import   on import_anomalies (import_id);
create index if not exists idx_anomalies_type     on import_anomalies (type_anomalie);
create index if not exists idx_anomalies_ouvertes on import_anomalies (import_id) where resolue = false;

-- =============================================================================
-- 10. VUES
-- =============================================================================

-- Répartition du capital
create or replace view v_repartition_capital as
select
  a.id                as actionnaire_id,
  a.numero,
  a.nom,
  a.prenoms,
  a.raison_sociale,
  a.statut,
  coalesce(p.quantite, 0) as actions,
  coalesce(p.quantite, 0) * s.valeur_nominale_fcfa as valeur_fcfa,
  round(100.0 * coalesce(p.quantite, 0) / nullif(s.nombre_actions, 0), 4) as pourcentage_capital
from actionnaires a
cross join (select nombre_actions, valeur_nominale_fcfa from societe limit 1) s
left join positions p on p.actionnaire_id = a.id
where a.statut not in ('archive', 'sorti');

comment on view v_repartition_capital is 'Répartition du capital par actionnaire, en actions, en valeur et en pourcentage.';

-- Contrôle permanent des invariants
create or replace view v_controle_invariants as
select
  (select nombre_actions from societe limit 1)          as actions_emises,
  (select coalesce(sum(quantite), 0) from positions)    as actions_detenues,
  (select nombre_actions from societe limit 1)
    - (select coalesce(sum(quantite), 0) from positions) as ecart,
  (select count(*) from actionnaires where statut = 'actif')      as actionnaires_actifs,
  (select count(*) from actionnaires where statut = 'a_verifier') as actionnaires_a_verifier,
  (select count(*) from mouvements_titres)                        as mouvements_total,
  (select count(*) from import_anomalies where resolue = false)   as anomalies_ouvertes;

comment on view v_controle_invariants is
  'Tableau de contrôle. « ecart » doit tendre vers 0 : actions émises non encore attribuées.';

-- =============================================================================
-- 11. HORODATAGE AUTOMATIQUE
-- =============================================================================

create or replace function app.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_societe_touch      on societe;
create trigger trg_societe_touch      before update on societe      for each row execute function app.touch_updated_at();
drop trigger if exists trg_utilisateurs_touch on utilisateurs;
create trigger trg_utilisateurs_touch before update on utilisateurs for each row execute function app.touch_updated_at();
drop trigger if exists trg_actionnaires_touch on actionnaires;
create trigger trg_actionnaires_touch before update on actionnaires for each row execute function app.touch_updated_at();

-- =============================================================================
-- 12. AMORÇAGE — paramètres statutaires de Ekanbonou SA
-- =============================================================================

insert into societe (
  denomination, forme_juridique, siege_social, ville, pays,
  capital_fcfa, nombre_actions, valeur_nominale_fcfa, devise
) values (
  'EKANBONOU SA',
  'Société Anonyme pluripersonnelle avec Conseil d''Administration',
  'Quartier 220 logements',
  'Yamoussoukro',
  'CI',
  50000000,
  5000,
  10000,
  'XOF'
)
on conflict (singleton) do nothing;
