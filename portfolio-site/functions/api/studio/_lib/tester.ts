import type { StudioEnv } from './session';
import { allowedStudioOrigins, jsonResponse, parseCookies } from './session';
import { checkMutationAllowed, timingSafeEqual } from './security';

export const TESTER_TTL = 30 * 60 * 1000;
export const INVITE_TTL = 24 * 60 * 60 * 1000;
export const TESTER_AI_LIMIT = 10;
const PREFIX = 'studio-tester:';
const COOKIE = 'studio_tester';
export interface TesterInvite {
  id: string; owner: string; label: string; createdAt: number; inviteExpiresAt: number;
  tokenHash: string; reusable?: boolean; parentId?: string; sessionHash?: string; expiresAt?: number; redeemedAt?: number;
  revokedAt?: number; requests: number; busyUntil?: number;
}
export interface TesterSession { id: string; label: string; expiresAt: number; requests: number }
const randomSecret = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, '0')).join('');
export async function testerHash(raw: string): Promise<string> {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw))), b => b.toString(16).padStart(2, '0')).join('');
}
export const testerKey = (id: string) => PREFIX + id;
export function publicInvite(i: TesterInvite) {
  return { id: i.id, label: i.label, reusable: i.reusable, parentId: i.parentId, createdAt: i.createdAt, inviteExpiresAt: i.inviteExpiresAt,
    redeemedAt: i.redeemedAt, expiresAt: i.expiresAt, revokedAt: i.revokedAt, requests: i.requests };
}
export async function newTesterInvite(env: StudioEnv, owner: string, label: string, reusable = false) {
  if (!env.STUDIO_DB) throw new Error('D1 required');
  const now = Date.now(); const id = crypto.randomUUID(); const secret = randomSecret();
  const invite: TesterInvite = { id, owner: owner.toLowerCase(), label, reusable, createdAt: now, inviteExpiresAt: now + INVITE_TTL, tokenHash: await testerHash(secret), requests: 0 };
  await env.STUDIO_DB.prepare('INSERT INTO studio_state (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)').bind(testerKey(id), JSON.stringify(invite)).run();
  return { invite: publicInvite(invite), token: `${id}.${secret}` };
}
export async function listTesterInvites(env: StudioEnv, owner: string) {
  if (!env.STUDIO_DB) throw new Error('D1 required');
  // Expired records contain hashes and labels, not transcripts. Retain at most
  // seven days for owner review, then prune on the next owner list/create action.
  await env.STUDIO_DB.prepare("DELETE FROM studio_state WHERE key LIKE 'studio-tester:%' AND json_extract(value, '$.inviteExpiresAt') < ?").bind(Date.now() - 7 * 86400000).run();
  const rows = await env.STUDIO_DB.prepare("SELECT value FROM studio_state WHERE key LIKE 'studio-tester:%' AND json_extract(value, '$.owner') = ? ORDER BY (json_extract(value, '$.parentId') IS NULL) DESC, json_extract(value, '$.createdAt') DESC LIMIT 1100").bind(owner.toLowerCase()).all<{ value: string }>();
  return rows.results.map(r => publicInvite(JSON.parse(r.value) as TesterInvite));
}
export async function redeemTesterInvite(env: StudioEnv, token: string, name?: string): Promise<{ session: TesterSession; cookie: string } | null> {
  if (!env.STUDIO_DB) return null;
  const match = /^([a-f0-9-]{36})\.([a-f0-9]{64})$/.exec(token); if (!match) return null;
  const [, id, secret] = match; const now = Date.now(); const sessionSecret = randomSecret();
  const parent = await env.STUDIO_DB.prepare('SELECT value FROM studio_state WHERE key = ?').bind(testerKey(id)).first<{ value: string }>();
  const source = parent ? JSON.parse(parent.value) as TesterInvite : null;
  if (source?.reusable) {
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 80 || /[\x00-\x1f\x7f]/.test(name)) return null;
    const childId = crypto.randomUUID();
    const child: TesterInvite = { id: childId, owner: source.owner, label: name.trim(), parentId: id, createdAt: now,
      inviteExpiresAt: source.inviteExpiresAt, redeemedAt: now, expiresAt: now + TESTER_TTL, tokenHash: '', sessionHash: await testerHash(sessionSecret), requests: 0 };
    // Atomic INSERT ... SELECT validates the parent at issuance time, including
    // concurrent revocation/global sign-out. Child credentials never reuse the sharing secret.
    const issued = await env.STUDIO_DB.prepare("INSERT INTO studio_state (key, value, updated_at) SELECT ?, ?, CURRENT_TIMESTAMP FROM studio_state WHERE key = ? AND json_extract(value, '$.tokenHash') = ? AND json_extract(value, '$.owner') = ? AND json_extract(value, '$.reusable') = 1 AND json_extract(value, '$.revokedAt') IS NULL AND json_extract(value, '$.inviteExpiresAt') > ? AND json_extract(value, '$.createdAt') > COALESCE((SELECT CAST(value AS REAL) * 1000 FROM studio_state WHERE key = 'revoked_before'), 0) AND (SELECT COUNT(*) FROM studio_state WHERE key LIKE 'studio-tester:%' AND json_extract(value, '$.parentId') = ?) < 1000 RETURNING key")
      .bind(testerKey(childId), JSON.stringify(child), testerKey(id), await testerHash(secret), (env.STUDIO_OWNER_LOGIN || 'leomabuku').toLowerCase(), now, id).first();
    if (!issued) return null;
    return { session: { id: childId, label: child.label, expiresAt: child.expiresAt!, requests: 0 }, cookie: `${COOKIE}=${childId}.${sessionSecret}; Path=/api/studio/testing; HttpOnly; SameSite=Strict; Max-Age=${TESTER_TTL / 1000}` };
  }
  // One SQL statement makes redemption single-use, even across concurrent edge instances.
  const row = await env.STUDIO_DB.prepare("UPDATE studio_state SET value = json_set(value, '$.redeemedAt', ?, '$.expiresAt', ?, '$.sessionHash', ?), updated_at = CURRENT_TIMESTAMP WHERE key = ? AND json_extract(value, '$.tokenHash') = ? AND json_extract(value, '$.redeemedAt') IS NULL AND json_extract(value, '$.revokedAt') IS NULL AND json_extract(value, '$.inviteExpiresAt') > ? AND json_extract(value, '$.createdAt') > COALESCE((SELECT CAST(value AS REAL) * 1000 FROM studio_state WHERE key = 'revoked_before'), 0) RETURNING value")
    .bind(now, now + TESTER_TTL, await testerHash(sessionSecret), testerKey(id), await testerHash(secret), now).first<{ value: string }>();
  if (!row) return null;
  const invite = JSON.parse(row.value) as TesterInvite;
  return { session: { id, label: invite.label, expiresAt: invite.expiresAt!, requests: invite.requests }, cookie: `${COOKIE}=${id}.${sessionSecret}; Path=/api/studio/testing; HttpOnly; SameSite=Strict; Max-Age=${TESTER_TTL / 1000}` };
}
export async function verifyTesterSession(request: Request, env: StudioEnv): Promise<TesterSession | null> {
  if (!env.STUDIO_DB) return null;
  const raw = parseCookies(request.headers.get('cookie'))[COOKIE] ?? '';
  const match = /^([a-f0-9-]{36})\.([a-f0-9]{64})$/.exec(raw); if (!match) return null;
  try {
    const row = await env.STUDIO_DB.prepare("SELECT value, (SELECT value FROM studio_state WHERE key = 'revoked_before') AS cutoff FROM studio_state WHERE key = ?").bind(testerKey(match[1])).first<{ value: string; cutoff: string | null }>();
    if (!row) return null;
    const i = JSON.parse(row.value) as TesterInvite;
    if (
      i.owner !== (env.STUDIO_OWNER_LOGIN || 'leomabuku').toLowerCase() ||
      i.createdAt <= Number(row.cutoff ?? 0) * 1000 ||
      i.id !== match[1] || !i.redeemedAt || i.revokedAt ||
      !Number.isFinite(i.expiresAt) || i.expiresAt! <= Date.now() ||
      !i.sessionHash || !timingSafeEqual(i.sessionHash, await testerHash(match[2]))
    ) return null;
    if (i.parentId) {
      const parent = await env.STUDIO_DB.prepare('SELECT value FROM studio_state WHERE key = ?').bind(testerKey(i.parentId)).first<{ value: string }>();
      if (!parent) return null;
      const source = JSON.parse(parent.value) as TesterInvite;
      if (!source.reusable || source.revokedAt || source.owner !== i.owner || source.createdAt <= Number(row.cutoff ?? 0) * 1000) return null;
    }
    return { id: i.id, label: i.label, expiresAt: i.expiresAt!, requests: i.requests };
  } catch { return null; } // Fail closed on missing tables or storage failures.
}
export function clearTesterCookie(secure: boolean) { return `${COOKIE}=; Path=/api/studio/testing; HttpOnly; SameSite=Strict; Max-Age=0${secure ? '; Secure' : ''}`; }
export function testerOrigin(request: Request, env: StudioEnv): Response | null {
  const result = checkMutationAllowed({ request, allowedOrigins: allowedStudioOrigins(request, env), publishedOrigin: env.PUBLIC_SITE_ORIGIN });
  return result.ok ? null : jsonResponse({ ok: false, message: result.reason }, 403);
}
export async function guardTester(request: Request, env: StudioEnv) {
  const session = await verifyTesterSession(request, env);
  if (!session) return { ok: false as const, response: jsonResponse({ ok: false, message: 'Testing access has expired or was revoked. Ask Leo for a new invite.' }, 401) };
  const refused = testerOrigin(request, env);
  return refused ? { ok: false as const, response: refused } : { ok: true as const, session };
}
/** Reserve a bounded AI request and one concurrency slot atomically. No chat text is stored. */
export async function reserveTesterAi(env: StudioEnv, id: string): Promise<boolean> {
  if (!env.STUDIO_DB) return false;
  const now = Date.now();
  const row = await env.STUDIO_DB.prepare("UPDATE studio_state SET value = json_set(value, '$.requests', json_extract(value, '$.requests') + 1, '$.busyUntil', ?), updated_at = CURRENT_TIMESTAMP WHERE key = ? AND json_extract(value, '$.revokedAt') IS NULL AND json_extract(value, '$.expiresAt') > ? AND json_extract(value, '$.requests') < ? AND COALESCE(json_extract(value, '$.busyUntil'), 0) <= ? AND json_extract(value, '$.createdAt') > COALESCE((SELECT CAST(value AS REAL) * 1000 FROM studio_state WHERE key = 'revoked_before'), 0) RETURNING value")
    .bind(now + 60000, testerKey(id), now, TESTER_AI_LIMIT, now).first<{ value: string }>();
  return Boolean(row);
}
export async function releaseTesterAi(env: StudioEnv, id: string): Promise<void> {
  await env.STUDIO_DB?.prepare("UPDATE studio_state SET value = json_set(value, '$.busyUntil', 0) WHERE key = ?").bind(testerKey(id)).run();
}
export async function readTesterJson(request: Request, max = 140000): Promise<Record<string, unknown> | null> {
  if (Number(request.headers.get('content-length')) > max) return null;
  // Bound chunked bodies too, rather than allocating an unbounded request.text().
  const reader = request.body?.getReader(); if (!reader) return null;
  try {
    let size = 0;
    const chunks: Uint8Array[] = [];
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > max) { await reader.cancel(); return null; }
      chunks.push(part.value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    const value = JSON.parse(new TextDecoder().decode(bytes));
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch { return null; }
}
