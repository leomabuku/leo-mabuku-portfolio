/**
 * GitHub publishing credentials, checked by use rather than by presence.
 *
 * The Studio has said "GitHub is configured" whenever `GITHUB_TOKEN` existed,
 * which is not the same as GitHub accepting it. A token can be expired, revoked,
 * scoped to another repository, or read-only, and every one of those looks
 * identical from an `if (env.GITHUB_TOKEN)`.
 *
 * `checkPublishingCredentials` asks GitHub itself, and distinguishes the cases
 * that need different fixes:
 *
 *   401 — the token is not valid at all (expired, revoked, mistyped)
 *   403 — valid, but not allowed to write to this repository
 *   404 — valid, but it cannot see this repository, usually because a
 *         fine-grained token was not granted access to it
 */

export const REPO = 'leomabuku/leo-mabuku-portfolio';
export const BRANCH = 'master';

export interface CredentialCheck {
  configured: boolean;
  valid: boolean;
  canPublish: boolean;
  /** How the token is scoped, when GitHub tells us. */
  kind: 'fine-grained' | 'classic' | 'app' | 'unknown';
  status: number | null;
  /** One sentence a person can act on. */
  message: string;
}

const TIMEOUT_MS = 5000;

export async function checkPublishingCredentials(token: string | undefined): Promise<CredentialCheck> {
  if (!token?.trim()) {
    return {
      configured: false,
      valid: false,
      canPublish: false,
      kind: 'unknown',
      status: null,
      message:
        'GITHUB_TOKEN is not set on this deployment. Add it in Cloudflare Pages → Settings → Variables and Secrets, then redeploy.',
    };
  }

  const headers = {
    Authorization: `Bearer ${token.trim()}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'Leo-Studio-Health',
    'X-GitHub-Api-Version': '2022-11-28',
  };

  let response: Response;
  try {
    response = await fetch(`https://api.github.com/repos/${REPO}`, {
      headers,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return {
      configured: true,
      valid: false,
      canPublish: false,
      kind: 'unknown',
      status: null,
      message: 'GitHub could not be reached from Cloudflare. Publishing will fail until it can be.',
    };
  }

  // A fine-grained token reports no OAuth scopes; a classic one reports its scope
  // list. This is the only reliable way to tell them apart from a response.
  const scopes = response.headers.get('x-oauth-scopes');
  const kind: CredentialCheck['kind'] =
    scopes === null ? 'unknown' : scopes.trim() === '' ? 'fine-grained' : 'classic';

  if (response.status === 401) {
    return {
      configured: true,
      valid: false,
      canPublish: false,
      kind,
      status: 401,
      message:
        'GitHub rejected the token. It has expired or been revoked, so publishing and uploads are failing.',
    };
  }

  if (response.status === 404) {
    return {
      configured: true,
      valid: false,
      canPublish: false,
      kind,
      status: 404,
      message:
        'The token cannot see this repository. A fine-grained token needs Repository access set to this repository, with Contents: Read and write.',
    };
  }

  if (response.status === 403) {
    return {
      configured: true,
      valid: true,
      canPublish: false,
      kind,
      status: 403,
      message: 'The token is valid but not allowed to write to this repository.',
    };
  }

  if (!response.ok) {
    return {
      configured: true,
      valid: false,
      canPublish: false,
      kind,
      status: response.status,
      message: `GitHub answered ${response.status} while checking the token, which is not a permissions answer. Try again shortly.`,
    };
  }

  const repo = (await response.json().catch(() => null)) as { permissions?: { push?: boolean } } | null;
  const canPush = repo?.permissions?.push;

  if (canPush === false) {
    return {
      configured: true,
      valid: true,
      canPublish: false,
      kind,
      status: 200,
      message:
        'The token can read this repository but not push to it. Publishing needs Contents: Read and write.',
    };
  }

  return {
    configured: true,
    valid: true,
    canPublish: true,
    kind,
    status: 200,
    message:
      kind === 'fine-grained'
        ? 'Fine-grained token, this repository only, with write access.'
        : kind === 'classic'
          ? 'A classic token with write access. A fine-grained token limited to this repository would be safer.'
          : 'Token accepted by GitHub with write access.',
  };
}
