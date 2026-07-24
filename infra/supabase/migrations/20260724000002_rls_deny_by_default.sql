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

do $$
declare
  t text;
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
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end;
$$;

-- Les vues héritent des droits des tables sous-jacentes, mais on retire
-- explicitement l'accès pour éviter toute exposition via PostgREST.
revoke all on public.v_repartition_capital  from anon, authenticated;
revoke all on public.v_controle_invariants  from anon, authenticated;

-- Le schéma app contient les fonctions de sécurité : il ne doit pas être
-- exposé à PostgREST.
revoke all on schema app from anon, authenticated;
revoke all on all functions in schema app from anon, authenticated;

-- Les séquences ne doivent pas être manipulables depuis le client
-- (elles portent la numérotation légale des actionnaires et des mouvements).
revoke all on sequence public.seq_numero_actionnaire from anon, authenticated;
revoke all on sequence public.seq_numero_mouvement   from anon, authenticated;

comment on schema app is
  'Fonctions applicatives et helpers de sécurité Ekanbonou. Non exposé à PostgREST.';
