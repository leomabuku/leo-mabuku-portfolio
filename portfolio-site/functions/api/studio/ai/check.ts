import { registryEnv } from './_registry';
import { approvedAutoEnv } from './policy';
import type { AiEnv } from './_lib';
import { completeChatWithTelemetry, configForPick, resolveAiWith, runChain, usableModels, modelUnavailable } from './_lib';
import { jsonResponse, unauthorizedMessage, verifyAnySession } from '../_lib/session';

/**
 * GET /api/studio/ai/check
 * Sends one tiny prompt and reports whether the configured key, model and
 * endpoint actually answer. Lets the Studio UI show "connection works" instead
 * of making Leo guess after he saves his variables.
 */
export const onRequestGet: PagesFunction<AiEnv> = async ({ request, env }) => {
  const session = await verifyAnySession(request, env);
  if (!session) {
    // A phone that was signed out or has an expired token must be told which, so
    // the app can send the user to sign-in with a reason instead of a dead screen.
    return jsonResponse({ ok: false, error: 'unauthorized', message: unauthorizedMessage(request, env) }, 401);
  }

  env = await registryEnv(env);
  const params = new URL(request.url).searchParams;
  const picked = { provider: params.get('provider') ?? undefined, model: params.get('model') ?? undefined };

  // Always probe the whole chain. Testing only the first model tells Leo that
  // "nothing works" when the truth is "the first model is throttled and the
  // eighth one answers in two seconds", which is the failure he kept seeing.
  const chain = usableModels(env);
  if (chain.length === 0) {
    return jsonResponse({
      ok: false,
      configured: false,
      message:
        'No AI key is configured yet. Add GROQ_API_KEY, GEMINI_API_KEY, MISTRAL_API_KEY or a Workers AI binding in Cloudflare Pages.',
    });
  }

  if (modelUnavailable(env, picked.model)) return jsonResponse({ ok: false, message: 'That model has expired or is no longer eligible.' }, 409);
  const first = configForPick(env, picked.model) ?? resolveAiWith(env, picked);
  const outcome = await runChain(
    await approvedAutoEnv(env, session.login),
    { preferredId: picked.model ?? picked.provider ?? null, first: picked.model || picked.provider ? first : null },
    (config, spec) =>
      completeChatWithTelemetry(
        env,
        config,
        spec,
        'You are a connectivity check. Answer with {"ok":true} and nothing else.',
        [{ role: 'user', content: 'Reply with {"ok":true}.' }],
        [],
        45000,
        { quota: 'none' }
      )
  );

  return jsonResponse({
    ok: outcome.ok,
    configured: true,
    provider: outcome.ok ? outcome.config.provider : null,
    model: outcome.ok ? outcome.config.model : null,
    label: outcome.ok ? outcome.config.label ?? outcome.config.model : null,
    // The exact provider text matters: "invalid x-api-key" and "insufficient
    // credit" need different fixes, so the trail is always included.
    message: outcome.ok
      ? null
      : `No model answered out of ${chain.length} configured. ${outcome.attempts
          .slice(0, 3)
          .map((a) => `${a.label}: ${a.error ?? 'failed'}`)
          .join(' | ')}`,
    hint: outcome.ok
      ? null
      : 'Each free tier resets daily, but throttling is per minute. Wait a minute, or add one more provider key as a backstop.',
    attempts: outcome.attempts,
    telemetry: outcome.telemetry,
  });
};
