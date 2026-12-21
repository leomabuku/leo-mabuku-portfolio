/**
 * The schema endpoint is how the database gets created without a terminal, so it
 * must be owner-only, idempotent and honest about failures.
 */
import { describe, expect, it } from 'vitest';

import { onRequestGet, onRequestPost } from '../functions/api/studio/schema/index';
import { SCHEMA_STATEMENTS } from '../functions/api/studio/schema/_statements';

const SECRET = 'test-secret';
/** Studio mutations must come from the site's own origin. */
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
  const session = { login: 'leomabuku', name: 'Leo Mabuku', avatarUrl: '', exp: Math.floor(Date.now() / 1000) + 600 };
  const payload = btoa(JSON.stringify(session)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `studio_session=${payload}.${await sign(payload)}`;
};

const fakeDb = (existing: string[] = []) => {
  const ran: string[] = [];
  return {
    ran,
    db: {
      prepare(query: string) {
        return {
          run: async () => {
            ran.push(query);
            return { success: true };
          },
          all: async () => {
            const table = /FROM (\w+)/.exec(query)?.[1] ?? '';
            if (!existing.includes(table)) throw new Error(`no such table: ${table}`);
            return { results: [] };
          },
        } as never;
      },
      bind: () => ({ run: async () => ({ success: true }), all: async () => ({ results: [] }) }),
    } as never,
  };
};

describe('schema statements', () => {
  it('creates the three tables the studio needs', () => {
    const all = SCHEMA_STATEMENTS.join(' ');
    for (const table of ['studio_messages', 'studio_audit_logs', 'visit_events']) {
      expect(all).toContain(`CREATE TABLE IF NOT EXISTS ${table}`);
    }
  });

  /*
   * Two kinds of statement are safe to re-run, for different reasons:
   * - `CREATE ... IF NOT EXISTS` is a no-op the second time;
   * - `ALTER TABLE ... ADD COLUMN` has no such clause in D1, so the runner treats
   *   "duplicate column name" as already applied. Anything else must be one of
   *   these two shapes, or a second run would fail in production.
   */
  it('is safe to run twice', () => {
    for (const statement of SCHEMA_STATEMENTS) {
      const idempotent = /IF NOT EXISTS/i.test(statement) || /^ALTER TABLE \w+ ADD COLUMN/i.test(statement);
      expect(idempotent, statement.slice(0, 90)).toBe(true);
    }
  });

  it('adds the event columns as a migration, not by editing the original create', () => {
    // A CREATE TABLE that already contains the column would not add it to a table
    // that exists in production, which is where the visits already are.
    const eventColumns = ['event', 'target', 'source', 'utm_source', 'utm_medium', 'utm_campaign'];
    for (const column of eventColumns) {
      const added = SCHEMA_STATEMENTS.some((s) =>
        new RegExp(`^ALTER TABLE visit_events ADD COLUMN ${column}\\b`, 'i').test(s)
      );
      expect(added, column).toBe(true);
    }
  });
});

describe('POST /api/studio/schema', () => {
  it('requires an owner session', async () => {
    const res = await onRequestPost({
      request: new Request('https://leomabuku.me/api/studio/schema', { method: 'POST' }),
      env: { STUDIO_SESSION_SECRET: SECRET } as never,
    } as never);
    expect(res.status).toBe(401);
  });

  it('says so when the database is not bound', async () => {
    const res = await onRequestPost({
      request: new Request('https://leomabuku.me/api/studio/schema', {
        method: 'POST',
        headers: { cookie: await cookie(), 'content-type': 'application/json' , origin: ORIGIN },
      }),
      env: { STUDIO_SESSION_SECRET: SECRET } as never,
    } as never);
    expect(res.status).toBe(503);
  });

  it('applies every statement', async () => {
    const { db, ran } = fakeDb();
    const res = await onRequestPost({
      request: new Request('https://leomabuku.me/api/studio/schema', {
        method: 'POST',
        headers: { cookie: await cookie(), 'content-type': 'application/json' , origin: ORIGIN },
      }),
      env: { STUDIO_SESSION_SECRET: SECRET, STUDIO_DB: db } as never,
    } as never);

    const data = (await res.json()) as { ok: boolean; applied: number };
    expect(data.ok).toBe(true);
    expect(data.applied).toBe(SCHEMA_STATEMENTS.length);
    expect(ran.length).toBe(SCHEMA_STATEMENTS.length);
  });
});

describe('GET /api/studio/schema', () => {
  it('reports which tables exist', async () => {
    const { db } = fakeDb(['studio_messages', 'studio_audit_logs', 'health_samples']);
    const res = await onRequestGet({
      request: new Request('https://leomabuku.me/api/studio/schema', { headers: { cookie: await cookie() } }),
      env: { STUDIO_SESSION_SECRET: SECRET, STUDIO_DB: db } as never,
    } as never);

    const data = (await res.json()) as { tables: string[]; expected: string[] };
    expect(data.tables).toEqual(['studio_messages', 'studio_audit_logs', 'health_samples']);
    expect(data.expected).toContain('visit_events');
    expect(data.expected).toContain('health_samples');
  });
});
