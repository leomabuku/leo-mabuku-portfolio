import type { StudioEnv } from '../_lib/session';
import { jsonResponse, verifyAnySession } from '../_lib/session';

export const onRequestGet: PagesFunction<StudioEnv> = async ({ request, env }) => {
  const session = await verifyAnySession(request, env);
  if (!session) {
    return jsonResponse({
      authenticated: false,
      configured: Boolean(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET && env.STUDIO_SESSION_SECRET),
    }, 401);
  }
  return jsonResponse({
    authenticated: true,
    user: {
      login: session.login,
      name: session.name,
      avatarUrl: session.avatarUrl,
    },
  });
};
