/**
 * Records one response-time sample per request.
 *
 * This is the only automatic write on the site, so it is kept to the minimum that
 * still produces a usable number: a count in a fixed bucket, plus a running total.
 * No path, no address, no per-request row, no identifier of any kind.
 *
 * Two deliberate exclusions:
 * - `/studio` traffic is skipped, for the same reason it is not counted as a visit:
 *   the owner reloading a dashboard is not a measurement of the site.
 * - The write is deferred with `waitUntil`, so measuring never slows the response
 *   it is measuring.
 */
interface SampleEnv {
  STUDIO_DB?: {
    prepare(query: string): {
      bind(...values: unknown[]): { run(): Promise<{ success: boolean }> };
    };
  };
}

export const onRequest: PagesFunction<SampleEnv> = async (context) => {
  const { request, env, next } = context;
  const url = new URL(request.url);

  const ignored =
    url.pathname.startsWith('/studio') ||
    url.pathname.startsWith('/api/studio') ||
    url.pathname.startsWith('/api/track') ||
    request.method !== 'GET';

  if (ignored || !env.STUDIO_DB) return next();

  const started = Date.now();
  const response = await next();
  const elapsed = Date.now() - started;

  // Bucket bounds must match functions/api/studio/_lib/health.ts.
  const bounds = [50, 100, 200, 400, 800, 1600, 3200];
  const column = bounds.find((limit) => elapsed <= limit) ?? null;
  const key = column === null ? 'b_over' : `b_${column}`;
  const day = new Date().toISOString().slice(0, 10);

  const write = env.STUDIO_DB.prepare(
    `INSERT INTO health_samples (day, total, sum_ms, ${key}) VALUES (?, 1, ?, 1)
       ON CONFLICT(day) DO UPDATE SET
         total = total + 1,
         sum_ms = sum_ms + excluded.sum_ms,
         ${key} = ${key} + 1`
  )
    .bind(day, elapsed)
    .run()
    .catch(() => undefined);

  context.waitUntil(write);
  return response;
};
