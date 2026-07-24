/**
 * Service worker Ekanbonou.
 *
 * RÈGLE ABSOLUE : aucune donnée nominative n'est mise en cache.
 * Le registre des actionnaires, les fiches et les mouvements sont des données
 * personnelles et financières : un appareil perdu ou partagé ne doit rien en
 * conserver. Seule la coquille de l'application est mise en cache, pour que
 * l'application s'ouvre hors ligne et affiche un message explicite.
 */
const CACHE = 'ekanbonou-coquille-v1';
const COQUILLE = ['/', '/hors-ligne', '/manifest.webmanifest', '/logo.jpeg'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(COQUILLE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((cles) => Promise.all(cles.filter((c) => c !== CACHE).map((c) => caches.delete(c))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);

  // Réseau uniquement pour l'API : jamais de mise en cache de données métier.
  const estApi =
    url.pathname.startsWith('/v1') ||
    url.hostname.endsWith('.supabase.co') ||
    url.port === '3001';

  if (estApi || e.request.method !== 'GET') return;

  e.respondWith(
    fetch(e.request)
      .then((res) => {
        // Seuls les actifs statiques immuables sont mis en cache.
        if (res.ok && url.pathname.startsWith('/_next/static')) {
          const copie = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copie));
        }
        return res;
      })
      .catch(() =>
        caches.match(e.request).then((r) => r ?? caches.match('/hors-ligne')),
      ),
  );
});
