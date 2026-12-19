import type { StudioEnv } from '../_lib/session';
import { guardMutation, jsonResponse, writeAuditLog } from '../_lib/session';
import { issueToken } from '../_lib/mobile';
import {
  authClientKey,
  MAX_AUTH_ATTEMPTS,
  recentAuthAttempts,
  recordAuthAttempt,
} from '../_lib/auth-rate-limit';

/**
 * GET  /api/studio/auth/token?label=Pixel
 * POST /api/studio/auth/token
 *
 * The Android app's sign-in. Two ways in, because a native app cannot complete a
 * browser redirect and read a cookie:
 *
 * 1. **Native with a custom scheme.** The app opens
 *    `/api/studio/auth/token?label=...` in a Custom Tab. GitHub sign-in runs
 *    normally (the callback issues a web session cookie). The callback then sees
 *    `redirect_to=leo-studio://auth` and, instead of redirecting back into the
 *    Studio, mints a bearer token and redirects to the app with it.
 *
 * 2. **One-time code for a desktop terminal.** `POST` (from the browser, with a
 *    session) returns a short-lived code. The app exchanges that code at
 *    `POST /api/studio/auth/token` with `{ code }`. The token is never in a URL,
 *    a log, or a QR code — only the code is, and it is worthless after one use.
 *
 * Both paths end at the same place: an opaque token, stored hashed, revocable.
 */

const CODE_TTL_SECONDS = 300;

