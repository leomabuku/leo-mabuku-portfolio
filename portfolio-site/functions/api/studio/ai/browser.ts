import type { AiEnv } from './_lib';
import { guardMutation, jsonResponse, verifyAnySession } from '../_lib/session';
import { publicUrl } from './_web';
import { readWebPage } from './_web-providers';
import { validId, deleteState } from './_memory';
import { createHandoff, isSetupProvider, saveSnapshot, updateHandoff, workflowItem, workflowList, type Handoff, type WebSnapshot, SETUP_ACTIONS } from './_workflow';
/** An owner-only text browser, not an iframe proxy or remote control session. */
export const onRequestGet: PagesFunction<AiEnv> = async ({ request, env }) => {
  const user = await verifyAnySession(request, env);
  if (!user) return jsonResponse({ ok: false, error: 'unauthorized' }, 401);
  const params = new URL(request.url).searchParams;
  const sessionId = params.get('sessionId');
  const integrations = params.get('scope') === 'integrations';
  if (!integrations && !validId(sessionId)) return jsonResponse({ ok: false, error: 'invalid_session' }, 400);
  if (!env.STUDIO_DB) return jsonResponse({ ok: false, message: 'Bind STUDIO_DB for browser snapshots and resumable handoffs.' }, 503);
  try {
    const handoffs = (await workflowList<Handoff>(env, user.login, 'handoff')).filter(i => integrations || i.sessionId === sessionId);
    const snapshots = integrations ? [] : (await workflowList<WebSnapshot>(env, user.login, 'snapshot')).filter(i => i.sessionId === sessionId);
    return jsonResponse({ ok: true, handoffs, snapshots, providers: Object.entries(SETUP_ACTIONS).map(([id, value]) => ({ id, title: value.title })) });
  } catch { return jsonResponse({ ok: false, message: 'Browser workflow state could not be read.' }, 503); }
};
export const onRequestPost: PagesFunction<AiEnv> = async ({ request, env }) => {
  const guard = await guardMutation(request, env);
  if (!guard.ok) return guard.response;
  if (!env.STUDIO_DB) return jsonResponse({ ok: false, message: 'Bind STUDIO_DB for browser snapshots and resumable handoffs.' }, 503);
  let body: { operation?: unknown; sessionId?: unknown; id?: unknown; url?: unknown; render?: unknown; provider?: unknown; webMode?: unknown };
  if (Number(request.headers.get('content-length')) > 8192) return jsonResponse({ ok: false, message: 'Request too large.' }, 413);
  try { const text = await request.text(); if (text.length > 8192) throw new Error(); body = JSON.parse(text); if (!body || typeof body !== 'object') throw new Error(); } catch { return jsonResponse({ ok: false, error: 'invalid_json' }, 400); }
  if (!validId(body.sessionId)) return jsonResponse({ ok: false, error: 'invalid_session' }, 400);
  if (body.webMode === 'off' && ['read', 'check', 'setup', 'confirm'].includes(String(body.operation))) return jsonResponse({ ok: false, message: 'Web tools are off. Turn Web to Auto or On before using public browser tools.' }, 409);
  try {
    if (body.operation === 'read') {
      if (typeof body.url !== 'string' || body.url.length > 2000 || !publicUrl(body.url)) return jsonResponse({ ok: false, message: 'Supply a public HTTPS content URL.' }, 400);
      const page = await readWebPage(body.url, env, body.render === true);
      if (!page.ok) return jsonResponse({ ok: false, page, message: page.error }, 422);
      const snapshot = await saveSnapshot(env, guard.session.login, { sessionId: body.sessionId, url: page.url, text: page.text ?? '', links: page.links ?? [], provider: page.provider ?? 'direct', checkedAt: page.checkedAt });
      return jsonResponse({ ok: true, page, snapshot });
    }
    if (body.operation === 'setup' && isSetupProvider(body.provider)) return jsonResponse({ ok: true, handoff: await createHandoff(env, guard.session.login, body.sessionId, body.provider) });
    if (['check', 'confirm', 'cancel', 'remove'].includes(String(body.operation))) {
      const item = await workflowItem<Handoff>(env, guard.session.login, 'handoff', body.id);
      if (!item || item.sessionId !== body.sessionId) return jsonResponse({ ok: false, message: 'Handoff not found or expired.' }, 404);
      if (body.operation === 'remove') { await deleteState(env, `ai-workflow:${guard.session.login.toLowerCase()}:handoff:${item.id}`); return jsonResponse({ ok: true }); }
      if (item.status === 'cancelled') return jsonResponse({ ok: false, message: 'This handoff was cancelled. Create another if needed.' }, 409);
      return jsonResponse({ ok: true, handoff: await updateHandoff(env, guard.session.login, item, String(body.operation)) });
    }
    if (body.operation === 'forget') {
      const item = await workflowItem<WebSnapshot>(env, guard.session.login, 'snapshot', body.id);
      if (!item || item.sessionId !== body.sessionId) return jsonResponse({ ok: false, error: 'not_found' }, 404);
      await deleteState(env, `ai-workflow:${guard.session.login.toLowerCase()}:snapshot:${item.id}`); return jsonResponse({ ok: true });
    }
    return jsonResponse({ ok: false, error: 'invalid_operation' }, 400);
  } catch { return jsonResponse({ ok: false, message: 'The browser workflow could not complete. Check storage, allowances and provider settings.' }, 503); }
};
