import type { StudioEnv } from './_lib/session';
import { jsonResponse, unauthorizedMessage, verifyAnySession } from './_lib/session';

export const onRequestGet: PagesFunction<StudioEnv> = async ({ request, env }) => {
  const session = await verifyAnySession(request, env);
  if (!session) {
    // A phone that was signed out or has an expired token must be told which, so
    // the app can send the user to sign-in with a reason instead of a dead screen.
    return jsonResponse({ ok: false, error: 'unauthorized', message: unauthorizedMessage(request, env) }, 401);
  }

  if (!env.STUDIO_DB) {
    return jsonResponse({ ok: true, dbConnected: false, logs: [] });
  }

  try {
    const { results } = await env.STUDIO_DB.prepare(
      'SELECT id, actor, action, target, detail, created_at FROM studio_audit_logs ORDER BY created_at DESC LIMIT 50'
    )
      .bind()
      .all();
    return jsonResponse({ ok: true, dbConnected: true, logs: results });
  } catch {
    return jsonResponse({ ok: true, dbConnected: false, logs: [] });
  }
};
