import type { StudioEnv } from '../_lib/session';
import {
  clearSessionCookie,
  guardMutation,
  jsonResponse,
  revokeAllSessions,
} from '../_lib/session';

/**
 * POST /api/studio/auth/revoke
 *
 * Ends every session issued before now, on every device. This is the response to
 * a lost phone or a shared laptop: one action, and any copied cookie stops
 * working.
 *
 * The current browser is signed out too, deliberately. A "revoke" that leaves one
 * session alive is the kind of half-measure that reads as done and is not.
 */
export const onRequestPost: PagesFunction<StudioEnv> = async ({ request, env }) => {
  const guard = await guardMutation(request, env);
  if (!guard.ok) return guard.response;

  const revoked = await revokeAllSessions(env, guard.session.login);
  if (!revoked) {
    return jsonResponse(
      {
        ok: false,
        error: 'db_not_configured',
        message:
          'Signing out everywhere needs the database. Bind STUDIO_DB in Cloudflare Pages → Settings → Functions, then try again.',
      },
      503
    );
  }

  const isSecure = new URL(request.url).protocol === 'https:';
  return jsonResponse({ ok: true, message: 'Every session has been ended. Sign in again to continue.' }, 200, {
    'Set-Cookie': clearSessionCookie(isSecure),
  });
};
