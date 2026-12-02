import type { AiEnv } from './_lib';
import { completeChat, resolveAiWith } from './_lib';
import { jsonResponse, verifySession } from '../_lib/session';

/**
 * GET /api/studio/ai/check
 * Sends one tiny prompt and reports whether the configured key, model and
 * endpoint actually answer. Lets the Studio UI show "connection works" instead
 * of making Leo guess after he saves his variables.
 */
export const onRequestGet: PagesFunction<AiEnv> = async ({ request, env }) => {
  const session = await verifySession(request, env);
  if (!session) return jsonResponse({ ok: false, error: 'unauthorized' }, 401);

  const params = new URL(request.url).searchParams;
  const ai = resolveAiWith(env, {
    provider: params.get('provider') ?? undefined,
    model: params.get('model') ?? undefined,
  });
  if (!ai) {
    return jsonResponse({
      ok: false,
      configured: false,
      message: 'No AI key is configured yet. Add ANTHROPIC_API_KEY, OPENAI_API_KEY, GEMINI_API_KEY or AI_API_KEY + AI_BASE_URL in Cloudflare Pages.',
    });
  }

  const result = await completeChat(
    ai,
    'You are a connectivity check. Answer with {"ok":true} and nothing else.',
    [{ role: 'user', content: 'Reply with {"ok":true}.' }]
  );

  if (!result.ok) {
    return jsonResponse({
      ok: false,
      configured: true,
      provider: ai.provider,
      model: ai.model,
      message: result.error,
      hint: result.hint ?? null,
    });
  }

  return jsonResponse({
    ok: true,
    configured: true,
    provider: ai.provider,
    model: ai.model,
    sample: result.text.slice(0, 200),
  });
};
