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
    expect(data.totals.visitors).toBe(97);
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
