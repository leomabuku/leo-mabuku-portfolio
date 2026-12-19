import type { StudioEnv } from './session';
import { writeAuditLog } from './session';

/** Shared, best-effort throttling for public OAuth entry points. */
export const MAX_AUTH_ATTEMPTS = 20;
export const AUTH_WINDOW_MINUTES = 10;

function clientAddress(request: Request): string {
  return (
    request.headers.get('cf-connecting-ip') ??
    request.headers.get('x-forwarded-for') ??
    'unknown'
  )
    .trim()
    .slice(0, 512) || 'unknown';
}

/**
 * A daily, server-salted identifier for rate limiting. Raw addresses must not
 * be written to the audit table: the hash rotates daily and the salt is a
 * secret already required by the owner session configuration.
 */
export async function authClientKey(request: Request, env: StudioEnv): Promise<string> {
  const day = new Date().toISOString().slice(0, 10);
  const salt =
    env.STUDIO_SESSION_SECRET?.trim() ||
    env.GITHUB_CLIENT_SECRET?.trim() ||
    // This fallback only applies to an incompletely configured deployment. The
    // normal callback requires STUDIO_SESSION_SECRET before it can sign in.
    'leo-studio-auth-rate-limit';
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`${salt}|${day}|${clientAddress(request)}`)
  );
  const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `sha256:${hex}`;
}

/** D1 failures deliberately fail open; the signature and owner checks remain. */
export async function recentAuthAttempts(
  env: StudioEnv,
  clientKey: string,
  action = 'auth.attempt'
): Promise<number> {
  if (!env.STUDIO_DB) return 0;
  try {
    const row = await env.STUDIO_DB.prepare(
      'SELECT COUNT(*) AS n FROM studio_audit_logs WHERE action = ? AND target = ? ' +
        "AND created_at >= datetime('now', ?)"
    )
      .bind(action, clientKey, `-${AUTH_WINDOW_MINUTES} minutes`)
      .first<{ n: number }>();
    return Number(row?.n ?? 0);
  } catch {
    return 0;
  }
}

export async function recordAuthAttempt(
  env: StudioEnv,
  clientKey: string,
  detail: string,
  action = 'auth.attempt'
): Promise<void> {
  await writeAuditLog(env, 'anonymous', action, clientKey, detail);
}
