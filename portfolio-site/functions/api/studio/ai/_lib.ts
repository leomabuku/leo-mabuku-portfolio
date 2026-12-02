import type { StudioEnv } from '../_lib/session';

export interface AiEnv extends StudioEnv {
  AI_PROVIDER?: string;
  AI_MODEL?: string;
  AI_API_KEY?: string;
  AI_BASE_URL?: string;
  AI_MAX_TOKENS?: string;
  OPENAI_API_KEY?: string;
  ANTHROPIC_API_KEY?: string;
  GEMINI_API_KEY?: string;
  GITHUB_TOKEN?: string;
}

export interface AiRunner {
  run(model: string, input: unknown): Promise<unknown>;
}

/** Binding names accepted for Workers AI, in priority order. */
const AI_BINDING_NAMES = ['AI', 'CLOUDFLARE_AI', 'Cloudflare-ai', 'Cloudflare_AI', 'Cloudflare-AI', 'AI_BINDING'];

export type AiProvider = 'openai' | 'anthropic' | 'gemini' | 'compatible' | 'workers-ai';

export interface AiConfig {
  provider: AiProvider;
  key: string;
  model: string;
  /** Only set for the OpenAI-compatible provider (Groq, OpenRouter, DeepSeek, Ollama, ...). */
  baseUrl?: string;
  /** Optional output-token ceiling; used by the Anthropic and OpenAI paths. */
  maxTokens?: string;
  /** Workers AI binding runner, only set for the `workers-ai` provider. */
  runner?: AiRunner['run'];
}

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

const DEFAULT_MODELS: Record<AiProvider, string> = {
  openai: 'gpt-5.6-terra',
  anthropic: 'claude-sonnet-5-5',
  gemini: 'gemini-3.8-flash',
  compatible: '',
  'workers-ai': '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
};

/** Gemini 2.5 models were deprecated and now route elsewhere from 1 Dec 2026. */
const GEMINI_MODEL_ALIASES: Record<string, string> = {
  'gemini-2.5-flash': 'gemini-3.8-flash',
  'gemini-2.5-flash-lite': 'gemini-3.5-flash-lite',
  'gemini-2.5-pro': 'gemini-3.8-flash',
  'gemini-2.0-flash': 'gemini-3.5-flash-lite',
};

/**
 * Claude model IDs retire on a fixed schedule and retired IDs return 404.
 * Only IDs that are retired or already deprecated are remapped; a current
 * model that Leo set explicitly is left alone.
 */
const ANTHROPIC_MODEL_ALIASES: Record<string, string> = {
  // Retires 30 November 2026
  'claude-sonnet-4-5': 'claude-sonnet-5-5',
  'claude-sonnet-4-5-20250929': 'claude-sonnet-5-5',
  // Deprecated, retires 22 January 2027
  'claude-opus-4-5': 'claude-opus-5-5',
  'claude-opus-4-5-20251101': 'claude-opus-5-5',
  // Retired
  'claude-opus-4-1': 'claude-opus-5-5',
  'claude-opus-4-1-20250805': 'claude-opus-5-5',
  'claude-sonnet-4-20250514': 'claude-sonnet-5-5',
  'claude-opus-4-20250514': 'claude-opus-5-5',
  'claude-3-5-haiku': 'claude-haiku-5-5',
  'claude-3-haiku': 'claude-haiku-5-5',
};

const DEFAULT_ANTHROPIC_MAX_TOKENS = 16000;
const DEFAULT_OPENAI_MAX_TOKENS = 16000;

/**
 * OpenAI retires model IDs on a schedule too. `gpt-4.1-mini` shuts down on
 * 14 January 2027 and `gpt-5-mini` on 11 December 2026; remap them so an
 * older AI_MODEL value keeps answering.
 */
const OPENAI_MODEL_ALIASES: Record<string, string> = {
  'gpt-5': 'gpt-5.6-sol',
  'gpt-5-mini': 'gpt-5.6-terra',
  'gpt-5-nano': 'gpt-5.6-luna',
  'gpt-4.1': 'gpt-5.6-sol',
  'gpt-4.1-mini': 'gpt-5.6-terra',
  'gpt-4.1-nano': 'gpt-5.6-luna',
  'gpt-4o': 'gpt-5.6-sol',
  'gpt-4o-mini': 'gpt-5.6-terra',
};

