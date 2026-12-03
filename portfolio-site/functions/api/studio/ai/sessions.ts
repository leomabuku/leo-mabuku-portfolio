import type { AiEnv } from './_lib';
import { guardMutation, jsonResponse, verifyAnySession } from '../_lib/session';
import { chatKey, deleteState, listChats, readChat, validId } from './_memory';
export const onRequestGet: PagesFunction<AiEnv> = async ({ request, env }) => {
  const user = await verifyAnySession(request, env);
  if (!user) return jsonResponse({ ok: false, error: 'unauthorized' }, 401);
  if (!env.STUDIO_DB) return jsonResponse({ ok: false, message: 'D1 is not bound. History is unavailable.' }, 503);
  try {
    const id = new URL(request.url).searchParams.get('id');
    if (id) {
      const chat = await readChat(env, user.login, id);
      return jsonResponse({ ok: Boolean(chat), chat }, chat ? 200 : 404);
    }
    const sessions = await listChats(env, user.login);
    return jsonResponse({ ok: true, sessions: sessions.map(({ messages, ...chat }) => ({ ...chat, messageCount: messages.length })), retentionDays: 30 });
  } catch { return jsonResponse({ ok: false, message: 'Chat history could not be read.' }, 503); }
};
export const onRequestDelete: PagesFunction<AiEnv> = async ({ request, env }) => {
  const guard = await guardMutation(request, env);
  if (!guard.ok) return guard.response;
  const id = new URL(request.url).searchParams.get('id');
  if (!validId(id)) return jsonResponse({ ok: false, error: 'invalid_session' }, 400);
  try {
    await deleteState(env, chatKey(guard.session.login, id));
    return jsonResponse({ ok: true });
  } catch { return jsonResponse({ ok: false, message: 'Chat could not be deleted.' }, 503); }
};
