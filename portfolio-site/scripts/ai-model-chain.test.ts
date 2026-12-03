/**
 * The free-first model chain: ordering, failover, quota accounting and the
 * catalogue rules the Studio depends on. No network calls, the provider call is
 * injected so each outcome is exact.
 */
import { describe, expect, it } from 'vitest';

import {
  bumpQuota,
  configForPick,
  isRecoverable,
  modelChain,
  readQuota,
  runChain,
  usableModels,
  type AiConfig,
  type ChatFailure,
  type ModelSpec,
} from '../functions/api/studio/ai/_lib';

const env = (extra: Record<string, unknown> = {}) =>
  ({
    STUDIO_SESSION_SECRET: 'x',
    AI_API_KEY: undefined,
    AI_PROVIDER: undefined,
    ...extra,
  }) as never;

const fakeCache = () => {
  const store = new Map<string, string>();
  return {
    store,
    get: async (key: string) => store.get(key) ?? null,
    put: async (key: string, value: string) => {
      store.set(key, value);
    },
  };
};

describe('model catalogue ordering', () => {
  it('puts free models before paid ones', () => {
    const list = usableModels(env({ ANTHROPIC_API_KEY: 'a', GROQ_API_KEY: 'g' }));
    const firstPaid = list.findIndex((spec) => !spec.free);
    expect(list.slice(firstPaid).every((spec) => !spec.free)).toBe(true);
    expect(list.some((spec) => spec.free)).toBe(true);
  });

  it('only lists models whose key exists', () => {
    const list = usableModels(env({ GROQ_API_KEY: 'g' }));
    expect(list.every((spec) => spec.id.startsWith('groq-'))).toBe(true);
  });

  it('puts the chosen model first and keeps the fallbacks behind it', () => {
    const list = modelChain(env({ GROQ_API_KEY: 'g', OPENROUTER_API_KEY: 'o' }), 'openrouter-free');
    expect(list[0].id).toBe('openrouter-free');
    expect(list.length).toBeGreaterThan(1);
  });

  it('honours AI_MODEL_ORDER as a pin', () => {
    const list = modelChain(env({ GROQ_API_KEY: 'g', GEMINI_API_KEY: 'k', AI_MODEL_ORDER: 'gemini-flash-lite' }));
    expect(list[0].id).toBe('gemini-flash-lite');
  });

  it('keeps billable models out of Auto, however they are reached', () => {
    const envWithAll = env({ GROQ_API_KEY: 'g', MISTRAL_API_KEY: 'm', DEEPSEEK_API_KEY: 'd', AI_MODEL_ORDER: 'mistral-small' });
    const ids = modelChain(envWithAll).map((spec) => spec.id);
    // Mistral's free tier is opt-in and DeepSeek is pay-as-you-go, so neither
    // may be reached by an unattended failover.
    expect(ids).not.toContain('mistral-small');
    expect(ids).not.toContain('deepseek-chat');
  });

  it('never lists a model the provider has retired', () => {
    const ids = usableModels(env({ GROQ_API_KEY: 'g', OPENROUTER_API_KEY: 'o' })).map((spec) => spec.model);
    // Groq shut these down on 16 August 2026; Cloudflare removed llama-3.1-8b-fp8 on 20 November 2026.
    expect(ids).not.toContain('llama-3.3-70b-versatile');
    expect(ids).not.toContain('llama-3.1-8b-instant');
    expect(ids).not.toContain('@cf/meta/llama-3.1-8b-instruct-fp8-fast');
  });

  it('finds the Workers AI binding whatever it is called', () => {
    const list = usableModels(env({ 'Cloudflare-ai': { run: async () => ({}) } }));
    expect(list.map((spec) => spec.provider)).toContain('workers-ai');
  });
});

