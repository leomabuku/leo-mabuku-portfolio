import type { StudioEnv } from './_lib/session';
import { jsonResponse, unauthorizedMessage, verifyAnySession } from './_lib/session';
import { classifySource, EVENT_TYPES, METRIC_DEFINITIONS, type EventType } from '../../../src/lib/events';

/**
 * GET /api/studio/analytics?days=30
 *
 * The Web Intelligence report: traffic, acquisition, per-page and per-project
 * performance, deliberate actions, and a measured comparison with the previous
 * period of the same length.
 *
 * Only aggregate rows leave D1. No visitor hash, no referrer string, no row-level
 * record is ever returned — a report is counts, and that is all.
 *
 * Two things this deliberately does not do:
 *
 * - It does not compute "sessions" or "returning visitors". The visitor hash
 *   rotates at midnight, so neither is measurable from this data, and a number
 *   that looks plausible but measures nothing is worse than no number.
 * - It does not call Search Console. Google's numbers are a different measurement
 *   system and live behind their own route, so they cannot be quietly added to
 *   these totals by a later change.
 */

interface Row {
  [key: string]: unknown;
}

const ALLOWED_DAYS = new Set([7, 30, 90, 365]);

/**
 * A page load is not an action.
 *
 * Excluding only `page_view` was wrong: `project_view` and `article_view` are also
 * page loads, so they appeared in the "what they did" table as though opening a
 * page were a deliberate choice. The three load types are excluded together, and
 * the list is written out rather than derived so a new event has to be classified
 * here deliberately.
 */
const ACTION_FILTER = "event NOT IN ('page_view', 'project_view', 'article_view')";

function num(value: unknown): number {
  const n = typeof value === 'number' ? value : Number.parseInt(String(value ?? '0'), 10);
  return Number.isFinite(n) ? n : 0;
}

/**
 * A percentage change, or null.
 *
 * Null rather than 100% when the previous period had nothing: "up 100% from zero"
 * is arithmetic that says nothing, and the caller is expected to show the raw
 * counts instead.
 */
