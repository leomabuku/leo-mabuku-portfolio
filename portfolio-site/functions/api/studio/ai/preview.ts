import type { AiEnv } from './_lib';
import { verifyAnySession, jsonResponse } from '../_lib/session';
/** Find the actual Pages check URL for this repository's PR head. Do not invent
 * branch preview URLs or trust a URL supplied by the browser/model. */
export const onRequestGet: PagesFunction<AiEnv> = async ({ request, env }) => {
  if (!await verifyAnySession(request, env)) return jsonResponse({ ok: false, error: 'unauthorized' }, 401);
  const pr = new URL(request.url).searchParams.get('pr') ?? '';
  if (!/^[1-9]\d{0,5}$/.test(pr)) return jsonResponse({ ok: false, message: 'A valid PR number is required.' }, 400);
  if (!env.GITHUB_TOKEN?.trim()) return jsonResponse({ ok: false, message: 'GITHUB_TOKEN is not configured.' }, 503);
  const headers = { Authorization: `Bearer ${env.GITHUB_TOKEN.trim()}`, Accept: 'application/vnd.github+json', 'User-Agent': 'Leo-Studio-Preview' };
  const base = 'https://api.github.com/repos/leomabuku/leo-mabuku-portfolio';
  try {
    const response = await fetch(`${base}/pulls/${pr}`, { headers, redirect: 'manual', signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error();
    const pull = await response.json() as { head?: { sha?: string } };
    const sha = pull.head?.sha;
    if (!sha || !/^[a-f0-9]{40}$/i.test(sha)) throw new Error();
    const checks = await fetch(`${base}/commits/${sha}/check-runs`, { headers, redirect: 'manual', signal: AbortSignal.timeout(8000) });
    if (!checks.ok) throw new Error();
    const body = await checks.json() as { check_runs?: Array<{ name?: string; status?: string; conclusion?: string; output?: { summary?: string } }> };
    const pages = body.check_runs?.find(check => check.name === 'Cloudflare Pages');
    if (pages?.status !== 'completed') return jsonResponse({ ok: true, pending: true, message: 'Cloudflare is still building this PR. Try Preview PR build again shortly.' });
    if (pages.conclusion !== 'success') return jsonResponse({ ok: false, message: 'The Cloudflare PR build did not pass. Open the pull request to review the build errors.' }, 409);
    const url = pages.output?.summary?.match(/https:\/\/[a-z0-9-]+\.leo-mabuku-portfolio\.pages\.dev(?=['"\s<])/i)?.[0];
    if (!url) return jsonResponse({ ok: true, pending: true, message: 'The build passed but its preview URL is not available yet. Open the Cloudflare check on the pull request.' });
    return jsonResponse({ ok: true, url, sha });
  } catch { return jsonResponse({ ok: false, message: 'The PR preview status could not be checked. Open the Cloudflare Pages check on GitHub.' }, 502); }
};
