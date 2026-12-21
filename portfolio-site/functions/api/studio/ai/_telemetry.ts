import type { AiEnv, ModelSpec } from './_lib';

/** A bounded, per-request summary of model attempts. */
export interface ProviderAttemptSummary {
  attempts: number;
  failedAttempts: number;
  successfulAttempts: number;
  averageLatencyMs: number | null;
  maxLatencyMs: number | null;
}

export interface ProviderTelemetrySnapshot extends ProviderAttemptSummary {
  /** Whether the optional KV telemetry store could be read. */
  available: boolean;
  /** A category, never a provider response body or credential. */
  lastError: string | null;
  lastErrorAt: string | null;
}

interface StoredProviderTelemetry {
  attempts: number;
  failures: number;
  successes: number;
  totalLatencyMs: number;
  maxLatencyMs: number;
  lastError: string | null;
  lastErrorAt: string | null;
}

const MAX_RECORDED_LATENCY_MS = 60_000;
const TELEMETRY_TTL_SECONDS = 26 * 60 * 60;

function telemetryModelKey(id: string): string {
  let hash = 2166136261;
  for (let index = 0; index < id.length; index += 1) {
    hash ^= id.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  const readable = id.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80) || 'model';
  return `${readable}-${(hash >>> 0).toString(36)}`;
}

function telemetryKey(spec: ModelSpec, now = new Date()): string {
  return `ai-provider-telemetry:${now.toISOString().slice(0, 10)}:${telemetryModelKey(spec.id)}`;
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.min(1_000_000, Math.floor(value))
    : 0;
}

function duration(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.min(1_000_000_000, Math.floor(value))
    : 0;
}

function emptyStored(): StoredProviderTelemetry {
  return {
    attempts: 0,
    failures: 0,
    successes: 0,
    totalLatencyMs: 0,
    maxLatencyMs: 0,
    lastError: null,
    lastErrorAt: null,
  };
}

async function readStored(
  env: AiEnv,
  spec: ModelSpec
): Promise<{ value: StoredProviderTelemetry; available: boolean }> {
  if (!env.STUDIO_CACHE) return { value: emptyStored(), available: false };
  try {
    const raw = await env.STUDIO_CACHE.get(telemetryKey(spec));
    if (!raw) return { value: emptyStored(), available: true };
    const parsed = JSON.parse(raw) as Partial<StoredProviderTelemetry> | null;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { value: emptyStored(), available: true };
    }
    const errorAt = typeof parsed.lastErrorAt === 'string' ? Date.parse(parsed.lastErrorAt) : NaN;
    const lastErrorAt = Number.isFinite(errorAt) ? new Date(errorAt).toISOString() : null;
    return {
      value: {
        attempts: count(parsed.attempts),
        failures: count(parsed.failures),
        successes: count(parsed.successes),
        totalLatencyMs: duration(parsed.totalLatencyMs),
        maxLatencyMs: count(parsed.maxLatencyMs),
        // KV is optional and may contain malformed or legacy data. Normalize
        // on read too; truncating an arbitrary string is not sanitization.
        lastError: typeof parsed.lastError === 'string' ? providerErrorKind(parsed.lastError) : null,
        lastErrorAt,
      },
      available: true,
    };
  } catch {
    // Telemetry must never make an otherwise usable model unavailable.
    return { value: emptyStored(), available: false };
  }
}

/** Summarise chain attempts without exposing provider response bodies. */
export function summarizeProviderAttempts(
  attempts: Array<{ ok: boolean; latencyMs: number }>
): ProviderAttemptSummary {
  const bounded = attempts.map((attempt) => ({
    ok: attempt.ok,
    latencyMs: Number.isFinite(attempt.latencyMs)
      ? Math.max(0, Math.min(MAX_RECORDED_LATENCY_MS, Math.round(attempt.latencyMs)))
      : 0,
  }));
  const failedAttempts = bounded.filter((attempt) => !attempt.ok).length;
  const totalLatencyMs = bounded.reduce((total, attempt) => total + attempt.latencyMs, 0);
  return {
    attempts: bounded.length,
    failedAttempts,
    successfulAttempts: bounded.length - failedAttempts,
    averageLatencyMs: bounded.length ? Math.round(totalLatencyMs / bounded.length) : null,
    maxLatencyMs: bounded.length ? Math.max(...bounded.map((attempt) => attempt.latencyMs)) : null,
  };
}

/**
 * Classify an error for storage without retaining arbitrary provider text.
 * The existing per-request error trail remains available for the owner, while
 * persisted telemetry contains only this small category.
 */
export function providerErrorKind(error: string): string {
  const text = error.toLowerCase();
  if (/timeout|timed out|abort/.test(text)) return 'timeout';
  if (/network|fetch failed|econn|enotfound/.test(text)) return 'network';
  const status = /(?:^|[^0-9])(\d{3})(?:[^0-9]|$)/.exec(text)?.[1];
  if (status) return `http_${status}`;
  if (/quota|rate.?limit|credit|billing/.test(text)) return 'quota';
  if (/invalid.*(?:key|token)|authentication|unauthorized/.test(text)) return 'authentication';
  return 'provider_error';
}

/**
 * Best-effort local telemetry. KV increments are deliberately not represented
 * as an atomic spending ledger: concurrent requests can lose an increment, just
 * as they can with the existing best-effort quota tally. No raw provider body,
 * prompt, key, or URL is stored.
 */
export async function recordProviderAttempt(
  env: AiEnv,
  spec: ModelSpec,
  outcome: { ok: boolean; error?: string },
  latencyMs: number
): Promise<void> {
  if (!env.STUDIO_CACHE) return;
  const { value, available } = await readStored(env, spec);
  if (!available) return;
  const latency = Number.isFinite(latencyMs)
    ? Math.max(0, Math.min(MAX_RECORDED_LATENCY_MS, Math.round(latencyMs)))
    : 0;
  const next: StoredProviderTelemetry = {
    ...value,
    attempts: Math.min(1_000_000, value.attempts + 1),
    totalLatencyMs: value.totalLatencyMs + latency,
    maxLatencyMs: Math.max(value.maxLatencyMs, latency),
    lastError: outcome.ok ? null : providerErrorKind(outcome.error ?? 'provider failure'),
    lastErrorAt: outcome.ok ? null : new Date().toISOString(),
  };
  if (outcome.ok) next.successes = Math.min(1_000_000, value.successes + 1);
  else next.failures = Math.min(1_000_000, value.failures + 1);
  try {
    await env.STUDIO_CACHE.put(telemetryKey(spec), JSON.stringify(next), {
      expirationTtl: TELEMETRY_TTL_SECONDS,
    });
  } catch {
    // Diagnostics are optional and must not fail the model request.
  }
}

export async function readProviderTelemetry(
  env: AiEnv,
  spec: ModelSpec
): Promise<ProviderTelemetrySnapshot> {
  const { value, available } = await readStored(env, spec);
  return {
    available,
    attempts: value.attempts,
    failedAttempts: value.failures,
    successfulAttempts: value.successes,
    averageLatencyMs: value.attempts ? Math.round(value.totalLatencyMs / value.attempts) : null,
    maxLatencyMs: value.attempts ? value.maxLatencyMs : null,
    lastError: value.lastError,
    lastErrorAt: value.lastErrorAt,
  };
}
