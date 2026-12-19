import { validateHomeHero } from '../../../../src/lib/home-hero';
import { capabilityScore } from './_routing';
import type { WebEnv } from './_web-providers';
import { validateArticle } from '../_lib/articles';
import { providerErrorKind, recordProviderAttempt, summarizeProviderAttempts, type ProviderAttemptSummary } from './_telemetry';

export interface AiEnv extends WebEnv {
  AI_MODEL_DISCOVERY?: string;
  AI_MODEL_EXPIRATIONS?: string;
  AI_DISCOVERED_MODELS?: ModelSpec[];
  AI_REGISTRY_BLOCKED?: string[];
  AI_REGISTRY_EXPIRATIONS?: Record<string, string>;
  AI_REGISTRY_CHECKED_AT?: string;
  AI_PROVIDER?: string;
  AI_MODEL?: string;
  AI_API_KEY?: string;
  AI_BASE_URL?: string;
  AI_MAX_TOKENS?: string;
  OPENAI_API_KEY?: string;
  ANTHROPIC_API_KEY?: string;
  GEMINI_API_KEY?: string;
  GITHUB_TOKEN?: string;
  /** Any OpenAI-compatible endpoint, e.g. GROQ_API_KEY with AI_BASE_URL set. */
  GROQ_API_KEY?: string;
  DEEPSEEK_API_KEY?: string;
  OPENROUTER_API_KEY?: string;
  CEREBRAS_API_KEY?: string;
  MISTRAL_API_KEY?: string;
  /** NVIDIA NIM (build.nvidia.com): OpenAI-compatible, free for prototyping at a
   *  per-account rate limit. Non-commercial terms, so it is never Auto. */
  NVIDIA_API_KEY?: string;
  /** SambaNova Cloud: OpenAI-compatible, rate-limited free tier. */
  SAMBANOVA_API_KEY?: string;
  /** Cohere trial key: OpenAI compatibility endpoint, 1,000 calls a month. */
  COHERE_API_KEY?: string;
  /** Optional KV binding used to remember daily request counts per model. */
  STUDIO_CACHE?: {
    get(key: string): Promise<string | null>;
    put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
  };
  /** Binding lookup is by name (`env['Cloudflare-ai']`), so index freely. */
  [key: string]: unknown;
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
  /** Max output tokens for this call; falls back to AI_MAX_TOKENS. */
  maxTokens?: string;
  /** Short human label, e.g. "Groq · Llama 3.3 70B". */
  label?: string;
  /** Only set for the OpenAI-compatible provider (Groq, OpenRouter, DeepSeek, Ollama, ...). */
  baseUrl?: string;
  /** Workers AI binding runner, only set for the `workers-ai` provider. */
  runner?: AiRunner['run'];
}

/** An image attached to a turn: base64 payload plus its real media type. */
export interface ChatImage {
  data: string;
  mimeType: string;
}

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  /** At most one image per message; the upload UI enforces that. */
  images?: ChatImage[];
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

/** Keep useful status/hint diagnostics without returning untrusted provider bodies. */
function safeProviderError(body: string, status: number): string {
  const text = body.toLowerCase();
  // These fixed provider diagnostics are useful without echoing an arbitrary
  // response body (which can contain credentials or request data).
  if (text.includes('invalid x-api-key')) return 'invalid x-api-key';
  if (text.includes('invalid api key')) return 'invalid api key';
  if (status === 429 || /insufficient_quota|rate.?limit|credit|billing|quota/.test(text)) {
    return status === 429 ? 'rate limited or quota exhausted' : 'account quota or billing unavailable';
  }
  if (status === 401 || status === 403 || /invalid.*(?:key|token)|unauthorized|forbidden/.test(text)) {
    return 'authentication failed';
  }
  if (status === 404 || /no such model|model.*(?:not found|unavailable)/.test(text)) {
    return 'model unavailable';
  }
  if (status >= 500) return 'provider unavailable';
  return 'request rejected';
}

function safeBindingError(message: string): string {
  const text = message.toLowerCase();
  if (/timeout|timed out|abort/.test(text)) return 'timeout';
  if (/invalid.*(?:key|token)|unauthorized|authentication/.test(text)) return 'authentication failed';
  const status = /(?:^|[^0-9])(\d{3})(?:[^0-9]|$)/.exec(text)?.[1];
  if (/no such model|5007|model.*(?:not found|unavailable)/.test(text)) {
    return status ? `${status} model unavailable` : 'model unavailable';
  }
  if (status) return `${status} provider unavailable`;
  return 'provider request failed';
}

/** Calls the configured model and returns plain text (expected to be JSON). */
/* ---------------------------------------------------------------------------
 * Free-first model chain
 *
 * The studio tries models in order and falls through whenever one is missing,
 * rate limited, out of quota or simply broken. Free tiers come first because
 * Leo asked for that, then the paid keys he has configured. Every attempt is
 * rememberable so the UI can show how much of each daily allowance is used.
 * ------------------------------------------------------------------------- */

export interface ModelSpec {
  expiresAt?: string;
  id: string;
  label: string;
  provider: AiProvider;
  model: string;
  /** Requests per day the provider allows on its free tier, when known. */
  dailyQuota: number | null;
  free: boolean;
  baseUrl?: string;
  /**
   * How much machine the model brings to a hard task. 3 = frontier-class, 2 =
   * capable, 1 = small and fast. Used to match the task to the model instead of
   * always trying the smallest one first, which is what produced the 500s on
   * "write a whole new note page".
   */
  tier?: 1 | 2 | 3;
  /** Accepts an image alongside the text prompt. */
  vision?: boolean;
  /** Context window in tokens, best effort, for large-input routing. */
  context?: number;
  /** True when the provider has retired this ID; it is never called. */
  deprecated?: boolean;
  /**
   * True when a call can be billed even though the key is free to create.
   * Mistral's free tier is an opt-in experiment and DeepSeek is pay-as-you-go,
   * so these are never used by Auto. Leo reaches them by picking them.
   */
  optIn?: boolean;
  /** True for the endpoint Leo wired up through AI_PROVIDER + AI_API_KEY. */
  ownCompatible?: boolean;
  /**
   * The cap is per month, not per day. Cohere's trial key allows 1,000 calls a
   * month, and reporting that as a daily allowance would overstate the headroom
   * by a factor of thirty.
   */
  quotaWindow?: 'day' | 'month';
}

