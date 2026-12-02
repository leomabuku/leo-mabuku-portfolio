import type { StudioEnv } from '../_lib/session';
import { clearSessionCookie, jsonResponse, verifySession, writeAuditLog } from '../_lib/session';

export const onRequestPost: PagesFunction<StudioEnv> = async ({ request, env }) => {
  const url = new URL(request.url);
  const isSecure = url.protocol === 'https:';
  const session = await verifySession(request, env);
  if (session) {
    await writeAuditLog(env, session.login, 'auth.logout', 'studio');
  }
  return jsonResponse(
    { ok: true },
    200,
    { 'Set-Cookie': clearSessionCookie(isSecure) }
  );
};
