import type { StudioEnv } from '../_lib/session';
import { guardMutation, jsonResponse, unauthorizedMessage, verifyAnySession } from '../_lib/session';

/**
 * Recommendations: what was suggested, what was decided, and what it did.
 *
 * Every recommendation the assistant produces here is a row, not a paragraph that
 * scrolls away. That is what makes the brief's requirements possible:
 *
 *   - one is dismissed with a reason, and the reason is kept
 *   - one is planned, then implemented, then measured against the period before
 *   - a completed recommendation is not suggested again, because the assistant is
 *     given the list before it writes a new one
 *
 * The measurement is the part that is usually faked, so it is not computed here
 * at all: `measure` returns the metrics recorded at implementation and the note
 * that says whether enough time has passed to compare. The honest answer before
 * that point is "not yet", and that is what it returns.
 *
 * Rows live in `studio_state` under a single key, as an array. The list is small
 * (single digits to tens), always read whole and written whole, and that keeps the
 * schema migration out of a feature that does not need one.
 */

const KEY = 'studio-recommendations:v1';

export type Status = 'open' | 'planned' | 'implemented' | 'dismissed';

export interface Recommendation {
  id: string;
  /** What to do, in one sentence. */
  title: string;
  /** Why: the evidence, as the assistant produced it. */
  evidence?: string;
  /** The mode it came from, and which surface (analytics, assistant, research). */
  source?: string;
  impact?: 'high' | 'medium' | 'low';
  confidence?: 'high' | 'medium' | 'low';
  status: Status;
  /** Why it was dismissed. Required to dismiss: a decision with no reason is lost. */
  reason?: string | null;
  createdAt: string;
  /** Set when Leo plans it. Free text: the steps, the intent. */
  plan?: string | null;
  plannedAt?: string | null;
  /** Set when it ships, with what it was linked to. */
  implementedAt?: string | null;
  linkedChange?: { prUrl?: string | null; prNumber?: number | null; commit?: string | null } | null;
  /**
   * The metric at the moment of implementation, so the result can be measured
   * against it later. Null when nothing measurable was recorded.
   */
  baseline?: { metric: string; period: string; value: number; capturedAt: string } | null;
  /** A note added after measuring: what actually happened. */
  outcome?: string | null;
  measuredAt?: string | null;
}

interface Stored {
  items: Recommendation[];
  updatedAt: string;
}

const MAX_ITEMS = 200;
const STATUSES: Status[] = ['open', 'planned', 'implemented', 'dismissed'];

export function emptyStore(): Stored {
  return { items: [], updatedAt: new Date().toISOString() };
}

/** A stable id that does not need Math.random in a Worker: time plus content. */
function idFor(title: string, now: string): string {
  const seed = `${title.trim().toLowerCase()}|${now}`;
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `rec-${(hash >>> 0).toString(36)}`;
}

async function read(env: StudioEnv): Promise<{ store: Stored; problem: string | null }> {
  const db = env.STUDIO_DB;
  if (!db) return { store: emptyStore(), problem: 'D1 is not bound, so recommendations cannot be stored.' };
  try {
    const row = await db.prepare('SELECT value FROM studio_state WHERE key = ?').bind(KEY).first<{ value?: string }>();
    if (!row?.value) return { store: emptyStore(), problem: null };
    const parsed = JSON.parse(row.value) as Stored;
    return { store: { items: Array.isArray(parsed.items) ? parsed.items : [], updatedAt: parsed.updatedAt ?? '' }, problem: null };
  } catch {
    return { store: emptyStore(), problem: 'The stored recommendations could not be read.' };
  }
}

