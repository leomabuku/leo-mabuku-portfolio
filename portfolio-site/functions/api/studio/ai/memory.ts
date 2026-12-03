import { preferencePolicyKey, forgetLearned } from './_preferences';
import type { AiEnv } from './_lib';
import { guardMutation, jsonResponse, verifyAnySession } from '../_lib/session';
import { getState, deleteState, listMemory, memoryKey, putState, validId, type MemoryItem } from './_memory';
export const onRequestGet: PagesFunction<AiEnv> = async ({ request, env }) => {
  const user = await verifyAnySession(request, env);
  if (!user) return jsonResponse({ ok: false, error: 'unauthorized' }, 401);
  if (!env.STUDIO_DB) return jsonResponse({ ok: false, message: 'D1 is not bound. Memory is unavailable.' }, 503);
  try { return jsonResponse({ ok: true, items: await listMemory(env, user.login), learning: (await getState<{ learning?: boolean }>(env, preferencePolicyKey(user.login)))?.learning !== false }); }
  catch { return jsonResponse({ ok: false, message: 'Memory could not be read.' }, 503); }
};
export const onRequestPost: PagesFunction<AiEnv> = async ({ request, env }) => {
  const guard = await guardMutation(request, env);
  if (!guard.ok) return guard.response;
  let body: { operation?: string; id?: string; kind?: string; text?: string; learning?: boolean };
  try { body = await request.json(); } catch { return jsonResponse({ ok: false, error: 'invalid_json' }, 400); }
  try {
    if (body.operation === 'learning' && typeof body.learning === 'boolean') { await putState(env, preferencePolicyKey(guard.session.login), { learning: body.learning }); return jsonResponse({ ok: true, learning: body.learning }); }
    if (body.operation === 'delete' || body.operation === 'complete') {
      if (!validId(body.id)) return jsonResponse({ ok: false, error: 'invalid_id' }, 400);
      const item = (await listMemory(env, guard.session.login)).find(m => m.id === body.id);
      if (item) await forgetLearned(env, guard.session.login, item);
      await deleteState(env, memoryKey(guard.session.login, body.id));
      return jsonResponse({ ok: true });
    }
    if (body.operation !== 'save' || !['preference', 'task'].includes(body.kind ?? '') || typeof body.text !== 'string' || !body.text.trim()) {
      return jsonResponse({ ok: false, error: 'invalid_memory' }, 400);
    }
    const items = await listMemory(env, guard.session.login);
    if (items.length >= 40 && !items.some(m => m.id === body.id)) return jsonResponse({ ok: false, message: 'Remove or complete an item before adding more (40 maximum).' }, 409);
    const previous = items.find(m => m.id === body.id);
    if (previous) await forgetLearned(env, guard.session.login, previous);
    const item: MemoryItem = { id: validId(body.id) ? body.id : crypto.randomUUID(), kind: body.kind as 'preference' | 'task', source: 'approved', text: body.text.trim().slice(0, 2000), updatedAt: new Date().toISOString() };
    await putState(env, memoryKey(guard.session.login, item.id), item);
    return jsonResponse({ ok: true, item });
  } catch { return jsonResponse({ ok: false, message: 'Memory could not be saved. Check the D1 binding.' }, 503); }
};
