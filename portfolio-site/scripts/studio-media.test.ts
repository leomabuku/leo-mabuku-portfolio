/**
 * Media tests, written around the failure that would hurt: deleting an image the
 * live site still shows.
 *
 * The usage index is tested against the repository's real data files, not a
 * fixture, because a fixture would keep passing after the real content moved on.
 */
import { describe, expect, it } from 'vitest';

import { buildUsageIndex, referenceKeys, usageFor } from '../functions/api/studio/media/_usage';
import { onRequestDelete as deleteMedia } from '../functions/api/studio/media/delete';
import { onRequestGet as listMedia } from '../functions/api/studio/media/list';
import heroData from '../src/data/hero.json';
import projectsData from '../src/data/projects.json';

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

function bucket(keys: string[]) {
  const deleted: string[] = [];
  return {
    deleted,
    async list() {
      return { objects: keys.map((key) => ({ key, size: 1024 })) };
    },
    async delete(key: string) {
      deleted.push(key);
    },
    async put() {
      return {};
    },
    async get() {
      return null;
    },
  };
}

const remove = async (body: unknown, env: Record<string, unknown> = {}) =>
  deleteMedia({
    request: new Request(`${ORIGIN}/api/studio/media`, {
      method: 'DELETE',
      headers: { 'content-type': 'application/json', origin: ORIGIN, cookie: await cookie() },
      body: JSON.stringify(body),
    }),
    env: { STUDIO_SESSION_SECRET: SECRET, ...env },
  } as never);

describe('usage index', () => {
  it('finds the hero portrait in the real hero file', () => {
    const usage = usageFor(buildUsageIndex(), heroData.portrait);
    expect(usage.length).toBeGreaterThan(0);
    expect(usage[0].file).toContain('hero.json');
    expect(usage[0].pages).toContain('/');
  });

  it('finds images referenced from project records', () => {
    const index = buildUsageIndex();
    const image = (projectsData as Array<Record<string, unknown>>)
      .flatMap((project) => JSON.stringify(project).match(/\/[A-Za-z0-9/._-]+\.(?:png|jpe?g|webp|avif|svg)/g) ?? [])
      .find(Boolean);
    if (!image) return; // no project currently shows an image; nothing to assert
    const usage = usageFor(index, image);
    expect(usage.some((reference) => reference.file.includes('projects.json'))).toBe(true);
  });

  it('reports an image nothing points at as unused', () => {
    expect(usageFor(buildUsageIndex(), '/uploads/00000000-0000-0000-0000-000000000000-nothing.png')).toEqual([]);
  });

  it('treats the same image written three ways as one asset', () => {
    const variants = referenceKeys('/uploads/a.png');
    expect(variants).toContain('/uploads/a.png');
    expect(variants).toContain('uploads/a.png');
    // A cache-busting query or a trailing fragment is the same file.
    expect(referenceKeys('/uploads/a.png?v=2')).toContain('/uploads/a.png');
    expect(referenceKeys('/uploads/a.png#top')).toContain('/uploads/a.png');
  });

  it('does not mistake a similar filename for the asset', () => {
    const usage = usageFor(buildUsageIndex(), '/uploads/portrait-old.png');
    expect(usage.every((reference) => !reference.where.includes('Hero'))).toBe(true);
  });
});

