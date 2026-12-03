import type { StudioEnv } from '../_lib/session';
import { guardMutation, jsonResponse, writeAuditLog } from '../_lib/session';
import { buildUsageIndex, usageFor } from './_usage';

/**
 * DELETE /api/studio/media
 *
 * Body: { url, confirm?: boolean }
 *
 * Deletes one uploaded image from R2 — but only when `confirm` is exactly `true`.
 *
 * Without that flag the request is a **dry run**: it reports where the image is
 * used and deletes nothing. This matters because deletion is not reversible from
 * the Studio; a wrong tap should cost a second tap, never a file. A bug found by
 * the browser-level panel test is why this is the design: the panel originally
 * sent the delete on the first tap and only asked afterwards.
 *
 * An image that any content file still points at answers 409 with every use, so
 * the site's breakage is predictable rather than discovered by a visitor.
 * Nothing in `public/images/` can be deleted here at all: those files live in the
 * repository, and removing one is a code change, not a media action.
 */

interface MediaEnv extends StudioEnv {
  GITHUB_TOKEN?: string;
}

const UPLOAD_PATH = /^\/(?:uploads|images)\/[A-Za-z0-9._-]+$/;

export const onRequestDelete: PagesFunction<MediaEnv> = async ({ request, env }) => {
  const guard = await guardMutation(request, env);
  if (!guard.ok) return guard.response;
  const session = guard.session;

  let body: { url?: unknown; confirm?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse({ ok: false, error: 'invalid_json' }, 400);
  }

  const url = typeof body.url === 'string' ? body.url.trim() : '';
  if (!url) {
    return jsonResponse({ ok: false, error: 'missing_url', message: 'No image was named.' }, 400);
  }

  // Only a plain filename inside a known folder. Anything with a slash, a dot
  // segment or a query could address an object outside the uploads prefix.
  if (!UPLOAD_PATH.test(url) || url.includes('..')) {
    return jsonResponse({ ok: false, error: 'invalid_path', message: 'That is not an image path the Studio manages.' }, 400);
  }

  const usage = usageFor(buildUsageIndex(), url);
  const confirmed = body.confirm === true;

  // A confirmation cannot override known site references.
  if (confirmed && usage.length > 0) return jsonResponse({ ok: false, error: 'in_use', message: 'This image is referenced. Remove or replace every reference before deleting it.', usage }, 409);

  // No explicit confirmation: report, never remove.
  if (!confirmed) {
    if (usage.length > 0) {
      return jsonResponse(
        {
          ok: false,
          error: 'in_use',
          preview: true,
          message: `That image is still used in ${usage.length} place${usage.length === 1 ? '' : 's'}. Deleting it will leave those pages with a broken image.`,
          usage,
        },
        409
      );
    }
    return jsonResponse(
      {
        ok: false,
        error: 'confirmation_required',
        preview: true,
        message: 'No references were found in the bundled content index. Check current drafts and live content before confirming deletion.',
        usage,
      },
      // 409, not the 200 default: the body said `ok: false`, and a client that
      // trusts the status would have shown the delete as a success.
      409
    );
  }

  // Originals tracked in git are not deleted from here: that would be a content
  // change with no history and no way to undo it from the Studio.
  if (!url.startsWith('/uploads/')) {
    return jsonResponse(
      {
        ok: false,
        error: 'not_deletable',
        message:
          'That image belongs to the site design and is stored in the repository, so the Studio will not delete it. Replacing the file is a code change.',
        usage,
      },
      422
    );
  }

  if (!env.STUDIO_MEDIA) {
    return jsonResponse(
      {
        ok: false,
        error: 'storage_not_configured',
        message: 'Image storage (STUDIO_MEDIA) is not bound in Cloudflare Pages, so there is nothing to delete.',
      },
      503
    );
  }

  const key = url.replace(/^\/uploads\//, '');
  try {
    await env.STUDIO_MEDIA.delete(key);
  } catch (error) {
    return jsonResponse(
      {
        ok: false,
        error: 'delete_failed',
        message: `The image could not be deleted: ${(error as Error).message}. Nothing was changed.`,
      },
      502
    );
  }

  await writeAuditLog(
    env,
    session.login,
    'media.delete',
    url,
    usage.length > 0 ? `Deleted while used in ${usage.length} place(s)` : 'Deleted (unused)'
  );

  return jsonResponse({
    ok: true,
    message:
      usage.length > 0
        ? 'Deleted. The pages listed above now point at a missing image until you replace it.'
        : 'Deleted. Nothing on the site pointed at it.',
    usage,
  });
};
