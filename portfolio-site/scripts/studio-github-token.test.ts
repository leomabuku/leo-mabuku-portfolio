/**
 * The publishing credential is checked by asking GitHub, not by looking at
 * whether an environment variable is non-empty.
 *
 * Each test here is a real state a token can be in, and the important assertion
 * is always that the message tells Leo what to do — not that it reports a number.
 */
import { describe, expect, it, vi } from 'vitest';

import { checkPublishingCredentials } from '../functions/api/studio/_lib/github';

const respond = (status: number, body: unknown = {}, headers: Record<string, string> = {}) => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify(body), { status, headers }))
  );
};

describe('publishing credentials', () => {
  it('says which variable is missing when no token is set', async () => {
    const result = await checkPublishingCredentials(undefined);
    expect(result.configured).toBe(false);
    expect(result.message).toContain('GITHUB_TOKEN');
    expect(result.message).toContain('Cloudflare Pages');
  });

  it('recognises a healthy fine-grained token with write access', async () => {
    respond(200, { permissions: { push: true } }, { 'x-oauth-scopes': '' });
    const result = await checkPublishingCredentials('github_pat_abc');
    expect(result.valid).toBe(true);
    expect(result.canPublish).toBe(true);
    expect(result.kind).toBe('fine-grained');
    expect(result.message).toContain('Fine-grained');
  });

  it('warns when a classic token is used instead', async () => {
    respond(200, { permissions: { push: true } }, { 'x-oauth-scopes': 'repo, read:user' });
    const result = await checkPublishingCredentials('ghp_abc');
    expect(result.canPublish).toBe(true);
    // A classic token usually reaches every repository; the message must say so.
    expect(result.kind).toBe('classic');
    expect(result.message).toContain('safer');
  });

  it('reports an expired or revoked token as a failure to publish', async () => {
    respond(401);
    const result = await checkPublishingCredentials('ghp_expired');
    expect(result.configured).toBe(true);
    expect(result.valid).toBe(false);
    expect(result.message).toContain('expired or been revoked');
  });

  it('explains a fine-grained token that was not granted this repository', async () => {
    respond(404);
    const result = await checkPublishingCredentials('github_pat_scoped_elsewhere');
    expect(result.valid).toBe(false);
    expect(result.message).toContain('Repository access');
    expect(result.message).toContain('Contents: Read and write');
  });

  it('catches a valid token that cannot push', async () => {
    respond(200, { permissions: { push: false } }, { 'x-oauth-scopes': '' });
    const result = await checkPublishingCredentials('github_pat_readonly');
    expect(result.valid).toBe(true);
    expect(result.canPublish).toBe(false);
    expect(result.message).toContain('not push');
  });

  it('reports an unreachable GitHub without claiming the token is bad', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('network down');
      })
    );
    const result = await checkPublishingCredentials('github_pat_abc');
    expect(result.configured).toBe(true);
    expect(result.message).toContain('could not be reached');
  });

  it('never echoes the token back to the caller', async () => {
    respond(200, { permissions: { push: true } }, { 'x-oauth-scopes': '' });
    const result = await checkPublishingCredentials('github_pat_secret_value');
    expect(JSON.stringify(result)).not.toContain('secret_value');
  });

  it('never sends the token anywhere except GitHub', async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: unknown) => {
        calls.push(String(input));
        return new Response(JSON.stringify({ permissions: { push: true } }), {
          status: 200,
          headers: { 'x-oauth-scopes': '' },
        });
      })
    );
    await checkPublishingCredentials('github_pat_abc');
    expect(calls.length).toBe(1);
    expect(calls[0].startsWith('https://api.github.com/')).toBe(true);
  });
});
