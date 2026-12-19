import { completeChatWithTelemetry, MODEL_CATALOGUE, type AiEnv, type ModelSpec } from './_lib';
import { boundedText } from './_web';
import { getState, putState } from './_memory';
export const REGISTRY_KEY = 'ai-model-registry:v1';
const BASE = 'https://openrouter.ai/api/v1';
const DAY = 86400000;
export interface DiscoveredModel { model: string; name: string; context: number; vision: boolean; created: number; expiresAt?: string; verifiedAt?: string }
export interface RegistrySnapshot {
  checkedAt: string;
  source: string;
  models: DiscoveredModel[];
  blocked: string[];
  expirations: Record<string, string>;
}
/** An absent date means unknown, not immortal. Reject malformed dates instead
 * of guessing. Date-only official expiry is treated as start-of-day UTC. */
export function expiryDate(value: unknown): string | undefined {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:T[0-9:.+-]+Z?)?$/.test(value)) return undefined;
  const day = new Date(value.slice(0, 10));
  if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== value.slice(0, 10)) return undefined;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : undefined;
}
export function freeCandidate(raw: unknown): DiscoveredModel | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, any>;
  // A :free route plus all known price dimensions at zero. A name, a key,
  // marketing copy or a token price alone is never evidence of free invocation.
  if (typeof r.id !== 'string' || !/^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._:-]+:free$/.test(r.id) || r.id.length > 180) return null;
  if (!r.pricing || !['prompt', 'completion'].every(k => r.pricing[k] !== undefined && r.pricing[k] !== null && String(r.pricing[k]).trim() !== '' && Number(r.pricing[k]) === 0)) return null;
  if (Object.values(r.pricing).some(v => v === null || !['number', 'string'].includes(typeof v) || String(v).trim() === '' || !Number.isFinite(Number(v)) || Number(v) !== 0)) return null;
  if (!Array.isArray(r.architecture?.input_modalities) || !r.architecture.input_modalities.includes('text') || !r.architecture?.output_modalities?.includes('text')) return null;
  if (Array.isArray(r.endpoints) && !r.endpoints.includes('/api/v1/chat/completions')) return null;
  const context = Math.floor(Number(r.context_length));
  if (!Number.isFinite(context) || context < 16000 || context > 4000000) return null;
  const expiresAt = expiryDate(r.expiration_date);
  if (r.expiration_date != null && !expiresAt) return null;
  return { model: r.id, name: String(r.name ?? r.id).replace(/[\x00-\x1f<>]/g, '').slice(0, 100), context, vision: r.architecture.input_modalities.includes('image'), created: Number(r.created) || 0, ...(expiresAt ? { expiresAt } : {}) };
}
export function discoveredSpec(model: DiscoveredModel): ModelSpec {
  return { id: `discovered:${model.model}`, label: `OpenRouter · ${model.name}`, provider: 'compatible', baseUrl: BASE, model: model.model,
    free: true, dailyQuota: 50, tier: 2, context: model.context, vision: model.vision, expiresAt: model.expiresAt };
}
function validSnapshot(raw: RegistrySnapshot | null): raw is RegistrySnapshot {
  return Boolean(raw && raw.source === BASE + '/models' && Number.isFinite(Date.parse(raw.checkedAt)) && Array.isArray(raw.models) && raw.models.length <= 50 && Array.isArray(raw.blocked) && raw.expirations && typeof raw.expirations === 'object');
}
export async function registryEnv(env: AiEnv, now = new Date()): Promise<AiEnv> {
  try {
    const snapshot = await getState<RegistrySnapshot>(env, REGISTRY_KEY);
    if (!validSnapshot(snapshot)) return env;
    const fresh = now.getTime() - Date.parse(snapshot.checkedAt) >= 0 && now.getTime() - Date.parse(snapshot.checkedAt) < 72 * 3600000;
    const dynamic = env.AI_MODEL_DISCOVERY === 'true' && fresh ? snapshot.models.filter(m => m.verifiedAt && now.getTime() - Date.parse(m.verifiedAt) >= 0 && now.getTime() - Date.parse(m.verifiedAt) < 7 * DAY && (!m.expiresAt || Date.parse(m.expiresAt) > now.getTime())) : [];
    // Reconstruct safe records instead of trusting a database-supplied endpoint.
    const safe = dynamic.filter(m => /^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._:-]+:free$/.test(m.model) && Number.isFinite(m.context) && m.context >= 16000 && m.context <= 4000000);
    return { ...env, AI_DISCOVERED_MODELS: safe.map(discoveredSpec), AI_REGISTRY_BLOCKED: snapshot.blocked, AI_REGISTRY_EXPIRATIONS: snapshot.expirations, AI_REGISTRY_CHECKED_AT: snapshot.checkedAt };
  } catch { return env; }
}
/** Official catalogue only. No webpage/model output can mutate routing or code.
 * Metadata failures preserve the previous snapshot; 429/auth/network failures
 * are not retirements. At most three tiny public-prompt probes per refresh. */
