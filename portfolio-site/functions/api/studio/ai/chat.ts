import type { AiEnv } from './_lib';
import { completeChat, findAiBinding, listAvailableProviders, parseModelJson, resolveAiWith } from './_lib';
import { buildSystemPrompt } from './_context';
import { jsonResponse, verifySession } from '../_lib/session';

const MAX_TRANSCRIPT_MESSAGES = 12;
const MAX_MESSAGE_CHARS = 4000;

interface IncomingMessage {
  role?: unknown;
  content?: unknown;
}

export const onRequestGet: PagesFunction<AiEnv> = async ({ request, env }) => {
  const session = await verifySession(request, env);
  if (!session) return jsonResponse({ ok: false, error: 'unauthorized' }, 401);

  const ai = resolveAiWith(env);
  const available = listAvailableProviders(env);
  return jsonResponse({
    ok: true,
    configured: Boolean(ai),
    provider: ai?.provider ?? null,
    model: ai?.model ?? null,
    available,
    workersAi: { bound: Boolean(findAiBinding(env)), name: findAiBinding(env)?.name ?? null },
    canPublish: Boolean(env.GITHUB_TOKEN?.trim()),
  });
};

export const onRequestPost: PagesFunction<AiEnv> = async ({ request, env }) => {
  const session = await verifySession(request, env);
  if (!session) return jsonResponse({ ok: false, error: 'unauthorized' }, 401);

  let body: { messages?: unknown; provider?: unknown; model?: unknown };
  try {
    body = (await request.json()) as { messages?: unknown; provider?: unknown; model?: unknown };
  } catch {
    return jsonResponse({ ok: false, error: 'invalid_json' }, 400);
  }

  // Optional per-request provider/model switch for the Studio picker.
  const override = {
    provider: typeof body.provider === 'string' ? body.provider : undefined,
    model: typeof body.model === 'string' ? body.model : undefined,
  };
  const requested = Boolean(override.provider || override.model);
  const chosen = resolveAiWith(env, requested ? override : null);

  if (!chosen) {
    if (requested) {
      return jsonResponse(
        {
          ok: false,
          error: 'provider_unavailable',
          message: `${override.provider ?? override.model} has no key or binding configured in Cloudflare Pages.`,
        },
        400
      );
    }
    return jsonResponse(
      {
        ok: false,
        error: 'not_configured',
        message:
          'No AI provider is configured. Add ANTHROPIC_API_KEY, OPENAI_API_KEY, GEMINI_API_KEY, a Workers AI binding, or AI_API_KEY + AI_BASE_URL in Cloudflare Pages.',
      },
      503
    );
  }

  if (!Array.isArray(body.messages) || body.messages.length === 0) {
    return jsonResponse({ ok: false, error: 'empty_conversation' }, 400);
  }

  const cleaned: Array<{ role: 'user' | 'assistant'; content: string }> = [];
  for (const entry of (body.messages as IncomingMessage[]).slice(-MAX_TRANSCRIPT_MESSAGES)) {
    const role = entry?.role === 'assistant' ? 'assistant' : 'user';
    const content = typeof entry?.content === 'string' ? entry.content.trim().slice(0, MAX_MESSAGE_CHARS) : '';
    if (content) cleaned.push({ role, content });
  }

  if (cleaned.length === 0 || cleaned[cleaned.length - 1].role !== 'user') {
    return jsonResponse({ ok: false, error: 'no_user_message' }, 400);
  }

  const result = await completeChat(chosen, buildSystemPrompt(), cleaned);
  if (!result.ok) {
    return jsonResponse(
      {
        ok: false,
        error: 'model_failed',
        message: result.error,
        hint: result.hint ?? null,
        provider: chosen.provider,
        model: chosen.model,
      },
      502
    );
  }

  const parsed = parseModelJson(result.text);
  if (!parsed) {
    return jsonResponse(
      { ok: false, error: 'bad_model_output', message: 'The model did not return usable JSON.', raw: result.text.slice(0, 800) },
      502
    );
  }

  return jsonResponse({
    ok: true,
    provider: chosen.provider,
    model: chosen.model,
    reply: typeof parsed.reply === 'string' ? parsed.reply : '',
    proposal: parsed.changes ? parsed : null,
  });
};
