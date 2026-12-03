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

/**
 * The campaign marker, read once per page load.
 *
 * A UTM tag is on the URL that brought someone here, and the client router may
 * replace the address bar before the beacon is sent, so it is captured at start.
 * Only these three parameters are read; nothing else in the query string is
 * looked at.
 */
const campaign = (() => {
  if (typeof window === 'undefined') return {};
  const params = new URLSearchParams(window.location.search);
  const pick = (name: string) => {
    const value = params.get(name);
    return value ? value.slice(0, 60) : null;
  };
  const utmSource = pick('utm_source');
  const utmMedium = pick('utm_medium');
  const utmCampaign = pick('utm_campaign');
  return utmSource || utmMedium || utmCampaign ? { utmSource, utmMedium, utmCampaign } : {};
})();

function shouldTrack(pathname: string): boolean {
  if (pathname.startsWith('/studio')) return false;
  if (pathname.startsWith('/api/')) return false;
  if (pathname === '/offline/') return false;
  return true;
}

function send(body: Record<string, unknown>) {
  const payload = JSON.stringify(body);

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
  send({ path, referrer: document.referrer || null, ...campaign });
}

track();
document.addEventListener('astro:page-load', track);

/*
 * Deliberate actions.
 *
 * A page load records the page; these record what a reader chose to do on it, so
 * one row per action. The listener reads a `data-intent` attribute rather than
 * guessing from link text or URL shape, because a guess would attribute a click
 * to the wrong project as soon as a URL changed.
 *
 * No link text and no destination beyond a short label is sent. The host or slug
 * is what a report needs; the full URL can carry a query the reader did not
 * intend to share.
 */
type Intent = 'github_click' | 'demo_click' | 'cv_download' | 'external_link_click';

function actionFor(anchor: HTMLAnchorElement): { event: Intent; target: string | null } | null {
  const declared = anchor.dataset.intent as Intent | undefined;

  // A project's own links sit on a project page, so the slug comes from the path.
  const projectSlug = /^\/work\/([a-z0-9-]+)\//.exec(window.location.pathname)?.[1] ?? null;
  const href = anchor.getAttribute('href') ?? '';

  let host: string | null = null;
  try {
    const url = new URL(href, window.location.href);
    host = url.hostname.replace(/^www\./, '');
    // A link to this site is navigation, and the page load already records it.
    if (host === window.location.hostname) return null;
  } catch {
    return null;
  }

  if (declared) return { event: declared, target: declared === 'cv_download' ? host : projectSlug ?? host };

  // GitHub: the link a reader follows to read the code.
  if (host === 'github.com') return { event: 'github_click', target: projectSlug ?? 'github.com' };

  /*
   * Everything else outbound. This is deliberately the broadest bucket and it is
   * named as such: it says a link was followed, not that it mattered more than
   * any other. Demo links are recognised only where the markup says so, because
   * unlike GitHub there is no single host to key on.
   */
  return { event: 'external_link_click', target: host };
}

document.addEventListener('click', (event) => {
  const anchor = (event.target as Element | null)?.closest?.('a');
  if (!(anchor instanceof HTMLAnchorElement)) return;
  const action = actionFor(anchor);
  if (!action) return;
  send({
    path: window.location.pathname,
    referrer: null,
    event: action.event,
    target: action.target,
  });
});
