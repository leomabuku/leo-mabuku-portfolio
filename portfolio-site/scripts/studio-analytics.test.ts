/**
 * Tests for the two data endpoints that had none: the visitor report and the
 * footer counter.
 *
 * The visitor report is the one Studio endpoint that returns data derived from
 * real people, so the important assertions are about what it must *never* return:
 * no IP address, no visitor hash, no user agent, no individual row.
 */
import { describe, expect, it } from 'vitest';

import { onRequestGet as analyticsGet } from '../functions/api/studio/analytics';
import { onRequestGet as visitsGet } from '../functions/api/visits';

const SECRET = 'test-secret';
const ORIGIN = 'https://leomabuku.me';

const sign = async (payload: string) => {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(SECRET),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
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

/** Answers each SELECT with rows keyed by a fragment of its SQL. */
function analyticsDb(rows: Record<string, unknown[]> = {}) {
  const seen: string[] = [];
  return {
    seen,
    prepare(query: string) {
      const q = query.replace(/\s+/g, ' ').trim();
      const answer = () => {
        for (const [needle, result] of Object.entries(rows)) {
          if (q.includes(needle)) return result;
        }
        if (q.includes('COUNT(*) AS unread')) return [{ unread: 2 }];
        return [];
      };
      const runner = {
        bind() {
          return runner;
        },
        async all() {
          seen.push(q);
          return { results: answer() };
        },
        async first() {
          return answer()[0] ?? null;
        },
        async run() {
          return { success: true };
        },
      };
      return runner;
    },
  };
}

const get = async (path: string, env: unknown) =>
  analyticsGet({ request: new Request(`${ORIGIN}/api/studio/analytics${path}`, { headers: { cookie: await cookie() } }), env } as never);

describe('GET /api/studio/analytics', () => {
  it('requires the owner, like every other Studio read', async () => {
    const res = await analyticsGet({
      request: new Request(`${ORIGIN}/api/studio/analytics`),
      env: { STUDIO_SESSION_SECRET: SECRET } as never,
    } as never);
    expect(res.status).toBe(401);
  });

  it('says plainly when D1 is not bound instead of failing obscurely', async () => {
    const res = await get('', { STUDIO_SESSION_SECRET: SECRET, STUDIO_DB: undefined });
    const data = (await res.json()) as { ok: boolean; dbConnected: boolean };
    expect(data.ok).toBe(true);
    expect(data.dbConnected).toBe(false);
  });

  it('adds up views, visitors and unread messages', async () => {
    const db = analyticsDb({
      'COUNT(*) AS views FROM visit_events': [{ views: 412 }],
      'COUNT(DISTINCT visitor_hash) AS visitors': [{ visitors: 97 }],
      'COUNT(*) AS unread': [{ unread: 3 }],
    });
    const res = await get('?days=30', { STUDIO_SESSION_SECRET: SECRET, STUDIO_DB: db });
    const data = (await res.json()) as { totals: Record<string, number> };
    expect(data.totals.views).toBe(412);
    // Named for what it measures: a distinct count of day-scoped hashes, not a
    // count of people, because the hash rotates at midnight.
    expect(data.totals.dailyUniqueVisitors).toBe(97);
    expect(data.totals.unreadMessages).toBe(3);
  });

  it('never returns anything that identifies a person', async () => {
    const db = analyticsDb({
      'COUNT(*) AS views FROM visit_events': [{ views: 5 }],
      'FROM visit_events WHERE created_at >= datetime(\'now\', ?) AND country IS NOT NULL': [
        { country: 'Zambia', views: 4, visitors: 2 },
      ],
      'GROUP BY referrer_host': [{ referrer_host: 'google.com', views: 3 }],
      'GROUP BY path': [{ path: '/work/', views: 4, visitors: 2 }],
    });
    const res = await get('', { STUDIO_SESSION_SECRET: SECRET, STUDIO_DB: db });
    const text = await res.text();
    // The salted hashes and the raw metadata columns must not leave D1.
    for (const forbidden of ['visitor_hash', 'ip_address', 'user_agent', 'ip:', 'ua:']) {
      expect(text).not.toContain(forbidden);
    }
    const data = JSON.parse(text) as { countries: Array<{ country: string }> };
    expect(data.countries[0].country).toBe('Zambia');
  });

  it('only accepts the day ranges the interface offers', async () => {
    const db = analyticsDb();
    const res = await get('?days=9999', { STUDIO_SESSION_SECRET: SECRET, STUDIO_DB: db });
    const data = (await res.json()) as { days: number };
    // An arbitrary window would let a crafted URL scan the whole table.
    expect(data.days).toBe(30);
  });

  it('accepts a range it does offer', async () => {
    const res = await get('?days=90', { STUDIO_SESSION_SECRET: SECRET, STUDIO_DB: analyticsDb() });
    expect(((await res.json()) as { days: number }).days).toBe(90);
  });

  it('explains a missing visit table in words Leo can act on', async () => {
    const db = {
      prepare() {
        return {
          bind() {
            return this;
          },
          async all(): Promise<{ results: never[] }> {
            throw new Error('no such table: visit_events');
          },
        };
      },
    };
    const res = await get('', { STUDIO_SESSION_SECRET: SECRET, STUDIO_DB: db });
    expect(res.status).toBe(500);
    const data = (await res.json()) as { message: string };
    expect(data.message).toContain('visit_events');
  });
});

describe('GET /api/visits', () => {
  const kv = (initial: Record<string, string> = {}) => {
    const store = new Map(Object.entries(initial));
    return {
      store,
      async get(key: string) {
        return store.get(key) ?? null;
      },
      async put(key: string, value: string) {
        store.set(key, value);
      },
    };
  };

  it('hides itself when the counter is not configured', async () => {
    const res = await visitsGet({ env: {}, request: new Request(`${ORIGIN}/api/visits`) } as never);
    expect((await res.json()) as { available: boolean }).toEqual({ available: false });
  });

  it('counts a first visit', async () => {
    const store = kv();
    const res = await visitsGet({ env: { VISITS: store }, request: new Request(`${ORIGIN}/api/visits`) } as never);
    const data = (await res.json()) as { available: boolean; total: number; today: number };
    expect(data.available).toBe(true);
    expect(data.total).toBe(1);
    expect(data.today).toBe(1);
  });

  it('increments both totals on a later visit', async () => {
    const day = new Date().toISOString().slice(0, 10);
    const store = kv({ total: '41', [`day:${day}`]: '9' });
    const res = await visitsGet({ env: { VISITS: store }, request: new Request(`${ORIGIN}/api/visits`) } as never);
    const data = (await res.json()) as { total: number; today: number };
    expect(data.total).toBe(42);
    expect(data.today).toBe(10);
  });

  it('treats a corrupt counter as zero rather than crashing', async () => {
    const store = kv({ total: 'not-a-number' });
    const res = await visitsGet({ env: { VISITS: store }, request: new Request(`${ORIGIN}/api/visits`) } as never);
    expect(((await res.json()) as { total: number }).total).toBe(1);
  });

  it('fails quietly when the store throws, so the footer never breaks', async () => {
    const broken = {
      async get() {
        throw new Error('KV down');
      },
      async put() {
        throw new Error('KV down');
      },
    };
    const res = await visitsGet({ env: { VISITS: broken }, request: new Request(`${ORIGIN}/api/visits`) } as never);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { available: boolean }).available).toBe(false);
  });
});

