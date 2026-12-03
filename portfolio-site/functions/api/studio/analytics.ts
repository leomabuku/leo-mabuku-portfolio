import type { StudioEnv } from './_lib/session';
import { jsonResponse, unauthorizedMessage, verifyAnySession } from './_lib/session';

/**
 * GET /api/studio/analytics?days=30
 * Aggregated visit reports: totals, trend, countries, cities, pages, referrers,
 * devices and browsers. Only aggregate rows leave D1; no visitor identifiers are
 * returned and the salted hash is never exposed.
 */

interface Row {
  [key: string]: unknown;
}

const ALLOWED_DAYS = new Set([7, 30, 90, 365]);

function num(value: unknown): number {
  const n = typeof value === 'number' ? value : Number.parseInt(String(value ?? '0'), 10);
  return Number.isFinite(n) ? n : 0;
}

export const onRequestGet: PagesFunction<StudioEnv> = async ({ request, env }) => {
  const session = await verifyAnySession(request, env);
  if (!session) {
    // A phone that was signed out or has an expired token must be told which, so
    // the app can send the user to sign-in with a reason instead of a dead screen.
    return jsonResponse({ ok: false, error: 'unauthorized', message: unauthorizedMessage(request, env) }, 401);
  }

  if (!env.STUDIO_DB) return jsonResponse({ ok: true, dbConnected: false });

  const rawDays = Number.parseInt(new URL(request.url).searchParams.get('days') ?? '30', 10);
  const days = ALLOWED_DAYS.has(rawDays) ? rawDays : 30;

  const db = env.STUDIO_DB;
  const since = `-${days} days`;
  const query = (sql: string) => db.prepare(sql).bind(since).all<Row>();

  try {
    const [totals, unique, trend, countries, cities, pages, referrers, devices, browsers, unread] = await Promise.all([
      query(`SELECT COUNT(*) AS views FROM visit_events WHERE created_at >= datetime('now', ?)`),
      query(`SELECT COUNT(DISTINCT visitor_hash) AS visitors FROM visit_events WHERE created_at >= datetime('now', ?)`),
      query(
        `SELECT day, COUNT(*) AS views, COUNT(DISTINCT visitor_hash) AS visitors
           FROM visit_events WHERE created_at >= datetime('now', ?)
          GROUP BY day ORDER BY day ASC`
      ),
      query(
        `SELECT country, COUNT(*) AS views, COUNT(DISTINCT visitor_hash) AS visitors
           FROM visit_events WHERE created_at >= datetime('now', ?) AND country IS NOT NULL
          GROUP BY country ORDER BY views DESC LIMIT 25`
      ),
      query(
        `SELECT city, region, country, COUNT(*) AS views
           FROM visit_events WHERE created_at >= datetime('now', ?) AND city IS NOT NULL
          GROUP BY city, region, country ORDER BY views DESC LIMIT 25`
      ),
      query(
        `SELECT path, COUNT(*) AS views, COUNT(DISTINCT visitor_hash) AS visitors
           FROM visit_events WHERE created_at >= datetime('now', ?)
          GROUP BY path ORDER BY views DESC LIMIT 25`
      ),
      query(
        `SELECT referrer_host, COUNT(*) AS views
           FROM visit_events WHERE created_at >= datetime('now', ?) AND referrer_host IS NOT NULL
          GROUP BY referrer_host ORDER BY views DESC LIMIT 15`
      ),
      query(
        `SELECT device, COUNT(*) AS views FROM visit_events
          WHERE created_at >= datetime('now', ?) GROUP BY device ORDER BY views DESC`
      ),
      query(
        `SELECT browser, COUNT(*) AS views FROM visit_events
          WHERE created_at >= datetime('now', ?) GROUP BY browser ORDER BY views DESC`
      ),
      db
        .prepare('SELECT COUNT(*) AS unread FROM studio_messages WHERE status = ?')
        .bind('unread')
        .all<Row>(),
    ]);

    return jsonResponse({
      ok: true,
      dbConnected: true,
      days,
      totals: {
        views: num(totals.results?.[0]?.views),
        visitors: num(unique.results?.[0]?.visitors),
        unreadMessages: num(unread.results?.[0]?.unread),
      },
      trend: (trend.results ?? []).map((row) => ({
        day: String(row.day),
        views: num(row.views),
        visitors: num(row.visitors),
      })),
      countries: (countries.results ?? []).map((row) => ({
        country: String(row.country ?? 'Unknown'),
        views: num(row.views),
        visitors: num(row.visitors),
      })),
      cities: (cities.results ?? []).map((row) => ({
        city: String(row.city ?? 'Unknown'),
        region: row.region ? String(row.region) : null,
        country: row.country ? String(row.country) : null,
        views: num(row.views),
      })),
      pages: (pages.results ?? []).map((row) => ({
        path: String(row.path ?? '/'),
        views: num(row.views),
        visitors: num(row.visitors),
      })),
      referrers: (referrers.results ?? []).map((row) => ({
        host: String(row.referrer_host ?? 'direct'),
        views: num(row.views),
      })),
      devices: (devices.results ?? []).map((row) => ({
        device: String(row.device ?? 'unknown') || 'unknown',
        views: num(row.views),
      })),
      browsers: (browsers.results ?? []).map((row) => ({
        browser: String(row.browser ?? 'unknown') || 'unknown',
        views: num(row.views),
      })),
    });
  } catch (error) {
    return jsonResponse(
      {
        ok: false,
        dbConnected: true,
        error: 'query_failed',
        message:
          'The visit_events table is missing. Run db/schema.sql against STUDIO_DB in the Cloudflare D1 console.',
        detail: (error as Error).message,
      },
      500
    );
  }
};
