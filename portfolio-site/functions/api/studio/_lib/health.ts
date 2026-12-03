/**
 * Technical health, measured or declared — never invented.
 *
 * The hard part of a health screen is not collecting numbers, it is not lying
 * about them. A Worker can measure a request it is serving, and it can ask Google
 * for field data Chrome has already collected. It cannot measure uptime — nothing
 * observes the site when nobody is visiting — and it cannot see a broken link
 * until someone crawls. So each figure carries a `basis` saying how it was
 * obtained, and the four basis values have different meanings:
 *
 *   measured  — observed directly, now.
 *   sampled   — a real measurement of a subset (CrUX reports the previous 28 days).
 *   scheduled — recorded by a job that runs on a timer, so it is complete only
 *               for the times it ran.
 *   unavailable — not measured. Always carries the reason and what would change it.
 *
 * The type exists so a new column cannot be added without choosing one.
 */

export type Basis = 'measured' | 'sampled' | 'scheduled' | 'unavailable';

export interface Reading {
  id: string;
  label: string;
  /** The value, or null when there is nothing honest to show. */
  value: number | null;
  unit: string | null;
  basis: Basis;
  /** How this number was obtained, in the words the screen shows. */
  source: string;
  /** Why it is unavailable, when it is. Never rendered when basis is not unavailable. */
  reason?: string;
  /** What would make it available. */
  unlocks?: string;
  /** Google's rating, when the source supplies one. */
  rating?: 'good' | 'needs-improvement' | 'poor' | null;
}

/* ---------------------------------------------------------------------------
 * Latency
 * ------------------------------------------------------------------------- */

/**
 * A rolling summary of response times, kept in D1 rather than recomputed.
 *
 * Only aggregate counts are stored: how many requests fell into each bucket. No
 * path, no address, no per-request row — the same reason the visit counter stores
 * a day-level hash and nothing else. Percentiles are then estimated from the
 * histogram, which is accurate enough to the nearest bucket and cannot leak a
 * single slow request.
 */
export const LATENCY_TABLE = 'health_samples';

export interface LatencyBuckets {
  /** Upper bounds in milliseconds; the last bucket is everything above. */
  bounds: number[];
  counts: number[];
  total: number;
  sumMs: number;
}

export function emptyLatency(): LatencyBuckets {
  const bounds = [50, 100, 200, 400, 800, 1600, 3200];
  return { bounds, counts: new Array(bounds.length + 1).fill(0), total: 0, sumMs: 0 };
}

export function bucketFor(ms: number, bounds: number[]): number {
  for (let i = 0; i < bounds.length; i += 1) if (ms <= bounds[i]) return i;
  return bounds.length;
}

export function addSample(buckets: LatencyBuckets, ms: number): LatencyBuckets {
  if (!Number.isFinite(ms) || ms < 0) return buckets;
  const index = bucketFor(ms, buckets.bounds);
  const counts = [...buckets.counts];
  counts[index] += 1;
  return { ...buckets, counts, total: buckets.total + 1, sumMs: buckets.sumMs + ms };
}

/**
 * A percentile from a histogram, linearly interpolated inside its bucket.
 *
 * Returns null rather than 0 when there are no samples: "no data" and "instant"
 * are opposite facts and must not render the same.
 */
export function percentile(buckets: LatencyBuckets, p: number): number | null {
  if (buckets.total === 0) return null;
  const target = Math.ceil((p / 100) * buckets.total);
  let seen = 0;
  for (let i = 0; i < buckets.counts.length; i += 1) {
    const count = buckets.counts[i];
    if (count === 0) continue;
    if (seen + count >= target) {
      const lower = i === 0 ? 0 : buckets.bounds[i - 1];
      const upper = i === buckets.bounds.length ? lower * 2 : buckets.bounds[i];
      // Spread the target's position across the bucket, so a p95 inside the
      // 200–400 band does not read as exactly 200.
      const within = (target - seen) / count;
      return Math.round(lower + (upper - lower) * within);
    }
    seen += count;
  }
  return buckets.bounds[buckets.bounds.length - 1];
}

export function meanMs(buckets: LatencyBuckets): number | null {
  if (buckets.total === 0) return null;
  return Math.round(buckets.sumMs / buckets.total);
}

/* ---------------------------------------------------------------------------
 * Core Web Vitals
 * ------------------------------------------------------------------------- */

export interface VitalReading {
  id: 'lcp' | 'inp' | 'cls';
  label: string;
  value: number | null;
  unit: 'ms' | 'score';
  rating: 'good' | 'needs-improvement' | 'poor' | null;
  /** Google's own thresholds, carried so the screen colours by the real line. */
  good: number;
  poor: number;
}

