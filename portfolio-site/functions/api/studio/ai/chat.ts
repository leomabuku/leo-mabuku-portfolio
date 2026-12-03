import type { AiEnv } from './_lib';
import {
  bumpQuota,
  chainForTask,
  classifyTask,
  wantsWebSearch,
  type ChatImage,
  type TaskProfile,
  completeChat,
  configForPick,
  findAiBinding,
  isRecoverable,
  listAvailableProviders,
  modelChain,
  parseModelJson,
  readQuota,
  resolveAiWith,
  runChain,
  usableModels,
} from './_lib';
import { buildSystemPrompt, taskInstruction } from './_context';
import { searchContext, webSearch } from './_search';
import { guardMutation, jsonResponse, unauthorizedMessage, verifyAnySession } from '../_lib/session';

const MAX_TRANSCRIPT_MESSAGES = 12;
const MAX_MESSAGE_CHARS = 4000;

interface IncomingMessage {
  role?: unknown;
  content?: unknown;
}

interface IncomingAttachment {
  name?: unknown;
  type?: unknown;
  data?: unknown;
}

const MAX_ATTACHMENTS = 3;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_FILE_BYTES = 200 * 1024;
const MAX_FILE_CHARS = 40000;
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/avif']);

/** Text files are decoded strictly: binary noise must not reach the prompt. */
function decodeText(data: string): string | null {
  try {
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    // A NUL byte in the first kilobyte means this is a binary file.
    for (const byte of bytes.subarray(0, 1024)) if (byte === 0) return null;
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return text.trim() ? text : null;
  } catch {
    return null;
  }
}

/**
 * The key names the Studio looks for, plus any similarly named variable that is
 * set but not read. A typo such as `GROQ_KEY` looks like a working setup in the
 * dashboard, so the panel says exactly which name it expects instead of quietly
 * showing fewer models.
 */
const KEY_NAMES: Array<{ variable: string; provider: string; label: string }> = [
  { variable: 'GEMINI_API_KEY', provider: 'gemini', label: 'Gemini' },
  { variable: 'GROQ_API_KEY', provider: 'groq', label: 'Groq' },
  { variable: 'MISTRAL_API_KEY', provider: 'mistral', label: 'Mistral' },
  { variable: 'OPENROUTER_API_KEY', provider: 'openrouter', label: 'OpenRouter' },
  { variable: 'DEEPSEEK_API_KEY', provider: 'deepseek', label: 'DeepSeek' },
  { variable: 'CEREBRAS_API_KEY', provider: 'cerebras', label: 'Cerebras' },
  { variable: 'ANTHROPIC_API_KEY', provider: 'anthropic', label: 'Claude' },
  { variable: 'OPENAI_API_KEY', provider: 'openai', label: 'OpenAI' },
];

function keyReport(env: AiEnv) {
  const source = env as Record<string, unknown>;
  const present: string[] = [];
  const missing: string[] = [];
  const unexpected: string[] = [];

  for (const entry of KEY_NAMES) {
    const value = source[entry.variable];
    if (typeof value === 'string' && value.trim()) present.push(entry.label);
    else missing.push(entry.variable);
  }

  for (const name of Object.keys(source)) {
    const upper = name.toUpperCase();
    if (KEY_NAMES.some((entry) => entry.variable === name)) continue;
    if (!/KEY|TOKEN|SECRET/.test(upper)) continue;
    if (KEY_NAMES.some((entry) => upper.includes(entry.provider.toUpperCase()))) unexpected.push(name);
  }

  return { present, missing, unexpected };
}

export const onRequestGet: PagesFunction<AiEnv> = async ({ request, env }) => {
  const guard = await guardMutation(request, env);
  if (!guard.ok) return guard.response;
  const session = guard.session;

  const ai = resolveAiWith(env);
  const available = listAvailableProviders(env);
  const chainLength = modelChain(env).length;
  return jsonResponse({
    ok: true,
    // A catalogue model with a key is just as usable as a plain AI_PROVIDER setup.
    configured: Boolean(ai) || chainLength > 0,
    provider: ai?.provider ?? null,
    model: ai?.model ?? null,
    chainLength,
    keys: keyReport(env),
    available,
    models: await Promise.all(
      usableModels(env).map(async (spec) => {
        const quota = await readQuota(env, spec);
        return {
          id: spec.id,
          label: spec.label,
          provider: spec.provider,
          model: spec.model,
          free: spec.free,
          optIn: Boolean(spec.optIn),
          used: quota.used,
          dailyQuota: quota.dailyQuota,
          exhausted: quota.exhausted,
        };
      })
    ),
    workersAi: { bound: Boolean(findAiBinding(env)), name: findAiBinding(env)?.name ?? null },
    canPublish: Boolean(env.GITHUB_TOKEN?.trim()),
  });
};