/**
 * The catalogue of models the studio knows how to reach.
 *
 * IDs were checked against each provider's own list on 2 December 2026. Free
 * models come first. Anything retired on the provider side is listed here as
 * `deprecated` so it is skipped instead of being called and failing:
 * Groq shut down `llama-3.3-70b-versatile` and `llama-3.1-8b-instant` on
 * 16 August 2026, and Cloudflare removed `@cf/meta/llama-3.1-8b-instruct-fp8`
 * on 20 November 2026.
 */
export const MODEL_CATALOGUE: ModelSpec[] = [
  // Workers AI: free with the binding, 10,000 Neurons a day.
  { id: 'workers-llama-70b', label: 'Workers AI · Llama 3.3 70B', provider: 'workers-ai', model: '@cf/meta/llama-3.3-70b-instruct-fp8-fast', dailyQuota: null, free: true, tier: 2, context: 24000 },
  { id: 'workers-gpt-oss-20b', label: 'Workers AI · GPT-OSS 20B', provider: 'workers-ai', model: '@cf/openai/gpt-oss-20b', dailyQuota: null, free: true, tier: 2, context: 128000 },
  { id: 'workers-gpt-oss-120b', label: 'Workers AI · GPT-OSS 120B', provider: 'workers-ai', model: '@cf/openai/gpt-oss-120b', dailyQuota: null, free: true, tier: 3, context: 128000 },
  { id: 'workers-llama-4-scout', vision: true, label: 'Workers AI · Llama 4 Scout', provider: 'workers-ai', model: '@cf/meta/llama-4-scout-17b-16e-instruct', dailyQuota: null, free: true, tier: 2, context: 131000 },
  { id: 'workers-vision-11b', label: 'Workers AI · Llama 3.2 Vision', provider: 'workers-ai', model: '@cf/meta/llama-3.2-11b-vision-instruct', dailyQuota: null, free: true, tier: 1, vision: true, context: 131000 },
  { id: 'workers-glm-4.7-flash', label: 'Workers AI · GLM 4.7 Flash', provider: 'workers-ai', model: '@cf/zai-org/glm-4.7-flash', dailyQuota: null, free: true, tier: 2, context: 131000 },
  { id: 'workers-qwen3-coder', label: 'Workers AI · Qwen 2.5 Coder 32B', provider: 'workers-ai', model: '@cf/qwen/qwen2.5-coder-32b-instruct', dailyQuota: null, free: true, tier: 2, context: 33000 },
  { id: 'workers-mistral-small', label: 'Workers AI · Mistral Small 3.1', provider: 'workers-ai', model: '@cf/mistralai/mistral-small-3.1-24b-instruct', dailyQuota: null, free: true, tier: 2, vision: true, context: 128000 },

  // Groq: free tier, very fast. Only production model IDs.
  { id: 'groq-gpt-oss-120b', label: 'Groq · GPT-OSS 120B', provider: 'compatible', model: 'openai/gpt-oss-120b', dailyQuota: 1000, free: true, tier: 3, context: 128000, baseUrl: 'https://api.groq.com/openai/v1' },
  { id: 'groq-gpt-oss-20b', label: 'Groq · GPT-OSS 20B', provider: 'compatible', model: 'openai/gpt-oss-20b', dailyQuota: 14400, free: true, tier: 1, context: 128000, baseUrl: 'https://api.groq.com/openai/v1' },

  // Gemini: strong at long structured output; free limits are per project, per model, per day.
  { id: 'gemini-flash', label: 'Gemini · 3.8 Flash', provider: 'gemini', model: 'gemini-3.8-flash', dailyQuota: 20, free: true, tier: 3, vision: true, context: 1000000 },
  { id: 'gemini-flash-lite', label: 'Gemini · 3.5 Flash-Lite', provider: 'gemini', model: 'gemini-3.5-flash-lite', dailyQuota: 500, free: true, tier: 2, vision: true, context: 1000000 },

  // NVIDIA NIM: free for prototyping, terms say non-commercial, unpublished
  // per-account rate limit. Excellent capacity, so it is offered but never
  // reached by an unattended failover.
  { id: 'nvidia-nemotron-ultra', label: 'NVIDIA · Nemotron 3 Ultra', provider: 'compatible', model: 'nvidia/nemotron-3-ultra-550b-a55b', dailyQuota: null, free: true, optIn: true, tier: 3, context: 1000000, baseUrl: 'https://integrate.api.nvidia.com/v1' },
  { id: 'nvidia-glm-flash', vision: true, label: 'NVIDIA · GLM 5.3 Flash', provider: 'compatible', model: 'z-ai/glm-5.3-flash', dailyQuota: null, free: true, optIn: true, tier: 2, context: 1000000, baseUrl: 'https://integrate.api.nvidia.com/v1' },
  { id: 'nvidia-nemotron-lightning', label: 'NVIDIA · Nemotron 3.5 Lightning', provider: 'compatible', model: 'nvidia/nemotron-3.5-lightning-30b-a3b', dailyQuota: null, free: true, optIn: true, tier: 1, context: 1000000, baseUrl: 'https://integrate.api.nvidia.com/v1' },

  // SambaNova Cloud: rate-limited free tier, very fast. Tiers 2-3 only: nothing
  // here is a small model, and its context windows are the smallest of the three.
  { id: 'sambanova-llama-70b', label: 'SambaNova · Llama 3.3 70B', provider: 'compatible', model: 'Meta-Llama-3.3-70B-Instruct', dailyQuota: null, free: true, optIn: true, tier: 2, context: 128000, baseUrl: 'https://api.sambanova.ai/v1' },
  { id: 'sambanova-deepseek-v31', label: 'SambaNova · DeepSeek V3.1', provider: 'compatible', model: 'DeepSeek-V3.1', dailyQuota: null, free: true, optIn: true, tier: 3, context: 128000, baseUrl: 'https://api.sambanova.ai/v1' },

  // Cohere: the trial key is free but capped at 1,000 calls a month, which is the
  // quota reported below. Two models, one for finishing a job and one for cost.
  { id: 'cohere-command-a-plus', vision: true, label: 'Cohere · Command A+', provider: 'compatible', model: 'command-a-plus-05-2026', dailyQuota: 1000, quotaWindow: 'month', free: true, optIn: true, tier: 3, context: 128000, baseUrl: 'https://api.cohere.com/compatibility/v1' },
  { id: 'cohere-command-a', label: 'Cohere · Command A', provider: 'compatible', model: 'command-a-03-2025', dailyQuota: 1000, quotaWindow: 'month', free: true, optIn: true, tier: 2, context: 256000, baseUrl: 'https://api.cohere.com/compatibility/v1' },

  { id: 'mistral-small', label: 'Mistral · Small', provider: 'compatible', model: 'mistral-small-latest', dailyQuota: null, free: true, optIn: true, tier: 2, vision: true, context: 128000, baseUrl: 'https://api.mistral.ai/v1' },

  { id: 'openrouter-free', label: 'OpenRouter · free router', provider: 'compatible', model: 'openrouter/free', dailyQuota: 50, free: true, tier: 2, context: 128000, baseUrl: 'https://openrouter.ai/api/v1' },
  { id: 'openrouter-gemma', label: 'OpenRouter · Gemma 4 31B', provider: 'compatible', model: 'google/gemma-4-31b-it:free', dailyQuota: 50, free: true, tier: 2, vision: true, context: 262144, baseUrl: 'https://openrouter.ai/api/v1' },

  { id: 'deepseek-chat', label: 'DeepSeek · V4.1 Flash', provider: 'compatible', model: 'deepseek-v4.1-flash', dailyQuota: null, free: false, optIn: true, tier: 3, context: 1000000, baseUrl: 'https://api.deepseek.com' },
  { id: 'claude-sonnet', label: 'Claude · Sonnet 5.5', provider: 'anthropic', model: 'claude-sonnet-5-5', dailyQuota: null, free: false, tier: 3, vision: true, context: 200000 },
  { id: 'claude-haiku', label: 'Claude · Haiku 5.5', provider: 'anthropic', model: 'claude-haiku-5-5', dailyQuota: null, free: false, tier: 2, vision: true, context: 200000 },
  { id: 'openai-terra', label: 'OpenAI · GPT-5.6 Terra', provider: 'openai', model: 'gpt-5.6-terra', dailyQuota: null, free: false, tier: 3, vision: true, context: 400000 },
];