export function changeFrom(previous: number, current: number): number | null {
  if (previous === 0) return null;
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

/** The path a project or article page belongs to, or null. */
function slugForPath(path: string, kind: 'work' | 'notes'): string | null {
  const match = new RegExp(`^/${kind}/([a-z0-9]+(?:-[a-z0-9]+)*)/$`).exec(path);
  return match ? match[1] : null;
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
  /* The comparison window is the same length, immediately before this one. */
  const previousSince = `-${days * 2} days`;
  const query = (sql: string) => db.prepare(sql).bind(since).all<Row>();

  /**
   * A query that only works once the event columns exist.
   *
   * The columns are added by a migration, and a deployment can be mid-migration.
   * Falling back to an empty result means the report still loads and can say
   * "run the schema step", instead of failing whole.
   */
  const softQuery = async (sql: string): Promise<Row[]> => {
    try {
      const result = await query(sql);
      return result.results ?? [];
    } catch {
      return [];
    }
  };

  try {
    const [
      totals,
      unique,
      trend,
      countries,
      cities,
      pages,
      referrers,
      devices,
      browsers,
      unread,
      previous,
      eventRows,
      actionRows,
      pathEvents,
      sourceRows,
      hostRows,
    ] = await Promise.all([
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
          GROUP BY path ORDER BY views DESC LIMIT 50`
      ),
      query(
        `SELECT referrer_host, COUNT(*) AS views
           FROM visit_events WHERE created_at >= datetime('now', ?) AND referrer_host IS NOT NULL
          GROUP BY referrer_host ORDER BY views DESC LIMIT 25`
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
      /**
       * The previous period, measured the same way.
       *
       * `created_at < datetime('now', ?)` matters: without it the previous window
       * overlaps the current one and every comparison is flattering and wrong.
       */
      db
        .prepare(
          `SELECT COUNT(*) AS views, COUNT(DISTINCT visitor_hash) AS visitors FROM visit_events
            WHERE created_at >= datetime('now', ?) AND created_at < datetime('now', ?)`
        )
        .bind(previousSince, since)
        .all<Row>(),
      /* Counts per event type. Absent columns mean the migration has not run. */
      softQuery(
        `SELECT event, COUNT(*) AS count FROM visit_events
          WHERE created_at >= datetime('now', ?) GROUP BY event`
      ),
      /* Counts per event and target: what was clicked, and about what. */
      softQuery(
        `SELECT event, target, COUNT(*) AS count FROM visit_events
          WHERE created_at >= datetime('now', ?) AND ${ACTION_FILTER}
          GROUP BY event, target ORDER BY count DESC LIMIT 100`
      ),
      /*
       * Actions per page. This is how a project's own clicks are attributed even
       * when the action carried no target: the page it happened on is the context.
       */
      softQuery(
        `SELECT path, event, COUNT(*) AS count FROM visit_events
          WHERE created_at >= datetime('now', ?) AND ${ACTION_FILTER}
          GROUP BY path, event`
      ),
      /* Acquisition as classified at write time. NULL on rows from before it existed. */
      softQuery(
        `SELECT source, COUNT(*) AS count FROM visit_events
          WHERE created_at >= datetime('now', ?) GROUP BY source`
      ),
      /* The raw hosts, so pre-migration rows can be classified from their evidence. */
      softQuery(
        `SELECT referrer_host, source, COUNT(*) AS count FROM visit_events
          WHERE created_at >= datetime('now', ?) GROUP BY referrer_host, source`
      ),
    ]);

    /* ---------------------------- events ---------------------------- */

    const eventCounts = new Map<string, number>();
    for (const row of eventRows) eventCounts.set(String(row.event ?? 'page_view'), num(row.count));

    /*
     * Rows written before the migration have `source` NULL. They are classified
     * here, from their stored referrer host, with the same function the tracker
     * uses. That keeps one definition of "search" and makes the old rows honest
     * instead of dumping them all into "unknown".
     */
    const bySource = new Map<string, number>();
    for (const row of hostRows.length > 0 ? hostRows : []) {
      const host = row.referrer_host === null ? null : String(row.referrer_host);
      const stored = row.source === null || row.source === undefined ? null : String(row.source);
      const source = stored ?? classifySource({ referrerHost: host }).source;
      bySource.set(source, (bySource.get(source) ?? 0) + num(row.count));
    }
    // A deployment that has never had a row with a host still has page views.
    if (bySource.size === 0) {
      for (const row of sourceRows) {
        bySource.set(String(row.source ?? 'unknown'), num(row.count));
      }
    }

    /* ------------------------ per-page views ------------------------ */

    const pageRows = (pages.results ?? []).map((row) => ({
      path: String(row.path ?? '/'),
      views: num(row.views),
      visitors: num(row.visitors),
    }));

    const projects = new Map<string, { slug: string; views: number; visitors: number }>();
    const articles = new Map<string, { slug: string; views: number; visitors: number }>();
    for (const row of pageRows) {
      const project = slugForPath(row.path, 'work');
      if (project) {
        const entry = projects.get(project) ?? { slug: project, views: 0, visitors: 0 };
        entry.views += row.views;
        entry.visitors += row.visitors;
        projects.set(project, entry);
      }
      const article = slugForPath(row.path, 'notes');
      if (article) {
        const entry = articles.get(article) ?? { slug: article, views: 0, visitors: 0 };
        entry.views += row.views;
        entry.visitors += row.visitors;
        articles.set(article, entry);
      }
    }

    /* -------------------- actions on a page ------------------------ */

    /** Actions grouped by the page they happened on. */
    const byPath = new Map<string, Record<string, number>>();
    for (const row of pathEvents) {
      const path = String(row.path ?? '/');
      const event = String(row.event ?? '');
      byPath.set(path, { ...(byPath.get(path) ?? {}), [event]: num(row.count) });
    }

    /** Actions grouped by what they were about. */
    const byTarget = new Map<string, Record<string, number>>();
    for (const row of actionRows) {
      const target = String(row.target ?? '(not recorded)');
      const event = String(row.event ?? '');
      byTarget.set(target, { ...(byTarget.get(target) ?? {}), [event]: num(row.count) });
    }

    /*
     * A project's clicks, from both of the places they can be recorded: by target
     * when the tracker knew the slug, and by path when it did not. Taking the
     * larger of the two rather than adding them avoids counting the same click
     * twice, which is the failure mode that makes a report disagree with itself.
     */
    const projectPerformance = [...projects.values()]
      .map((project) => {
        const fromTarget = byTarget.get(project.slug) ?? {};
        const fromPath = byPath.get(`/work/${project.slug}/`) ?? {};
        const pick = (event: string) => Math.max(fromTarget[event] ?? 0, fromPath[event] ?? 0);
        return {
          slug: project.slug,
          views: project.views,
          visitors: project.visitors,
          githubClicks: pick('github_click'),
          demoClicks: pick('demo_click'),
          externalClicks: pick('external_link_click'),
        };
      })
      .sort((a, b) => b.views - a.views);

    const articlePerformance = [...articles.values()]
      .map((article) => {
        const fromTarget = byTarget.get(article.slug) ?? {};
        const fromPath = byPath.get(`/notes/${article.slug}/`) ?? {};
        const pick = (event: string) => Math.max(fromTarget[event] ?? 0, fromPath[event] ?? 0);
        return {
          slug: article.slug,
          views: article.views,
          visitors: article.visitors,
          githubClicks: pick('github_click'),
          externalClicks: pick('external_link_click'),
        };
      })
      .sort((a, b) => b.views - a.views);

    /* ------------------------ the comparison ----------------------- */

    const currentViews = num(totals.results?.[0]?.views);
    const currentVisitors = num(unique.results?.[0]?.visitors);
    const previousViews = num(previous.results?.[0]?.views);
    const previousVisitors = num(previous.results?.[0]?.visitors);

    const events = Object.fromEntries(
      EVENT_TYPES.map((event) => [event, eventCounts.get(event) ?? 0])
    ) as Record<EventType, number>;

    return jsonResponse({
      ok: true,
      dbConnected: true,
      days,
      /*
       * The two windows, spelled out. A report that says "compared with the
       * previous 30 days" without dates cannot be checked, so the dates travel
       * with the numbers.
       */
      period: {
        days,
        current: { from: `${days} days ago`, to: 'now' },
        previous: { from: `${days * 2} days ago`, to: `${days} days ago` },
      },
      totals: {
        views: currentViews,
        /*
         * Unique visitor hashes for the window. Because the hash rotates daily,
         * this is a distinct count across days of day-scoped identities, so it
         * undercounts a person who returns on another day. Named for what it is.
         */
        dailyUniqueVisitors: currentVisitors,
        unreadMessages: num(unread.results?.[0]?.unread),
      },
      comparison: {
        views: { previous: previousViews, current: currentViews, changePercent: changeFrom(previousViews, currentViews) },
        visitors: {
          previous: previousVisitors,
          current: currentVisitors,
          changePercent: changeFrom(previousVisitors, currentVisitors),
        },
      },
      trend: (trend.results ?? []).map((row) => ({
        day: String(row.day),
        views: num(row.views),
        visitors: num(row.visitors),
      })),
      events,
      actions: [...byTarget.entries()]
        .map(([target, counts]) => ({ target, ...counts }))
        .sort((a, b) => Object.values(b).reduce<number>((sum, v) => sum + (typeof v === 'number' ? v : 0), 0) -
          Object.values(a).reduce<number>((sum, v) => sum + (typeof v === 'number' ? v : 0), 0)),
      projects: projectPerformance,
      articles: articlePerformance,
      acquisition: [...bySource.entries()]
        .map(([source, views]) => ({ source, views }))
        .sort((a, b) => b.views - a.views),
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
      pages: pageRows,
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
      /*
       * What each number means, shipped with the numbers. The Analytics screen and
       * the AI both read these rather than inventing their own wording, so a
       * metric cannot be described one way in a table and another in a report.
       */
      definitions: METRIC_DEFINITIONS,
    });
  } catch (error) {
    return jsonResponse(
      {
        ok: false,
        dbConnected: true,
        error: 'query_failed',
        message:
          'The visit_events table is missing. Run db/schema.sql against STUDIO_DB in the Cloudflare D1 console, or use the schema button in Settings.',
        detail: (error as Error).message,
      },
      500
    );
  }
};