async function write(env: StudioEnv, store: Stored): Promise<boolean> {
  const db = env.STUDIO_DB;
  if (!db) return false;
  try {
    await db
      .prepare(
        `INSERT INTO studio_state (key, value, updated_at) VALUES (?, ?, datetime('now'))
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
      .bind(KEY, JSON.stringify(store))
      .run();
    return true;
  } catch {
    return false;
  }
}

/**
 * How long a result takes to show.
 *
 * A search change shows in Search Console over weeks; a wording change shows in
 * clicks over days. Comparing the day after shipping measures noise, so the route
 * says "not yet" until enough time has passed, and that threshold is per source.
 */
const SETTLE_DAYS: Record<string, number> = { 'search-console': 28, analytics: 14, default: 14 };

export function daysSince(iso: string | null | undefined, now = new Date()): number | null {
  if (!iso) return null;
  const then = new Date(iso);
  if (Number.isNaN(then.getTime())) return null;
  return Math.floor((now.getTime() - then.getTime()) / 86_400_000);
}

/**
 * What a completed recommendation did, or that it is too early to say.
 *
 * Nothing here invents a result: it reports the baseline, how long ago it shipped,
 * and lets the caller supply the current value from the analytics report. Without
 * a baseline it says the baseline is missing, which is the truthful answer.
 */
export function measure(
  item: Recommendation,
  current: { metric: string; value: number } | null,
  now = new Date()
): {
  ready: boolean;
  daysSinceImplementation: number | null;
  settleDays: number;
  baselineValue: number | null;
  currentValue: number | null;
  changePercent: number | null;
  message: string;
} {
  const settleDays = SETTLE_DAYS[item.source ?? 'default'] ?? SETTLE_DAYS.default;
  const days = daysSince(item.implementedAt, now);

  if (item.status !== 'implemented') {
    return {
      ready: false,
      daysSinceImplementation: days,
      settleDays,
      baselineValue: item.baseline?.value ?? null,
      currentValue: null,
      changePercent: null,
      message: 'Nothing to measure until this is implemented.',
    };
  }

  if (!item.baseline) {
    return {
      ready: false,
      daysSinceImplementation: days,
      settleDays,
      baselineValue: null,
      currentValue: null,
      changePercent: null,
      message:
        'No baseline was recorded when this shipped, so the result cannot be measured honestly. Record the number at implementation next time.',
    };
  }

  if (days !== null && days < settleDays) {
    return {
      ready: false,
      daysSinceImplementation: days,
      settleDays,
      baselineValue: item.baseline.value,
      currentValue: null,
      changePercent: null,
      message: `Too early to measure: ${days} of ${settleDays} days. Comparing before that measures noise.`,
    };
  }

  if (!current) {
    return {
      ready: false,
      daysSinceImplementation: days,
      settleDays,
      baselineValue: item.baseline.value,
      currentValue: null,
      changePercent: null,
      message: 'Enough time has passed, but no current value was supplied for comparison.',
    };
  }

  const changePercent =
    item.baseline.value === 0 ? null : Math.round(((current.value - item.baseline.value) / item.baseline.value) * 1000) / 10;

  return {
    ready: true,
    daysSinceImplementation: days,
    settleDays,
    baselineValue: item.baseline.value,
    currentValue: current.value,
    changePercent,
    message:
      changePercent === null
        ? `Baseline was zero, so no percentage is meaningful; it is now ${current.value}.`
        : `${item.baseline.metric}: ${item.baseline.value} → ${current.value} (${changePercent > 0 ? '+' : ''}${changePercent}%).`,
  };
}

/** Adds a batch from the assistant, skipping anything already decided. */
export function addMany(
  store: Stored,
  incoming: unknown,
  now = new Date()
): { added: Recommendation[]; skipped: Array<{ title: string; why: string }> } {
  const added: Recommendation[] = [];
  const skipped: Array<{ title: string; why: string }> = [];
  const list = Array.isArray(incoming) ? incoming : [];
  const stamp = now.toISOString();

  for (const raw of list.slice(0, 20)) {
    if (!raw || typeof raw !== 'object') continue;
    const entry = raw as Record<string, unknown>;
    const title = typeof entry.title === 'string' ? entry.title.trim().slice(0, 240) : '';
    if (!title) continue;

    // The same recommendation, already completed or dismissed, must not come back
    // as a fresh idea. Matching is on the title, which is why titles are phrased
    // as the action rather than the topic.
    const norm = title.toLowerCase();
    const existing = store.items.find((item) => item.title.trim().toLowerCase() === norm);
    if (existing) {
      skipped.push({ title, why: `already ${existing.status}` });
      continue;
    }
    if (added.some((item) => item.title.trim().toLowerCase() === norm)) {
      skipped.push({ title, why: 'duplicated in this batch' });
      continue;
    }

    added.push({
      id: idFor(title, `${stamp}${added.length}`),
      title,
      evidence: typeof entry.evidence === 'string' ? entry.evidence.slice(0, 1200) : undefined,
      source: typeof entry.source === 'string' ? entry.source.slice(0, 60) : 'assistant',
      impact: entry.impact === 'high' || entry.impact === 'low' ? entry.impact : 'medium',
      confidence: entry.confidence === 'high' || entry.confidence === 'low' ? entry.confidence : 'medium',
      status: 'open',
      reason: null,
      createdAt: stamp,
      plan: null,
      plannedAt: null,
      implementedAt: null,
      linkedChange: null,
      baseline: null,
      outcome: null,
      measuredAt: null,
    });
  }

  return { added, skipped };
}

/** Applies one decision, and refuses the ones that would lose information. */
export function decide(
  store: Stored,
  input: { id?: unknown; action?: unknown; reason?: unknown; plan?: unknown; linkedChange?: unknown; baseline?: unknown; outcome?: unknown },
  now = new Date()
): { ok: true; item: Recommendation } | { ok: false; error: string; message: string } {
  const id = typeof input.id === 'string' ? input.id : '';
  const item = store.items.find((entry) => entry.id === id);
  if (!item) return { ok: false, error: 'not_found', message: 'That recommendation no longer exists.' };

  const action = String(input.action ?? '');
  const stamp = now.toISOString();

  switch (action) {
    case 'dismiss': {
      const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
      // A dismissal with no reason is a decision nobody can review later.
      if (reason.length < 3) {
        return { ok: false, error: 'reason_required', message: 'Say why this is being dismissed, so the reason is not lost.' };
      }
      item.status = 'dismissed';
      item.reason = reason.slice(0, 600);
      return { ok: true, item };
    }
    case 'reopen': {
      item.status = 'open';
      item.reason = null;
      return { ok: true, item };
    }
    case 'plan': {
      const plan = typeof input.plan === 'string' ? input.plan.trim() : '';
      if (plan.length < 3) {
        return { ok: false, error: 'plan_required', message: 'Write the steps for this plan before marking it planned.' };
      }
      item.status = 'planned';
      item.plan = plan.slice(0, 4000);
      item.plannedAt = stamp;
      return { ok: true, item };
    }
    case 'implement': {
      if (item.status === 'dismissed') {
        return { ok: false, error: 'dismissed', message: 'Reopen it before marking it implemented.' };
      }
      const linked = input.linkedChange && typeof input.linkedChange === 'object' ? (input.linkedChange as Record<string, unknown>) : null;
      item.status = 'implemented';
      item.implementedAt = stamp;
      item.linkedChange = linked
        ? {
            prUrl: typeof linked.prUrl === 'string' ? linked.prUrl : null,
            prNumber: typeof linked.prNumber === 'number' ? linked.prNumber : null,
            commit: typeof linked.commit === 'string' ? linked.commit : null,
          }
        : null;

      const baseline = input.baseline && typeof input.baseline === 'object' ? (input.baseline as Record<string, unknown>) : null;
      item.baseline =
        baseline && typeof baseline.metric === 'string' && typeof baseline.value === 'number' && Number.isFinite(baseline.value)
          ? {
              metric: baseline.metric.slice(0, 80),
              period: typeof baseline.period === 'string' ? baseline.period.slice(0, 40) : '',
              value: baseline.value,
              capturedAt: stamp,
            }
          : null;
      return { ok: true, item };
    }
    case 'record-outcome': {
      const outcome = typeof input.outcome === 'string' ? input.outcome.trim() : '';
      if (outcome.length < 3) {
        return { ok: false, error: 'outcome_required', message: 'Write what happened before recording an outcome.' };
      }
      item.outcome = outcome.slice(0, 1200);
      item.measuredAt = stamp;
      return { ok: true, item };
    }
    default:
      return { ok: false, error: 'unknown_action', message: `Unknown action: ${action || 'none'}.` };
  }
}

/** Newest first, open before decided, so the list leads with what needs a decision. */
export function order(store: Stored): Recommendation[] {
  const rank: Record<Status, number> = { open: 0, planned: 1, implemented: 2, dismissed: 3 };
  return [...store.items].sort((a, b) => rank[a.status] - rank[b.status] || b.createdAt.localeCompare(a.createdAt));
}

/** Counts, so the panel can show its own state without walking the list. */
export function summary(store: Stored): Record<Status, number> {
  const out: Record<Status, number> = { open: 0, planned: 0, implemented: 0, dismissed: 0 };
  for (const item of store.items) out[item.status] += 1;
  return out;
}

export interface RecommendationOverviewCounts {
  open: number;
  due: number;
  problem: string | null;
}

/**
 * The two recommendation facts Overview needs, read from the same store as the
 * recommendations API. There is no `studio_recommendations` table: keeping this
 * in one module prevents the dashboard from drifting to a different data model.
 */
export async function getOverviewCounts(env: StudioEnv, now = new Date()): Promise<RecommendationOverviewCounts> {
  const { store, problem } = await read(env);
  const cutoff = now.getTime() - 7 * 86_400_000;
  let due = 0;
  for (const item of store.items) {
    const implementedAt = item.implementedAt ? Date.parse(item.implementedAt) : Number.NaN;
    if (
      item.status === 'implemented' &&
      (item.outcome === null || item.outcome === undefined) &&
      Number.isFinite(implementedAt) &&
      implementedAt <= cutoff
    ) {
      due += 1;
    }
  }
  return {
    open: store.items.filter((item) => item.status === 'open' || item.status === 'planned').length,
    due,
    problem,
  };
}

export async function onRequestGet(context: { request: Request; env: StudioEnv }): Promise<Response> {
  const { request, env } = context;
  const session = await verifyAnySession(request, env);
  if (!session) return jsonResponse({ ok: false, error: 'unauthorized', message: unauthorizedMessage(request, env) }, 401);

  const { store, problem } = await read(env);
  const url = new URL(request.url);
  const id = url.searchParams.get('measure');

  if (id) {
    const item = store.items.find((entry) => entry.id === id);
    if (!item) return jsonResponse({ ok: false, error: 'not_found' }, 404);
    // No current value is fetched here: this route has no analytics window of its
    // own, and inventing one would be inventing the result.
    return jsonResponse({ ok: true, measurement: measure(item, null) });
  }

  return jsonResponse({
    ok: true,
    items: order(store),
    summary: summary(store),
    updatedAt: store.updatedAt,
    problem,
  });
}

export async function onRequestPost(context: { request: Request; env: StudioEnv }): Promise<Response> {
  const { request, env } = context;
  const guard = await guardMutation(request, env);
  if (!guard.ok) return guard.response;

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonResponse({ ok: false, error: 'invalid_json' }, 400);
  }

  const { store, problem } = await read(env);
  if (problem) return jsonResponse({ ok: false, error: 'store_unavailable', message: problem }, 503);

  const operation = String(body.operation ?? 'add');

  if (operation === 'add') {
    const { added, skipped } = addMany(store, body.items);
    if (added.length === 0) {
      return jsonResponse({ ok: true, added: [], skipped, items: order(store), summary: summary(store) });
    }
    store.items = [...store.items, ...added].slice(-MAX_ITEMS);
    store.updatedAt = new Date().toISOString();
    const saved = await write(env, store);
    if (!saved) {
      return jsonResponse({ ok: false, error: 'save_failed', message: 'The recommendation could not be saved.' }, 500);
    }
    return jsonResponse({ ok: true, added, skipped, items: order(store), summary: summary(store) });
  }

  const result = decide(store, body);
  if (!result.ok) {
    return jsonResponse({ ok: false, error: result.error, message: result.message }, 400);
  }
  store.updatedAt = new Date().toISOString();
  const saved = await write(env, store);
  if (!saved) {
    return jsonResponse({ ok: false, error: 'save_failed', message: 'The change could not be saved.' }, 500);
  }
  return jsonResponse({ ok: true, item: result.item, items: order(store), summary: summary(store) });
}

export { STATUSES };