/**
 * What a request actually needs. The router uses this so a one-line status edit
 * stays on the fastest small model, while a brand new article is written by the
 * strongest one available instead of whatever happens to be first in the list.
 */
export type TaskKind = 'chat' | 'small-edit' | 'structured-edit' | 'new-file' | 'long-file' | 'vision';

export interface TaskProfile {
  kind: TaskKind;
  label: string;
  /** Minimum tier that reliably finishes this task. */
  needsTier: 1 | 2 | 3;
  needsVision: boolean;
  /** Approximate input tokens, used to avoid models with a small window. */
  approxTokens: number;
  intent?: 'coding' | 'reasoning' | 'writing' | 'retrieval' | 'chat' | 'vision';
}

/**
 * Classifies a request from its text. Deliberately simple and predictable: the
 * words that reliably indicate a hard task, then size, then the default.
 */
/**
 * True when the request needs outside facts. The assistant is a site editor, so
 * this is deliberately narrow: a search costs a round trip and adds noise to an
 * edit request that never needed the web.
 */
export function wantsWebSearch(messages: Array<{ role: string; content: string }>): boolean {
  const last = [...messages].reverse().find((m) => m.role === 'user')?.content ?? '';
  if (!last.trim()) return false;
  const text = last.toLowerCase();
  // Explicit ask wins.
  if (/\b(search|research|browse|web|sources|documentation|google|look ?up|find out|latest|current(ly)?|as of (today|now)|price of|release date)\b/.test(text)) {
    return true;
  }
  // Someone or something recent that the model may not know, inside a question.
  if (/\?/.test(text) && /\b(2025|2026|who is|what is|how much|when did|news)\b/.test(text)) return true;
  return false;
}

export function classifyTask(messages: Array<{ role: string; content: string }>, hasImage = false): TaskProfile {
  const lastUser = [...messages].reverse().find((m) => m.role === 'user')?.content ?? '';
  const text = lastUser.toLowerCase();
  const allText = messages.map((m) => m.content).join('\n');
  const approxTokens = Math.ceil(allText.length / 4);
  const intent: TaskProfile['intent'] = /\b(code|coding|debug|bug|function|typescript|python|api|refactor|test|implement|fix)\b/.test(text) ? 'coding'
    : /\b(analy[sz]e|compare|audit|reason|plan|roadmap|recommend|architecture|why)\b/.test(text) ? 'reasoning'
    : /\b(search|research|sources|find|look up|document)\b/.test(text) ? 'retrieval'
    : /\b(write|rewrite|article|wording|copy|story|headline|bio)\b/.test(text) ? 'writing' : 'chat';

  if (hasImage) {
    return {
      kind: 'vision',
      label: 'Reading an image',
      needsTier: 1,
      needsVision: true,
      approxTokens, intent: 'vision',
    };
  }

  const wantsNewPage =
    /\b(add|create|write|draft|make)\b[^.]{0,40}\b(note|article|post|page|case study)\b/.test(text) ||
    /\bnew (note|article|page|post)\b/.test(text);
  const wantsBlogLike = /\bnote\b|\barticle\b/.test(text) && /\babout\b|\bwrite\b|\badd\b/.test(text);

  if (wantsNewPage || wantsBlogLike) {
    return {
      kind: 'new-file',
      label: 'Writing a new page',
      needsTier: 3,
      needsVision: false,
      approxTokens, intent,
    };
  }

  if (/\bprojects?\.json\b|\bcase study\b|\bwhole file\b|\bcomplete file\b|\brewrite (all|everything)\b/.test(text)) {
    return { kind: 'long-file', label: 'Rewriting a large file', needsTier: 2, needsVision: false, intent, approxTokens };
  }

  const structural =
    /\b(add|remove|rename|delete|insert|update)\b/.test(text) &&
    /\b(project|experience|role|job|education|degree|certification|skill|hackathon|award)\b/.test(text);
  if (structural) {
    return { kind: 'structured-edit', label: 'Editing a structured section', needsTier: 2, needsVision: false, intent, approxTokens };
  }

  if (/\b(status|intro|availability|location|email|bio|headline|hero|wording|sentence|paragraph|typo)\b/.test(text)) {
    return { kind: 'small-edit', label: 'Small copy edit', needsTier: 1, needsVision: false, intent, approxTokens };
  }

  return { kind: 'chat', label: 'Conversation', needsTier: 1, needsVision: false, intent, approxTokens };
}