const VITALS: Array<{ id: VitalReading['id']; label: string; unit: 'ms' | 'score'; good: number; poor: number }> = [
  { id: 'lcp', label: 'Largest Contentful Paint', unit: 'ms', good: 2500, poor: 4000 },
  { id: 'inp', label: 'Interaction to Next Paint', unit: 'ms', good: 200, poor: 500 },
  { id: 'cls', label: 'Cumulative Layout Shift', unit: 'score', good: 0.1, poor: 0.25 },
];

export function rateVital(id: VitalReading['id'], value: number): 'good' | 'needs-improvement' | 'poor' {
  const spec = VITALS.find((v) => v.id === id);
  if (!spec) return 'poor';
  if (value <= spec.good) return 'good';
  if (value <= spec.poor) return 'needs-improvement';
  return 'poor';
}

/**
 * Reads Core Web Vitals from the Chrome UX Report API.
 *
 * The key is optional. Without it the reading is `unavailable` with the reason
 * stated — never a placeholder score, and never an estimate from this site's own
 * timing, which would measure the wrong thing (a lab number for one request is not
 * a field measurement of real visitors' devices).
 */
export async function fetchVitals(input: {
  origin: string;
  apiKey: string | undefined;
  fetchImpl: typeof fetch;
}): Promise<{ readings: VitalReading[]; basis: Basis; reason?: string; unlocks?: string }> {
  const { origin, apiKey, fetchImpl } = input;
  const fallback = VITALS.map((v) => ({ ...v, value: null, rating: null }));

  if (!apiKey) {
    return {
      readings: fallback,
      basis: 'unavailable',
      reason: 'No Chrome UX Report key is configured, so field data is not being requested.',
      unlocks: 'Add CRUX_API_KEY in Cloudflare Pages. The API is free; the key only identifies the caller.',
    };
  }

  try {
    const res = await fetchImpl(`https://chromeuxreport.googleapis.com/v1/records:queryRecord?key=${apiKey}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ origin, metrics: ['largest_contentful_paint', 'interaction_to_next_paint', 'cumulative_layout_shift'] }),
      signal: AbortSignal.timeout(8000),
    });

    if (res.status === 404) {
      // Not an error: CrUX only has an origin once enough Chrome users have
      // visited it. A low-traffic site legitimately has no field data.
      return {
        readings: fallback,
        basis: 'unavailable',
        reason: 'Chrome has not collected enough visits to this origin to publish field data. It needs a threshold of real Chrome users over 28 days.',
        unlocks: 'Nothing to fix. The reading appears on its own once traffic is high enough.',
      };
    }
    if (!res.ok) {
      return {
        readings: fallback,
        basis: 'unavailable',
        reason: `The Chrome UX Report API answered ${res.status}.`,
        unlocks: 'Check that the API is enabled for the key in Google Cloud.',
      };
    }

    const body = (await res.json()) as {
      record?: { metrics?: Record<string, { percentiles?: { p75?: number } }> };
    };
    const metrics = body.record?.metrics ?? {};
    const pick = (name: string) => metrics[name]?.percentiles?.p75 ?? null;

    const lcp = pick('largest_contentful_paint');
    const inp = pick('interaction_to_next_paint');
    // CLS arrives as a string in some responses and as a number in others.
    const rawCls = metrics.cumulative_layout_shift?.percentiles?.p75;
    const cls = rawCls === undefined ? null : Number(rawCls);

    return {
      readings: VITALS.map((v) => {
        const value = v.id === 'lcp' ? lcp : v.id === 'inp' ? inp : Number.isFinite(cls) ? cls : null;
        return { ...v, value, rating: value === null ? null : rateVital(v.id, value) };
      }),
      basis: 'sampled',
    };
  } catch {
    return {
      readings: fallback,
      basis: 'unavailable',
      reason: 'The Chrome UX Report API could not be reached.',
      unlocks: 'Try again; if it persists, check Cloudflare’s outbound access.',
    };
  }
}

/* ---------------------------------------------------------------------------
 * Sitemap and links
 * ------------------------------------------------------------------------- */

/**
 * Checks the sitemap and every URL in it.
 *
 * This is a scheduled check, not an always-on one: it runs when this route is
 * called, and reports the time it ran. Calling a fetched page "up" at any other
 * moment would be a claim nobody verified.
 */
/**
 * Why a URL could not be fetched. The three are different facts:
 * - `not_found` and `error` are facts about the page.
 * - `unreachable` is a fact about this Worker's network, and must never be
 *   presented as a broken link, or a misconfigured deployment looks like a site
 *   full of 404s.
 */
export type LinkProblem = 'not_found' | 'error' | 'unreachable';

export interface LinkResult {
  url: string;
  status: number | null;
  ok: boolean;
  problem?: LinkProblem;
  detail?: string;
}

export async function checkSitemap(input: {
  origin: string;
  fetchImpl: typeof fetch;
  limit?: number;
}): Promise<{
  sitemap: { url: string; ok: boolean; reason?: string; problem?: LinkProblem };
  urls: LinkResult[];
  checkedAt: string;
  truncated: boolean;
}> {
  const { origin, fetchImpl } = input;
  const limit = input.limit ?? 40;
  const checkedAt = new Date().toISOString();
  const sitemapUrl = `${origin}/sitemap-index.xml`;

  const read = async (
    url: string
  ): Promise<{ ok: boolean; body: string; reason?: string; problem?: LinkProblem }> => {
    try {
      const res = await fetchImpl(url, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) {
        return {
          ok: false,
          body: '',
          reason: `answered ${res.status}`,
          problem: res.status === 404 ? 'not_found' : 'error',
        };
      }
      return { ok: true, body: await res.text() };
    } catch {
      // No response at all: the fetcher could not open a connection. That is a
      // statement about this Worker, not about the URL.
      return { ok: false, body: '', reason: 'this Worker could not reach the internet', problem: 'unreachable' };
    }
  };

  const index = await read(sitemapUrl);
  if (!index.ok) {
    return {
      sitemap: { url: sitemapUrl, ok: false, reason: index.reason, problem: index.problem },
      urls: [],
      checkedAt,
      truncated: false,
    };
  }

  // @astrojs/sitemap emits an index pointing at child sitemaps; a single sitemap is
  // also valid, so both shapes are read.
  const locs = [...index.body.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].trim());
  // A sitemap index lists child *sitemaps*, which are the only URLs ending .xml in
  // it. Astro also names the file `sitemap-0.xml`, so a suffix test alone cannot
  // tell a page from a child sitemap — the shape of the document can.
  const isIndex = /<sitemapindex[\s>]/.test(index.body);
  // A child sitemap is recorded as an *absolute* URL by Astro, pointing at whatever
  // `site` says in the config. Following it as given would crawl a different origin
  // than the one being checked (and, locally, an unreachable production origin), so
  // the path is re-based onto the origin under test.
  const onOrigin = (loc: string) => {
    try {
      const parsed = new URL(loc, origin);
      return `${origin}${parsed.pathname}${parsed.search}`;
    } catch {
      return loc;
    }
  };
  const children = isIndex ? locs.map(onOrigin) : [];
  const urls = isIndex ? [] : locs.map(onOrigin);

  if (children.length > 0 && urls.length === 0) {
    for (const child of children.slice(0, 5)) {
      const body = await read(child);
      if (body.ok) urls.push(...[...body.body.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => onOrigin(m[1].trim())));
    }
  }

  const unique = [...new Set(urls)];
  const checked = unique.slice(0, limit);
  const results = await Promise.all(
    checked.map(async (url): Promise<LinkResult> => {
      try {
        const res = await fetchImpl(url, { method: 'GET', signal: AbortSignal.timeout(8000) });
        return {
          url,
          status: res.status,
          ok: res.ok,
          problem: res.ok ? undefined : res.status === 404 ? 'not_found' : 'error',
          detail: res.ok ? undefined : `answered ${res.status}`,
        };
      } catch {
        return { url, status: null, ok: false, problem: 'unreachable', detail: 'this Worker could not reach the internet' };
      }
    })
  );

  return {
    sitemap: { url: sitemapUrl, ok: true },
    urls: results,
    checkedAt,
    truncated: unique.length > checked.length,
  };
}

/* ---------------------------------------------------------------------------
 * Uptime
 * ------------------------------------------------------------------------- */

/**
 * Uptime is deliberately not measured here.
 *
 * This Worker only runs when a request arrives, so it observes nothing while the
 * site is idle — which is most of the time for a personal site. A number derived
 * from "all the requests I saw succeeded" would read as 100% forever, including
 * through an outage that nobody was present for. A scheduler is the honest fix, and
 * it belongs with Goal 6's monitoring rather than being simulated here.
 */
export function uptimeReading(): Reading {
  return {
    id: 'uptime',
    label: 'Uptime',
    value: null,
    unit: '%',
    basis: 'unavailable',
    source: 'Nothing observes the site when nobody is visiting.',
    reason: 'This Worker only runs when a request arrives, so it cannot see downtime. Reporting "100%" from its own successful requests would be true even during an outage.',
    unlocks: 'A scheduled check from outside the site. Planned with Goal 6, not faked here.',
  };
}
