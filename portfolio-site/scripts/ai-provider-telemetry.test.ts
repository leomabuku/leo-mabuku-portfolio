import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  completeChat,
  completeChatWithTelemetry,
  readQuota,
  runChain,
  type AiConfig,
  type AiEnv,
  type ModelSpec,
} from '../functions/api/studio/ai/_lib';
import {
  providerErrorKind,
  readProviderTelemetry,
  recordProviderAttempt,
  summarizeProviderAttempts,
} from '../functions/api/studio/ai/_telemetry';

function fakeCache() {
  const store = new Map<string, string>();
  return {
    store,
    get: async (key: string) => store.get(key) ?? null,
    put: async (key: string, value: string) => {
      store.set(key, value);
    },
  };
}

function spec(id: string, dailyQuota: number | null = 20): ModelSpec {
  return {
    id,
    label: `Test · ${id}`,
    provider: 'workers-ai',
    model: id,
    dailyQuota,
    free: true,
  };
}

const messages = [{ role: 'user' as const, content: 'hello' }];

afterEach(() => vi.unstubAllGlobals());

describe('provider attempt telemetry', () => {
  it('summarises failures and successes separately with bounded latency', () => {
    expect(
      summarizeProviderAttempts([
        { ok: false, latencyMs: 100 },
        { ok: true, latencyMs: 300 },
      ])
    ).toEqual({
      attempts: 2,
      failedAttempts: 1,
      successfulAttempts: 1,
      averageLatencyMs: 200,
      maxLatencyMs: 300,
    });
    expect(summarizeProviderAttempts([{ ok: true, latencyMs: 999_999 }]).maxLatencyMs).toBe(60_000);
    expect(summarizeProviderAttempts([])).toMatchObject({ attempts: 0, averageLatencyMs: null });
  });

  it('stores error categories rather than raw provider diagnostics', () => {
    expect(providerErrorKind('compatible_429: rate limit')).toBe('http_429');
    expect(providerErrorKind('network: request timed out')).toBe('timeout');
    expect(providerErrorKind('invalid api key')).toBe('authentication');
    expect(providerErrorKind('provider failed with a private response body')).toBe('provider_error');
  });

  it('normalizes malformed stored diagnostics before displaying them', async () => {
    const cache = fakeCache();
    const env = { STUDIO_CACHE: cache } as AiEnv;
    const model = spec('workers-stored');
    await recordProviderAttempt(env, model, { ok: false, error: 'http_503' }, 10);
    const key = [...cache.store.keys()].find((key) => key.startsWith('ai-provider-telemetry:'));
    if (!key) throw new Error('expected telemetry to be stored');
    const stored = JSON.parse(cache.store.get(key)!) as Record<string, unknown>;
    stored.lastError = 'raw provider body sk-private-stored-secret';
    stored.lastErrorAt = '2026-12-19T00:00:00.000Z'.padEnd(200, 'x');
    cache.store.set(key, JSON.stringify(stored));

    const snapshot = await readProviderTelemetry(env, model);
    expect(snapshot.lastError).toBe('provider_error');
    expect(snapshot.lastErrorAt).toBeNull();
    expect(JSON.stringify(snapshot)).not.toContain('sk-private-stored-secret');
  });

  it('counts a failed provider call without consuming quota, then counts one success', async () => {
    const cache = fakeCache();
    const env = { STUDIO_CACHE: cache } as AiEnv;
    const model = spec('workers-test');
    const config: AiConfig = {
      provider: 'workers-ai',
      key: '',
      model: 'workers-test',
      runner: async () => ({ response: '{"reply":"ok"}' }),
    };

    const failed = await completeChatWithTelemetry(
      env,
      { ...config, runner: async () => { throw new Error('503 unavailable'); } },
      model,
      'system',
      messages
    );
    expect(failed.ok).toBe(false);
    expect((await readQuota(env, model)).used).toBe(0);
    const failureTelemetry = await readProviderTelemetry(env, model);
    expect(failureTelemetry).toMatchObject({
      available: true,
      attempts: 1,
      failedAttempts: 1,
      successfulAttempts: 0,
      lastError: 'http_503',
    });
    expect([...cache.store.values()].join(' ')).not.toContain('503 unavailable');

    const succeeded = await completeChatWithTelemetry(env, config, model, 'system', messages);
    expect(succeeded.ok).toBe(true);
    expect((await readQuota(env, model)).used).toBe(1);
    expect(await readProviderTelemetry(env, model)).toMatchObject({
      attempts: 2,
      failedAttempts: 1,
      successfulAttempts: 1,
      lastError: null,
    });
  });

  it('can record connectivity diagnostics without consuming quota', async () => {
    const cache = fakeCache();
    const env = { STUDIO_CACHE: cache } as AiEnv;
    const model = spec('workers-check');
    const config: AiConfig = {
      provider: 'workers-ai',
      key: '',
      model: 'workers-check',
      runner: async () => ({ response: '{"ok":true}' }),
    };
    const result = await completeChatWithTelemetry(
      env,
      config,
      model,
      'system',
      messages,
      [],
      1000,
      { quota: 'none' }
    );
    expect(result.ok).toBe(true);
    expect((await readQuota(env, model)).used).toBe(0);
    expect(await readProviderTelemetry(env, model)).toMatchObject({ attempts: 1, successfulAttempts: 1 });
  });
  it('does not expose raw provider bodies or binding exception text', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response('{"error":"sk-secret-private-body"}', {
          status: 429,
          headers: { 'content-type': 'application/json' },
        })
      )
    );
    const httpResult = await completeChat(
      {
        provider: 'compatible',
        key: 'test-key',
        model: 'test-model',
        baseUrl: 'https://api.groq.com/openai/v1',
      },
      'system',
      messages
    );
    if (httpResult.ok) throw new Error('expected the provider request to fail');
    expect(httpResult.error).toBe('compatible_429: rate limited or quota exhausted');
    expect(httpResult.error).not.toContain('sk-secret-private-body');
    expect(httpResult.hint).toContain('Rate limited');

    const bindingResult = await completeChat(
      {
        provider: 'workers-ai',
        key: '',
        model: 'test-model',
        runner: async () => { throw new Error('private binding exception'); },
      },
      'system',
      messages
    );
    if (bindingResult.ok) throw new Error('expected the binding request to fail');
    expect(bindingResult.error).toBe('workers_ai_failed: provider request failed');
    expect(bindingResult.error).not.toContain('private binding exception');
  });
});

