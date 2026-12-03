/**
 * GET /api/studio/health — technical health for the site.
 *
 * Every reading says how it was obtained. Three of the four bases are measured
 * here and now; uptime is not, and says so instead of reporting a flattering 100%.
 *
 * The sitemap and link checks are the slow part, so they are opt-in (`?deep=1`)
 * and report when they ran. They are never run implicitly on page load: forty
 * fetches every time somebody opens the tab would be a small denial of service
 * against the site itself.
 */
import type { StudioEnv } from '../_lib/session';
import { jsonResponse, unauthorizedMessage, verifyAnySession } from '../_lib/session';
import {
  emptyLatency,
  fetchVitals,
  checkSitemap,
  meanMs,
  percentile,
  uptimeReading,
  type Basis,
  type LatencyBuckets,
  type Reading,
} from '../_lib/health';

interface HealthEnv extends StudioEnv {
  CRUX_API_KEY?: string;
  /** The origin to measure. Falls back to the request's own origin. */
  SITE_ORIGIN?: string;
}

interface SampleRow {
  day: string;
  total: number;
  sum_ms: number;
  b_50: number;
  b_100: number;
  b_200: number;
  b_400: number;
  b_800: number;
  b_1600: number;
  b_3200: number;
  b_over: number;
}

async function readLatency(env: HealthEnv): Promise<{ buckets: LatencyBuckets; days: number; error?: string }> {
  const buckets = emptyLatency();
  if (!env.STUDIO_DB) return { buckets, days: 0, error: 'The database is not bound, so no latency has been recorded.' };

  try {
    const { results } = await env.STUDIO_DB.prepare(
      `SELECT day, total, sum_ms, b_50, b_100, b_200, b_400, b_800, b_1600, b_3200, b_over
         FROM health_samples
        WHERE day >= date('now', '-7 days')`
    ).all<SampleRow>();

    const rows = results ?? [];
    const merged = rows.reduce<LatencyBuckets>((acc, row) => {
      const counts = [
        row.b_50,
        row.b_100,
        row.b_200,
        row.b_400,
        row.b_800,
        row.b_1600,
        row.b_3200,
        row.b_over,
      ];
      return {
        bounds: acc.bounds,
        counts: acc.counts.map((value, index) => value + (counts[index] ?? 0)),
        total: acc.total + row.total,
        sumMs: acc.sumMs + row.sum_ms,
      };
    }, buckets);

    return { buckets: merged, days: rows.length };
  } catch {
    return { buckets, days: 0, error: 'The health_samples table does not exist yet. Run the schema step in Settings.' };
  }
}

export const onRequestGet: PagesFunction<HealthEnv> = async ({ request, env }) => {
  const session = await verifyAnySession(request, env);
  if (!session) return jsonResponse({ ok: false, error: 'unauthorized', message: unauthorizedMessage(request, env) }, 401);

  const url = new URL(request.url);
  const deep = url.searchParams.get('deep') === '1';
  const origin = env.SITE_ORIGIN?.trim() || url.origin;

  const [latency, vitals] = await Promise.all([
    readLatency(env),
    fetchVitals({ origin, apiKey: env.CRUX_API_KEY?.trim(), fetchImpl: fetch }),
  ]);

  const p50 = percentile(latency.buckets, 50);
  const p95 = percentile(latency.buckets, 95);
  const mean = meanMs(latency.buckets);

  const serverTiming: Reading[] = [
    {
      id: 'p50',
      label: 'Typical response (p50)',
      value: p50,
      unit: 'ms',
      basis: p50 === null ? 'unavailable' : 'scheduled',
      source: `Recorded by this Worker on ${latency.buckets.total} request${latency.buckets.total === 1 ? '' : 's'} over the last 7 days, in fixed buckets.`,
      reason: p50 === null ? latency.error ?? 'No requests have been recorded yet.' : undefined,
      unlocks: p50 === null ? 'Any visit to the site records one. The figure appears after the first request.' : undefined,
    },
    {
      id: 'p95',
      label: 'Slow tail (p95)',
      value: p95,
      unit: 'ms',
      basis: p95 === null ? 'unavailable' : 'scheduled',
      source: 'Estimated from the same histogram. Accurate to the bucket, not to the millisecond.',
      reason: p95 === null ? latency.error ?? 'No requests have been recorded yet.' : undefined,
    },
    {
      id: 'mean',
      label: 'Average',
      value: mean,
      unit: 'ms',
      basis: mean === null ? 'unavailable' : 'scheduled',
      source: 'Recorded by this Worker. An average hides a slow tail, which is why p95 is shown beside it.',
      reason: mean === null ? latency.error ?? 'No requests have been recorded yet.' : undefined,
    },
  ];

  const bases: Record<string, Basis> = {
    serverTiming: serverTiming.some((r) => r.basis !== 'unavailable') ? 'scheduled' : 'unavailable',
    vitals: vitals.basis,
    uptime: 'unavailable',
  };

  const payload: Record<string, unknown> = {
    ok: true,
    source: 'health',
    measuredAt: new Date().toISOString(),
    origin,
    serverTiming,
    latency: {
      samples: latency.buckets.total,
      daysRecorded: latency.days,
      bounds: latency.buckets.bounds,
      counts: latency.buckets.counts,
    },
    vitals: {
      basis: vitals.basis,
      reason: vitals.reason,
      unlocks: vitals.unlocks,
      readings: vitals.readings,
    },
    uptime: uptimeReading(),
    bases,
  };

  if (deep) {
    const sitemap = await checkSitemap({ origin, fetchImpl: fetch });
    // A crawl that could not connect says nothing about the site's links, so it is
    // reported as unreachable rather than as a wall of broken pages.
    const unreachable = sitemap.urls.filter((row) => row.problem === 'unreachable');
    const broken = sitemap.urls.filter((row) => !row.ok && row.problem !== 'unreachable');
    const reachable = unreachable.length < sitemap.urls.length || sitemap.urls.length === 0;

    payload.sitemap = {
      ...sitemap,
      basis: 'scheduled' as Basis,
      brokenCount: broken.length,
      unreachableCount: unreachable.length,
      reachable,
      reason: reachable
        ? undefined
        : 'None of the sitemap URLs could be reached from this Worker, so nothing was actually checked. This is a network restriction on the deployment, not a broken site.',
    };
  } else {
    payload.sitemap = {
      basis: 'unavailable' as Basis,
      reason: 'The sitemap and link check fetches every URL in the sitemap, so it runs only when asked.',
      unlocks: 'Press "Check now" on this screen.',
    };
  }

  return jsonResponse(payload);
};
