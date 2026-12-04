import { recordTestingActivity } from './_activity';
import type { StudioEnv } from '../_lib/session';
import { jsonResponse } from '../_lib/session';
import { clearTesterCookie, testerOrigin, verifyTesterSession, testerKey } from '../_lib/tester';
export const onRequestGet: PagesFunction<StudioEnv> = async ({ request, env }) => {
  const session = await verifyTesterSession(request, env);
  return session ? jsonResponse({ ok: true, role: 'tester', ...session }) : jsonResponse({ ok: false, message: 'Testing access has expired or was revoked.' }, 401);
};
export const onRequestDelete: PagesFunction<StudioEnv> = async ({ request, env }) => {
  const refused = testerOrigin(request, env); if (refused) return refused;
  const session = await verifyTesterSession(request, env);
  if (session) {
    try { await recordTestingActivity(env, session.id, 'ended'); await env.STUDIO_DB!.prepare("UPDATE studio_state SET value = json_set(value, '$.revokedAt', ?) WHERE key = ?").bind(Date.now(), testerKey(session.id)).run(); }
    catch { return jsonResponse({ ok: false, message: 'Could not end the server session. Retry.' }, 503); }
  }
  return jsonResponse({ ok: true }, 200, { 'Set-Cookie': clearTesterCookie(new URL(request.url).protocol === 'https:') });
};
