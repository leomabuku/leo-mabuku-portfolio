import type { StudioEnv } from '../_lib/session';
import { guardMutation, jsonResponse, verifyAnySession, writeAuditLog } from '../_lib/session';
import { listTesterInvites, newTesterInvite, readTesterJson, testerKey } from '../_lib/tester';

export const onRequestGet: PagesFunction<StudioEnv> = async ({ request, env }) => {
  const owner = await verifyAnySession(request, env);
  if (!owner) return jsonResponse({ ok: false, message: 'Only the owner can manage testing invites.' }, 401);
  try { return jsonResponse({ ok: true, invites: await listTesterInvites(env, owner.login) }); }
  catch { return jsonResponse({ ok: false, message: 'Testing invites require STUDIO_DB and the studio_state table.' }, 503); }
};
export const onRequestPost: PagesFunction<StudioEnv> = async ({ request, env }) => {
  const guard = await guardMutation(request, env); if (!guard.ok) return guard.response;
  const body = await readTesterJson(request, 2000);
  if (!body) return jsonResponse({ ok: false, message: 'A valid invite request is required.' }, 400);
  try {
    if (body.operation === 'revoke' && typeof body.id === 'string' && /^[a-f0-9-]{36}$/.test(body.id)) {
      const result = await env.STUDIO_DB?.prepare("UPDATE studio_state SET value = json_set(value, '$.revokedAt', ?), updated_at = CURRENT_TIMESTAMP WHERE key = ? AND json_extract(value, '$.owner') = ? RETURNING key")
        .bind(Date.now(), testerKey(body.id), guard.session.login.toLowerCase()).first<{ key: string }>();
      if (!result) return jsonResponse({ ok: false, message: 'Invite not found.' }, 404);
      await writeAuditLog(env, guard.session.login, 'testing.revoke', body.id);
      return jsonResponse({ ok: true });
    }
    if (body.operation !== 'create' || typeof body.label !== 'string' || !body.label.trim() || body.label.length > 80) return jsonResponse({ ok: false, message: 'Give the invite a label of 1–80 characters.' }, 400);
    await listTesterInvites(env, guard.session.login);
    const today = await env.STUDIO_DB!.prepare("SELECT COUNT(*) AS count FROM studio_state WHERE key LIKE 'studio-tester:%' AND json_extract(value, '$.owner') = ? AND json_extract(value, '$.parentId') IS NULL AND json_extract(value, '$.createdAt') > ?").bind(guard.session.login.toLowerCase(), Date.now() - 86400000).first<{ count: number }>();
    if ((today?.count ?? 0) >= 20) return jsonResponse({ ok: false, message: 'The limit is 20 testing invites per 24 hours.' }, 429);
    const created = await newTesterInvite(env, guard.session.login, body.label.trim(), body.reusable === true);
    await writeAuditLog(env, guard.session.login, 'testing.create', created.invite.id, body.reusable === true ? 'Reusable for 24 hours; independent named 30-minute sessions.' : 'Single use; 30 minutes from redemption; unused invite expires in 24 hours.');
    return jsonResponse({ ok: true, ...created }); // Raw token shown once, never stored or audited.
  } catch { return jsonResponse({ ok: false, message: 'Could not update invites. Check STUDIO_DB and studio_state.' }, 503); }
};