describe('DELETE /api/studio/media', () => {
  it('refuses a cross-site delete', async () => {
    const res = await deleteMedia({
      request: new Request(`${ORIGIN}/api/studio/media`, {
        method: 'DELETE',
        headers: { 'content-type': 'application/json', origin: 'https://evil.example', cookie: await cookie() },
        body: JSON.stringify({ url: '/uploads/a.png' }),
      }),
      env: { STUDIO_SESSION_SECRET: SECRET } as never,
    } as never);
    expect(res.status).toBe(403);
  });

  it('refuses to delete an image the hero is using', async () => {
    const store = bucket(['whatever.png']);
    const res = await remove({ url: heroData.portrait }, { STUDIO_MEDIA: store });
    expect(res.status).toBe(409);
    const data = (await res.json()) as { error: string; usage: Array<{ where: string }>; message: string };
    expect(data.error).toBe('in_use');
    expect(data.usage.length).toBeGreaterThan(0);
    // The explanation names the consequence, not the rule.
    expect(data.message).toContain('broken image');
    expect(store.deleted).toEqual([]);
  });

  it('deletes it anyway when that is confirmed, and says what broke', async () => {
    const store = bucket(['whatever.png']);
    const res = await remove({ url: heroData.portrait, confirm: true }, { STUDIO_MEDIA: store });
    expect(res.status).toBe(200);
    const data = (await res.json()) as { ok: boolean; message: string };
    expect(data.ok).toBe(true);
    expect(data.message).toContain('missing image');
    expect(store.deleted.length).toBe(1);
  });

  it('never deletes without an explicit confirmation', async () => {
    const store = bucket(['a.png']);
    const res = await remove({ url: '/uploads/unused-photo.png' }, { STUDIO_MEDIA: store });
    // A dry run: it reports, it does not remove.
    expect(res.status).toBe(409);
    expect(store.deleted).toEqual([]);
    const data = (await res.json()) as { error: string; preview?: boolean };
    expect(data.error).toBe('confirmation_required');
    expect(data.preview).toBe(true);
  });

  it('deletes an unused upload once confirmed', async () => {
    const store = bucket(['a.png']);
    const res = await remove({ url: '/uploads/unused-photo.png', confirm: true }, { STUDIO_MEDIA: store });
    expect(res.status).toBe(200);
    expect(store.deleted).toEqual(['unused-photo.png']);
    expect(((await res.json()) as { message: string }).message).toContain('Nothing on the site');
  });

  it('will not delete the site’s own artwork, which lives in the repository', async () => {
    const store = bucket([]);
    const res = await remove({ url: '/images/portrait.webp', confirm: true }, { STUDIO_MEDIA: store });
    expect(res.status).toBe(422);
    expect(store.deleted).toEqual([]);
  });

  it('refuses a path that tries to escape the uploads folder', async () => {
    const store = bucket([]);
    for (const url of ['/uploads/../secret.png', '../../etc/passwd', '/uploads/a/b.png', '/uploads/a.png?x=1']) {
      const res = await remove({ url }, { STUDIO_MEDIA: store });
      expect(res.status).toBe(400);
    }
    expect(store.deleted).toEqual([]);
  });

  it('refuses when no image was named', async () => {
    const res = await remove({}, { STUDIO_MEDIA: bucket([]) });
    expect(res.status).toBe(400);
  });

  it('says what is missing when storage is not bound', async () => {
    const res = await remove({ url: '/uploads/x.png', confirm: true });
    expect(res.status).toBe(503);
    expect(((await res.json()) as { message: string }).message).toContain('STUDIO_MEDIA');
  });

  it('reports a storage failure instead of pretending the image is gone', async () => {
    const store = {
      async list() {
        return { objects: [] };
      },
      async delete() {
        throw new Error('R2 unavailable');
      },
      async put() {
        return {};
      },
      async get() {
        return null;
      },
    };
    const res = await remove({ url: '/uploads/x.png', confirm: true }, { STUDIO_MEDIA: store });
    expect(res.status).toBe(502);
    expect(((await res.json()) as { message: string }).message).toContain('Nothing was changed');
  });
});

describe('GET /api/studio/media/list', () => {
  it('marks which images are unused and which may be deleted', async () => {
    const store = bucket(['unused-shot.png', 'used-shot.png']);
    const res = await listMedia({
      request: new Request(`${ORIGIN}/api/studio/media/list`, { headers: { cookie: await cookie() } }),
      env: { STUDIO_SESSION_SECRET: SECRET, STUDIO_MEDIA: store } as never,
    } as never);
    const data = (await res.json()) as {
      files: Array<{ url: string; unused: boolean; deletable: boolean; usedIn: unknown[] }>;
      unusedCount: number;
    };
    const unused = data.files.find((file) => file.url === '/uploads/unused-shot.png');
    expect(unused?.unused).toBe(true);
    expect(unused?.deletable).toBe(true);
    expect(data.unusedCount).toBeGreaterThanOrEqual(1);
  });

  it('requires the owner', async () => {
    const res = await listMedia({
      request: new Request(`${ORIGIN}/api/studio/media/list`),
      env: { STUDIO_SESSION_SECRET: SECRET } as never,
    } as never);
    expect(res.status).toBe(401);
  });
});