/**
 * Orders the free chain for a specific task: strong enough first, then the
 * cheapest capable model, then everything else as a last resort. Models that
 * cannot see images are dropped entirely when an image is attached, so an image
 * is never silently ignored.
 */
export function chainForTask(env: AiEnv, profile: TaskProfile, preferredId?: string | null): ModelSpec[] {
  const chain = modelChain(env, preferredId).filter((spec) => {
    if (profile.needsVision && !spec.vision) return false;
    const context = spec.context ?? 128000;
    // Leave headroom for the system prompt and the reply.
    return context >= profile.approxTokens + 6000;
  });

  const fit = (spec: ModelSpec) => {
    const tier = spec.tier ?? 2;
    if (tier < profile.needsTier) return 1; // cannot finish it
    if (tier === profile.needsTier) return 0; // exactly right
    return 2; // stronger than needed: capable but wasteful
  };

  return [...chain].sort((a, b) => fit(a) - fit(b) || capabilityScore(b.id, profile.intent ?? 'chat') - capabilityScore(a.id, profile.intent ?? 'chat') || (b.tier ?? 2) - (a.tier ?? 2));
}

const KEY_FOR: Partial<Record<AiProvider, keyof AiEnv>> = {
  anthropic: 'ANTHROPIC_API_KEY',
  openai: 'OPENAI_API_KEY',
  gemini: 'GEMINI_API_KEY',
};

/** Which key, if any, unlocks a catalogue entry in this environment. */
function keyForSpec(env: AiEnv, spec: ModelSpec): string | null {
  if (spec.provider === 'workers-ai') return findAiBinding(env) ? 'binding' : null;

  if (spec.provider === 'compatible') {
    const host = spec.baseUrl ?? '';
    if (host.includes('groq.com') && env.GROQ_API_KEY?.trim()) return env.GROQ_API_KEY.trim();
    if (host.includes('deepseek.com') && env.DEEPSEEK_API_KEY?.trim()) return env.DEEPSEEK_API_KEY.trim();
    if (host.includes('openrouter.ai') && env.OPENROUTER_API_KEY?.trim()) return env.OPENROUTER_API_KEY.trim();
    if (host.includes('cerebras.ai') && env.CEREBRAS_API_KEY?.trim()) return env.CEREBRAS_API_KEY.trim();
    if (host.includes('mistral.ai') && env.MISTRAL_API_KEY?.trim()) return env.MISTRAL_API_KEY.trim();
    if (host.includes('nvidia.com') && env.NVIDIA_API_KEY?.trim()) return env.NVIDIA_API_KEY.trim();
    if (host.includes('sambanova.ai') && env.SAMBANOVA_API_KEY?.trim()) return env.SAMBANOVA_API_KEY.trim();
    if (host.includes('cohere.com') && env.COHERE_API_KEY?.trim()) return env.COHERE_API_KEY.trim();
    return null;
  }

  const keyName = KEY_FOR[spec.provider];
  const value = keyName ? env[keyName] : undefined;
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function configForSpec(env: AiEnv, spec: ModelSpec): AiConfig | null {
  // Leo's own AI_PROVIDER/AI_API_KEY endpoint is not in the catalogue; use the
  // exact config that resolveAiWith already built for it.
  if (spec.id.startsWith('configured-')) return resolveAiWith(env);

  const key = keyForSpec(env, spec);
  if (!key) return null;
  if (spec.provider === 'workers-ai') {
    const found = findAiBinding(env);
    if (!found) return null;
    return {
      provider: 'workers-ai',
      key: '',
      model: spec.model,
      label: spec.label,
      maxTokens: env.AI_MAX_TOKENS,
      runner: (m, input) => found.binding.run(m, input),
    };
  }
  return {
    provider: spec.provider,
    key,
    model: spec.model,
    label: spec.label,
    baseUrl: spec.baseUrl,
    maxTokens: env.AI_MAX_TOKENS,
  };
}

/**
 * The provider Leo configured through the plain `AI_PROVIDER` + `AI_API_KEY`
 * variables (often a custom OpenAI-compatible endpoint). It is not in the
 * catalogue, so it becomes its own entry at the head of the chain.
 */
function configuredSpec(env: AiEnv): ModelSpec | null {
  const config = resolveAiWith(env);
  if (!config) return null;
  const known = MODEL_CATALOGUE.some(
    (spec) =>
      spec.provider === config.provider &&
      spec.model === config.model &&
      spec.baseUrl === config.baseUrl &&
      keyForSpec(env, spec) !== null
  );
  if (known) return null;
  // A compatible endpoint reached with the plain AI_API_KEY is Leo's own
  // configuration; it goes first so his setup keeps working exactly as before.
  const ownCompatible = config.provider === 'compatible' && Boolean(env.AI_API_KEY?.trim());
  return {
    id: `configured-${config.provider}`,
    label: config.label ?? `Configured ${config.provider}`,
    provider: config.provider,
    model: config.model,
    dailyQuota: null,
    free: false,
    baseUrl: config.baseUrl,
    ...(ownCompatible ? { ownCompatible: true } : {}),
  };
}

function catalogueForEnv(env: AiEnv): ModelSpec[] {
  const fixed = MODEL_CATALOGUE.map(spec => ({ ...spec, expiresAt: spec.expiresAt ?? env.AI_REGISTRY_EXPIRATIONS?.[spec.model] }));
  return [...fixed, ...(env.AI_DISCOVERED_MODELS ?? []).filter(m => !fixed.some(f => f.model === m.model))];
}
/** Apply official expirations at request time, not just when cron next runs. */
export function modelUnavailable(env: AiEnv, pick: string | undefined | null, now = Date.now()): boolean {
  if (!pick) return false;
  const spec = catalogueForEnv(env).find(s => s.id === pick || s.model === pick);
  if (pick.startsWith('discovered:') && !spec) return true;
  const model = spec?.model ?? pick;
  if (env.AI_REGISTRY_BLOCKED?.includes(model)) return true;
  let manual: Record<string, string> = {};
  try { const parsed = JSON.parse(env.AI_MODEL_EXPIRATIONS ?? '{}'); if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) manual = parsed; } catch { /* malformed overrides grant no permission */ }
  const expiry = manual[pick] ?? manual[model] ?? spec?.expiresAt ?? env.AI_REGISTRY_EXPIRATIONS?.[model];
  return typeof expiry === 'string' && Number.isFinite(Date.parse(expiry)) && Date.parse(expiry) <= now;
}