/* ------------------------- the intelligence report ------------------------ */

/**
 * What the added reports must get right.
 *
 * The failure mode here is not a crash, it is a number that looks reasonable and
 * means nothing: a percentage against an empty period, an "unknown" folded into
 * "direct", a click counted twice because it was recorded two ways. Each of these
 * is asserted on its own.
 */
describe('the acquisition and performance report', () => {
  /*
   * Caller rows are spread FIRST. The stand-in answers with the first needle that
   * matches in object order, and the two totals keys below are prefixes of longer
   * queries, so anything after them can never be reached.
   */
  const dbWith = (rows: Record<string, unknown[]>) =>
    analyticsDb({
      ...rows,
      'COUNT(*) AS views FROM visit_events': [{ views: 40 }],
      'COUNT(DISTINCT visitor_hash) AS visitors': [{ visitors: 25 }],
    });

  it('classifies the rows written before the migration, from their stored host', async () => {
    // No `source` column value: the host is all there is, and it is enough.
    const db = dbWith({
      'SELECT referrer_host, source, COUNT(*) AS count': [
        { referrer_host: 'www.google.com', source: null, count: 12 },
        { referrer_host: 'www.linkedin.com', source: null, count: 5 },
        { referrer_host: 'news.ycombinator.com', source: null, count: 2 },
        { referrer_host: null, source: null, count: 21 },
      ],
    });
    const res = await get('?days=30', { STUDIO_SESSION_SECRET: SECRET, STUDIO_DB: db });
    const data = (await res.json()) as { acquisition: Array<{ source: string; views: number }> };
    expect(data.acquisition).toEqual(
      expect.arrayContaining([
        { source: 'search', views: 12 },
        { source: 'social', views: 5 },
        { source: 'referral', views: 2 },
        // Not "direct": a stripped referrer is not a typed address.
        { source: 'unknown', views: 21 },
      ])
    );
  });

  it('keeps a missing previous period as null, not as a 100% rise', async () => {
    const db = dbWith({
      'SELECT COUNT(*) AS views, COUNT(DISTINCT visitor_hash) AS visitors FROM visit_events': [
        { views: 0, visitors: 0 },
      ],
    });
    const res = await get('?days=7', { STUDIO_SESSION_SECRET: SECRET, STUDIO_DB: db });
    const data = (await res.json()) as { comparison: { views: { changePercent: number | null } } };
    expect(data.comparison.views.changePercent).toBeNull();
    expect(data.comparison.views.previous).toBe(0);
  });

  it('compares against the window immediately before, not an overlapping one', async () => {
    const db = dbWith({});
    await get('?days=30', { STUDIO_SESSION_SECRET: SECRET, STUDIO_DB: db });
    const comparison = db.seen.find((q) => q.includes('created_at < datetime'));
    expect(comparison).toBeTruthy();
    // Both bounds are bound placeholders, so neither window can drift from the
    // other: they are computed from the same `days`.
    expect((comparison.match(/datetime\('now', \?\)/g) ?? []).length).toBe(2);
    expect(comparison).toContain('created_at >= datetime');
  });

  it('builds per-project rows from the pages that belong to them', async () => {
    const db = dbWith({
      // Grouped by path only, so this cannot also match the comparison query.
      'GROUP BY path ORDER BY views DESC': [
        { path: '/work/tongalang/', views: 9, visitors: 7 },
        { path: '/work/', views: 20, visitors: 15 },
        { path: '/notes/from-an-idea-to-tongalang/', views: 4, visitors: 3 },
      ],
    });
    const res = await get('?days=30', { STUDIO_SESSION_SECRET: SECRET, STUDIO_DB: db });
    const data = (await res.json()) as {
      projects: Array<{ slug: string; views: number }>;
      articles: Array<{ slug: string; views: number }>;
    };
    // The project index page is not a project.
    expect(data.projects).toEqual([{ slug: 'tongalang', views: 9, visitors: 7, githubClicks: 0, demoClicks: 0, externalClicks: 0 }]);
    expect(data.articles.map((a) => a.slug)).toEqual(['from-an-idea-to-tongalang']);
  });

  it('does not count one click twice when it is recorded by both target and path', async () => {
    const db = dbWith({
      'GROUP BY path ORDER BY views DESC': [{ path: '/work/tongalang/', views: 10, visitors: 8 }],
      // The SQL is collapsed to single spaces by the stand-in, so the needles
      // match on the clause rather than on the original indentation.
      'GROUP BY event, target': [{ event: 'github_click', target: 'tongalang', count: 3 }],
      'GROUP BY path, event': [{ path: '/work/tongalang/', event: 'github_click', count: 3 }],
    });
    const res = await get('?days=30', { STUDIO_SESSION_SECRET: SECRET, STUDIO_DB: db });
    const data = (await res.json()) as { projects: Array<{ githubClicks: number }> };
    expect(data.projects[0].githubClicks).toBe(3);
  });

  it('returns a zero for every declared event, so a missing metric is visible as zero', async () => {
    const res = await get('?days=30', { STUDIO_SESSION_SECRET: SECRET, STUDIO_DB: dbWith({}) });
    const data = (await res.json()) as { events: Record<string, number> };
    for (const key of ['page_view', 'project_view', 'article_view', 'github_click', 'demo_click', 'cv_download', 'contact_submit']) {
      expect(typeof data.events[key], key).toBe('number');
    }
  });

  it('still loads when the event columns are not there yet', async () => {
    // A deployment mid-migration: the extra queries fail, the report does not.
    const def = analyticsDb({});
    const failing = {
      prepare(query: string) {
        if (query.includes("event != 'page_view'") || query.includes('GROUP BY event') || query.includes('GROUP BY source')) {
          throw new Error('no such column: event');
        }
        return def.prepare(query);
      },
    };
    const res = await get('?days=30', { STUDIO_SESSION_SECRET: SECRET, STUDIO_DB: failing });
    expect(res.status).toBe(200);
    const data = (await res.json()) as { ok: boolean; events: Record<string, number> };
    expect(data.ok).toBe(true);
    expect(data.events.github_click).toBe(0);
  });
});

describe('page loads are not actions', () => {
  it('keeps project and article views out of the action tables', async () => {
    const db = analyticsDb({});
    await get('?days=30', { STUDIO_SESSION_SECRET: SECRET, STUDIO_DB: db });
    const actionQueries = db.seen.filter((q) => q.includes('GROUP BY event, target') || q.includes('GROUP BY path, event'));
    expect(actionQueries).toHaveLength(2);
    for (const query of actionQueries) {
      // A project page being opened is a load, not something a reader chose to do.
      for (const load of ["'page_view'", "'project_view'", "'article_view'"]) {
        expect(query).toContain(load);
      }
      expect(query).toContain('NOT IN');
    }
  });
});
