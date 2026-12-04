import type { StudioEnv } from '../_lib/session';
import { jsonResponse } from '../_lib/session';
import { guardTester } from '../_lib/tester';
import { SANDBOX_SECTIONS } from './_sandbox';
export const onRequestGet: PagesFunction<StudioEnv> = async ({ request, env }) => {
  const guard = await guardTester(request, env); if (!guard.ok) return guard.response;
  return jsonResponse({ ok: true, sections: SANDBOX_SECTIONS.map(s => ({ id: s.id, label: s.label, content: JSON.stringify(s.data, null, 2) + '\n' })) });
};
