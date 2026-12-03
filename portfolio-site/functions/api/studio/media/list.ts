import type { StudioEnv } from '../_lib/session';
import { jsonResponse, verifySession } from '../_lib/session';

/**
 * GET /api/studio/media/list
 *
 * The images available to the editor: the original artwork under
 * `public/images/` and everything uploaded through the Studio in
 * `public/uploads/`. Read straight from the GitHub tree rather than bundled, so
 * a fresh upload shows up without a deploy.
 */

interface MediaEnv extends StudioEnv {
  GITHUB_TOKEN?: string;
}

const REPO = 'leomabuku/leo-mabuku-portfolio';
const IMAGE = /\.(?:png|jpe?g|webp|avif|svg)$/i;

interface TreeEntry {
  path: string;
  type: string;
  size?: number;
}

export const onRequestGet: PagesFunction<MediaEnv> = async ({ request, env }) => {
  const session = await verifySession(request, env);
  if (!session) return jsonResponse({ ok: false, error: 'unauthorized' }, 401);

  const token = env.GITHUB_TOKEN?.trim();
  if (!token) return jsonResponse({ ok: true, files: [], message: 'GITHUB_TOKEN is not configured.' });

  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'Leo-Studio-Media',
  };

  const res = await fetch(`https://api.github.com/repos/${REPO}/git/trees/master?recursive=1`, { headers });
  if (!res.ok) {
    return jsonResponse({ ok: false, error: 'github_tree_failed', message: 'Could not list the media library.' }, 502);
  }

  const data = (await res.json()) as { tree?: TreeEntry[] };
  const files = (data.tree ?? [])
    .filter((entry) => entry.type === 'blob' && entry.path.startsWith('portfolio-site/public/'))
    .filter((entry) => IMAGE.test(entry.path))
    .map((entry) => {
      const url = entry.path.replace('portfolio-site/public', '') || '/';
      return {
        url,
        folder: url.startsWith('/uploads/') ? 'uploads' : 'images',
        bytes: entry.size ?? null,
        uploaded: url.startsWith('/uploads/'),
      };
    })
    .sort((a, b) => Number(b.uploaded) - Number(a.uploaded) || a.url.localeCompare(b.url));

  return jsonResponse({ ok: true, count: files.length, files: files.slice(0, 200) });
};
