import type { StudioEnv } from '../_lib/session';
import { jsonResponse, unauthorizedMessage, verifyAnySession } from '../_lib/session';
import { buildUsageIndex, usageFor } from './_usage';

/**
 * GET /api/studio/media/list
 *
 * The images available to the editor: everything in the R2 bucket, plus the
 * original artwork under `public/images/` and any older GitHub uploads. R2 items
 * come first because they are the newest.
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

export interface MediaFile {
  url: string;
  folder: 'r2' | 'uploads' | 'images';
  bytes: number | null;
  uploaded: boolean;
  /** Places on the public site that reference this image. */
  usedIn: Array<{ where: string; file: string; pages: string[] }>;
  /** True when nothing on the site points at it. */
  unused: boolean;
  /** Only uploads can be deleted from the Studio; repository art cannot. */
  deletable: boolean;
}

export const onRequestGet: PagesFunction<MediaEnv> = async ({ request, env }) => {
  const session = await verifyAnySession(request, env);
  if (!session) {
    // A phone that was signed out or has an expired token must be told which, so
    // the app can send the user to sign-in with a reason instead of a dead screen.
    return jsonResponse({ ok: false, error: 'unauthorized', message: unauthorizedMessage(request, env) }, 401);
  }

  const files: MediaFile[] = [];
  const notes: string[] = [];

  // R2: the current home for uploads.
  if (env.STUDIO_MEDIA) {
    try {
      const listed = await env.STUDIO_MEDIA.list({ limit: 200 });
      for (const object of listed.objects) {
        if (!IMAGE.test(object.key)) continue;
        files.push({ url: `/uploads/${object.key}`, folder: 'r2', bytes: object.size, uploaded: true });
      }
    } catch (error) {
      notes.push(`R2 list failed: ${(error as Error)?.message ?? 'unknown'}`);
    }
  }

  // The repository: the original artwork, and uploads from before R2.
  const token = env.GITHUB_TOKEN?.trim();
  if (token) {
    const res = await fetch(`https://api.github.com/repos/${REPO}/git/trees/master?recursive=1`, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'Leo-Studio-Media',
      },
    });
    if (res.ok) {
      const data = (await res.json()) as { tree?: TreeEntry[] };
      for (const entry of data.tree ?? []) {
        if (entry.type !== 'blob' || !entry.path.startsWith('portfolio-site/public/')) continue;
        if (!IMAGE.test(entry.path)) continue;
        const url = entry.path.replace('portfolio-site/public', '');
        if (files.some((file) => file.url === url)) continue;
        files.push({
          url,
          folder: url.startsWith('/uploads/') ? 'uploads' : 'images',
          bytes: entry.size ?? null,
          uploaded: url.startsWith('/uploads/'),
        });
      }
    } else {
      notes.push('Repository images could not be listed, so this shows uploads only.');
    }
  }

  files.sort((a, b) => Number(b.uploaded) - Number(a.uploaded) || a.url.localeCompare(b.url));

  // Usage is computed from the content files, so an image the editor has not
  // published yet still shows as unused, and one used anywhere is never offered
  // for silent deletion.
  const index = buildUsageIndex();
  const enriched: MediaFile[] = files.map((file) => {
    const usedIn = usageFor(index, file.url);
    return {
      ...file,
      usedIn,
      unused: usedIn.length === 0,
      deletable: file.url.startsWith('/uploads/'),
    };
  });

  return jsonResponse({
    ok: true,
    count: enriched.length,
    storage: env.STUDIO_MEDIA ? 'r2' : token ? 'github' : 'none',
    files: enriched.slice(0, 200),
    unusedCount: enriched.filter((file) => file.unused && file.deletable).length,
    note: notes.length ? notes.join(' ') : undefined,
  });
};