describe('chain reliability', () => {
  it('turns a thrown provider call into a recoverable attempt and records both outcomes', async () => {
    const first = spec('workers-first', null);
    const second = spec('workers-second', null);
    const env = {
      AI: { run: async () => ({ response: 'unused' }) },
      STUDIO_CACHE: fakeCache(),
    } as AiEnv;
    const outcome = await runChain(env, { order: [first, second] }, async (_config, model) => {
      if (model.id === first.id) throw new Error('provider exploded');
      return 'answered';
    });

    expect(outcome.ok).toBe(true);
    expect(outcome.telemetry).toMatchObject({ attempts: 2, failedAttempts: 1, successfulAttempts: 1 });
    expect(outcome.attempts[0]?.latencyMs).toBeTypeOf('number');
    expect(outcome.attempts[0]?.error).toBe('network: provider call failed');
  });

  it('does not invoke a legacy successful-use hook for a failed model call', async () => {
    const model = spec('workers-failure');
    const onUsed = vi.fn(async () => undefined);
    const outcome = await runChain(
      { AI: { run: async () => ({}) } } as AiEnv,
      { order: [model] },
      async () => ({ ok: false as const, error: '503 unavailable' }),
      onUsed
    );
    expect(outcome.ok).toBe(false);
    expect(onUsed).not.toHaveBeenCalled();
    expect(outcome.telemetry.failedAttempts).toBe(1);
  });
});
