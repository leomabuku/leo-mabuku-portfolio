/**
 * Recommendations.
 *
 * The interesting cases are all about not losing or inventing information: a
 * dismissal without a reason, a completed idea coming back as new, a result
 * claimed the day after shipping, and a measurement with no baseline to measure
 * against.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  addMany,
  daysSince,
  decide,
  emptyStore,
  measure,
  onRequestGet,
  onRequestPost,
  order,
  summary,
  type Recommendation,
} from '../functions/api/studio/recommendations/index';

const SECRET = 'test-secret';
const ORIGIN = 'https://leomabuku.me';

const sign = async (payload: string) => {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ]);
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

function db(initial: Record<string, string> = {}) {
  const rows = new Map(Object.entries(initial));
  return {
    rows,
    prepare(query: string) {
      const q = query.replace(/\s+/g, ' ').trim();
      let bound: unknown[] = [];
      const runner = {
        bind(...values: unknown[]) {
          bound = values;
          return runner;
        },
        async first() {
          if (!q.startsWith('SELECT')) return null;
          const value = rows.get(String(bound[0]));
          return value === undefined ? null : { value };
        },
        async all() {
          return { results: [] };
        },
        async run() {
          rows.set(String(bound[0]), String(bound[1]));
          return { success: true };
        },
      };
      return runner;
    },
  };
}

const get = async (env: unknown, query = '') =>
  onRequestGet({ request: new Request(`${ORIGIN}/api/studio/recommendations${query}`, { headers: { cookie: await cookie() } }), env } as never);

const post = async (body: unknown, env: unknown) =>
  onRequestPost({
    request: new Request(`${ORIGIN}/api/studio/recommendations`, {
      method: 'POST',
      headers: { origin: ORIGIN, 'content-type': 'application/json', cookie: await cookie() },
      body: JSON.stringify(body),
    }),
    env,
  } as never);

afterEach(() => vi.unstubAllGlobals());

describe('saving what the analysis found', () => {
  it('turns findings into open rows with their evidence', () => {
    const store = emptyStore();
    const { added } = addMany(store, [
      {
        title: 'Add a title tag to the notes index',
        evidence: 'Search Console: 412 impressions, 0 clicks, 30 days to 2 Dec.',
        impact: 'high',
        confidence: 'medium',
      },
    ]);
    expect(added).toHaveLength(1);
    expect(added[0].status).toBe('open');
    expect(added[0].impact).toBe('high');
    expect(added[0].evidence).toContain('412 impressions');
    expect(added[0].id).toMatch(/^rec-/);
  });

  it('refuses to re-add something already decided, and says which state it is in', () => {
    const store = emptyStore();
    const first = addMany(store, [{ title: 'Fix the sitemap' }]).added[0];
    store.items.push(first);

    const second = addMany(store, [{ title: '  fix the SITEMAP ' }]);
    expect(second.added).toEqual([]);
    expect(second.skipped[0].why).toBe('already open');

    first.status = 'implemented';
    const third = addMany(store, [{ title: 'Fix the sitemap' }]);
    expect(third.skipped[0].why).toBe('already implemented');
  });

  it('does not add the same idea twice in one batch', () => {
    const store = emptyStore();
    const { added, skipped } = addMany(store, [{ title: 'Add a canonical URL' }, { title: 'add a canonical url' }]);
    expect(added).toHaveLength(1);
    expect(skipped[0].why).toBe('duplicated in this batch');
  });

  it('ignores entries with no usable title rather than inventing one', () => {
    const store = emptyStore();
    const { added } = addMany(store, [{}, { title: '   ' }, { title: 'Real one' }, null, 'string']);
    expect(added.map((item) => item.title)).toEqual(['Real one']);
  });
});

describe('decisions', () => {
  const seeded = () => {
    const store = emptyStore();
    store.items.push({
      ...addMany(store, [{ title: 'Add a title tag to the notes index' }]).added[0],
    });
    return store;
  };

  it('will not dismiss without a reason, because the reason is the record', () => {
    const store = seeded();
    const result = decide(store, { id: store.items[0].id, action: 'dismiss' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toBe('reason_required');
    expect(store.items[0].status).toBe('open');
  });

  it('keeps the reason with the dismissal', () => {
    const store = seeded();
    const result = decide(store, { id: store.items[0].id, action: 'dismiss', reason: 'Already true: the layout sets it.' });
    expect(result.ok).toBe(true);
    expect(store.items[0].status).toBe('dismissed');
    expect(store.items[0].reason).toContain('Already true');
  });

  it('requires the steps before something is called planned', () => {
    const store = seeded();
    const missing = decide(store, { id: store.items[0].id, action: 'plan' });
    expect(missing.ok).toBe(false);
    const planned = decide(store, { id: store.items[0].id, action: 'plan', plan: '1. Add the tag\n2. Check the build' });
    expect(planned.ok).toBe(true);
    expect(store.items[0].status).toBe('planned');
    expect(store.items[0].plannedAt).toBeTruthy();
  });

  it('records the baseline at implementation, which is what a result is measured against', () => {
    const store = seeded();
    decide(store, { id: store.items[0].id, action: 'plan', plan: 'Do the thing' });
    const result = decide(store, {
      id: store.items[0].id,
      action: 'implement',
      linkedChange: { prNumber: 71, prUrl: 'https://github.com/leomabuku/leo-mabuku-portfolio/pull/71' },
      baseline: { metric: 'views', value: 412, period: 'last 30 days' },
    });
    expect(result.ok).toBe(true);
    expect(store.items[0].status).toBe('implemented');
    expect(store.items[0].baseline?.value).toBe(412);
    expect(store.items[0].linkedChange?.prNumber).toBe(71);
  });

  it('will not mark a dismissed item implemented without reopening it', () => {
    const store = seeded();
    decide(store, { id: store.items[0].id, action: 'dismiss', reason: 'Not worth it' });
    const result = decide(store, { id: store.items[0].id, action: 'implement' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toBe('dismissed');
  });

  it('rejects an unknown action and an unknown id', () => {
    const store = seeded();
    expect(decide(store, { id: store.items[0].id, action: 'publish' }).ok).toBe(false);
    expect(decide(store, { id: 'rec-nope', action: 'plan', plan: 'x' }).ok).toBe(false);
  });
});

describe('measuring a result', () => {
  const implemented = (overrides: Partial<Recommendation> = {}): Recommendation => ({
    id: 'rec-1',
    title: 'Add a title tag',
    status: 'implemented',
    createdAt: '2026-10-01T00:00:00.000Z',
    implementedAt: '2026-09-01T00:00:00.000Z',
    source: 'analytics',
    baseline: { metric: 'github_click', period: 'last 30 days', value: 10, capturedAt: '2026-09-01T00:00:00.000Z' },
    ...overrides,
  });

  it('says it is too early rather than measuring noise', () => {
    const result = measure(implemented({ implementedAt: '2026-11-28T00:00:00.000Z' }), { metric: 'github_click', value: 14 }, new Date('2026-12-02T00:00:00.000Z'));
    expect(result.ready).toBe(false);
    expect(result.message).toContain('Too early to measure');
    expect(result.message).toContain('4 of 14 days');
    expect(result.changePercent).toBeNull();
  });

  it('waits longer for a search change than for a wording change', () => {
    const at = new Date('2026-12-02T00:00:00.000Z');
    const search = measure(implemented({ source: 'search-console' }), null, at);
    const analytics = measure(implemented({ source: 'analytics' }), null, at);
    expect(search.settleDays).toBe(28);
    expect(analytics.settleDays).toBe(14);
  });

  it('reports a measured change once enough time has passed', () => {
    const result = measure(implemented(), { metric: 'github_click', value: 25 }, new Date('2026-11-01T00:00:00.000Z'));
    expect(result.ready).toBe(true);
    expect(result.changePercent).toBe(150);
    expect(result.message).toContain('10 → 25');
  });

  it('refuses to make a percentage out of a zero baseline', () => {
    const result = measure(
      implemented({ baseline: { metric: 'demo_click', period: 'last 30 days', value: 0, capturedAt: 'x' } }),
      { metric: 'demo_click', value: 3 },
      new Date('2026-11-01T00:00:00.000Z')
    );
    expect(result.ready).toBe(true);
    expect(result.changePercent).toBeNull();
    expect(result.message).toContain('Baseline was zero');
  });

  it('says the baseline is missing instead of inventing a comparison', () => {
    const result = measure(implemented({ baseline: null }), { metric: 'views', value: 500 }, new Date('2026-11-01T00:00:00.000Z'));
    expect(result.ready).toBe(false);
    expect(result.message).toContain('No baseline was recorded');
  });

  it('distinguishes "nothing to measure yet" from "too early"', () => {
    const result = measure(implemented({ status: 'planned', implementedAt: null }), null);
    expect(result.message).toBe('Nothing to measure until this is implemented.');
  });

  it('counts days safely for a missing or malformed date', () => {
    expect(daysSince(null)).toBeNull();
    expect(daysSince('not a date')).toBeNull();
    expect(daysSince('2026-12-01T00:00:00.000Z', new Date('2026-12-02T12:00:00.000Z'))).toBe(1);
  });
});

describe('the list as a whole', () => {
  it('leads with what needs a decision, then the decided items, newest first', () => {
    const store = emptyStore();
    store.items = [
      { ...addMany(store, [{ title: 'Implemented one' }]).added[0], status: 'implemented', createdAt: '2026-11-01T00:00:00.000Z' },
      { ...addMany(store, [{ title: 'Open one' }]).added[0], status: 'open', createdAt: '2026-11-02T00:00:00.000Z' },
      { ...addMany(store, [{ title: 'Dismissed one' }]).added[0], status: 'dismissed', createdAt: '2026-11-03T00:00:00.000Z' },
      { ...addMany(store, [{ title: 'Planned one' }]).added[0], status: 'planned', createdAt: '2026-11-04T00:00:00.000Z' },
    ];
    expect(order(store).map((item) => item.title)).toEqual(['Open one', 'Planned one', 'Implemented one', 'Dismissed one']);
    expect(summary(store)).toEqual({ open: 1, planned: 1, implemented: 1, dismissed: 1 });
  });
});

describe('the endpoints', () => {
  it('requires the owner', async () => {
    const res = await onRequestGet({ request: new Request(`${ORIGIN}/api/studio/recommendations`), env: {} } as never);
    expect(res.status).toBe(401);
  });

  it('returns an empty list, and says why nothing can be stored without D1', async () => {
    const res = await get({ STUDIO_SESSION_SECRET: SECRET });
    const data = (await res.json()) as { ok: boolean; items: unknown[]; problem: string };
    expect(data.ok).toBe(true);
    expect(data.items).toEqual([]);
    expect(data.problem).toContain('D1 is not bound');
  });

  it('saves a finding and reads it back', async () => {
    const store = db();
    const env = { STUDIO_SESSION_SECRET: SECRET, STUDIO_DB: store };
    const saved = await post({ operation: 'add', items: [{ title: 'Fix the sitemap', evidence: 'No lastmod on any URL.' }] }, env);
    expect(((await saved.json()) as { added: unknown[] }).added).toHaveLength(1);

    const listed = await get(env);
    const data = (await listed.json()) as { items: Array<{ title: string }>; summary: Record<string, number> };
    expect(data.items[0].title).toBe('Fix the sitemap');
    expect(data.summary.open).toBe(1);
  });

  it('refuses a dismissal with no reason over HTTP too', async () => {
    const store = db();
    const env = { STUDIO_SESSION_SECRET: SECRET, STUDIO_DB: store };
    const saved = await post({ operation: 'add', items: [{ title: 'Fix the sitemap' }] }, env);
    const id = ((await saved.json()) as { added: Array<{ id: string }> }).added[0].id;

    const res = await post({ operation: 'decide', id, action: 'dismiss' }, env);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe('reason_required');
  });

  it('reports the measurement state for one item, without inventing a current value', async () => {
    const store = db();
    const env = { STUDIO_SESSION_SECRET: SECRET, STUDIO_DB: store };
    const saved = await post({ operation: 'add', items: [{ title: 'Fix the sitemap' }] }, env);
    const id = ((await saved.json()) as { added: Array<{ id: string }> }).added[0].id;
    await post({ operation: 'decide', id, action: 'plan', plan: 'Add lastmod' }, env);
    await post({ operation: 'decide', id, action: 'implement', baseline: { metric: 'views', value: 10, period: 'last 30 days' } }, env);

    const res = await get(env, `?measure=${id}`);
    const data = (await res.json()) as { measurement: { ready: boolean; message: string } };
    expect(data.measurement.ready).toBe(false);
    expect(data.measurement.message).toContain('Too early to measure');
  });
});
