/** Network-only private app. Never cache credentials, owner HTML or API data. */
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || event.request.mode !== 'navigate' || !url.pathname.startsWith('/studio/')) return;
  event.respondWith(fetch(event.request).catch(() => new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Leo Studio · Offline</title><body style="background:#080e1c;color:#e8edf5;font:16px/1.6 system-ui;padding:2rem"><h1>You’re offline</h1><p>Reconnect to open Leo Studio. Private pages and conversations are not cached on this device.</p><a style="color:#65e5e0" href="/studio/">Try again</a></body></html>`, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } })));
});
