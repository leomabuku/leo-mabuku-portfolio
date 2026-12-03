import type { StudioEnv } from '../_lib/session';
import {
  allowedStudioOrigins,
  clearSessionCookie,
  jsonResponse,
  verifySession,
  writeAuditLog,
} from '../_lib/session';
import { checkMutationAllowed } from '../_lib/security';

/**
 * POST /api/studio/auth/logout
 *
 * Clears this browser's session. Signing out does not require a valid session —
 * signing out of an already-expired session should still tidy up the cookie — so
 * this checks the origin rather than the session.
 */
export const onRequestPost: PagesFunction<StudioEnv> = async ({ request, env }) => {
  const url = new URL(request.url);
  const isSecure = url.protocol === 'https:';

  const verdict = checkMutationAllowed({
    request,
    allowedOrigins: allowedStudioOrigins(request, env),
    publishedOrigin: env.PUBLIC_SITE_ORIGIN,
  });
  if (!verdict.ok) {
    return jsonResponse({ ok: false, error: 'forbidden_origin', message: verdict.reason }, 403);
  }

  const session = await verifySession(request, env);
  if (session) {
    await writeAuditLog(env, session.login, 'auth.logout', 'studio');
  }
  return jsonResponse({ ok: true }, 200, { 'Set-Cookie': clearSessionCookie(isSecure) });
};
