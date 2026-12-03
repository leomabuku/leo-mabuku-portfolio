import type { StudioEnv } from '../api/studio/_lib/session';

/**
 * GET /uploads/<file>
 *
 * Serves an uploaded image from the R2 bucket, so a photo Leo uploads is live
 * the moment it lands instead of waiting for a site rebuild. Pages functions run
 * before the static assets, so this route wins over the bundled copy.
 *
 * Immutable caching: upload names carry the date and are never reused, so a
 * year-long cache is safe and keeps the site fast on a phone.
 */

export const onRequestGet: PagesFunction<StudioEnv> = async ({ request, env, params }) => {
  const bucket = env.STUDIO_MEDIA;
  if (!bucket) {
    return new Response('Image storage is not configured yet.', { status: 404 });
  }

  const raw = Array.isArray(params.path) ? params.path.join('/') : String(params.path ?? '');
  const key = raw.replace(/\.\./g, '').replace(/^\/+/, '');
  if (!key || !/^[\w./-]+\.(?:png|jpe?g|webp|avif|svg)$/i.test(key)) {
    return new Response('Not found.', { status: 404 });
  }

  const object = await bucket.get(key);
  if (!object) return new Response('Not found.', { status: 404 });

  return new Response(object.body, {
    headers: {
      'content-type': object.httpMetadata?.contentType ?? 'image/jpeg',
      'cache-control': 'public, max-age=31536000, immutable',
      etag: `"${key}"`,
    },
  });
};
