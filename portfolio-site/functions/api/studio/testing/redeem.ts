import { recordTestingActivity } from './_activity';
import type { StudioEnv } from '../_lib/session';
import { jsonResponse, writeAuditLog } from '../_lib/session';
import { readTesterJson, redeemTesterInvite, testerOrigin } from '../_lib/tester';
export const onRequestPost: PagesFunction<StudioEnv> = async ({ request, env }) => {
  const refused = testerOrigin(request, env); if (refused) return refused;
  const body = await readTesterJson(request, 1000);
  if (!body || typeof body.token !== 'string') return jsonResponse({ ok: false, message: 'Enter a testing invite token.' }, 400);
  try {
    const result = await redeemTesterInvite(env, body.token.trim(), typeof body.name === 'string' ? body.name : undefined);
    if (!result) return jsonResponse({ ok: false, message: 'This invite is invalid, already used, expired, full or revoked, or your name is missing. Ask Leo for a new one.' }, 401);
    await recordTestingActivity(env, result.session.id, 'joined');
    await writeAuditLog(env, 'tester:' + result.session.id, 'testing.redeem', result.session.id);
    return jsonResponse({ ok: true, role: 'tester', ...result.session }, 200, { 'Set-Cookie': result.cookie + (new URL(request.url).protocol === 'https:' ? '; Secure' : '') });
  } catch { return jsonResponse({ ok: false, message: 'Testing access is unavailable. Ask Leo to check the database.' }, 503); }
};
