/**
 * The middleware is the only code on the site that writes on every request, so it
 * needs to be provably cheap and provably blind. These tests use the real module
 * and a fake D1 that records what it was asked to store.
 */
import { describe, expect, it, vi } from 'vitest';

import { onRequest } from '../functions/_middleware';

const run = async (url: string, env: unknown = undefined, method = 'GET') => {
  const statements: string[] = [];
  const bindings: unknown[][] = [];
  const taken: Promise<unknown>[] = [];
  const db = {
    prepare(query: string) {
      statements.push(query);
      return {
        bind(...values: unknown[]) {
          bindings.push(values);
          return { run: async () => ({ success: true }) };
        },
      };
    },
  };
  const context = {
    request: new Request(url, { method }),
    env: env === undefined ? { STUDIO_DB: db } : env,
    next: async () => new Response('ok', { status: 200 }),
    waitUntil: (p: Promise<unknown>) => taken.push(p),
  };
  const response = await onRequest(context as never);
  await Promise.all(taken);
  return { response, statements, bindings };
};

describe('response-time collection', () => {
  it('records one bucket and a duration for a page view', async () => {
    const { statements, bindings } = await run('https://leomabuku.me/work/');
    expect(statements).toHaveLength(1);
    expect(statements[0]).toContain('health_samples');
    // day, elapsed
    expect(bindings[0]).toHaveLength(2);
    expect(typeof bindings[0][1]).toBe('number');
  });

  it('never records the studio, the analytics API, or its own tracking endpoint', async () => {
    for (const path of ['/studio/', '/api/studio/analytics', '/api/track']) {
      const { statements } = await run(`https://leomabuku.me${path}`);
      expect(statements, path).toHaveLength(0);
    }
  });

  it('ignores anything that is not a GET', async () => {
    const { statements } = await run('https://leomabuku.me/api/contact', undefined, 'POST');
    expect(statements).toHaveLength(0);
  });

  it('does nothing at all when the database is not bound', async () => {
    const { statements } = await run('https://leomabuku.me/', {});
    expect(statements).toHaveLength(0);
  });

  it('stores no path, no address and no identifier', async () => {
    const { statements, bindings } = await run('https://leomabuku.me/work/some-project/');
    const stored = JSON.stringify({ statements, bindings });
    expect(stored).not.toContain('some-project');
    expect(stored).not.toContain('leomabuku.me');
    expect(stored).not.toContain('127.0.0.1');
  });

  it('returns the response it measured, untouched', async () => {
    const { response } = await run('https://leomabuku.me/');
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('ok');
  });

  it('does not fail the request when the write fails', async () => {
    const db = {
      prepare: () => ({
        bind: () => ({
          run: async () => {
            throw new Error('D1_ERROR');
          },
        }),
      }),
    };
    const { response } = await run('https://leomabuku.me/', { STUDIO_DB: db });
    expect(response.status).toBe(200);
  });
});