describe('failover', () => {
  it('moves to the next model when one is rate limited', async () => {
    const seen: string[] = [];
    const outcome = await runChain(
      env({ GROQ_API_KEY: 'g', CEREBRAS_API_KEY: 'c' }),
      {},
      async (config: AiConfig) => {
        seen.push(config.model);
        if (seen.length === 1) {
          return { ok: false, error: '429 rate limit', hint: null } as ChatFailure;
        }
        return 'answered';
      }
    );
    expect(outcome.ok).toBe(true);
    expect(seen).toHaveLength(2);
    if (outcome.ok) expect(outcome.attempts).toHaveLength(1);
  });

  it('stops at a permanent failure instead of burning every model', async () => {
    let calls = 0;
    const outcome = await runChain(
      env({ GROQ_API_KEY: 'g', CEREBRAS_API_KEY: 'c' }),
      {},
      async () => {
        calls += 1;
        return { ok: false, error: 'invalid api key', hint: null } as ChatFailure;
      }
    );
    expect(outcome.ok).toBe(false);
    expect(calls).toBe(1);
  });

  it('reports every attempt when all models fail', async () => {
    const outcome = await runChain(
      env({ GROQ_API_KEY: 'g' }),
      {},
      async () => ({ ok: false, error: '503 unavailable' }) as ChatFailure
    );
    expect(outcome.ok).toBe(false);
    expect(outcome.attempts.length).toBeGreaterThan(0);
    expect(outcome.attempts[0].label).toContain('Groq');
  });

  it('skips a model that already used its daily quota', async () => {
    const cache = fakeCache();
    const day = new Date().toISOString().slice(0, 10);
    cache.store.set(`ai-quota:${day}:groq-llama-70b`, '1000');
    const seen: ModelSpec[] = [];
    const outcome = await runChain(
      env({ GROQ_API_KEY: 'g', STUDIO_CACHE: cache }),
      {},
      async (_config: AiConfig, spec: ModelSpec) => {
        seen.push(spec);
        return 'ok';
      }
    );
    expect(outcome.ok).toBe(true);
    expect(seen.map((spec) => spec.id)).not.toContain('groq-llama-70b');
  });
});

describe('a picked model that is down', () => {
  it('falls through to the next model instead of failing the request', async () => {
    const seen: string[] = [];
    const outcome = await runChain(
      env({ GROQ_API_KEY: 'g', GEMINI_API_KEY: 'k' }),
      {
        preferredId: 'workers-llama-8b',
        first: { provider: 'workers-ai', key: '', model: '@cf/meta/llama-3.1-8b-instruct-fp8-fast' },
      },
      async (config: AiConfig) => {
        seen.push(config.model);
        if (seen.length === 1) {
          return { ok: false, error: 'workers_ai_failed: 5007: No such model' } as ChatFailure;
        }
        return 'answered';
      }
    );
    expect(outcome.ok).toBe(true);
    expect(seen).toHaveLength(2);
  });
});

describe('quota accounting', () => {
  it('reads zero when nothing is stored', async () => {
    const spec = { id: 'gemini-flash', dailyQuota: 20 } as ModelSpec;
    const quota = await readQuota(env(), spec);
    expect(quota).toMatchObject({ used: 0, exhausted: false, dailyQuota: 20 });
  });

  it('marks a model exhausted at its limit', async () => {
    const cache = fakeCache();
    const day = new Date().toISOString().slice(0, 10);
    cache.store.set(`ai-quota:${day}:gemini-flash`, '20');
    const quota = await readQuota(env({ STUDIO_CACHE: cache }), { id: 'gemini-flash', dailyQuota: 20 } as ModelSpec);
    expect(quota.exhausted).toBe(true);
  });

  it('never marks an unlimited model exhausted', async () => {
    const cache = fakeCache();
    cache.store.set(`ai-quota:${new Date().toISOString().slice(0, 10)}:groq-llama-8b`, '999999');
    const quota = await readQuota(env({ STUDIO_CACHE: cache }), { id: 'groq-llama-8b', dailyQuota: null } as ModelSpec);
    expect(quota.exhausted).toBe(false);
  });
});

describe('failure classification', () => {
  it('treats throttling and outages as recoverable', () => {
    for (const error of ['429 too many requests', 'quota exceeded', '503 service unavailable', 'timeout']) {
      expect(isRecoverable({ ok: false, error } as ChatFailure)).toBe(true);
    }
  });

  it('treats bad credentials as permanent', () => {
    expect(isRecoverable({ ok: false, error: 'invalid api key' } as ChatFailure)).toBe(false);
  });

  it('treats a retired model as a reason to try the next one', () => {
    for (const error of ['workers_ai_failed: 5007: No such model', 'compatible_404: model not found', '410 gone']) {
      expect(isRecoverable({ ok: false, error } as ChatFailure)).toBe(true);
    }
  });
});