/** Catalogue entries that this deployment can actually call, free ones first. */
export function usableModels(env: AiEnv): ModelSpec[] {
  const usable = catalogueForEnv(env).filter((spec) => !spec.deprecated && !modelUnavailable(env, spec.id) && keyForSpec(env, spec) !== null);
  const own = configuredSpec(env);
  const withOwn = own && !modelUnavailable(env, own.model) ? [own, ...usable] : usable;
  return withOwn.sort((a, b) => {
    if (a.ownCompatible !== b.ownCompatible) return a.ownCompatible ? -1 : 1;
    return Number(b.free) - Number(a.free);
  });
}

/**
 * The order to try: free models first, then paid, starting from Leo's choice
 * when he made one in the picker. `AI_MODEL_ORDER` can pin a custom order by id.
 */
export function modelChain(env: AiEnv, preferredId?: string | null): ModelSpec[] {
  // Auto excludes paid-only models. Free-tier providers may still bill on paid
  // account plans; provider-side spending limits remain necessary. Explicit
  // manual picks are added separately by runChain.
  const approved = String(env.AI_AUTO_APPROVED_MODELS ?? '').split(',').map(id => id.trim());
  const usable = usableModels(env).filter((spec) => spec.free && (!spec.optIn || approved.includes(spec.id)));
  const pinned = String(env.AI_MODEL_ORDER ?? '')
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);

  if (pinned.length > 0) {
    const ordered = pinned
      .map((id) => usable.find((spec) => spec.id === id))
      .filter((spec): spec is ModelSpec => Boolean(spec));
    for (const spec of usable) if (!ordered.includes(spec)) ordered.push(spec);
    return ordered;
  }

  if (!preferredId) return usable;
  const preferred = usable.find((spec) => spec.id === preferredId || spec.model === preferredId);
  if (!preferred) return usable;
  return [preferred, ...usable.filter((spec) => spec.id !== preferred.id)];
}

/* ---------------------------------------------------------------------------
 * Daily quota accounting
 *
 * Counts are kept in KV when bound, and reported per model so the Studio can
 * show "12 of 20 used today". The count is a best-effort local tally: providers
 * change their limits without notice, so the number is labelled as local.
 * ------------------------------------------------------------------------- */

export interface QuotaSnapshot {
  id: string;
  used: number;
  dailyQuota: number | null;
  /** Day unless the provider caps per calendar month. */
  quotaWindow: 'day' | 'month';
  exhausted: boolean;
}

function quotaKey(modelId: string, window: 'day' | 'month' = 'day'): string {
  const date = new Date().toISOString();
  // A monthly cap is counted over the calendar month, not the rolling 30 days,
  // because that is how Cohere counts it.
  return window === 'month' ? `ai-quota:${date.slice(0, 7)}:${modelId}` : `ai-quota:${date.slice(0, 10)}:${modelId}`;
}

export async function readQuota(env: AiEnv, spec: ModelSpec): Promise<QuotaSnapshot> {
  let used = 0;
  if (env.STUDIO_CACHE) {
    const raw = await env.STUDIO_CACHE.get(quotaKey(spec.id, spec.quotaWindow)).catch(() => null);
    const parsed = Number.parseInt(raw ?? '0', 10);
    used = Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  }
  return {
    id: spec.id,
    used,
    dailyQuota: spec.dailyQuota,
    quotaWindow: spec.quotaWindow ?? 'day',
    exhausted: spec.dailyQuota !== null && used >= spec.dailyQuota,
  };
}

export async function bumpQuota(env: AiEnv, spec: ModelSpec): Promise<void> {
  if (!env.STUDIO_CACHE) return;
  const current = await readQuota(env, spec);
  await env.STUDIO_CACHE
    .put(quotaKey(spec.id, spec.quotaWindow), String(current.used + 1), {
      // A day window expires in a day and a bit; a month window must not expire
      // mid-month, or the monthly count would silently reset.
      expirationTtl: spec.quotaWindow === 'month' ? 60 * 60 * 24 * 35 : 60 * 60 * 26,
    })
    .catch(() => undefined);
}

/** True when the failure means "try the next model" rather than "give up". */
export function isRecoverable(failure: ChatFailure): boolean {
  const text = `${failure.error} ${failure.hint ?? ''}`.toLowerCase();
  return (
    /bad_model_output|401|403|429|quota|rate.?limit|credit|insufficient|overloaded|unavailable|timeout|timed out|network|500|502|503|504|410|404|no such model|not found|does not exist|decommission/.test(
      text
    ) || failure.error.startsWith('workers_ai')
  );
}

export interface ChainAttempt {
  id: string;
  label: string;
  error?: string;
  hint?: string;
  /** Wall time for an attempted model call; skipped models have no latency. */
  latencyMs?: number;
}

export interface ChainResult {
  ok: boolean;
  config?: AiConfig;
  text?: string;
  attempts: ChainAttempt[];
}

/**
 * Runs `call` against each model in order until one answers. Never throws: the
 * attempts list explains what happened so the Studio can report it honestly.
 *
 * `first` is the model the request explicitly asked for (the Studio picker, or
 * `AI_PROVIDER`). It goes first, then the free chain takes over if it fails.
 */
export async function runChain<T>(
  env: AiEnv,
  seed: {
    preferredId?: string | null;
    first?: AiConfig | null;
    /** Pre-ordered models for this task, from chainForTask. */
    order?: ModelSpec[];
    task?: TaskProfile;
    deadline?: number;
  },
  call: (config: AiConfig, spec: ModelSpec) => Promise<T | ChatFailure>,
  onUsed?: (spec: ModelSpec) => Promise<void>
): Promise<
  | { ok: true; config: AiConfig; spec: ModelSpec; value: T; attempts: ChainResult['attempts']; telemetry: ProviderAttemptSummary }
  | { ok: false; attempts: ChainResult['attempts']; telemetry: ProviderAttemptSummary }
