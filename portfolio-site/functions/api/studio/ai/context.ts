import type { AiEnv } from './_lib';
import { verifyAnySession, jsonResponse } from '../_lib/session';
import { investigate, describeInvestigation } from './_investigate';
import { livePortfolio } from './_live';
/** Warm automatically when Assistant opens; every turn still rechecks sources. */
export const onRequestGet: PagesFunction<AiEnv> = async ({ request, env }) => {
  const session = await verifyAnySession(request, env);
  if (!session) return jsonResponse({ ok: false, error: 'unauthorized' }, 401);
  const [investigation, live] = await Promise.all([
    investigate({ question: 'home hero profile projects portfolio', wantsData: false, env, cookie: request.headers.get('cookie'), authorization: request.headers.get('authorization'), origin: new URL(request.url).origin }),
    livePortfolio(''),
  ]);
  return jsonResponse({ ok: true, evidence: describeInvestigation(investigation), live: live.map(({ text, ...page }) => page) });
};