export async function refreshRegistry(env: AiEnv, now = new Date()): Promise<{ checkedAt?: string; activated: number; candidates: number; skipped?: string }> {
  if (!env.STUDIO_DB || !env.OPENROUTER_API_KEY?.trim()) return { activated: 0, candidates: 0, skipped: 'OpenRouter key and D1 required' };
  const previous = await getState<RegistrySnapshot>(env, REGISTRY_KEY);
  if (validSnapshot(previous) && now.getTime() - Date.parse(previous.checkedAt) < 20 * 3600000) return { checkedAt: previous.checkedAt, activated: previous.models.filter(m => m.verifiedAt).length, candidates: previous.models.length, skipped: 'Checked within 20 hours' };
  const deadline = Date.now() + 60000;
  const rows: any[] = [];
  let complete = false;
  for (let offset = 0; offset < 2500; offset += 500) {
    const response = await fetch(`${BASE}/models?limit=500&offset=${offset}`, { headers: { Authorization: `Bearer ${env.OPENROUTER_API_KEY.trim()}`, Accept: 'application/json' }, redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error(`Official model catalogue HTTP ${response.status}; previous registry retained`);
    const body = JSON.parse(await boundedText(response, 4000000));
    if (!Array.isArray(body.data) || !body.data.length && offset === 0) throw new Error('Empty or invalid model catalogue; previous registry retained');
    rows.push(...body.data);
    if (body.data.length < 500) { complete = true; break; }
  }
  if (!complete) throw new Error('Incomplete model catalogue; previous registry retained');
  // A disappearing model is excluded only after a successful complete official
  // list. This never interprets a probe's 404 or an outage as provider-wide death.
  const watched = [...MODEL_CATALOGUE.filter(m => m.baseUrl === BASE).map(m => m.model), ...(validSnapshot(previous) ? previous.models.map(m => m.model) : [])];
  const blocked: string[] = [];
  const expirations: Record<string, string> = {};
  for (const id of new Set(watched)) {
    const row = rows.find(r => r.id === id);
    const expires = expiryDate(row?.expiration_date);
    if (expires) expirations[id] = expires;
    if (!row || (id.endsWith(':free') && !freeCandidate(row)) || (expires && Date.parse(expires) <= now.getTime())) blocked.push(id);
  }
  const candidates = rows.map(freeCandidate).filter((m): m is DiscoveredModel => Boolean(m) && (!m!.expiresAt || Date.parse(m!.expiresAt) > now.getTime())).sort((a, b) => b.created - a.created).slice(0, 50);
  for (const model of candidates) {
    if (model.expiresAt) expirations[model.model] = model.expiresAt;
    const old = validSnapshot(previous) ? previous.models.find(m => m.model === model.model) : null;
    if (old?.verifiedAt && now.getTime() - Date.parse(old.verifiedAt) >= 0 && now.getTime() - Date.parse(old.verifiedAt) < 7 * DAY && old.context === model.context && old.vision === model.vision) model.verifiedAt = old.verifiedAt;
  }
  let probes = 0;
  if (env.AI_MODEL_DISCOVERY === 'true') for (const model of candidates.filter(m => !m.verifiedAt)) {
    if (probes++ >= 3 || Date.now() >= deadline - 1000) break;
    const answer = await completeChatWithTelemetry(
      env,
      { provider: 'compatible', baseUrl: BASE, key: env.OPENROUTER_API_KEY.trim(), model: model.model, maxTokens: '128' },
      discoveredSpec(model),
      'Connectivity test. Return only a JSON object with reply equal to ready and changes equal to an empty array.',
      [{ role: 'user', content: 'Return the requested JSON.' }],
      [],
      Math.min(12000, deadline - Date.now()),
      { quota: 'none' }
    );
    if (!answer.ok) continue;
    try { const body = JSON.parse(answer.text); if (body.reply === 'ready' && Array.isArray(body.changes) && body.changes.length === 0) model.verifiedAt = now.toISOString(); } catch { /* Unusable JSON output never enables a model. */ }
  }
  const snapshot: RegistrySnapshot = { checkedAt: now.toISOString(), source: BASE + '/models', models: candidates, blocked, expirations };
  await putState(env, REGISTRY_KEY, snapshot);
  await env.STUDIO_DB.prepare('DELETE FROM studio_state WHERE key = ?').bind('ai-model-registry:last-error').run();
  return { checkedAt: snapshot.checkedAt, activated: candidates.filter(m => m.verifiedAt).length, candidates: candidates.length };
}
export function registryContext(env: AiEnv): string {
  const dates = env.AI_REGISTRY_EXPIRATIONS ?? {};
  return `\n\n## Runtime awareness\nCurrent UTC time: ${new Date().toISOString()}. Official OpenRouter model catalogue last checked: ${env.AI_REGISTRY_CHECKED_AT ?? 'not checked'}. Known expiry dates: ${JSON.stringify(dates)}. Unknown dates do not mean a model never expires. Other providers are not automatically catalogued yet. You can request the same shared search, read_page and read_repository tools as every other model, regardless of native browsing support. Checks are point-in-time. Never claim continuous awareness or a model's current availability without evidence.`;
}
