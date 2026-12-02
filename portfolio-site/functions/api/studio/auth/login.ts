import type { StudioEnv } from '../_lib/session';
import { jsonResponse } from '../_lib/session';

export const onRequestGet: PagesFunction<StudioEnv> = async ({ request, env }) => {
  const clientId = env.GITHUB_CLIENT_ID?.trim();
  if (!clientId) {
    return jsonResponse(
      { ok: false, error: 'not_configured', message: 'GITHUB_CLIENT_ID is not configured.' },
      503
    );
  }

  const url = new URL(request.url);
  const state = crypto.randomUUID();
  const isSecure = url.protocol === 'https:';
  const redirectUri = `${url.origin}/api/studio/auth/callback`;

  const authUrl = new URL('https://github.com/login/oauth/authorize');
  authUrl.searchParams.set('client_id', clientId);
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('scope', 'read:user');
  authUrl.searchParams.set('state', state);

  const secureFlag = isSecure ? '; Secure' : '';
  return new Response(null, {
    status: 302,
    headers: {
      Location: authUrl.toString(),
      'Set-Cookie': `studio_oauth_state=${state}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600${secureFlag}`,
      'Cache-Control': 'no-store',
    },
  });
};
