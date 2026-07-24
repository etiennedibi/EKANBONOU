/**
 * Client d'accès à l'API Ekanbonou.
 *
 * Stockage des jetons — LIMITE CONNUE : le jeton de rafraîchissement est en
 * localStorage, donc exposé à une injection de script. La cible est un cookie
 * httpOnly posé par un BFF Next.js (Route Handler). À traiter avant toute mise
 * en production avec des données réelles accessibles depuis Internet.
 */

const BASE = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001/v1';
const CLE_REFRESH = 'ekanbonou.refresh';

export type Role =
  | 'admin_systeme'
  | 'pdg'
  | 'direction_financiere'
  | 'secretariat_general'
  | 'commissaire_aux_comptes'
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

/** Jeton d'accès gardé en mémoire seulement : il disparaît à la fermeture. */
let jetonAcces: string | null = null;

export const session = {
  definir(acces: string, refresh: string) {
    jetonAcces = acces;
    if (typeof window !== 'undefined') localStorage.setItem(CLE_REFRESH, refresh);
  },
  effacer() {
    jetonAcces = null;
    if (typeof window !== 'undefined') localStorage.removeItem(CLE_REFRESH);
  },
  refresh(): string | null {
    return typeof window === 'undefined' ? null : localStorage.getItem(CLE_REFRESH);
  },
  aUnJeton(): boolean {
    return jetonAcces !== null;
  },
};

async function brut<T>(chemin: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${BASE}${chemin}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(jetonAcces ? { Authorization: `Bearer ${jetonAcces}` } : {}),
      ...init.headers,
    },
  });

  const corps = await res.json().catch(() => ({}));

  if (!res.ok) {
    const e = (corps as { error?: { code: string; message: string; details?: unknown } }).error;
    throw new ErreurApi(
      e?.code ?? 'ERREUR_INCONNUE',
      e?.message ?? 'Le service est momentanément indisponible.',
      res.status,
      e?.details,
    );
  }
  return corps as T;
}

/** Appel authentifié, avec une tentative de renouvellement sur session expirée. */
export async function api<T>(chemin: string, init: RequestInit = {}): Promise<T> {
  try {
    return await brut<T>(chemin, init);
  } catch (e) {
    const expire =
      e instanceof ErreurApi && (e.code === 'JETON_EXPIRE' || e.code === 'NON_AUTHENTIFIE');
    const refresh = session.refresh();
    if (!expire || !refresh) throw e;

    const r = await brut<{ accessToken: string; refreshToken: string }>('/auth/rafraichir', {
      method: 'POST',
      body: JSON.stringify({ refreshToken: refresh }),
    });
    session.definir(r.accessToken, r.refreshToken);
    return brut<T>(chemin, init);
  }
}

// --- Points d'entrée ---------------------------------------------------------

export async function connexion(telephone: string, motDePasse: string) {
  const r = await brut<{
    accessToken: string;
    refreshToken: string;
    utilisateur: Utilisateur;
  }>('/auth/connexion', {
    method: 'POST',
    body: JSON.stringify({ telephone, motDePasse }),
  });
  session.definir(r.accessToken, r.refreshToken);
  return r.utilisateur;
}

/** Restaure une session depuis le jeton de rafraîchissement persisté. */
export async function restaurerSession(): Promise<Utilisateur | null> {
  const refresh = session.refresh();
  if (!refresh) return null;
  try {
    const r = await brut<{ accessToken: string; refreshToken: string; utilisateur: Utilisateur }>(
      '/auth/rafraichir',
      { method: 'POST', body: JSON.stringify({ refreshToken: refresh }) },
    );
    session.definir(r.accessToken, r.refreshToken);
    return r.utilisateur;
  } catch {
    session.effacer();
    return null;
  }
}

export async function deconnexion(): Promise<void> {
  const refresh = session.refresh();
  if (refresh) {
    await brut('/auth/deconnexion', {
      method: 'POST',
      body: JSON.stringify({ refreshToken: refresh }),
    }).catch(() => undefined);
  }
  session.effacer();
}

export const changerMotDePasse = (ancienMotDePasse: string, nouveauMotDePasse: string) =>
  api('/auth/changer-mot-de-passe', {
    method: 'POST',
    body: JSON.stringify({ ancienMotDePasse, nouveauMotDePasse }),
  });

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
  actionnaire: 'Actionnaire',
};

export const nomComplet = (a: {
  nom?: string | null;
  prenoms?: string | null;
  raison_sociale?: string | null;
}): string => a.raison_sociale ?? [a.nom, a.prenoms].filter(Boolean).join(' ');