/**
 * The three providers Leo added on 2 December 2026: NVIDIA NIM, SambaNova and
 * Cohere. Each is OpenAI-compatible, so the only real work is the key, the base
 * URL and the quota window — and the rule that free-for-prototyping is not the
 * same as free to bill, which is why none of them may be reached by Auto.
 */
describe('the added providers', () => {
  const PROVIDERS = [
    { key: 'NVIDIA_API_KEY', prefix: 'nvidia-', host: 'integrate.api.nvidia.com/v1', name: 'NVIDIA' },
    { key: 'SAMBANOVA_API_KEY', prefix: 'sambanova-', host: 'api.sambanova.ai/v1', name: 'SambaNova' },
    { key: 'COHERE_API_KEY', prefix: 'cohere-', host: 'api.cohere.com/compatibility/v1', name: 'Cohere' },
  ];

  for (const provider of PROVIDERS) {
    it(`reaches ${provider.name} through its own key and base URL`, () => {
      const list = usableModels(env({ [provider.key]: 'k' }));
      const owned = list.filter((spec) => spec.id.startsWith(provider.prefix));
      expect(owned.length).toBeGreaterThan(0);
      for (const spec of owned) {
        expect(spec.provider).toBe('compatible');
        expect(spec.baseUrl).toContain(provider.host);
        expect(spec.model).toBeTruthy();
      }
      // A key for one provider must not unlock another's models.
      expect(list.some((spec) => !spec.id.startsWith(provider.prefix) && spec.id.includes('-'))).toBe(false);
    });

    it(`keeps ${provider.name} out of Auto`, () => {
      const ids = modelChain(env({ [provider.key]: 'k' })).map((spec) => spec.id);
      expect(ids.filter((id) => id.startsWith(provider.prefix))).toEqual([]);
      // But a model Leo picks is still reachable: configForPick resolves it
      // against the key and returns the endpoint it would call.
      const first = usableModels(env({ [provider.key]: 'k' })).find((spec) => spec.id.startsWith(provider.prefix))!;
      const config = configForPick(env({ [provider.key]: 'k' }), first.id);
      expect(config?.model).toBe(first.model);
      expect(config?.baseUrl).toContain(provider.host);
      // And without the key there is nothing to call, rather than a silent
      // fallback to another provider's model.
      expect(configForPick(env({}), first.id)).toBeNull();
    });
  }

  it('lists NVIDIA as pick-only, because its terms exclude commercial use', () => {
    const nvidia = usableModels(env({ NVIDIA_API_KEY: 'k' })).filter((spec) => spec.id.startsWith('nvidia-'));
    expect(nvidia.every((spec) => spec.optIn === true)).toBe(true);
  });

  it('counts Cohere against a monthly cap, not a daily one', async () => {
    const cohere = usableModels(env({ COHERE_API_KEY: 'k' })).filter((spec) => spec.id.startsWith('cohere-'));
    expect(cohere[0].dailyQuota).toBe(1000);
    expect(cohere[0].quotaWindow).toBe('month');

    const cache = fakeCache();
    // The count is written under the current month, so it does not reset at
    // midnight and restart the 1,000-call allowance every day. Auto never reaches
    // an opt-in model, so the chain is seeded with the spec directly.
    const spec = usableModels(env({ COHERE_API_KEY: 'k' })).find((entry) => entry.id === 'cohere-command-a-plus')!;
    await runChain(
      env({ COHERE_API_KEY: 'k', STUDIO_CACHE: cache }),
      { order: [spec] },
      async () => 'ok',
      (used) => bumpQuota(env({ COHERE_API_KEY: 'k', STUDIO_CACHE: cache }), used)
    );
    const month = new Date().toISOString().slice(0, 7);
    expect([...cache.store.keys()].some((key) => key.startsWith(`ai-quota:${month}:cohere-`))).toBe(true);
  });

  it('reports the window with the quota, so the panel does not say "today" for a month', async () => {
    const spec = usableModels(env({ COHERE_API_KEY: 'k' })).find((entry) => entry.id === 'cohere-command-a-plus')!;
    const snapshot = await readQuota(env({ COHERE_API_KEY: 'k' }), spec);
    expect(snapshot.quotaWindow).toBe('month');
    const daily = usableModels(env({ GROQ_API_KEY: 'g' })).find((entry) => entry.id?.startsWith('groq-'))!;
    expect((await readQuota(env({ GROQ_API_KEY: 'g' }), daily)).quotaWindow).toBe('day');
  });
});
