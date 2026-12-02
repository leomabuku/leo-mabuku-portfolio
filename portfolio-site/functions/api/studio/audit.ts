import type { StudioEnv } from './_lib/session';
import { jsonResponse, verifySession } from './_lib/session';

export const onRequestGet: PagesFunction<StudioEnv> = async ({ request, env }) => {
  const session = await verifySession(request, env);
  if (!session) return jsonResponse({ ok: false, error: 'unauthorized' }, 401);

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
