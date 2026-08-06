/**
 * Client d'accès à l'API Ekanbonou.
 *
 * Aucun jeton n'existe côté navigateur : les appels passent par le mandataire
 * `/api/*` en même origine, qui détient les jetons dans des cookies httpOnly
 * (cf. src/app/api/[...chemin]/route.ts). Une injection de script ne peut donc
 * ni lire ni exfiltrer de session.
 */

const BASE = '/api';

export type Role =
  | 'admin_systeme'
  | 'pdg'
  | 'direction_financiere'
  | 'secretariat_general'
  | 'commissaire_aux_comptes'
  | 'tresorier'
  | 'actionnaire';

export interface Utilisateur {
  id: string;
  telephone: string;
  nomComplet: string;
  role: Role;
  actionnaireId: string | null;
  doitChangerMotDePasse?: boolean;
}

export class ErreurApi extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly statut: number,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

export async function api<T>(chemin: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${BASE}${chemin}`, {
    ...init,
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', ...init.headers },
  });

  const corps = await res.json().catch(() => ({}));

  if (!res.ok) {
    const e = (corps as { error?: { code: string; message: string; details?: unknown } }).error;
    // Session expirée ou invalide : plutôt que de laisser planter la page,
    // on renvoie vers la connexion (sauf si on y est déjà, pour éviter une
    // boucle de rechargement).
    if (
      res.status === 401 &&
      typeof window !== 'undefined' &&
      window.location.pathname !== '/connexion'
    ) {
      window.location.assign('/connexion');
    }
    throw new ErreurApi(
      e?.code ?? 'ERREUR_INCONNUE',
      e?.message ?? 'Le service est momentanément indisponible.',
      res.status,
      e?.details,
    );
  }
  return corps as T;
}

// --- Session -----------------------------------------------------------------

export async function connexion(telephone: string, motDePasse: string): Promise<Utilisateur> {
  const r = await api<{ utilisateur: Utilisateur }>('/auth/connexion', {
    method: 'POST',
    body: JSON.stringify({ telephone, motDePasse }),
  });
  return r.utilisateur;
}

/** Vérifie si une session valide subsiste dans les cookies. */
export async function restaurerSession(): Promise<Utilisateur | null> {
  try {
    const r = await api<{ utilisateur: Utilisateur }>('/auth/moi');
    return r.utilisateur;
  } catch {
    return null;
  }
}

export async function deconnexion(): Promise<void> {
  await api('/auth/deconnexion', { method: 'POST' }).catch(() => undefined);
}

export const changerMotDePasse = (ancienMotDePasse: string, nouveauMotDePasse: string) =>
  api('/auth/changer-mot-de-passe', {
    method: 'POST',
    body: JSON.stringify({ ancienMotDePasse, nouveauMotDePasse }),
  });

/**
 * Télécharge un document PDF. Il transite par le mandataire, donc sous
 * authentification et avec une trace au journal d'audit — jamais par une URL
 * publique ou signée, qui serait rejouable et non révocable.
 */
export async function telechargerPdf(chemin: string, nomFichier: string): Promise<void> {
  const res = await fetch(`${BASE}${chemin}`, { credentials: 'same-origin' });

  if (!res.ok) {
    const corps = await res.json().catch(() => ({}));
    const e = (corps as { error?: { code: string; message: string } }).error;
    throw new ErreurApi(
      e?.code ?? 'ERREUR_INCONNUE',
      e?.message ?? 'Document indisponible.',
      res.status,
    );
  }

  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nomFichier;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// --- Formatage ---------------------------------------------------------------

export const fcfa = (n: number | string | null | undefined): string =>
  n === null || n === undefined
    ? '—'
    : `${new Intl.NumberFormat('fr-FR').format(Number(n))} FCFA`;

export const nombre = (n: number | string | null | undefined): string =>
  n === null || n === undefined ? '—' : new Intl.NumberFormat('fr-FR').format(Number(n));

export const pourcentage = (n: number | string | null | undefined): string =>
  n === null || n === undefined ? '—' : `${Number(n).toFixed(2).replace('.', ',')} %`;

export const dateFr = (d: string | null | undefined): string =>
  !d ? '—' : new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium' }).format(new Date(d));

export const LIBELLE_ROLE: Record<Role, string> = {
  admin_systeme: 'Administrateur système',
  pdg: 'Président-Directeur Général',
  direction_financiere: 'Direction Financière',
  secretariat_general: 'Secrétariat Général',
  commissaire_aux_comptes: 'Commissaire aux comptes',
  tresorier: 'Trésorier',
  actionnaire: 'Actionnaire',
};

export const nomComplet = (a: {
  nom?: string | null;
  prenoms?: string | null;
  raison_sociale?: string | null;
}): string => a.raison_sociale ?? [a.nom, a.prenoms].filter(Boolean).join(' ');

/**
 * Page d'accueil selon le rôle.
 * Un actionnaire va sur sa propre fiche — son espace personnel. Les profils
 * internes vont au tableau de bord, qui est interdit à l'actionnaire.
 */
export function accueilSelonRole(u: Utilisateur): string {
  if (u.role === 'actionnaire' && u.actionnaireId) {
    return `/actionnaires/${u.actionnaireId}`;
  }
  // Tableau de bord unifié (société + association) pour tous les profils internes.
  return '/tableau-bord';
}
