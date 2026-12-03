import type { StudioEnv } from './_lib/session';
import { jsonResponse, unauthorizedMessage, verifyAnySession } from './_lib/session';
import projects from '../../../src/data/projects.json';
import { notes } from '../../../src/data/notes';

export const onRequestGet: PagesFunction<StudioEnv> = async ({ request, env }) => {
  const session = await verifyAnySession(request, env);
  if (!session) {
    // A phone that was signed out or has an expired token must be told which, so
    // the app can send the user to sign-in with a reason instead of a dead screen.
    return jsonResponse({ ok: false, error: 'unauthorized', message: unauthorizedMessage(request, env) }, 401);
  }

  return jsonResponse({
    ok: true,
    projects: projects.map((p) => ({
      slug: p.slug,
      name: p.name,
      status: p.status,
      year: p.year,
      featured: p.featured,
      technologies: p.technologies.slice(0, 5),
      url: `/work/${p.slug}/`,
    })),
    notes,
  });
};
