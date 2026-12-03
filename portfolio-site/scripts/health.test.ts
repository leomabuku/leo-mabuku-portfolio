/**
 * Technical health, where the risk is not a wrong number but a confident one.
 *
 * Every test below is about a distinction the screen could otherwise lose:
 * no data is not zero, an unverified moment is not uptime, and a lab measurement
 * is not a field measurement.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  addSample,
  bucketFor,
  checkSitemap,
  emptyLatency,
  fetchVitals,
  meanMs,
  percentile,
  rateVital,
  uptimeReading,
} from '../functions/api/studio/_lib/health';
import { onRequestGet as healthGet } from '../functions/api/studio/health/index';

const SECRET = 'test-secret';

const sign = async (payload: string) => {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload)));
  let binary = '';
  for (const b of sig) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

const cookie = async () => {
  const now = Math.floor(Date.now() / 1000);
  const payload = btoa(JSON.stringify({ login: 'leomabuku', name: 'L', avatarUrl: '', iat: now, exp: now + 600 }))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  return `studio_session=${payload}.${await sign(payload)}`;
};

const env = (overrides: Record<string, unknown> = {}) =>
  ({ STUDIO_SESSION_SECRET: SECRET, SITE_ORIGIN: 'https://leomabuku.me', ...overrides }) as never;

afterEach(() => vi.unstubAllGlobals());

describe('the latency histogram', () => {
  it('puts a sample in the smallest bucket that contains it', () => {
    const bounds = [50, 100, 200];
    expect(bucketFor(30, bounds)).toBe(0);
    expect(bucketFor(50, bounds)).toBe(0);
    expect(bucketFor(51, bounds)).toBe(1);
    expect(bucketFor(2000, bounds)).toBe(3);
  });

  it('returns null, not zero, when nothing has been recorded', () => {
    const empty = emptyLatency();
    // "No data" and "instantaneous" are opposite facts.
    expect(percentile(empty, 50)).toBeNull();
    expect(meanMs(empty)).toBeNull();
  });

  it('estimates a percentile inside the bucket rather than at its edge', () => {
    let buckets = emptyLatency();
    // Ten samples: nine at 60ms (bucket 50–100), one at 500ms.
    for (let i = 0; i < 9; i += 1) buckets = addSample(buckets, 60);
    buckets = addSample(buckets, 500);

    const p50 = percentile(buckets, 50)!;
    const p95 = percentile(buckets, 95)!;
    expect(p50).toBeGreaterThan(50);
    expect(p50).toBeLessThanOrEqual(100);
    // The tail must actually reflect the slow request.
    expect(p95).toBeGreaterThan(400);
  });

  it('reports the mean from the running total, not from the buckets', () => {
    let buckets = emptyLatency();
    buckets = addSample(buckets, 100);
    buckets = addSample(buckets, 300);
    expect(meanMs(buckets)).toBe(200);
  });

  it('ignores a nonsensical duration instead of corrupting the histogram', () => {
    const buckets = addSample(emptyLatency(), Number.NaN);
    expect(buckets.total).toBe(0);
  });
});

describe('Core Web Vitals', () => {
  it('rates against Google’s real thresholds', () => {
    expect(rateVital('lcp', 2000)).toBe('good');
    expect(rateVital('lcp', 3000)).toBe('needs-improvement');
    expect(rateVital('lcp', 5000)).toBe('poor');
    expect(rateVital('cls', 0.05)).toBe('good');
    expect(rateVital('cls', 0.3)).toBe('poor');
  });

  it('says field data is unavailable without a key, and never substitutes a guess', async () => {
    const result = await fetchVitals({ origin: 'https://leomabuku.me', apiKey: undefined, fetchImpl: fetch });
    expect(result.basis).toBe('unavailable');
    expect(result.readings.every((r) => r.value === null)).toBe(true);
    expect(result.unlocks).toContain('CRUX_API_KEY');
  });

  it('treats a 404 as "not enough traffic", which is not a fault', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404 })));
    const result = await fetchVitals({ origin: 'https://leomabuku.me', apiKey: 'k', fetchImpl: fetch });
    expect(result.basis).toBe('unavailable');
    expect(result.reason).toContain('enough visits');
    // Nothing to fix is different from something broken.
    expect(result.unlocks).toContain('Nothing to fix');
  });

  it('reads real percentiles as sampled data, and rates each one', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({
          record: {
            metrics: {
              largest_contentful_paint: { percentiles: { p75: 1800 } },
              interaction_to_next_paint: { percentiles: { p75: 300 } },
              cumulative_layout_shift: { percentiles: { p75: 0.04 } },
            },
          },
        })
      )
    );
    const result = await fetchVitals({ origin: 'https://leomabuku.me', apiKey: 'k', fetchImpl: fetch });
    expect(result.basis).toBe('sampled');
    const lcp = result.readings.find((r) => r.id === 'lcp')!;
    expect(lcp.value).toBe(1800);
    expect(lcp.rating).toBe('good');
    expect(result.readings.find((r) => r.id === 'inp')!.rating).toBe('needs-improvement');
  });

  it('coerces CLS, which arrives as a string in some responses', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({
          record: { metrics: { cumulative_layout_shift: { percentiles: { p75: '0.18' } } } },
        })
      )
    );
    const result = await fetchVitals({ origin: 'https://leomabuku.me', apiKey: 'k', fetchImpl: fetch });
    expect(result.readings.find((r) => r.id === 'cls')!.value).toBe(0.18);
  });
});

describe('uptime', () => {
  it('declines to report a figure rather than deriving one from its own successes', () => {
    const reading = uptimeReading();
    expect(reading.value).toBeNull();
    expect(reading.basis).toBe('unavailable');
    expect(reading.reason).toContain('cannot see downtime');
  });
});

describe('the sitemap and link check', () => {
  it('reads the index, follows one level, and reports each URL', async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        calls.push(url);
        if (url.endsWith('sitemap-index.xml')) {
          return new Response('<sitemapindex><loc>https://leomabuku.me/sitemap-0.xml</loc></sitemapindex>');
        }
        if (url.endsWith('sitemap-0.xml')) {
          return new Response(
            '<urlset><loc>https://leomabuku.me/</loc><loc>https://leomabuku.me/work/</loc></urlset>'
          );
        }
        if (url.endsWith('/work/')) return new Response('gone', { status: 404 });
        return new Response('ok', { status: 200 });
      })
    );

    const result = await checkSitemap({ origin: 'https://leomabuku.me', fetchImpl: fetch });
    expect(result.sitemap.ok).toBe(true);
    expect(result.urls).toHaveLength(2);
    expect(result.urls.find((u) => u.url.endsWith('/work/'))!.ok).toBe(false);
    expect(result.urls.find((u) => u.url === 'https://leomabuku.me/')!.ok).toBe(true);
    // It reports when it ran, because a check is a moment, not a livestream.
    expect(Date.parse(result.checkedAt)).not.toBeNaN();
  });

  it('distinguishes a page that is gone from a Worker that cannot reach the internet', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('sitemap-index.xml')) {
          return new Response('<urlset><loc>https://leomabuku.me/</loc><loc>https://leomabuku.me/old/</loc></urlset>');
        }
        if (url.endsWith('/old/')) return new Response('gone', { status: 404 });
        // No response at all: the connection could not be opened.
        throw new TypeError('fetch failed');
      })
    );
    const result = await checkSitemap({ origin: 'https://leomabuku.me', fetchImpl: fetch });
    const root = result.urls.find((u) => u.url === 'https://leomabuku.me/')!;
    const old = result.urls.find((u) => u.url.endsWith('/old/'))!;
    // The first is about the network, the second about the page. Neither may be
    // reported as the other: a misconfigured deployment once looked like 28 404s.
    expect(root.problem).toBe('unreachable');
    expect(old.problem).toBe('not_found');
  });

  it('re-bases absolute URLs onto the origin under test', async () => {
    // Astro writes absolute production URLs into the sitemap. Crawling those while
    // checking a local build means checking a different site than the one under
    // test — which is what made this look broken.
    const visited: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        visited.push(url);
        if (url.endsWith('sitemap-index.xml')) {
          return new Response('<sitemapindex><loc>https://leomabuku.me/sitemap-0.xml</loc></sitemapindex>');
        }
        if (url.endsWith('sitemap-0.xml')) {
          return new Response('<urlset><loc>https://leomabuku.me/</loc><loc>https://leomabuku.me/work/</loc></urlset>');
        }
        return new Response('ok', { status: 200 });
      })
    );

    const result = await checkSitemap({ origin: 'http://127.0.0.1:8797', fetchImpl: fetch });
    expect(result.urls.map((u) => u.url)).toEqual(['http://127.0.0.1:8797/', 'http://127.0.0.1:8797/work/']);
    // Nothing was sent to production while checking a local server.
    expect(visited.every((url) => !url.includes('leomabuku.me'))).toBe(true);
  });

  it('reports a missing sitemap as a broken sitemap, not an empty one', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 500 })));
    const result = await checkSitemap({ origin: 'https://leomabuku.me', fetchImpl: fetch });
    expect(result.sitemap.ok).toBe(false);
    expect(result.sitemap.reason).toContain('500');
  });

  it('caps how much it crawls, and says when it truncated', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('sitemap-index.xml')) {
          return new Response(`<urlset>${Array.from({ length: 8 }, (_, i) => `<loc>https://leomabuku.me/p${i}/</loc>`).join('')}</urlset>`);
        }
        return new Response('ok', { status: 200 });
      })
    );
    const result = await checkSitemap({ origin: 'https://leomabuku.me', fetchImpl: fetch, limit: 3 });
    expect(result.urls).toHaveLength(3);
    expect(result.truncated).toBe(true);
  });
});

describe('the health route', () => {
  const db = (rows: unknown[] = []) => ({
    prepare: () => ({ bind: () => ({ all: async () => ({ results: rows }) }), all: async () => ({ results: rows }) }),
  });

  const get = async (query = '', overrides: Record<string, unknown> = {}) =>
    healthGet({
      request: new Request(`https://leomabuku.me/api/studio/health${query}`, { headers: { cookie: await cookie() } }),
      env: env(overrides),
    } as never);

  it('refuses an anonymous caller', async () => {
    const res = await healthGet({ request: new Request('https://leomabuku.me/api/studio/health'), env: env() } as never);
    expect(res.status).toBe(401);
  });

  it('keeps every reading when there is no data, and explains each gap', async () => {
    const data = (await (await get('', { STUDIO_DB: db([]) })).json()) as {
      serverTiming: Array<{ basis: string; value: number | null; reason?: string }>;
      vitals: { basis: string };
      uptime: { basis: string };
      sitemap: { basis: string; reason?: string };
    };
    expect(data.serverTiming).toHaveLength(3);
    expect(data.serverTiming.every((r) => r.value === null)).toBe(true);
    expect(data.serverTiming[0].reason).toBeTruthy();
    expect(data.vitals.basis).toBe('unavailable');
    expect(data.uptime.basis).toBe('unavailable');
    // The deep check did not run, and it says why rather than reporting zero broken links.
    expect(data.sitemap.basis).toBe('unavailable');
    expect(data.sitemap.reason).toContain('only when asked');
  });

  it('reports recorded latency as scheduled, with the sample count', async () => {
    const data = (await (
      await get('', {
        STUDIO_DB: db([
          { day: '2026-12-01', total: 100, sum_ms: 12000, b_50: 40, b_100: 50, b_200: 10, b_400: 0, b_800: 0, b_1600: 0, b_3200: 0, b_over: 0 },
        ]),
      })
    ).json()) as { serverTiming: Array<{ basis: string; value: number | null }>; latency: { samples: number } };
    expect(data.latency.samples).toBe(100);
    expect(data.serverTiming[0].value).not.toBeNull();
    expect(data.serverTiming[0].basis).toBe('scheduled');
  });

  it('runs the crawl only when asked, and then reports what it found', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('sitemap-index')) return new Response('<urlset><loc>https://leomabuku.me/</loc></urlset>');
        return new Response('ok', { status: 200 });
      })
    );
    const data = (await (await get('?deep=1', { STUDIO_DB: db([]) })).json()) as {
      sitemap: { basis: string; brokenCount: number; urls: unknown[] };
    };
    expect(data.sitemap.basis).toBe('scheduled');
    expect(data.sitemap.urls).toHaveLength(1);
    expect(data.sitemap.brokenCount).toBe(0);
  });

  it('refuses to call a completely unreachable crawl a broken site', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).includes('sitemap-index')) {
          return new Response('<urlset><loc>https://leomabuku.me/</loc><loc>https://leomabuku.me/work/</loc></urlset>');
        }
        throw new TypeError('fetch failed');
      })
    );
    const data = (await (await get('?deep=1', { STUDIO_DB: db([]) })).json()) as {
      sitemap: { brokenCount: number; unreachableCount: number; reachable: boolean; reason?: string };
    };
    expect(data.sitemap.reachable).toBe(false);
    expect(data.sitemap.brokenCount).toBe(0);
    expect(data.sitemap.unreachableCount).toBe(2);
    expect(data.sitemap.reason).toContain('not a broken site');
  });

  it('says the histogram table is missing rather than showing an empty site as fast', async () => {
    const brokenDb = {
      prepare: () => {
        throw new Error('no such table: health_samples');
      },
    };
    const data = (await (await get('', { STUDIO_DB: brokenDb })).json()) as {
      serverTiming: Array<{ value: number | null; reason?: string }>;
    };
    expect(data.serverTiming[0].value).toBeNull();
    expect(data.serverTiming[0].reason).toContain('Settings');
  });
});
