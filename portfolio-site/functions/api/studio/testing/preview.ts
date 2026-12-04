import { recordTestingActivity } from './_activity';
import type { StudioEnv } from '../_lib/session';
import { jsonResponse } from '../_lib/session';
import { guardTester, readTesterJson, verifyTesterSession } from '../_lib/tester';
import { sandboxChange } from './_sandbox';
/** Validation only. No repository, database content, PR or publish write exists here. */
export const onRequestPost: PagesFunction<StudioEnv> = async ({ request, env }) => {
  const guard = await guardTester(request, env); if (!guard.ok) return guard.response;
  const body = await readTesterJson(request);
  if (!await verifyTesterSession(request, env)) return jsonResponse({ ok: false, message: 'Testing access expired or was revoked while reading the draft.' }, 401);
  const result = sandboxChange(body?.section, body?.content);
  try { await recordTestingActivity(env, guard.session.id, result.change ? 'draft_validated' : 'draft_rejected', body?.section); }
  catch { return jsonResponse({ ok: false, message: 'Activity recording is unavailable. Retry later.' }, 503); }
  return result.change ? jsonResponse({ ok: true, change: result.change, previewOnly: true }) : jsonResponse({ ok: false, message: result.issue }, 400);
};
