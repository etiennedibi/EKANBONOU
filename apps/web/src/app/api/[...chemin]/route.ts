import { cookies } from 'next/headers';
import { NextRequest, NextResponse } from 'next/server';

/**
 * BFF — mandataire entre le navigateur et l'API NestJS.
 *
 * Raison d'être : les jetons ne doivent JAMAIS être lisibles en JavaScript.
 * Ils vivent dans des cookies `httpOnly`, posés et lus ici, côté serveur. Une
 * injection de script dans la page ne peut donc ni les lire ni les exfiltrer.
 *
 * Le navigateur n'appelle que `/api/*` en même origine ; ce module ajoute
 * l'en-tête `Authorization`, et renouvelle la session de façon transparente
 * quand le jeton d'accès a expiré.
 */

const API = process.env.API_URL ?? 'http://localhost:3001/v1';

const COOKIE_ACCES = 'ekan_acces';
const COOKIE_REFRESH = 'ekan_refresh';

/**
 * L'attribut `Secure` se déduit du protocole réel de la requête, jamais de
 * NODE_ENV : `next start` vaut « production » même en HTTP sur localhost, et un
 * cookie `Secure` posé sur http:// est purement et simplement ignoré — la
 * session ne s'ouvre alors jamais, sans le moindre message d'erreur.
 */
function optionsCookie(req: NextRequest) {
  const protocole = req.headers.get('x-forwarded-proto') ?? req.nextUrl.protocol.replace(':', '');
  return {
    httpOnly: true,
    secure: protocole === 'https',
    sameSite: 'lax' as const,
    path: '/',
  };
}

interface ReponseJetons {
  accessToken?: string;
  refreshToken?: string;
  [k: string]: unknown;
}

/**
 * Rafraîchissement à vol unique (« single-flight »).
 *
 * Le jeton de rafraîchissement est à usage unique : sa réutilisation est traitée
 * comme un vol et révoque toute la session. Or une page qui lance plusieurs
 * requêtes en parallèle avec un jeton d'accès expiré ferait, sans coordination,
 * autant d'appels de rafraîchissement concurrents avec le MÊME jeton — le
 * premier le fait tourner, les suivants présentent un jeton déjà consommé et
 * tuent la session. On mémorise donc le rafraîchissement en cours par jeton :
 * les requêtes concurrentes partagent le même appel et les mêmes nouveaux
 * jetons. Le processus Node étant unique, une Map en mémoire suffit.
 */
const refreshEnVol = new Map<string, Promise<ReponseJetons | null>>();

async function rafraichirUnique(refresh: string): Promise<ReponseJetons | null> {
  const existant = refreshEnVol.get(refresh);
  if (existant) return existant;

  const promesse = (async (): Promise<ReponseJetons | null> => {
    const r = await fetch(`${API}/auth/rafraichir`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: refresh }),
      cache: 'no-store',
    });
    return r.ok ? ((await r.json()) as ReponseJetons) : null;
  })();

  refreshEnVol.set(refresh, promesse);
  // On garde l'entrée un court instant après résolution, le temps que les
  // requêtes concurrentes déjà parties la réutilisent, puis on nettoie.
  void promesse.finally(() => setTimeout(() => refreshEnVol.delete(refresh), 2000));
  return promesse;
}

/** Appelle l'API NestJS avec le jeton d'accès courant. */
async function appeler(
  chemin: string,
  req: NextRequest,
  jetonAcces: string | undefined,
  corps: BodyInit | undefined,
  typeContenu: string | null,
): Promise<Response> {
  const url = new URL(`${API}/${chemin}`);
  req.nextUrl.searchParams.forEach((v, k) => url.searchParams.set(k, v));

  // Le type de contenu d'origine est relayé tel quel. Forcer application/json
  // détruirait un envoi multipart : la frontière de séparation y est portée par
  // l'en-tête, et sans elle le fichier est illisible côté serveur.
  return fetch(url, {
    method: req.method,
    headers: {
      ...(typeContenu ? { 'Content-Type': typeContenu } : {}),
      ...(jetonAcces ? { Authorization: `Bearer ${jetonAcces}` } : {}),
    },
    body: corps,
    cache: 'no-store',
  });
}