> {
  const entries: Array<{ config: AiConfig; spec: ModelSpec }> = [];
  const seen = new Set<string>();

  const add = (config: AiConfig, spec: ModelSpec) => {
    const key = `${config.provider}:${config.model}`;
    if (seen.has(key)) return;
    seen.add(key);
    entries.push({ config, spec });
  };

  if (seed.first && !modelUnavailable(env, seed.first.model) && (!seed.task?.needsVision || catalogueForEnv(env).some(s => s.model === seed.first?.model && s.vision))) {
    const spec =
      catalogueForEnv(env).find((item) => item.model === seed.first?.model && item.provider === seed.first?.provider) ?? {
        id: seed.first.model,
        label: seed.first.label ?? seed.first.model,
        provider: seed.first.provider,
        model: seed.first.model,
        dailyQuota: null,
        free: false,
        baseUrl: seed.first.baseUrl,
      };
    add(seed.first, spec);
  }

  // Task-ordered models first (strong enough, cheapest capable), then the rest
  // as a last resort so a request is never abandoned while something might answer.
  const ordered = seed.order ?? modelChain(env, seed.preferredId);
  for (const spec of ordered) {
    const config = configForSpec(env, spec);
    if (config) add(config, spec);
  }


  const attempts: ChainResult['attempts'] = [];
  const telemetryAttempts: Array<{ ok: boolean; latencyMs: number }> = [];
  const telemetry = (): ProviderAttemptSummary => summarizeProviderAttempts(telemetryAttempts);
  const started = Date.now();
  let called = 0;

  for (const { config, spec } of entries) {
    if (called >= 5 || Date.now() - started > 110000 || (seed.deadline && Date.now() >= seed.deadline - 1000)) break;
    const health = env.STUDIO_CACHE ? await env.STUDIO_CACHE.get(`ai-unhealthy:${spec.id}`).catch(() => null) : null;
    if (health && seed.preferredId !== spec.id && seed.preferredId !== spec.model) {
      attempts.push({ id: spec.id, label: spec.label, error: 'Skipped after a recent provider failure (15 minute cooldown).' }); continue;
    }
    const quota = await readQuota(env, spec);
    if (quota.exhausted) {
      attempts.push({ id: spec.id, label: spec.label, error: 'daily quota already used today' });
      continue;
    }

    called++;
    const attemptStarted = Date.now();
    let result: T | ChatFailure;
    try {
      result = await call(config, spec);
    } catch {
      result = {
        ok: false,
        error: 'network: provider call failed',
        hint: 'The provider call threw an error. Try another eligible model.',
      };
    }
    const latencyMs = Math.max(0, Math.min(60_000, Date.now() - attemptStarted));
    const failed = Boolean(
      result && typeof result === 'object' && 'ok' in result && (result as ChatFailure).ok === false
    );
    telemetryAttempts.push({ ok: !failed, latencyMs });

    // A legacy hook is a successful-use hook, not a failed-attempt hook. The
    // chat path uses the more precise per-provider-call wrapper below because
    // one model attempt can contain several tool/correction rounds.
    if (!failed && onUsed && spec.dailyQuota !== null) {
      try { await onUsed(spec); } catch { /* quota accounting is best effort */ }
    }

    if (failed) {
      const failure = result as ChatFailure;
      attempts.push({ id: spec.id, label: spec.label, error: failure.error, hint: failure.hint, latencyMs });
      if (env.STUDIO_CACHE) await env.STUDIO_CACHE.put(`ai-unhealthy:${spec.id}`, providerErrorKind(failure.error), { expirationTtl: 900 }).catch(() => undefined);
      if (isRecoverable(failure)) continue;
      return { ok: false, attempts, telemetry: telemetry() };
    }

    return { ok: true, config, spec, value: result as T, attempts, telemetry: telemetry() };
  }

  return { ok: false, attempts, telemetry: telemetry() };
}


/** Looks a catalogue entry up by the id the Studio picker sends. */
export function specById(id: string | null | undefined, env: AiEnv = {}): ModelSpec | null {
  if (!id) return null;
  return catalogueForEnv(env).find((spec) => spec.id === id) ?? null;
}

/**
 * The picker sends a catalogue id such as `groq-gpt-oss-120b`, which is not a
 * provider model name. This turns either form into a config, so choosing a
 * model in the Studio never sends `workers-llama-8b` to Workers AI as a model.
 */
export function configForPick(env: AiEnv, pick: string | null | undefined): AiConfig | null {
  // Never fall back to "whatever is configured" here: a pick must resolve to
  // the picked model, or to nothing, so the caller can say what is missing.
  if (!pick || modelUnavailable(env, pick)) return null;
  const spec = specById(pick, env);
  if (spec) return configForSpec(env, spec);
  return resolveAiWith(env, { model: pick });
}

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

