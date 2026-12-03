import type { StudioEnv } from '../_lib/session';
import { jsonResponse, verifySession, writeAuditLog } from '../_lib/session';

/**
 * POST /api/studio/media/upload
 *
 * Puts an image into `public/uploads/` on GitHub and returns the public path, so
 * the Site Editor can swap the hero portrait from a phone without a terminal.
 *
 * Images go to `uploads/` rather than being committed over an existing artwork
 * file: a phone photo is 2 to 6 MB, and rewriting `/images/portrait.webp` with it
 * would bloat the repository permanently, because the old blob stays in history.
 * The uploads folder is the replaceable layer, and the original artwork is kept.
 *
 * Body: { filename, data (base64, data: prefix allowed), section? }
 */

interface MediaEnv extends StudioEnv {
  GITHUB_TOKEN?: string;
}

const REPO = 'leomabuku/leo-mabuku-portfolio';
const BRANCH = 'master';
const UPLOAD_DIR = 'portfolio-site/public/uploads';

/** 4 MB decoded: a generous phone photo, well inside Cloudflare's request limit. */
const MAX_BYTES = 4 * 1024 * 1024;

const ALLOWED: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/avif': 'avif',
};

function ghHeaders(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'Leo-Studio-Media',
    'Content-Type': 'application/json',
  };
}

/** kebab-case ascii, no leading dots, always ending in the sniffed extension. */
function safeName(input: string, ext: string): string {
  const base = input
    .replace(/\.[a-z0-9]+$/i, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  const stamp = new Date().toISOString().slice(0, 10);
  return `${base || 'upload'}-${stamp}.${ext}`;
}

/** Reads the real image type from the bytes instead of trusting a filename. */
function sniff(bytes: Uint8Array): string | null {
  if (bytes.length < 12) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  if (bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return 'image/webp';
  const head = String.fromCharCode(...bytes.slice(4, 12));
  if (head.startsWith('ftypavif') || head.startsWith('ftypavis')) return 'image/avif';
  return null;
}

function decodeBase64(input: string): Uint8Array | null {
  try {
    const binary = atob(input);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

function encodeBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export const onRequestPost: PagesFunction<MediaEnv> = async ({ request, env }) => {
  const session = await verifySession(request, env);
  if (!session) return jsonResponse({ ok: false, error: 'unauthorized' }, 401);

  const token = env.GITHUB_TOKEN?.trim();
  if (!token) {
    return jsonResponse(
      { ok: false, error: 'not_configured', message: 'GITHUB_TOKEN is not configured in Cloudflare Pages.' },
      503
    );
  }

  let body: { filename?: unknown; data?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse({ ok: false, error: 'invalid_json' }, 400);
  }

  const raw = typeof body.data === 'string' ? body.data.replace(/^data:[^;]+;base64,/, '') : '';
  if (!raw) return jsonResponse({ ok: false, error: 'missing_data', message: 'No image data was sent.' }, 400);

  const bytes = decodeBase64(raw);
  if (!bytes) return jsonResponse({ ok: false, error: 'bad_base64', message: 'That image could not be decoded.' }, 400);

  if (bytes.length > MAX_BYTES) {
    return jsonResponse(
      {
        ok: false,
        error: 'too_large',
        message: `That image is ${(bytes.length / 1024 / 1024).toFixed(1)} MB and the limit is 4 MB, so the site still loads fast on a phone. Take a smaller photo or use a resized copy.`,
      },
      413
    );
  }

  const sniffed = sniff(bytes);
  if (!sniffed || !ALLOWED[sniffed]) {
    return jsonResponse(
      {
        ok: false,
        error: 'unsupported_type',
        message: 'Only JPEG, PNG, WebP or AVIF images can be uploaded. Phone photos are JPEG and screenshots are PNG, so both work.',
      },
      415
    );
  }

  const filename = safeName(typeof body.filename === 'string' ? body.filename : 'upload', ALLOWED[sniffed]);
  const path = `${UPLOAD_DIR}/${filename}`;
  const publicPath = `/uploads/${filename}`;
  const headers = ghHeaders(token);

  // If the generated name already exists, GitHub needs its current sha to replace it.
  let sha: string | undefined;
  const existing = await fetch(`https://api.github.com/repos/${REPO}/contents/${path}?ref=${BRANCH}`, { headers });
  if (existing.ok) {
    const found = (await existing.json().catch(() => null)) as { sha?: string } | null;
    sha = found?.sha;
  }

  const upload = await fetch(`https://api.github.com/repos/${REPO}/contents/${path}`, {
    method: 'PUT',
    headers,
    body: JSON.stringify({
      message: `media: add ${filename} from Leo Studio`,
      content: encodeBase64(bytes),
      branch: BRANCH,
      ...(sha ? { sha } : {}),
    }),
  });

  if (!upload.ok) {
    const detail = await upload.text().catch(() => '');
    return jsonResponse(
      {
        ok: false,
        error: 'github_upload_failed',
        message: 'GitHub rejected the upload. Check that GITHUB_TOKEN still has Contents: Read and write.',
        detail: detail.slice(0, 300),
      },
      502
    );
  }

  const result = (await upload.json().catch(() => null)) as { commit?: { sha?: string } } | null;

  await writeAuditLog(env, session.login, 'media.upload', path, `${Math.round(bytes.length / 1024)} KB`).catch(
    () => undefined
  );

  return jsonResponse({
    ok: true,
    path,
    // Public site path, ready to paste into the hero or any other image field.
    url: publicPath,
    bytes: bytes.length,
    type: sniffed,
    commit: result?.commit?.sha ?? null,
    note: 'Cloudflare Pages publishes this image on the next build, within a minute or two.',
  });
};
