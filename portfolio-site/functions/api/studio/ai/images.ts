import type { AiEnv } from './_lib';
import { findAiBinding } from './_lib';
import { readChat, putState, chatKey, validId } from './_memory';
import { guardMutation, jsonResponse, writeAuditLog } from '../_lib/session';

/** Explicit Generate click only. Chat models cannot invoke a billable image API. */
export const onRequestPost: PagesFunction<AiEnv> = async ({ request, env }) => {
  const guard = await guardMutation(request, env);
  if (!guard.ok) return guard.response;
  const binding = findAiBinding(env);
  if (!binding) return jsonResponse({ ok: false, message: 'Image generation needs a Workers AI binding. No image was generated.' }, 503);
  let body: { prompt?: unknown; sessionId?: unknown };
  try { body = await request.json(); } catch { return jsonResponse({ ok: false, error: 'invalid_json' }, 400); }
  if (typeof body.prompt !== 'string' || !body.prompt.trim() || body.prompt.length > 2048) return jsonResponse({ ok: false, error: 'invalid_prompt' }, 400);
  if (!env.STUDIO_DB) return jsonResponse({ ok: false, message: 'D1 is needed to enforce the image-generation allowance.' }, 503);
  const key = `ai-image-quota:${guard.session.login}:${new Date().toISOString().slice(0, 10)}`;
  try {
    const reservation = await env.STUDIO_DB.prepare("INSERT INTO studio_state (key, value, updated_at) VALUES (?, '1', datetime('now')) ON CONFLICT(key) DO UPDATE SET value = CAST(studio_state.value AS INTEGER) + 1, updated_at = excluded.updated_at WHERE CAST(studio_state.value AS INTEGER) < 10 RETURNING value").bind(key).first<{ value: string }>();
    if (!reservation) return jsonResponse({ ok: false, message: 'The local limit is 10 image attempts a day. Try again tomorrow.' }, 429);
    const result = await binding.binding.run('@cf/black-forest-labs/flux-1-schnell', { prompt: body.prompt.trim(), steps: 4 }) as { image?: string };
    if (typeof result.image !== 'string' || !result.image || result.image.length > 12 * 1024 * 1024) throw new Error('Image provider returned no usable image.');
    const bytes = Uint8Array.from(atob(result.image), c => c.charCodeAt(0));
    if (bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new Error('Image provider did not return a JPEG.');
    const name = `ai-${crypto.randomUUID()}.jpg`;
    let url: string | null = null;
    if (env.STUDIO_MEDIA) {
      await env.STUDIO_MEDIA.put(name, bytes, { httpMetadata: { contentType: 'image/jpeg', cacheControl: 'public, max-age=31536000, immutable' } });
      url = `/uploads/${name}`;
    }
    // Only durable R2 URLs can survive a resumed chat, never inline image data.
    if (url && validId(body.sessionId)) {
      try {
        const chat = await readChat(env, guard.session.login, body.sessionId);
        const message = chat?.messages.slice().reverse().find(m => m.role === 'assistant' && m.imageRequest?.prompt === body.prompt);
        if (chat && message) { message.generatedImage = { url, name }; message.imageRequest = null; await putState(env, chatKey(guard.session.login, chat.id), chat); }
      } catch { /* image exists even if chat-history persistence is unavailable */ }
    }
    await writeAuditLog(env, guard.session.login, 'ai.image.generate', name, 'AI-generated image; not placed on any page.');
    return jsonResponse({ ok: true, name, url, data: url ? undefined : result.image, type: 'image/jpeg', generated: true });
  } catch (error) { return jsonResponse({ ok: false, message: `Image generation failed: ${(error as Error).message.slice(0, 160)}` }, 502); }
};