function normaliseOpenAiModel(model: string): string {
  return OPENAI_MODEL_ALIASES[model.trim().toLowerCase()] ?? model.trim();
}

function normaliseAnthropicModel(model: string): string {
  return ANTHROPIC_MODEL_ALIASES[model.trim().toLowerCase()] ?? model.trim();
}

const PROVIDERS: AiProvider[] = ['openai', 'anthropic', 'gemini', 'compatible', 'workers-ai'];

/** Model IDs Leo can pick in the Studio without editing any variable. */
export const MODEL_CHOICES: Record<Exclude<AiProvider, 'compatible'>, string[]> = {
  anthropic: ['claude-sonnet-5-5', 'claude-opus-5-5', 'claude-haiku-5-5'],
  openai: ['gpt-5.6-terra', 'gpt-5.6-luna', 'gpt-5.6-sol'],
  gemini: ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite'],
  'workers-ai': [
    '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
    '@cf/openai/gpt-oss-20b',
    '@cf/meta/llama-3.1-8b-instruct-fp8-fast',
  ],
};

export interface AvailableProvider {
  provider: AiProvider;
  label: string;
  model: string;
  models: string[];
}

function isProvider(value: string): value is AiProvider {
  return (PROVIDERS as string[]).includes(value);
}

/** Normalises `https://host/v1` or `https://host/v1/` into a chat completions URL. */
function chatCompletionsUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  if (/\/chat\/completions$/.test(trimmed)) return trimmed;
  return `${trimmed}/chat/completions`;
}

/**
 * Resolves the configured AI provider. `AI_API_KEY` + `AI_PROVIDER` wins,
 * otherwise the first provider-specific key that is present is used.
 */
function buildConfig(
  provider: AiProvider,
  key: string,
  requestedModel: string,
  baseUrl: string,
  maxTokens: string | undefined
): AiConfig {
  const chosenModel = requestedModel || DEFAULT_MODELS[provider];
  if (provider === 'anthropic') {
    return { provider, key, model: normaliseAnthropicModel(chosenModel), maxTokens };
  }
  if (provider === 'openai') {
    return { provider, key, model: normaliseOpenAiModel(chosenModel), maxTokens };
  }
  if (provider === 'compatible') {
    return { provider, key, model: requestedModel || 'llama-3.3-70b-versatile', baseUrl, maxTokens };
  }
  if (provider === 'gemini') {
    const normalised = GEMINI_MODEL_ALIASES[chosenModel.trim().toLowerCase()] ?? chosenModel;
    return { provider, key, model: normalised, maxTokens };
  }
  return { provider, key, model: chosenModel, maxTokens };
}

/** Every provider that has a usable key in this environment. */
export function listAvailableProviders(env: AiEnv): AvailableProvider[] {
  const found: AvailableProvider[] = [];
  const push = (provider: AiProvider, key: string | undefined, label: string) => {
    if (!key?.trim()) return;
    found.push({
      provider,
      label,
      model: DEFAULT_MODELS[provider],
      models: provider === 'compatible' ? [] : MODEL_CHOICES[provider],
    });
  };

  push('anthropic', env.ANTHROPIC_API_KEY, 'Claude');
  push('openai', env.OPENAI_API_KEY, 'OpenAI');
  push('gemini', env.GEMINI_API_KEY, 'Gemini');
  if (env.AI_API_KEY?.trim() && env.AI_BASE_URL?.trim()) {
    found.push({ provider: 'compatible', label: 'Custom endpoint', model: 'llama-3.3-70b-versatile', models: [] });
  }
  if (findAiBinding(env)) {
    found.push({
      provider: 'workers-ai',
      label: 'Workers AI (free)',
      model: DEFAULT_MODELS['workers-ai'],
      models: MODEL_CHOICES['workers-ai'],
    });
  }
  return found;
}

export function resolveAi(env: AiEnv): AiConfig | null {
  return resolveAiWith(env);
}

/**
 * Finds the Workers AI binding whatever Leo called it in the dashboard.
 * Binding names are read off `env` by string, so `Cloudflare-ai` works even
 * though it is not a usable JavaScript identifier.
 */
export function findAiBinding(env: AiEnv): { name: string; binding: AiRunner } | null {
  for (const name of AI_BINDING_NAMES) {
    const candidate = (env as Record<string, unknown>)[name] as AiRunner | undefined;
    if (candidate && typeof candidate.run === 'function') return { name, binding: candidate };
  }
  return null;
}

