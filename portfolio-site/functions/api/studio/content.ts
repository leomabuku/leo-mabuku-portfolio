import type { StudioEnv } from './_lib/session';
import { jsonResponse, verifySession } from './_lib/session';
import projects from '../../../src/data/projects.json';
import { notes } from '../../../src/data/notes';

export const onRequestGet: PagesFunction<StudioEnv> = async ({ request, env }) => {
  const session = await verifySession(request, env);
  if (!session) return jsonResponse({ ok: false, error: 'unauthorized' }, 401);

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
