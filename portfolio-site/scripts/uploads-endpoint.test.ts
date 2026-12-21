import { describe, expect, it, vi } from 'vitest';

import { onRequestGet } from '../functions/uploads/[[path]]';

const request = (path: string | string[]) =>
  onRequestGet({
    request: new Request(`https://leomabuku.me/uploads/${Array.isArray(path) ? path.join('/') : path}`),
    env: {
      STUDIO_MEDIA: {
        get: vi.fn(async () => ({
          body: new Blob(['image']).stream(),
          httpMetadata: { contentType: 'text/html' },
        })),
      },
    },
    params: { path },
  } as never) as Promise<Response>;

describe('uploaded media responses', () => {
  it('serves an allowlisted raster image with safe headers', async () => {
    const res = await request('portrait.png');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('content-security-policy')).toContain('sandbox');
    expect(res.headers.get('cache-control')).toContain('immutable');
  });

  it.each([
    '../secret.png',
    'folder/../secret.png',
    'folder//secret.png',
    '/absolute.png',
    'folder\\secret.png',
    'vector.svg',
    'script.png%2f..%2fsecret.png',
  ])('rejects unsafe or unsupported path %s without reading R2', async (path) => {
    const get = vi.fn();
    const res = await onRequestGet({
      request: new Request('https://leomabuku.me/uploads/test'),
      env: { STUDIO_MEDIA: { get } },
      params: { path },
    } as never);
    expect(res.status).toBe(404);
    expect(get).not.toHaveBeenCalled();
  });
});