async function traiter(req: NextRequest, chemin: string[]): Promise<NextResponse> {
  const route = chemin.join('/');
  const jar = await cookies();

  const sansCorps = req.method === 'GET' || req.method === 'HEAD';
  let typeContenu = req.headers.get('content-type');

  // Un envoi de fichier est binaire : le lire en texte le corromprait. Il est
  // repris en octets bruts.
  let corps: BodyInit | undefined = sansCorps
    ? undefined
    : typeContenu?.includes('json')
      ? await req.text()
      : new Uint8Array(await req.arrayBuffer());

  // Le navigateur ne détient plus le jeton de rafraîchissement : c'est le
  // mandataire qui le fournit à l'API, depuis le cookie httpOnly.
  if (route === 'auth/rafraichir' || route === 'auth/deconnexion') {
    const jeton = jar.get(COOKIE_REFRESH)?.value;
    if (!jeton) {
      const sortie = NextResponse.json(
        {
          status: 'error',
          message: 'Session expirée. Reconnectez-vous.',
          error: { code: 'JETON_INVALIDE', message: 'Session expirée. Reconnectez-vous.' },
        },
        { status: 401 },
      );
      sortie.cookies.delete(COOKIE_ACCES);
      sortie.cookies.delete(COOKIE_REFRESH);
      return sortie;
    }
    corps = JSON.stringify({ refreshToken: jeton });
    typeContenu = 'application/json';
  }

  let res = await appeler(route, req, jar.get(COOKIE_ACCES)?.value, corps, typeContenu);

  // Réponse binaire (PDF d'attestation, de certificat, registre) : elle est
  // relayée telle quelle. Aucun jeton n'y transite, il n'y a rien à extraire.
  const binaire = res.ok && !(res.headers.get('content-type') ?? '').includes('json');
  if (binaire) {
    return new NextResponse(res.body, {
      status: res.status,
      headers: {
        'Content-Type': res.headers.get('content-type') ?? 'application/octet-stream',
        'Content-Disposition': res.headers.get('content-disposition') ?? 'attachment',
        'Cache-Control': 'no-store, no-cache, must-revalidate, private',
      },
    });
  }

  let donnees = (await res.json().catch(() => ({}))) as ReponseJetons;

  // Session expirée : on renouvelle puis on rejoue la requête, une seule fois.
  const refresh = jar.get(COOKIE_REFRESH)?.value;
  const codeErreur = (donnees as { error?: { code?: string } }).error?.code;
  const expiree = res.status === 401 && (codeErreur === 'JETON_EXPIRE' || codeErreur === 'NON_AUTHENTIFIE');

  let nouveauxJetons: ReponseJetons | null = null;

  if (expiree && refresh && route !== 'auth/rafraichir') {
    nouveauxJetons = await rafraichirUnique(refresh);

    if (nouveauxJetons?.accessToken) {
      res = await appeler(route, req, nouveauxJetons.accessToken, corps, typeContenu);
      donnees = (await res.json().catch(() => ({}))) as ReponseJetons;
    } else {
      // Refresh refusé : la session est morte, on nettoie.
      const sortie = NextResponse.json(
        { status: 'error', message: 'Session expirée. Reconnectez-vous.', error: { code: 'JETON_INVALIDE' } },
        { status: 401 },
      );
      sortie.cookies.delete(COOKIE_ACCES);
      sortie.cookies.delete(COOKIE_REFRESH);
      return sortie;
    }
  }

  // Les jetons ne franchissent jamais la frontière du navigateur : ils sont
  // extraits du corps de réponse et déposés en cookies httpOnly.
  const jetons = nouveauxJetons ?? donnees;
  const { accessToken, refreshToken, ...reste } = jetons;
  const corpsSortie = nouveauxJetons ? donnees : reste;
  delete (corpsSortie as ReponseJetons).accessToken;
  delete (corpsSortie as ReponseJetons).refreshToken;

  const sortie = NextResponse.json(corpsSortie, { status: res.status });
  const opts = optionsCookie(req);

  if (accessToken) {
    // Le jeton d'accès est court (15 min) ; le cookie est de session.
    sortie.cookies.set(COOKIE_ACCES, accessToken, opts);
  }
  if (refreshToken) {
    sortie.cookies.set(COOKIE_REFRESH, refreshToken, { ...opts, maxAge: 30 * 86_400 });
  }

  if (route === 'auth/deconnexion') {
    sortie.cookies.delete(COOKIE_ACCES);
    sortie.cookies.delete(COOKIE_REFRESH);
  }

  return sortie;
}

type Contexte = { params: Promise<{ chemin: string[] }> };

export async function GET(req: NextRequest, ctx: Contexte) {
  return traiter(req, (await ctx.params).chemin);
}
export async function POST(req: NextRequest, ctx: Contexte) {
  return traiter(req, (await ctx.params).chemin);
}
export async function PATCH(req: NextRequest, ctx: Contexte) {
  return traiter(req, (await ctx.params).chemin);
}
export async function DELETE(req: NextRequest, ctx: Contexte) {
  return traiter(req, (await ctx.params).chemin);
}