interface TokenEnv extends StudioEnv {
  GITHUB_CLIENT_ID?: string;
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export const onRequestGet: PagesFunction<TokenEnv> = async ({ request, env }) => {
  const url = new URL(request.url);
  const clientId = env.GITHUB_CLIENT_ID?.trim();

  if (!clientId) {
    return jsonResponse(
      { ok: false, error: 'not_configured', message: 'GITHUB_CLIENT_ID is not configured on the server.' },
      503
    );
  }

  // Starting the public OAuth flow also creates a D1 row. Apply the same bounded
  // attempt budget as the callback so this cannot become an unlimited write oracle.
  const clientKey = await authClientKey(request, env);
  if ((await recentAuthAttempts(env, clientKey)) >= MAX_AUTH_ATTEMPTS) {
    return jsonResponse(
      { ok: false, error: 'rate_limited', message: 'Too many sign-in attempts. Wait a few minutes and try again.' },
      429
    );
  }
  await recordAuthAttempt(env, clientKey, 'mobile sign-in started');

  const label = (url.searchParams.get('label') ?? 'Android app').slice(0, 60);
  const state = base64UrlEncode(crypto.getRandomValues(new Uint8Array(24)));

  // The state record carries what the callback needs to finish the job, so the
  // callback does not have to trust anything the app sends it afterwards.
  if (env.STUDIO_DB) {
    const now = Math.floor(Date.now() / 1000);
    // Expired one-time records are not useful and should not accumulate in the
    // shared state table. Cleanup is best effort; the bounded insert below is
    // still the operation that matters.
    try {
      await env.STUDIO_DB.prepare(
        "DELETE FROM studio_state WHERE key LIKE 'mobile_state:%' AND json_extract(value, '$.at') < ?"
      )
        .bind(now - 600)
        .run();
      await env.STUDIO_DB.prepare(
        "DELETE FROM studio_state WHERE key LIKE 'mobile_code:%' AND json_extract(value, '$.at') < ?"
      )
        .bind(now - CODE_TTL_SECONDS)
        .run();
    } catch {
      /* an old row can be consumed and rejected when it is next used */
    }
    try {
      await env.STUDIO_DB.prepare(
        'INSERT INTO studio_state (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP) ' +
          'ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP'
      )
        .bind(`mobile_state:${state}`, JSON.stringify({ label, at: now }))
        .run();
    } catch {
      return jsonResponse(
        {
          ok: false,
          error: 'db_not_configured',
          message: 'Phone sign-in needs the Studio database. Bind STUDIO_DB, then try again.',
        },
        503
      );
    }
  } else {
    return jsonResponse(
      {
        ok: false,
        error: 'db_not_configured',
        message: 'Phone sign-in needs the Studio database. Bind STUDIO_DB, then try again.',
      },
      503
    );
  }

  const authUrl = new URL('https://github.com/login/oauth/authorize');
  authUrl.searchParams.set('client_id', clientId);
  authUrl.searchParams.set('redirect_uri', `${url.origin}/api/studio/auth/callback`);
  authUrl.searchParams.set('scope', 'read:user');
  authUrl.searchParams.set('state', `mobile:${state}`);

  const secure = url.protocol === 'https:';
  return new Response(null, {
    status: 302,
    headers: {
      Location: authUrl.toString(),
      'Set-Cookie': `studio_oauth_state=mobile:${state}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600${
        secure ? '; Secure' : ''
      }`,
      'Cache-Control': 'no-store',
    },
  });
};

/**
 * POST with a browser session: mints a one-time code.
 * POST with `{ code }`: exchanges it for the token.
 */
export const onRequestPost: PagesFunction<TokenEnv> = async ({ request, env }) => {
  let body: { code?: unknown; label?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse({ ok: false, error: 'invalid_json', message: 'The request was not JSON.' }, 400);
  }

  // --- Exchange a one-time code (the app's side) ------------------------------
  if (typeof body.code === 'string' && body.code) {
    if (!env.STUDIO_DB) {
      return jsonResponse({ ok: false, error: 'db_not_configured', message: 'The Studio database is not connected.' }, 503);
    }

    if (!/^[\w-]{1,128}$/.test(body.code)) {
      return jsonResponse({ ok: false, error: 'invalid_code', message: 'That code is not valid. Sign in again.' }, 400);
    }
    const key = `mobile_code:${body.code}`;
    let record: { actor: string; label: string; at: number } | null = null;
    try {
      // DELETE ... RETURNING consumes the code in one SQLite statement. A SELECT
      // followed by DELETE would let two requests both read the same code.
      const row = await env.STUDIO_DB.prepare('DELETE FROM studio_state WHERE key = ? RETURNING value')
        .bind(key)
        .first<{ value: string }>();
      if (row) {
        try {
          const parsed = JSON.parse(row.value) as { actor?: unknown; label?: unknown; at?: unknown };
          if (typeof parsed.actor === 'string' && typeof parsed.at === 'number') {
            record = {
              actor: parsed.actor,
              label: typeof parsed.label === 'string' && parsed.label.trim() ? parsed.label.trim().slice(0, 60) : 'Android app',
              at: parsed.at,
            };
          }
        } catch {
          // A malformed row has already been consumed; treat it as an invalid code.
        }
      }
    } catch {
      return jsonResponse({ ok: false, error: 'exchange_failed', message: 'The code could not be checked. Try again.' }, 502);
    }

    if (!record) {
      return jsonResponse(
        { ok: false, error: 'invalid_code', message: 'That code has already been used or has expired. Sign in again.' },
        400
      );
    }

    if (Math.floor(Date.now() / 1000) - record.at > CODE_TTL_SECONDS) {
      return jsonResponse(
        { ok: false, error: 'expired_code', message: 'That code has expired. Sign in again to get a new one.' },
        400
      );
    }

    const issued = await issueToken(env, { login: record.actor, name: record.actor, avatarUrl: '', exp: 0 }, record.label);
    if (!issued.ok || !issued.token) {
      return jsonResponse({ ok: false, error: 'issue_failed', message: issued.message }, 503);
    }

    await writeAuditLog(env, record.actor, 'auth.mobile_token', record.label, 'Issued via one-time code');
    return jsonResponse({
      ok: true,
      token: issued.token,
      expiresAt: issued.expiresAt,
      message: issued.message,
    });
  }

  // --- Mint a one-time code (the browser's side) ------------------------------
  const guard = await guardMutation(request, env);
  if (!guard.ok) return guard.response;

  if (!env.STUDIO_DB) {
    return jsonResponse({ ok: false, error: 'db_not_configured', message: 'The Studio database is not connected.' }, 503);
  }

  const code = base64UrlEncode(crypto.getRandomValues(new Uint8Array(24)));
  const label = (typeof body.label === 'string' ? body.label : 'Android app').slice(0, 60);

  try {
    await env.STUDIO_DB.prepare(
      'INSERT INTO studio_state (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP) ' +
        'ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP'
    )
      .bind(
        `mobile_code:${code}`,
        JSON.stringify({ actor: guard.session.login, label, at: Math.floor(Date.now() / 1000) })
      )
      .run();
  } catch (error) {
    return jsonResponse(
      { ok: false, error: 'code_failed', message: `The code could not be stored: ${(error as Error).message.slice(0, 120)}` },
      502
    );
  }

  return jsonResponse({
    ok: true,
    code,
    expiresInSeconds: CODE_TTL_SECONDS,
    label,
    message: `Enter this code in the app. It works once and expires in ${Math.floor(CODE_TTL_SECONDS / 60)} minutes.`,
  });
};
