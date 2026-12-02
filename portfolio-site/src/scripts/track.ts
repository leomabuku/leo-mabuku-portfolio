export {};

/**
 * Sends one page view per route. Loaded from the shared layout so it also runs
 * when the client router swaps pages.
 *
 * Nothing identifying is collected here: no cookie, no local storage, no user
 * agent. The worker turns the request into coarse geography and a device family
 * and throws the rest away. The owner's own studio pages are never counted.
 */
const ENDPOINT = '/api/track';

function shouldTrack(pathname: string): boolean {
  if (pathname.startsWith('/studio')) return false;
  if (pathname.startsWith('/api/')) return false;
  if (pathname === '/offline/') return false;
  return true;
}

function send(path: string) {
  const payload = JSON.stringify({
    path,
    referrer: document.referrer || null,
  });

  // sendBeacon survives a navigation; fetch with keepalive is the fallback.
  if (navigator.sendBeacon) {
    const blob = new Blob([payload], { type: 'application/json' });
    if (navigator.sendBeacon(ENDPOINT, blob)) return;
  }

  void fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: payload,
    keepalive: true,
  }).catch(() => undefined);
}

let lastPath = '';

function track() {
  const path = window.location.pathname;
  if (!shouldTrack(path) || path === lastPath) return;
  lastPath = path;
  send(path);
}

track();
document.addEventListener('astro:page-load', track);
