/**
 * Bearer tokens for the Android app.
 *
 * The web Studio authenticates with a signed cookie. A native app should not:
 *
 *   - it has no browser origin, so the CSRF check that protects the web cannot
 *     apply to it;
 *   - a cookie jar is not secure storage; the app must keep the credential in
 *     the Android Keystore;
 *   - a cookie cannot be sent as an `Authorization` header, which is what every
 *     HTTP client on Android handles well.
 *
 * So the app gets an opaque bearer token, issued once from the normal GitHub
 * sign-in flow, stored hashed, and revocable. Everything else — owner-only
 * identity, expiry, revocation — mirrors the web session, deliberately: two
 * authentication mechanisms that behave the same are easier to reason about
 * than two that differ.
 *
 * Token format: `leo_` + 32 random bytes, base64url. The prefix makes a leaked
 * token recognisable in logs and by GitHub's secret scanning.
 */

import type { StudioEnv, StudioSession } from './session';

export const TOKEN_PREFIX = 'leo_';
/** 90 days. Long enough to be usable, short enough that a forgotten phone expires. */
export const TOKEN_TTL_SECONDS = 60 * 60 * 24 * 90;

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** A fresh token. 256 bits of randomness from the platform CSPRNG. */
export function createToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return `${TOKEN_PREFIX}${base64UrlEncode(bytes)}`;
}

/**
 * The stored form of a token.
 *
 * SHA-256 without a salt is right here, unlike for a password: the input is 256
 * random bits, so there is no dictionary to attack and no rainbow table to
 * precompute. A salt would only stop two identical tokens colliding, which
 * cannot happen.
 */
export async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return base64UrlEncode(new Uint8Array(digest));
}

export interface IssuedToken {
  ok: boolean;
  token?: string;
  expiresAt?: number;
  message: string;
}

export async function issueToken(
  env: StudioEnv,
  session: StudioSession,
  label: string
): Promise<IssuedToken> {
  if (!env.STUDIO_DB) {
    return {
      ok: false,
      message:
        'Signing in on a phone needs the database. Bind STUDIO_DB in Cloudflare Pages → Settings → Functions, then try again.',
    };
  }

  const token = createToken();
  const hash = await hashToken(token);
  const issuedAt = Math.floor(Date.now() / 1000);
  const expiresAt = issuedAt + TOKEN_TTL_SECONDS;
  const cleanLabel = label.trim().slice(0, 60) || 'Android app';

  try {
    await env.STUDIO_DB.prepare(
      'INSERT INTO studio_mobile_tokens (token_hash, label, actor, issued_at, expires_at) VALUES (?, ?, ?, ?, ?)'
    )
      .bind(hash, cleanLabel, session.login, issuedAt, expiresAt)
      .run();
  } catch (error) {
    return {
      ok: false,
      message: `The sign-in could not be stored: ${(error as Error).message.slice(0, 160)}`,
    };
  }

  // The raw token is returned exactly once and never stored anywhere.
  return { ok: true, token, expiresAt, message: 'Signed in. This token is shown once.' };
}

export interface TokenCheck {
  valid: boolean;
  session: StudioSession | null;
  reason?: string;
}

/**
 * Verifies a bearer token.
 *
 * Every failure path returns a plain sentence, because the app shows these
 * directly. A token that is expired says so, rather than sending the user back
 * to a sign-in screen with no explanation.
 */
export async function verifyToken(env: StudioEnv, token: string): Promise<TokenCheck> {
  if (!token.startsWith(TOKEN_PREFIX)) {
    return { valid: false, session: null, reason: 'That is not a Studio token.' };
  }
  if (!env.STUDIO_DB) {
    return { valid: false, session: null, reason: 'The Studio database is not connected.' };
  }

  const hash = await hashToken(token);
  const row = await env.STUDIO_DB.prepare(
    'SELECT actor, issued_at, expires_at, revoked_at FROM studio_mobile_tokens WHERE token_hash = ?'
  )
    .bind(hash)
    .first<{ actor: string; issued_at: number; expires_at: number; revoked_at: number | null }>();

  if (!row) {
    return { valid: false, session: null, reason: 'This sign-in is no longer recognised. Sign in again.' };
  }
  if (row.revoked_at) {
    return { valid: false, session: null, reason: 'This device has been signed out. Sign in again.' };
  }

  const now = Math.floor(Date.now() / 1000);
  if (row.expires_at <= now) {
    return { valid: false, session: null, reason: 'This sign-in has expired. Sign in again.' };
  }

  // Owner-only, checked on every request rather than trusted from the row.
  const allowedOwner = (env.STUDIO_OWNER_LOGIN || 'leomabuku').toLowerCase();
  if (row.actor.toLowerCase() !== allowedOwner) {
    return { valid: false, session: null, reason: 'This account cannot use the Studio.' };
  }

  // Sign out everywhere must reach app tokens too, or revoking a lost phone would
  // only sign out its browser.
  const cutoff = await revocationCutoff(env);
  if (cutoff > 0 && row.issued_at <= cutoff) {
    return { valid: false, session: null, reason: 'This device has been signed out. Sign in again.' };
  }

  // Best-effort last-used stamp: useful for a device list, never load-bearing.
  try {
    await env.STUDIO_DB.prepare('UPDATE studio_mobile_tokens SET last_used_at = ? WHERE token_hash = ?')
      .bind(now, hash)
      .run();
  } catch {
    /* non-fatal */
  }

  return {
    valid: true,
    session: {
      login: row.actor,
      name: row.actor,
      avatarUrl: '',
      iat: row.issued_at,
      exp: row.expires_at,
    },
  };
}

/**
 * The moment before which every session — browser or app — is invalid.
 *
 * Reads the same `studio_state` row as the web session, on purpose: one revoke
 * action has to end a lost phone and a shared laptop together, not just one.
 */
async function revocationCutoff(env: StudioEnv): Promise<number> {
  try {
    const row = await env.STUDIO_DB!.prepare("SELECT value FROM studio_state WHERE key = 'revoked_before'").first<{
      value: string;
    }>();
    const value = Number(row?.value ?? 0);
    return Number.isFinite(value) ? value : 0;
  } catch {
    return 0;
  }
}

/** Ends every app token for this owner. Used by "sign out everywhere". */
export async function revokeAllTokens(env: StudioEnv, at: number): Promise<number> {
  if (!env.STUDIO_DB) return 0;
  try {
    await env.STUDIO_DB.prepare('UPDATE studio_mobile_tokens SET revoked_at = ? WHERE revoked_at IS NULL')
      .bind(at)
      .run();
    return 1;
  } catch {
    return 0;
  }
}

/** Active devices, for a device list Leo can revoke from. */
export async function listTokens(env: StudioEnv): Promise<
  Array<{ label: string; issuedAt: number; expiresAt: number; lastUsedAt: number | null; revoked: boolean }>
> {
  if (!env.STUDIO_DB) return [];
  try {
    const { results } = await env.STUDIO_DB.prepare(
      'SELECT label, issued_at, expires_at, last_used_at, revoked_at FROM studio_mobile_tokens ORDER BY issued_at DESC LIMIT 25'
    ).all<{ label: string; issued_at: number; expires_at: number; last_used_at: number | null; revoked_at: number | null }>();
    return results.map((row) => ({
      label: row.label,
      issuedAt: row.issued_at,
      expiresAt: row.expires_at,
      lastUsedAt: row.last_used_at,
      revoked: Boolean(row.revoked_at),
    }));
  } catch {
    return [];
  }
}
