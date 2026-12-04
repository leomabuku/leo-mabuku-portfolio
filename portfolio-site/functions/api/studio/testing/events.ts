import type { StudioEnv } from '../_lib/session';
import { jsonResponse } from '../_lib/session';
import { guardTester, readTesterJson, verifyTesterSession } from '../_lib/tester';
import { recordTestingActivity, type TestingAction } from './_activity';
/** Optional client-reported UI events; not evidence of completed server actions. */
export const onRequestPost: PagesFunction<StudioEnv> = async ({request,env}) => {
  const guard = await guardTester(request,env); if (!guard.ok) return guard.response;
  const body = await readTesterJson(request,1000);
  if (!body || !['opened_page','demo_interaction','opened_assistant','opened_editor','layout_preview','selected_section','reset_draft','reset_chat'].includes(String(body.action))) return jsonResponse({ok:false,message:'Unsupported testing event.'},400);
  if (!await verifyTesterSession(request,env)) return jsonResponse({ok:false,message:'Testing session ended.'},401);
  try { await recordTestingActivity(env,guard.session.id,body.action as TestingAction,body.section,undefined,body.page); return jsonResponse({ok:true}); }
  catch { return jsonResponse({ok:false,message:'Could not record activity.'},503); }
};
