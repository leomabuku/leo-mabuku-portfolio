import { afterEach, describe, expect, it, vi } from 'vitest';

import { onRequestPut as profilePut } from '../functions/api/studio/profile';
import { PROFILE_PATH } from '../functions/api/studio/site/save';

const ORIGIN = 'https://leomabuku.me';
const SECRET = 'test-secret';

async function cookie() {
  const payload = btoa(
    JSON.stringify({ login: 'leomabuku', name: 'Leo Mabuku', avatarUrl: '', exp: Math.floor(Date.now() / 1000) + 600 })
  )
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(SECRET),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload)));
  let binary = '';
  for (const byte of signature) binary += String.fromCharCode(byte);
  return `studio_session=${payload}.${btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
}

function base64(text: string) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function decode(text: string) {
  const binary = atob(text);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function fakeDb() {
  const writes: Array<{ query: string; args: unknown[] }> = [];
  const db = {
    prepare(query: string) {
      let args: unknown[] = [];
      const chain = {
        bind(...values: unknown[]) {
          args = values;
          return chain;
        },
        async run() {
          writes.push({ query, args });
          return { success: true };
        },
        async first() {
          return null;
        },
        async all() {
          return { results: [] };
        },
      };
      return chain;
    },
  };
  return { db, writes };
}

function stubGithub(current: Record<string, unknown> | { text: string }, putStatus = 201) {
  const puts: Array<Record<string, unknown>> = [];
  const currentText = 'text' in current ? current.text : `${JSON.stringify(current, null, 2)}\n`;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown, init?: RequestInit) => {
      if (!init?.method) {
        return Response.json({ sha: 'sha-current', content: base64(currentText), encoding: 'base64' });
      }
      if (init.method === 'PUT') {
        puts.push(JSON.parse(String(init.body)) as Record<string, unknown>);
        if (putStatus === 201) {
          return Response.json({ commit: { sha: 'commit-new', html_url: 'https://github.com/example/commit-new' } });
        }
        return Response.json({ message: 'Conflict: the profile changed after it was read.' }, { status: putStatus });
      }
      return new Response('unexpected', { status: 500 });
    })
  );
  return puts;
}

async function put(updates: Record<string, unknown>, env: unknown) {
  return profilePut({
    request: new Request(`${ORIGIN}/api/studio/profile`, {
      method: 'PUT',
      headers: { cookie: await cookie(), origin: ORIGIN, 'content-type': 'application/json' },
      body: JSON.stringify(updates),
    }),
    env,
  } as never);
}

afterEach(() => vi.unstubAllGlobals());

describe('legacy profile publishing', () => {
  it('merges partial updates with the exact remote record and records history', async () => {
    const current = {
      name: 'Leo Mabuku',
      title: 'Software Developer',
      email: 'old@example.com',
      status: 'Remote status',
      location: 'Remote location',
      phone: '+260-current',
      intro: 'Current remote introduction',
      avatar: '/current.png',
    };
    const puts = stubGithub(current);
    const { db, writes } = fakeDb();
    const res = await put(
      {
        status: '  New status  ',
        location: '  Kitwe, Zambia  ',
        email: '  new@example.com  ',
        tagline: '  New tagline  ',
        phone: 'must-not-be-accepted',
        name: 'must-not-change-the-owner',
      },
      { STUDIO_SESSION_SECRET: SECRET, GITHUB_TOKEN: 'gh-token', STUDIO_DB: db }
    );

    expect(res.status).toBe(200);
    const data = (await res.json()) as { ok: boolean; profile: Record<string, unknown>; revisionId: string | null };
    expect(data.ok).toBe(true);
    expect(data.profile).toMatchObject({
      name: 'Leo Mabuku',
      status: 'New status',
      location: 'Kitwe, Zambia',
      email: 'new@example.com',
      tagline: 'New tagline',
      phone: '+260-current',
      intro: 'Current remote introduction',
      avatar: '/current.png',
    });
    expect(puts).toHaveLength(1);
    expect(puts[0].sha).toBe('sha-current');
    expect(puts[0].branch).toBe('master');
    const published = JSON.parse(decode(String(puts[0].content))) as Record<string, unknown>;
    expect(published.phone).toBe('+260-current');
    expect(published.intro).toBe('Current remote introduction');

    const revision = writes.find((write) => write.query.includes('INSERT INTO content_revisions'));
    expect(revision).toBeTruthy();
    expect(revision?.args[1]).toBe(PROFILE_PATH);
    expect(String(revision?.args[2])).toContain('Current remote introduction');
    expect(String(revision?.args[3])).toContain('New status');
    expect(writes.some((write) => write.query.includes('INSERT INTO content_releases'))).toBe(true);
    const audit = writes.find((write) => write.query.includes('INSERT INTO studio_audit_logs'));
    expect(audit?.args[2]).toBe('profile.publish');
  });

  it('refuses an unreadable current profile without attempting a commit', async () => {
    const puts = stubGithub({ text: 'not valid JSON' });
    const { db, writes } = fakeDb();
    const res = await put(
      { status: 'New status' },
      { STUDIO_SESSION_SECRET: SECRET, GITHUB_TOKEN: 'gh-token', STUDIO_DB: db }
    );
    expect(res.status).toBe(502);
    expect(puts).toHaveLength(0);
    expect(writes.some((write) => write.query.includes('INSERT INTO content_revisions'))).toBe(false);
  });

  it('validates the merged record before writing history or committing', async () => {
    const puts = stubGithub({
      name: 'Leo Mabuku',
      title: 'Software Developer',
      email: 'old@example.com',
    });
    const { db, writes } = fakeDb();
    const res = await put(
      { email: '   ' },
      { STUDIO_SESSION_SECRET: SECRET, GITHUB_TOKEN: 'gh-token', STUDIO_DB: db }
    );

    expect(res.status).toBe(400);
    expect((await res.json()) as { error: string; message: string }).toMatchObject({
      error: 'invalid_content',
      message: 'email cannot be empty.',
    });
    expect(puts).toHaveLength(0);
    expect(writes.some((write) => write.query.includes('INSERT INTO content_revisions'))).toBe(false);
    expect(writes.some((write) => write.query.includes('INSERT INTO content_releases'))).toBe(false);
  });

  it('refuses a GitHub SHA conflict without stamping a successful revision', async () => {
    const puts = stubGithub(
      {
        name: 'Leo Mabuku',
        title: 'Software Developer',
        email: 'old@example.com',
      },
      409
    );
    const { db, writes } = fakeDb();
    const res = await put(
      { status: 'New status' },
      { STUDIO_SESSION_SECRET: SECRET, GITHUB_TOKEN: 'gh-token', STUDIO_DB: db }
    );

    expect(res.status).toBe(502);
    expect((await res.json()) as { error: string }).toMatchObject({ error: 'github_commit_failed' });
    expect(puts).toHaveLength(1);
    expect(puts[0].sha).toBe('sha-current');
    expect(writes.some((write) => write.query.includes('UPDATE content_revisions SET commit_sha'))).toBe(false);
    expect(writes.some((write) => write.query.includes('UPDATE content_releases'))).toBe(false);
    expect(writes.some((write) => write.query.includes('INSERT INTO studio_audit_logs'))).toBe(false);
  });
});