/**
 * Resolves a config. `override` lets the Studio switch provider or model for a
 * single request without redeploying; it never grants access to a key that is
 * not already configured.
 */
export function resolveAiWith(
  env: AiEnv,
  override?: { provider?: string; model?: string } | null
): AiConfig | null {
  const explicit = ((override?.provider || env.AI_PROVIDER) || '').trim().toLowerCase();
  const model = ((override?.model || env.AI_MODEL) || '').trim();
  const baseUrl = (env.AI_BASE_URL || '').trim();
  const maxTokens = env.AI_MAX_TOKENS;

  // Workers AI uses the Cloudflare binding, so it needs no API key at all.
  if (explicit === 'workers-ai') {
    const found = findAiBinding(env);
    if (!found) return null;
    const chosenModel = model || DEFAULT_MODELS['workers-ai'];
    return {
      provider: 'workers-ai',
      key: '',
      model: chosenModel,
      maxTokens,
      runner: (m, input) => found.binding.run(m, input),
    };
  }

  // An OpenAI-compatible endpoint needs a base URL; treat it as its own provider.
  const wantsCompatible = explicit === 'compatible' || (!explicit && Boolean(baseUrl));

  if (env.AI_API_KEY?.trim() && wantsCompatible) {
    if (!baseUrl) return null;
    return buildConfig('compatible', env.AI_API_KEY.trim(), model, baseUrl, maxTokens);
  }

  if (env.AI_API_KEY?.trim()) {
    const provider: AiProvider = isProvider(explicit) && explicit !== 'compatible' ? explicit : 'openai';
    return buildConfig(provider, env.AI_API_KEY.trim(), model, baseUrl, maxTokens);
  }

  // Anthropic first: it writes the long, complete files this job needs most
  // reliably, so it is the documented default when more than one key exists.
  const candidates: Array<{ provider: AiProvider; key?: string }> = [
    { provider: 'anthropic', key: env.ANTHROPIC_API_KEY },
    { provider: 'openai', key: env.OPENAI_API_KEY },
    { provider: 'gemini', key: env.GEMINI_API_KEY },
  ];

  const chosen = explicit && isProvider(explicit)
    ? candidates.find((c) => c.provider === explicit)
    : candidates.find((c) => c.key?.trim());

  if (!chosen?.key?.trim()) return null;
  return buildConfig(chosen.provider, chosen.key.trim(), model, baseUrl, maxTokens);
}

async function readError(res: Response): Promise<string> {
  try {
    const text = await res.text();
    return text.slice(0, 400);
  } catch {
    return `${res.status} ${res.statusText}`;
  }
}

/** Calls the configured model and returns plain text (expected to be JSON). */
export interface ChatFailure {
  ok: false;
  error: string;
  /** Plain-language next step shown in the Studio. */
  hint?: string;
}

export type ChatResult = { ok: true; text: string } | ChatFailure;

/** Turns a raw provider error body into something Leo can act on. */
function hintForProvider(provider: AiProvider, status: number, body: string): string {
  const text = body.toLowerCase();
  if (status === 401 || status === 403) {
    return 'The API key was rejected. Check it in Cloudflare Pages and make sure it belongs to this provider.';
  }
  if (text.includes('insufficient_quota') || text.includes('credit') || text.includes('billing')) {
    return 'That account has no credit. Add credit with the provider, or switch to Workers AI (free) in the Model picker.';
  }
  if (status === 429) {
    return 'Rate limited or out of quota. Wait a moment, or switch to Workers AI (free).';
  }
  if (status === 404 || text.includes('model')) {
    return 'That model ID is not available to your account. Pick a different Variant, or clear AI_MODEL so the default is used.';
  }
  if (status >= 500) return `${provider} had a server error. Try again in a moment.`;
  return 'Check the model and key in Cloudflare Pages.';
}

