import type { AiEnv } from './_lib';
import { completeChat, configForPick, resolveAiWith, runChain, usableModels } from './_lib';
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
  const picked = { provider: params.get('provider') ?? undefined, model: params.get('model') ?? undefined };
  const ai = configForPick(env, picked.model) ?? resolveAiWith(env, picked);
  if (!ai && usableModels(env).length > 0) {
    // No explicit pick but the catalogue has models: check the chain instead.
    const outcome = await runChain(
      env,
      { preferredId: picked.model ?? picked.provider ?? null },
      (config) =>
        completeChat(config, 'You are a connectivity check. Answer with {"ok":true} and nothing else.', [
          { role: 'user', content: 'Reply with {"ok":true}.' },
        ])
    );
    return jsonResponse({
      ok: outcome.ok,
      configured: true,
      provider: outcome.ok ? outcome.config.provider : null,
      model: outcome.ok ? outcome.config.model : null,
      message: outcome.ok ? null : 'No model in the chain answered.',
      attempts: outcome.attempts,
      hint: outcome.ok ? null : 'The Studio will keep trying the next model on each request.',
    });
  }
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
