/**
 * Offline shell for the installed app.
 *
 * Strategy, chosen so a stale cache can never show an old site to a visitor:
 * - Pages and everything else: network first, cache only as an offline fallback.
 * - Build assets under /_astro/ are content-hashed, so cache-first is safe there.
 * - /api/ and /studio/ are never cached.
 */
// Bump this whenever the shell behaviour changes: the activate step deletes
// every cache whose name does not end in the current version, which is what
// makes a new deploy visible on the next load instead of a week later.
const VERSION = 'v4';
const SHELL_CACHE = `leo-shell-${VERSION}`;
const ASSET_CACHE = `leo-assets-${VERSION}`;
const OFFLINE_URL = '/offline/';

const NEVER_CACHE = ['/api/', '/studio/'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll([OFFLINE_URL, '/', '/manifest.webmanifest']))
      .catch(() => undefined)
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((key) => /^(leo-shell-|leo-assets-)/.test(key) && !key.endsWith(VERSION)).map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

function isCacheableAsset(url) {
  return url.pathname.startsWith('/_astro/') || /\.(?:woff2?|png|jpe?g|svg|webp|avif|mp4|css|js)$/i.test(url.pathname);
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname === '/studio') return;
  if (NEVER_CACHE.some((prefix) => url.pathname.startsWith(prefix))) return;

  if (isCacheableAsset(url)) {
    event.respondWith(
      caches.match(request).then(
        (cached) =>
          cached ||
          fetch(request).then((response) => {
            if (response.ok) {
              const copy = response.clone();
              caches.open(ASSET_CACHE).then((cache) => cache.put(request, copy));
            }
            return response;
          })
      )
    );
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(SHELL_CACHE).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() =>
          caches
            .match(request)
            .then((cached) => cached || caches.match(OFFLINE_URL))
            .then((cached) => cached || Response.error())
        )
    );
  }
});