export const onRequestPost: PagesFunction<AiEnv> = async ({ request, env }) => {
  const session = await verifyAnySession(request, env);
  if (!session) {
    // A phone that was signed out or has an expired token must be told which, so
    // the app can send the user to sign-in with a reason instead of a dead screen.
    return jsonResponse({ ok: false, error: 'unauthorized', message: unauthorizedMessage(request, env) }, 401);
  }

  type Body = {
    messages?: unknown;
    provider?: unknown;
    model?: unknown;
    attachments?: unknown;
  };
  let body: Body;
  try {
    body = (await request.json()) as Body;
  } catch {
    return jsonResponse({ ok: false, error: 'invalid_json' }, 400);
  }

  // Optional per-request provider/model switch for the Studio picker.
  const override = {
    provider: typeof body.provider === 'string' ? body.provider : undefined,
    model: typeof body.model === 'string' ? body.model : undefined,
  };
  if (usableModels(env).length === 0 && !resolveAiWith(env)) {
    return jsonResponse(
      {
        ok: false,
        error: 'not_configured',
        message:
          'No AI model is available. Add a Workers AI binding (free), or one of GROQ_API_KEY, GEMINI_API_KEY, ANTHROPIC_API_KEY or OPENAI_API_KEY in Cloudflare Pages.',
      },
      503
    );
  }

  // An explicit pick must exist, otherwise say why rather than quietly swapping.
  const requested = Boolean(override.provider || override.model);
  const preferred = requested ? configForPick(env, override.model) ?? resolveAiWith(env, override) : null;
  // A provider pick with no key is a configuration mistake worth stating; a
  // catalogue model pick is different, because that model may simply be down.
  if (requested && !preferred && !configForPick(env, override.model)) {
    return jsonResponse(
      {
        ok: false,
        error: 'provider_unavailable',
        message: `${override.provider ?? override.model} has no key or binding configured in Cloudflare Pages.`,
      },
      400
    );
  }

  if (!Array.isArray(body.messages) || body.messages.length === 0) {
    return jsonResponse({ ok: false, error: 'empty_conversation' }, 400);
  }

  // Attachments: an image is read by a vision model, a text file is folded into
  // the prompt. Both let Leo upload instead of paste, which is the whole point.
  const images: ChatImage[] = [];
  const textFiles: Array<{ name: string; text: string }> = [];
  if (Array.isArray(body.attachments)) {
    for (const raw of (body.attachments as IncomingAttachment[]).slice(0, MAX_ATTACHMENTS)) {
      const name = typeof raw?.name === 'string' ? raw.name.slice(0, 80) : 'attachment';
      const data = typeof raw?.data === 'string' ? raw.data.replace(/^data:[^;]+;base64,/, '') : '';
      if (!data) continue;
      const mimeType = typeof raw?.type === 'string' ? raw.type : '';
      const bytes = Math.floor((data.length * 3) / 4);
      if (/^image\//.test(mimeType)) {
        if (bytes > MAX_IMAGE_BYTES) {
          return jsonResponse(
            {
              ok: false,
              error: 'attachment_too_large',
              message: `The image ${name} is ${(bytes / 1024 / 1024).toFixed(1)} MB and the limit is 5 MB. A smaller photo works just as well for reading.`,
            },
            413
          );
        }
        if (!IMAGE_TYPES.has(mimeType)) {
          return jsonResponse(
            {
              ok: false,
              error: 'unsupported_image',
              message: `${mimeType || 'That file'} cannot be read here. Use JPEG, PNG, WebP or AVIF.`,
            },
            415
          );
        }
        images.push({ data, mimeType });
        continue;
      }
      if (bytes > MAX_FILE_BYTES) {
        return jsonResponse(
          {
            ok: false,
            error: 'attachment_too_large',
            message: `${name} is larger than 200 KB of text. Trim it, or paste the part that matters.`,
          },
          413
        );
      }
      const decoded = decodeText(data);
      if (decoded === null) {
        return jsonResponse(
          {
            ok: false,
            error: 'unsupported_file',
            message: `${name} is not text the assistant can read. Send images, or plain text, Markdown, JSON or code.`,
          },
          415
        );
      }
      textFiles.push({ name, text: decoded.slice(0, MAX_FILE_CHARS) });
    }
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

  // A text attachment is part of the request, labelled so the model knows what
  // it is looking at instead of guessing where the pasted text came from.
  if (textFiles.length > 0) {
    const last = cleaned[cleaned.length - 1];
    last.content = [
      last.content || 'Use the attached file.',
      ...textFiles.map(
        (file) => `\n\n--- attached file: ${file.name} ---\n${file.text}\n--- end of ${file.name} ---`
      ),
    ].join('\n');
  }
  if (images.length > 0 && !cleaned[cleaned.length - 1].content.trim()) {
    cleaned[cleaned.length - 1].content = 'Describe this image, then act on it.';
  }

  // Free models lead the chain. A plain AI_PROVIDER/AI_API_KEY setup is already
  // part of the chain as its own entry, so it is not forced to the front.
  // Search only when the request needs outside facts. Failure is reported to the
  // model as context rather than failing the request, so the answer still lands.
  let searched = null as Awaited<ReturnType<typeof webSearch>> | null;
  if (wantsWebSearch(cleaned)) {
    searched = await webSearch(cleaned[cleaned.length - 1].content.slice(0, 240));
  }
  const system = buildSystemPrompt() + (searched ? searchContext(searched) : '');

  // Match the model to the job. A new note page needs a frontier-class model;
  // a status line does not. Without this, a small model was asked to write a
  // 60-line Astro file and returned text the parser could not use.
  const task = classifyTask(cleaned, images.length > 0);
  const chain = chainForTask(env, task, override.model ?? null);
  if (chain.length === 0) {
    return jsonResponse(
      {
        ok: false,
        error: 'no_vision_model',
        message:
          'No image-reading model is configured. Add the Workers AI binding (free) or a GEMINI_API_KEY, then send the image again.',
      },
      503
    );
  }

  const outcome = await runChain(
    env,
    // The pick goes first, but never locks the request: if it is down, retired
    // or out of quota the chain keeps going, exactly as the panel promises.
    { preferredId: override.model ?? override.provider ?? null, first: preferred, order: chain, task },
    (config) => completeChat(config, system + taskInstruction(task), cleaned, images),
    (spec) => bumpQuota(env, spec)
  );

  if (!outcome.ok) {
    const tried = outcome.attempts.length;
    const summary = outcome.attempts
      .slice(0, 4)
      .map((a) => `${a.label}: ${a.error ?? 'failed'}`)
      .join(' | ');
    return jsonResponse(
      {
        ok: false,
        error: 'model_failed',
        message:
          tried > 0
            ? `Every model failed after ${tried} attempt${tried === 1 ? '' : 's'}. ${summary}`
            : 'No model answered.',
        hint:
          outcome.attempts[0]?.hint ??
          (outcome.attempts.length > 0 && outcome.attempts.every((a) => /quota/.test(a.error ?? ''))
            ? 'Every free model has used its daily allowance. It resets at midnight UTC, or add another provider key.'
            : 'Check the keys in Cloudflare Pages, or try again in a moment.'),
        attempts: outcome.attempts,
      },
      502
    );
  }

  const chosen = outcome.config;
  const result = outcome.value as { ok: true; text: string };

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
    label: chosen.label ?? chosen.model,
    fellBack: outcome.attempts.length > 0,
    task: { kind: task.kind, label: task.label },
    search: searched
      ? { ran: searched.ok, query: searched.query, results: searched.ok ? searched.results.length : 0, error: searched.error }
      : null,
    reply: typeof parsed.reply === 'string' ? parsed.reply : '',
    proposal: parsed.changes ? parsed : null,
  });
};
