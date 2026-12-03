import type { StudioEnv } from './_lib/session';
import { guardMutation, jsonResponse, unauthorizedMessage, verifyAnySession, writeAuditLog } from './_lib/session';

export const onRequestGet: PagesFunction<StudioEnv> = async ({ request, env }) => {
  const session = await verifyAnySession(request, env);
  if (!session) {
    // A phone that was signed out or has an expired token must be told which, so
    // the app can send the user to sign-in with a reason instead of a dead screen.
    return jsonResponse({ ok: false, error: 'unauthorized', message: unauthorizedMessage(request, env) }, 401);
  }

  if (!env.STUDIO_DB) {
    return jsonResponse({ ok: true, dbConnected: false, messages: [] });
  }

  try {
    const { results } = await env.STUDIO_DB.prepare(
      'SELECT id, name, email, subject, message, status, created_at FROM studio_messages ORDER BY created_at DESC LIMIT 100'
    )
      .bind()
      .all();
    return jsonResponse({ ok: true, dbConnected: true, messages: results });
  } catch {
    return jsonResponse({ ok: true, dbConnected: false, messages: [] });
  }
};

export const onRequestPatch: PagesFunction<StudioEnv> = async ({ request, env }) => {
  const guard = await guardMutation(request, env);
  if (!guard.ok) return guard.response;
  const session = guard.session;
  if (!env.STUDIO_DB) return jsonResponse({ ok: false, error: 'db_not_configured' }, 503);

  let body: { id?: string; status?: string };
  try {
    body = (await request.json()) as { id?: string; status?: string };
  } catch {
    return jsonResponse({ ok: false, error: 'invalid_json' }, 400);
  }

  const allowed = new Set(['unread', 'read', 'archived']);
  if (!body.id || !body.status || !allowed.has(body.status)) {
    return jsonResponse({ ok: false, error: 'invalid_params' }, 400);
  }

  await env.STUDIO_DB.prepare('UPDATE studio_messages SET status = ? WHERE id = ?')
    .bind(body.status, body.id)
    .run();

  await writeAuditLog(env, session.login, 'message.status', body.id, `Marked as ${body.status}`);
  return jsonResponse({ ok: true });
};