export async function completeChat(
  ai: AiConfig,
  system: string,
  messages: ChatMessage[]
): Promise<ChatResult> {
  const jsonHint = '\n\nRespond with a single JSON object only. No prose, no code fences.';
  const configuredMax = Number.parseInt(ai.maxTokens ?? '', 10);
  const openAiMaxTokens =
    Number.isFinite(configuredMax) && configuredMax > 0
      ? Math.min(Math.max(configuredMax, 1024), 32000)
      : DEFAULT_OPENAI_MAX_TOKENS;

  try {
    if (ai.provider === 'openai' || ai.provider === 'compatible') {
      const endpoint =
        ai.provider === 'compatible' && ai.baseUrl
          ? chatCompletionsUrl(ai.baseUrl)
          : 'https://api.openai.com/v1/chat/completions';
      const label = ai.provider === 'compatible' ? 'compatible' : 'openai';
      const callOpenAiStyle = (useJsonMode: boolean) =>
        fetch(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${ai.key}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: ai.model,
            temperature: 0.4,
            max_completion_tokens: openAiMaxTokens,
            ...(useJsonMode ? { response_format: { type: 'json_object' } } : {}),
            messages: [{ role: 'system', content: system + jsonHint }, ...messages],
          }),
        });

      let res = await callOpenAiStyle(true);
      // Some compatible providers reject `response_format`; retry once without it
      // and lean on the prompt plus the JSON extractor in parseModelJson.
      if (!res.ok && res.status === 400 && ai.provider === 'compatible') {
        res = await callOpenAiStyle(false);
      }
      if (!res.ok) {
        const body = await readError(res);
        return { ok: false, error: `${label}_${res.status}: ${body}`, hint: hintForProvider(ai.provider, res.status, body) };
      }
      const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
      return { ok: true, text: data.choices?.[0]?.message?.content ?? '' };
    }

    if (ai.provider === 'workers-ai') {
      if (!ai.runner) {
        return {
          ok: false,
          error: 'binding_missing',
          hint: 'Add a Workers AI binding in Cloudflare Pages, then redeploy.',
        };
      }
      // gpt-oss models need an explicit budget; Llama models ignore the field.
      const wantsBudget = /gpt-oss/i.test(ai.model);
      const payload = {
        messages: [{ role: 'system', content: system + jsonHint }, ...messages],
        ...(wantsBudget ? { max_tokens: 4096 } : {}),
      };
      let raw: unknown;
      try {
        raw = await ai.runner(ai.model, payload);
      } catch (error) {
        const message = (error as Error)?.message || String(error);
        return {
          ok: false,
          error: `workers_ai_failed: ${message}`,
          hint: 'The model may not be available on the free allocation, or the binding is not attached to this deployment.',
        };
      }
      const shaped = raw as {
        response?: string;
        choices?: Array<{ message?: { content?: string } }>;
        result?: { response?: string };
      };
      const text = shaped?.response ?? shaped?.choices?.[0]?.message?.content ?? shaped?.result?.response ?? '';
      if (!text) {
        return {
          ok: false,
          error: 'workers_ai_empty_response',
          hint: `Workers AI returned no text. Try a different model in the Variant picker.`,
        };
      }
      return { ok: true, text };
    }

    if (ai.provider === 'anthropic') {
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'x-api-key': ai.key,
          'anthropic-version': '2023-06-01',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: ai.model,
          max_tokens:
            Number.isFinite(configuredMax) && configuredMax > 0
              ? Math.min(Math.max(configuredMax, 1024), 32000)
              : DEFAULT_ANTHROPIC_MAX_TOKENS,
          temperature: 0.4,
          system: system + jsonHint,
          messages,
        }),
      });
      if (!res.ok) {
        const body = await readError(res);
        return { ok: false, error: `anthropic_${res.status}: ${body}`, hint: hintForProvider('anthropic', res.status, body) };
      }
      const data = (await res.json()) as { content?: Array<{ type: string; text?: string }> };
      const text = (data.content || [])
        .filter((part) => part.type === 'text')
        .map((part) => part.text ?? '')
        .join('');
      return { ok: true, text };
    }

    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(ai.model)}:generateContent`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': ai.key },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system + jsonHint }] },
          contents: messages.map((m) => ({
            role: m.role === 'assistant' ? 'model' : 'user',
            parts: [{ text: m.content }],
          })),
          generationConfig: { temperature: 0.4, responseMimeType: 'application/json' },
        }),
      }
    );
    if (!res.ok) {
      const body = await readError(res);
      return { ok: false, error: `gemini_${res.status}: ${body}`, hint: hintForProvider('gemini', res.status, body) };
    }
    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text ?? '').join('');
    return { ok: true, text };
  } catch (error) {
    return {
      ok: false,
      error: `network: ${(error as Error).message}`,
      hint: 'The request could not reach the provider. Try again, or use Workers AI which runs on Cloudflare.',
    };
  }
}

export interface ProposedChange {
  path: string;
  content: string;
}

export interface Proposal {
  title: string;
  summary: string;
  commitMessage: string;
  changes: ProposedChange[];
}

/** Files the assistant is allowed to write to. Everything else is rejected. */
const ALLOWED_DATA_FILES = new Set([
  'portfolio-site/src/data/profile.json',
  'portfolio-site/src/data/projects.json',
  'portfolio-site/src/data/notes.ts',
]);

const NOTE_PAGE_PATTERN = /^portfolio-site\/src\/pages\/notes\/[a-z0-9-]{2,80}\.astro$/;
const MAX_FILE_BYTES = 120_000;
const MAX_FILES = 4;

/** Strips code fences and leading prose the model may add around its JSON. */
export function parseModelJson(raw: string): Record<string, unknown> | null {
  let text = raw.trim();
  if (!text) return null;
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fenced) text = fenced[1].trim();
  if (!text.startsWith('{')) {
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start === -1 || end === -1 || end <= start) return null;
    text = text.slice(start, end + 1);
  }
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function checkContent(change: ProposedChange): string | null {
  if (change.content.trim().length === 0) return 'empty file content';
  if (change.content.length > MAX_FILE_BYTES) return 'file content is too large';

  if (change.path.endsWith('.json')) {
    try {
      const parsed = JSON.parse(change.content) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return 'JSON must be an object';
    } catch {
      return 'invalid JSON';
    }
    if (change.path.endsWith('profile.json')) {
      const profile = JSON.parse(change.content) as { name?: unknown };
      if (profile.name !== 'Leo Mabuku') return 'profile.json must keep the owner name';
    }
  }

  if (change.path.endsWith('notes.ts') && !change.content.includes('export const notes')) {
    return 'notes.ts must still export `notes`';
  }

  if (change.path.endsWith('.astro')) {
    if (!change.content.includes('---')) return 'Astro pages need frontmatter';
    if (/<script[^>]*src=["']https?:/i.test(change.content)) return 'external scripts are not allowed';
  }

  return null;
}

/** Turns a raw model payload into a validated proposal, or explains why not. */
export function validateProposal(raw: unknown): { proposal: Proposal | null; issue: string | null } {
  if (!raw || typeof raw !== 'object') return { proposal: null, issue: 'no proposal' };
  const input = raw as Record<string, unknown>;
  const changesInput = input.changes;

  if (!Array.isArray(changesInput) || changesInput.length === 0) {
    return { proposal: null, issue: 'no files proposed' };
  }
  if (changesInput.length > MAX_FILES) {
    return { proposal: null, issue: `more than ${MAX_FILES} files proposed` };
  }

  const changes: ProposedChange[] = [];
  for (const entry of changesInput) {
    if (!entry || typeof entry !== 'object') return { proposal: null, issue: 'malformed change entry' };
    const change = entry as Record<string, unknown>;
    const path = typeof change.path === 'string' ? change.path.replace(/^\.?\//, '').trim() : '';
    const content = typeof change.content === 'string' ? change.content : '';
    if (!path) return { proposal: null, issue: 'missing file path' };
    if (/\.\./.test(path)) return { proposal: null, issue: 'path traversal blocked' };
    if (!ALLOWED_DATA_FILES.has(path) && !NOTE_PAGE_PATTERN.test(path)) {
      return { proposal: null, issue: `path not allowed: ${path}` };
    }
    if (changes.some((c) => c.path === path)) return { proposal: null, issue: `duplicate file: ${path}` };
    const problem = checkContent({ path, content });
    if (problem) return { proposal: null, issue: `${path}: ${problem}` };
    changes.push({ path, content });
  }

  const title = typeof input.title === 'string' && input.title.trim() ? input.title.trim().slice(0, 120) : 'Site update';
  const summary = typeof input.summary === 'string' ? input.summary.trim().slice(0, 600) : '';
  const commitMessage =
    typeof input.commitMessage === 'string' && input.commitMessage.trim()
      ? input.commitMessage.trim().slice(0, 120)
      : `Studio assistant: ${title}`;

  return { proposal: { title, summary, commitMessage, changes }, issue: null };
}
