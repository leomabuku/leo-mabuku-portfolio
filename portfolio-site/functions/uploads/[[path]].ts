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

const CONTENT_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  avif: 'image/avif',
};

export const onRequestGet: PagesFunction<StudioEnv> = async ({ request, env, params }) => {
  const bucket = env.STUDIO_MEDIA;
  if (!bucket) {
    return new Response('Image storage is not configured yet.', { status: 404 });
  }

  const key = Array.isArray(params.path) ? params.path.join('/') : String(params.path ?? '');
  const segments = key.split('/');
  // Never normalise traversal away and then read a different key. Reject it,
  // empty segments and absolute paths instead of giving two URLs the same blob.
  if (
    !key ||
    key.startsWith('/') ||
    key.includes('\\') ||
    segments.some((segment) => !segment || segment === '.' || segment === '..') ||
    !/^[\w/-]+\.(?:png|jpe?g|webp|avif)$/i.test(key)
  ) {
    return new Response('Not found.', { status: 404 });
  }

  const object = await bucket.get(key);
  if (!object) return new Response('Not found.', { status: 404 });

  const extension = key.split('.').pop()!.toLowerCase();
  return new Response(object.body, {
    headers: {
      // The upload API only accepts raster images. Derive the response type from
      // the allowlisted extension rather than trusting caller-controlled metadata.
      'content-type': CONTENT_TYPES[extension] ?? 'application/octet-stream',
      'cache-control': 'public, max-age=31536000, immutable',
      'x-content-type-options': 'nosniff',
      // Uploaded files are data, never active documents. This also makes an
      // accidentally mislabelled object harmless if it is opened directly.
      'content-security-policy': "default-src 'none'; sandbox",
      etag: `"${key}"`,
    },
  });
};
