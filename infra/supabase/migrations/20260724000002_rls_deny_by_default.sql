-- =============================================================================
-- EKANBONOU SA — RLS : refus par défaut
-- =============================================================================
-- Principe (cf. ADR-006) : la RLS est un FILET DE SÉCURITÉ, pas le mécanisme
-- d'autorisation principal. L'autorisation métier est portée par l'API NestJS,
-- qui se connecte avec la clé service_role (laquelle contourne la RLS).
--
-- Cette migration ferme tout : aucun rôle client (anon, authenticated) ne peut
-- lire ou écrire quoi que ce soit tant qu'une politique explicite n'a pas été
-- ouverte. Les politiques par profil seront ajoutées module par module.
--
-- Conséquence assumée : au terme de cette migration, seule l'API (service_role)
-- accède aux données. C'est l'état voulu tant que le front n'est pas écrit.
-- =============================================================================

-- Les rôles anon et authenticated n'existent que sur Supabase. Tous les retraits
-- de privilèges sont conditionnels pour que la migration reste rejouable sur un
-- Postgres nu (tests, intégration continue).
do $$
declare
  t text;
  roles_supabase boolean := exists (select 1 from pg_roles where rolname = 'anon');
begin
  foreach t in array array[
    'societe',
    'utilisateurs',
    'actionnaires',
    'positions',
    'mouvements_titres',
    'documents',
    'journal_audit',
    'journal_connexions',
    'imports',
    'import_anomalies'
  ]
  loop
    -- Activation de la RLS. Sans politique, tout est refusé.
    execute format('alter table public.%I enable row level security', t);

    -- FORCE : la RLS s'applique aussi au propriétaire de la table.
    -- service_role dispose de BYPASSRLS et reste donc opérationnel.
    execute format('alter table public.%I force row level security', t);

    -- Retrait de tout privilège aux rôles clients.
    if roles_supabase then
      execute format('revoke all on public.%I from anon, authenticated', t);
    end if;
  end loop;

  if roles_supabase then
    -- Les vues héritent des droits des tables sous-jacentes ; le retrait est
    -- explicite pour éviter toute exposition via PostgREST.
    execute 'revoke all on public.v_repartition_capital from anon, authenticated';
    execute 'revoke all on public.v_controle_invariants from anon, authenticated';

    -- Le schéma app porte les fonctions de sécurité : jamais exposé à PostgREST.
    execute 'revoke all on schema app from anon, authenticated';
    execute 'revoke all on all functions in schema app from anon, authenticated';

    -- Les séquences portent la numérotation légale des actionnaires et des
    -- mouvements : elles ne doivent pas être manipulables depuis le client.
    execute 'revoke all on sequence public.seq_numero_actionnaire from anon, authenticated';
    execute 'revoke all on sequence public.seq_numero_mouvement from anon, authenticated';
  end if;
end;
$$;

comment on schema app is
  'Fonctions applicatives et helpers de sécurité Ekanbonou. Non exposé à PostgREST.';
