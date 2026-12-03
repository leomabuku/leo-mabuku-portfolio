/**
 * Overview answers "what needs me now", and the risk is showing a comfortable
 * number where a task belongs. These tests use a fake D1 so each action can be
 * triggered by the data that should trigger it — and, just as importantly, not
 * fired when it should not.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { onRequestGet as overviewGet } from '../functions/api/studio/overview';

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

/**
 * A D1 double that answers by the table the query names, so a test states facts
 * ("two stale messages") rather than mocking call order.
 */
const db = (facts: {
  messages?: { total: number; unread: number };
  visits?: { views: number; visitors: number; days: number };
  unreadOld?: number;
  openRecs?: number;
  dueRecs?: number;
  release?: string | null;
  drafts?: number;
  phones?: number;
  audit?: Array<{ action: string; target: string; detail: string | null; created_at: string }>;
}) => ({
  prepare(sql: string) {
    const answer = () => {
      if (sql.includes('FROM studio_messages') && sql.includes('SUM(')) {
        return [{ total: facts.messages?.total ?? 0, unread: facts.messages?.unread ?? 0 }];
      }
      if (sql.includes('FROM studio_messages')) return [{ count: facts.unreadOld ?? 0 }];
      if (sql.includes('FROM visit_events')) return [facts.visits ?? { views: 0, visitors: 0, days: 0 }];
      if (sql.includes("status IN ('open', 'planned')")) return [{ count: facts.openRecs ?? 0 }];
      if (sql.includes('implemented_at')) return [{ count: facts.dueRecs ?? 0 }];
      if (sql.includes('FROM content_releases')) return facts.release ? [{ created_at: facts.release }] : [];
      if (sql.includes('FROM content_revisions')) return [{ count: facts.drafts ?? 0 }];
      if (sql.includes('FROM studio_mobile_tokens')) return [{ count: facts.phones ?? 0 }];
      if (sql.includes('FROM studio_audit_logs')) return facts.audit ?? [];
      return [];
    };
    const chain = {
      bind: () => chain,
      all: async () => ({ results: answer() }),
      first: async () => answer()[0] ?? null,
    };
    return chain;
  },
});

const env = (overrides: Record<string, unknown> = {}) =>
  ({ STUDIO_SESSION_SECRET: SECRET, GITHUB_TOKEN: 'token', ...overrides }) as never;

const get = async (overrides: Record<string, unknown>) =>
  (await (
    await overviewGet({
      request: new Request('https://leomabuku.me/api/studio/overview', { headers: { cookie: await cookie() } }),
      env: env(overrides),
    } as never)
  ).json()) as {
    ok: boolean;
    stats: { analytics: { views: number } | null; openRecommendations: number };
    actions: Array<{ id: string; severity: string; href: string }>;
    recent: unknown[];
    integrations: { kvNote?: string };
  };

afterEach(() => vi.unstubAllGlobals());

describe('the overview', () => {
  it('names a message that has waited, with a link to it', async () => {
    const data = await get({ STUDIO_DB: db({ messages: { total: 4, unread: 2 }, unreadOld: 2 }) });
    const action = data.actions.find((a) => a.id === 'messages_old');
    expect(action?.severity).toBe('high');
    expect(action?.href).toContain('section=messages');
  });

  it('asks for a shipped change to be measured, and links straight to the tab', async () => {
    const data = await get({ STUDIO_DB: db({ dueRecs: 1 }) });
    const action = data.actions.find((a) => a.id === 'recommendations_due');
    expect(action).toBeTruthy();
    expect(action?.href).toContain('tab=recommendations');
  });

  it('says nothing is waiting when nothing is, instead of inventing a task', async () => {
    const data = await get({ STUDIO_DB: db({ messages: { total: 0, unread: 0 }, visits: { views: 5, visitors: 3, days: 2 } }) });
    expect(data.actions).toHaveLength(0);
  });

  it('flags a week with no visits rather than showing a calm zero', async () => {
    const data = await get({ STUDIO_DB: db({ visits: { views: 0, visitors: 0, days: 0 } }) });
    expect(data.actions.some((a) => a.id === 'no_traffic')).toBe(true);
    expect(data.stats.analytics).toBeNull();
  });

  it('reports visits only when there are some', async () => {
    const data = await get({ STUDIO_DB: db({ visits: { views: 41, visitors: 12, days: 5 } }) });
    expect(data.stats.analytics?.views).toBe(41);
  });

  it('says there is no rate limit without KV, instead of implying one', async () => {
    const data = await get({ STUDIO_DB: db({}) });
    // A tick for a limit that is not running is worse than no tick at all.
    expect(data.integrations.kvNote).toContain('no per-address limit');
    expect(data.integrations.kvNote).not.toContain('still works');
  });

  it('states the actual limit when KV is bound', async () => {
    const data = await get({ STUDIO_DB: db({}), CONTACT_KV: {} });
    expect(data.integrations.kvNote).toContain('five an hour');
  });

  it('leads with the missing database when there is none, and does not pretend to count', async () => {
    const data = await get({});
    expect(data.actions[0].id).toBe('db_missing');
    expect(data.stats.analytics).toBeNull();
  });
});
