import type { AiEnv } from './_lib';
import { guardMutation, jsonResponse, verifyAnySession } from '../_lib/session';
import { deleteState, listMemory, memoryKey, putState, validId, type MemoryItem } from './_memory';
export const onRequestGet: PagesFunction<AiEnv> = async ({ request, env }) => {
  const user = await verifyAnySession(request, env);
  if (!user) return jsonResponse({ ok: false, error: 'unauthorized' }, 401);
  if (!env.STUDIO_DB) return jsonResponse({ ok: false, message: 'D1 is not bound. Memory is unavailable.' }, 503);
  try { return jsonResponse({ ok: true, items: await listMemory(env, user.login) }); }
  catch { return jsonResponse({ ok: false, message: 'Memory could not be read.' }, 503); }
};
export const onRequestPost: PagesFunction<AiEnv> = async ({ request, env }) => {
  const guard = await guardMutation(request, env);
  if (!guard.ok) return guard.response;
  let body: { operation?: string; id?: string; kind?: string; text?: string };
  try { body = await request.json(); } catch { return jsonResponse({ ok: false, error: 'invalid_json' }, 400); }
  try {
    if (body.operation === 'delete' || body.operation === 'complete') {
      if (!validId(body.id)) return jsonResponse({ ok: false, error: 'invalid_id' }, 400);
      await deleteState(env, memoryKey(guard.session.login, body.id));
      return jsonResponse({ ok: true });
    }
    if (body.operation !== 'save' || !['preference', 'task'].includes(body.kind ?? '') || typeof body.text !== 'string' || !body.text.trim()) {
      return jsonResponse({ ok: false, error: 'invalid_memory' }, 400);
    }
    const items = await listMemory(env, guard.session.login);
    if (items.length >= 40 && !items.some(m => m.id === body.id)) return jsonResponse({ ok: false, message: 'Remove or complete an item before adding more (40 maximum).' }, 409);
    const item: MemoryItem = { id: validId(body.id) ? body.id : crypto.randomUUID(), kind: body.kind as 'preference' | 'task', text: body.text.trim().slice(0, 2000), updatedAt: new Date().toISOString() };
    await putState(env, memoryKey(guard.session.login, item.id), item);
    return jsonResponse({ ok: true, item });
  } catch { return jsonResponse({ ok: false, message: 'Memory could not be saved. Check the D1 binding.' }, 503); }
};