/** Bytes for providers that want the image itself rather than a data URL. */
function base64ToBytes(data: string): Uint8Array {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export async function completeChat(
  ai: AiConfig,
  system: string,
  messages: ChatMessage[],
  images: ChatImage[] = [],
  timeoutMs = 45000
): Promise<ChatResult> {
  const timeout = Math.max(1, Math.min(45000, timeoutMs));
  const signal = AbortSignal.timeout(timeout);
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
      // OpenAI-style multimodal: the last user turn carries text plus image parts.
      const wired = images.length
        ? messages.map((message, index) =>
            index === messages.length - 1 && message.role === 'user'
              ? {
                  role: message.role,
                  content: [
                    { type: 'text', text: message.content },
                    ...images.map((image) => ({
                      type: 'image_url',
                      image_url: { url: `data:${image.mimeType};base64,${image.data}` },
                    })),
                  ],
                }
              : message
          )
        : messages;

      const callOpenAiStyle = (useJsonMode: boolean) =>
        fetch(endpoint, {
          method: 'POST',
          signal,
          headers: {
            Authorization: `Bearer ${ai.key}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: ai.model,
            temperature: 0.4,
            ...(ai.baseUrl === 'https://openrouter.ai/api/v1' && (ai.model.endsWith(':free') || ai.model === 'openrouter/free') ? { provider: { max_price: { prompt: 0, completion: 0, request: 0, image: 0 } } } : {}),
            ...(ai.provider === 'compatible' ? { max_tokens: openAiMaxTokens } : { max_completion_tokens: openAiMaxTokens }),
            ...(useJsonMode ? { response_format: { type: 'json_object' } } : {}),
            messages: [{ role: 'system', content: system + jsonHint }, ...wired],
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
        return { ok: false, error: `${label}_${res.status}: ${safeProviderError(body, res.status)}`, hint: hintForProvider(ai.provider, res.status, body) };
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
      // gpt-oss and the reasoning models need an explicit budget; Llama ignores it.
      // All text paths receive an explicit output budget.
      // Vision models on Workers AI read a binary `image` field next to the
      // prompt. Free accounts reject the `messages` shape for Llama 3.2 Vision,
      // so the bytes are sent directly, as the working reports describe.
      const image = images[0];
      const legacyVision = image && /llama-3\.2-11b-vision/.test(ai.model);
      if (legacyVision && images.length > 1) return { ok: false, error: 'workers_ai_multiple_images_unsupported', hint: 'Trying a model with multi-image input.' };
      const payload = legacyVision
        ? {
            prompt: system + jsonHint + '\n\n' + messages.map(m => m.role + ': ' + m.content).join('\n'),
            image: base64ToBytes(image.data),
          }
        : {
            messages: [{ role: 'system', content: system + jsonHint }, ...messages.map((message, i) => images.length && i === messages.length - 1 ? { role: message.role, content: [{ type: 'text', text: message.content }, ...images.map(image => ({ type: 'image_url', image_url: { url: `data:${image.mimeType};base64,${image.data}` } }))] } : message)],
            max_tokens: Math.min(openAiMaxTokens, 16000),
          };
      let raw: unknown;
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        raw = await Promise.race([ai.runner(ai.model, payload), new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('Workers AI timed out')), timeout); })]);
      } catch (error) {
        const message = (error as Error)?.message || String(error);
        return {
          ok: false,
          error: `workers_ai_failed: ${safeBindingError(message)}`,
          hint: 'The model may not be available on the free allocation, or the binding is not attached to this deployment.',
        };
      }
      finally { if (timer) clearTimeout(timer); }
      const shaped = raw as {
        output?: Array<{ type?: string; content?: Array<{ type?: string; text?: string }> }>;
        response?: string;
        choices?: Array<{ message?: { content?: string } }>;
        result?: { response?: string };
      };
      const text = shaped?.response ?? shaped?.choices?.[0]?.message?.content ?? shaped?.result?.response ?? shaped?.output?.filter(o => o.type === 'message').flatMap(o => o.content ?? []).filter(p => p.type === 'output_text').map(p => p.text ?? '').join('') ?? '';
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
      const anthropicMessages = messages.map((message, index) => {
        if (!images.length || index !== messages.length - 1 || message.role !== 'user') return message;
        return {
          role: message.role,
          content: [
            ...images.map((image) => ({
              type: 'image',
              source: { type: 'base64', media_type: image.mimeType, data: image.data },
            })),
            { type: 'text', text: message.content },
          ],
        };
      });
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        signal,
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
          messages: anthropicMessages,
        }),
      });
      if (!res.ok) {
        const body = await readError(res);
        return { ok: false, error: `anthropic_${res.status}: ${safeProviderError(body, res.status)}`, hint: hintForProvider('anthropic', res.status, body) };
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
        signal,
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': ai.key },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system + jsonHint }] },
          contents: messages.map((m, index) => ({
            role: m.role === 'assistant' ? 'model' : 'user',
            parts: [
              { text: m.content },
              ...(images.length && index === messages.length - 1 && m.role === 'user'
                ? images.map((image) => ({
                    inline_data: { mime_type: image.mimeType, data: image.data },
                  }))
                : []),
            ],
          })),
          generationConfig: { responseMimeType: 'application/json', maxOutputTokens: openAiMaxTokens },
        }),
      }
    );
    if (!res.ok) {
      const body = await readError(res);
      return { ok: false, error: `gemini_${res.status}: ${safeProviderError(body, res.status)}`, hint: hintForProvider('gemini', res.status, body) };
    }
    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text ?? '').join('');
    return { ok: true, text };
  } catch {
    return {
      ok: false,
      error: 'network: provider request failed',
      hint: 'The request could not reach the provider. Try again, or use Workers AI which runs on Cloudflare.',
    };
  }
}

export interface ChatTelemetryOptions {
  /** `all` preserves the chat's local tally for unlimited models; `known` only
   * counts models with a hard local cap; `none` is for connectivity probes. */
  quota?: 'all' | 'known' | 'none';
}

/**
 * Call one provider and keep its usage accounting at the provider-call boundary.
 * A successful HTTP/model response counts as quota use even if the Studio later
 * rejects its JSON; a failed provider call increments only failure telemetry.
 */
export async function completeChatWithTelemetry(
  env: AiEnv,
  config: AiConfig,
  spec: ModelSpec,
  system: string,
  messages: ChatMessage[],
  images: ChatImage[] = [],
  timeoutMs = 45000,
  options: ChatTelemetryOptions = {}
): Promise<ChatResult> {
  const started = Date.now();
  let result: ChatResult;
  try {
    result = await completeChat(config, system, messages, images, timeoutMs);
  } catch {
    // completeChat normally catches provider errors itself. Keep the chain
    // non-throwing even if a binding or test double violates that contract.
    result = {
      ok: false,
      error: 'network: provider call failed',
      hint: 'The provider call could not be completed. Try another eligible model.',
    };
  }
  const writes: Array<Promise<void>> = [
    recordProviderAttempt(env, spec, result, Date.now() - started).catch(() => undefined),
  ];
  const quota = options.quota ?? 'known';
  if (result.ok && (quota === 'all' || (quota === 'known' && spec.dailyQuota !== null))) {
    writes.push(bumpQuota(env, spec).catch(() => undefined));
  }
  // Independent KV keys can be written concurrently; do not add two sequential
  // storage round trips to the provider's already bounded latency.
  await Promise.all(writes);
  return result;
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
/*
 * `src/data/notes.ts` used to be here. It is now a derived array: it maps the
 * article records to the listing shape and holds no writing of its own, so a
 * model rewriting it could only damage it. Articles are edited as records
 * instead, which is what the Studio's article editor already does.
 */
const ALLOWED_DATA_FILES = new Set([
  'portfolio-site/src/data/profile.json',
  'portfolio-site/src/data/projects.json',
  // The rest of the editor's sections, so the assistant can act on the same
  // content the Studio Site Editor can already publish.
  'portfolio-site/src/data/experience.json',
  'portfolio-site/src/data/education.json',
  'portfolio-site/src/data/certifications.json',
  'portfolio-site/src/data/skillGroups.json',
  'portfolio-site/src/data/hackathons.json',
  'portfolio-site/src/data/hero.json',
]);

/** One article record. The page and the index are generated and not writable. */
const ARTICLE_RECORD_PATTERN = /^portfolio-site\/src\/content\/notes\/[a-z0-9]+(?:-[a-z0-9]+)*\.json$/;
const MAX_FILE_BYTES = 120_000;
const MAX_FILES = 4;

/** Strips code fences and leading prose the model may add around its JSON. */
export function parseModelJson(raw: string): Record<string, unknown> | null {
  let text = raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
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

const ARRAY_DATA_FILES = new Set([
  'portfolio-site/src/data/projects.json',
  'portfolio-site/src/data/experience.json',
  'portfolio-site/src/data/education.json',
  'portfolio-site/src/data/certifications.json',
  'portfolio-site/src/data/skillGroups.json',
  'portfolio-site/src/data/hackathons.json',
]);

/* ---------------------------------------------------------------------------
 * Content validation
 *
 * A model that rewrites a whole file will happily drop a field it did not need,
 * rename one, or invent a new shape. Both of the deploys that broke in
 * December 2026 came from exactly that: profile.json lost `phone`, `github`,
 * `avatar` and `status`, and notes.ts lost its `NoteItem` interface. The build
 * caught both, but only after a merge. These checks reject the proposal before
 * it is ever committed.
 * ------------------------------------------------------------------------- */

/** Fields the site requires, mirroring the zod schema in src/data/site.ts. */
const REQUIRED_OBJECT_FIELDS: Record<string, string[]> = {
  'portfolio-site/src/data/profile.json': [
    'name',
    'title',
    'shortTitle',
    'location',
    'email',
    'phone',
    'github',
    'linkedin',
    'avatar',
    'intro',
    'availability',
    'status',
  ],
};

/** Fields every record in these array files must keep. */
const REQUIRED_RECORD_FIELDS: Record<string, string[]> = {
  'portfolio-site/src/data/projects.json': ['slug', 'name', 'year', 'status', 'shortDescription', 'technologies'],
  'portfolio-site/src/data/experience.json': ['title', 'organisation', 'location', 'period', 'summary'],
  'portfolio-site/src/data/education.json': ['qualification', 'institution', 'location', 'period', 'detail'],
  'portfolio-site/src/data/certifications.json': ['name', 'issuer', 'period'],
  'portfolio-site/src/data/skillGroups.json': ['title', 'items'],
  'portfolio-site/src/data/hackathons.json': ['name'],
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function checkJsonShape(path: string, parsed: unknown): string | null {
  const required = REQUIRED_OBJECT_FIELDS[path];
  if (required) {
    const record = parsed as Record<string, unknown>;
    const missing = required.filter((field) => {
      const value = record[field];
      return value === undefined || value === null || String(value).trim() === '';
    });
    if (missing.length > 0) {
      return `this file must keep ${missing.join(', ')}. Do not remove existing fields, only change the ones asked for`;
    }
    if (typeof record.email === 'string' && !EMAIL_PATTERN.test(record.email)) return 'email must be a valid address';
    for (const field of ['github', 'linkedin']) {
      if (typeof record[field] === 'string' && /^https?:\/\//.test(record[field] as string) === false) {
        return `${field} must be a full URL`;
      }
    }
  }

  const recordFields = REQUIRED_RECORD_FIELDS[path];
  if (recordFields) {
    if (!Array.isArray(parsed)) return 'this file must stay a JSON array';
    if (parsed.length === 0) return 'this file must not become empty';
    for (const [index, entry] of parsed.entries()) {
      if (!entry || typeof entry !== 'object') return `record ${index + 1} is not an object`;
      const missing = recordFields.filter((field) => (entry as Record<string, unknown>)[field] === undefined);
      if (missing.length > 0) {
        return `record ${index + 1} must keep ${missing.join(', ')}. Keep every existing key on every record`;
      }
    }
  }

  return null;
}

/*
 * An article record goes through the same validator the Studio's article editor
 * and the save path use. Duplicating the rules here would let a proposal pass a
 * check that publishing then rejects, which is worse than no check: it looks
 * approved. The record is validated standalone (no existing list), so the only
 * thing that cannot be checked here is a slug collision, which the save path
 * catches.
 */
function checkArticleRecord(path: string, content: string): string | null {
  const slug = path.split('/').pop()!.replace(/\.json$/, '');
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return 'an article record must be valid JSON';
  }
  const verdict = validateArticle(parsed, slug, []);
  if (!verdict.ok) return verdict.issue;
  return null;
}

function checkContent(change: ProposedChange): string | null {
  if (change.content.trim().length === 0) return 'empty file content';
  if (change.content.length > MAX_FILE_BYTES) return 'file content is too large';

  if (change.path.endsWith('.json')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(change.content) as unknown;
    } catch {
      return 'invalid JSON';
    }
    if (!parsed || typeof parsed !== 'object') return 'JSON must be an object or array';
    // The hero and profile are objects; list sections stay arrays.
    if (change.path.endsWith('/hero.json')) { const checked = validateHomeHero(parsed); if (checked.ok === false) return checked.issue; }
    const expectArray = ARRAY_DATA_FILES.has(change.path);
    if (expectArray && !Array.isArray(parsed)) return 'this file must stay a JSON array';
    if (!expectArray && Array.isArray(parsed)) return 'JSON must be an object';

    const shape = checkJsonShape(change.path, parsed);
    if (shape) return shape;

    if (change.path.endsWith('profile.json')) {
      const profile = parsed as { name?: unknown };
      if (profile.name !== 'Leo Mabuku') return 'profile.json must keep the owner name';
    }
  }

  if (ARTICLE_RECORD_PATTERN.test(change.path)) {
    const problem = checkArticleRecord(change.path, change.content);
    if (problem) return problem;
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
    // The generated index is excluded by name: it matches the folder pattern but
    // is written by `scripts/generate-notes-index.mjs`, not by a person.
    if (path === 'portfolio-site/src/content/notes/_index.generated.ts') {
      return { proposal: null, issue: 'that file is generated; edit the article record instead' };
    }
    if (!ALLOWED_DATA_FILES.has(path) && !ARTICLE_RECORD_PATTERN.test(path)) {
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
