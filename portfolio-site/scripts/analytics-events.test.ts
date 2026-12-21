/**
 * The event model and what the tracker does with it.
 *
 * Two things are being tested, and they are different in kind:
 *
 * - the classification rules in `src/lib/events.ts`, which decide what a visit is
 *   called. These are pure functions, and the honesty of every later report
 *   depends on them: "unknown" must never quietly become "direct".
 * - the endpoint, which must store exactly what it says it stores. It is the one
 *   place a browser writes to the analytics table, so it is where a made-up
 *   metric or an over-long free-text field would get in.
 */
import { describe, expect, it } from 'vitest';

import {
  ACQUISITION_SOURCES,
  EVENT_TYPES,
  classifySource,
  isEventType,
  pageEventFor,
  platformFor,
} from '../src/lib/events';
import { onRequestPost as trackPost } from '../functions/api/track';

/* ------------------------------ classification --------------------------- */

describe('what a visit is called', () => {
  it('recognises a search engine, including country domains', () => {
    expect(classifySource({ referrerHost: 'www.google.com' })).toMatchObject({ source: 'search' });
    expect(classifySource({ referrerHost: 'google.co.uk' })).toMatchObject({ source: 'search' });
    expect(classifySource({ referrerHost: 'duckduckgo.com' })).toMatchObject({ source: 'search' });
    expect(classifySource({ referrerHost: 'www.bing.com' })).toMatchObject({ source: 'search' });
  });

  it('names the social platform rather than just "social"', () => {
    expect(classifySource({ referrerHost: 'www.linkedin.com' })).toEqual({
      source: 'social',
      platform: 'LinkedIn',
    });
    expect(classifySource({ referrerHost: 'lnkd.in' })).toEqual({ source: 'social', platform: 'LinkedIn' });
    expect(classifySource({ referrerHost: 'github.com' })).toEqual({ source: 'social', platform: 'GitHub' });
    expect(classifySource({ referrerHost: 't.co' })).toEqual({ source: 'social', platform: 'X' });
  });

  it('calls anything else a referral, without guessing what it is', () => {
    expect(classifySource({ referrerHost: 'news.ycombinator.com' })).toEqual({
      source: 'referral',
      platform: null,
    });
  });

  it('never turns a missing referrer into "direct"', () => {
    // The whole point: a stripped referrer and a typed address look identical,
    // so calling it direct would be inventing an origin.
    expect(classifySource({ referrerHost: null })).toEqual({ source: 'unknown', platform: null });
    expect(classifySource({ referrerHost: '' })).toEqual({ source: 'unknown', platform: null });
  });

  it('treats this site as internal navigation', () => {
    expect(classifySource({ referrerHost: 'leomabuku.me' })).toEqual({ source: 'internal', platform: null });
    expect(classifySource({ referrerHost: 'www.leomabuku.me' })).toEqual({ source: 'internal', platform: null });
  });

  it('lets an explicit campaign marker win, because it is the site’s own', () => {
    expect(
      classifySource({ referrerHost: 'www.google.com', utmSource: 'newsletter', utmMedium: 'email' })
    ).toEqual({ source: 'campaign', platform: 'newsletter' });
  });

  it('only ever answers with a source it declares', () => {
    const answers = [
      null,
      'google.com',
      'linkedin.com',
      'example.org',
      'leomabuku.me',
    ].map((host) => classifySource({ referrerHost: host }).source);
    for (const answer of answers) expect(ACQUISITION_SOURCES).toContain(answer);
  });

  it('does not match a lookalike domain as a platform', () => {
    // "notlinkedin.com" ends with "linkedin.com" only if the match ignores the
    // dot boundary; it must not.
    expect(platformFor('notlinkedin.com')).toBeNull();
    expect(classifySource({ referrerHost: 'notlinkedin.com' }).source).toBe('referral');
  });
});

describe('page loads', () => {
  it('recognises a project page and takes the slug', () => {
    expect(pageEventFor('/work/tongalang/')).toEqual({ event: 'project_view', target: 'tongalang' });
  });

  it('recognises an article page and takes the slug', () => {
    expect(pageEventFor('/notes/from-an-idea-to-tongalang/')).toEqual({
      event: 'article_view',
      target: 'from-an-idea-to-tongalang',
    });
  });

  it('treats everything else as a page view', () => {
    expect(pageEventFor('/')).toEqual({ event: 'page_view', target: null });
    expect(pageEventFor('/notes/')).toEqual({ event: 'page_view', target: null });
    expect(pageEventFor('/work/')).toEqual({ event: 'page_view', target: null });
  });

  it('is not fooled by a query string', () => {
    expect(pageEventFor('/work/tongalang/?from=linkedin')).toEqual({
      event: 'project_view',
      target: 'tongalang',
    });
  });
});

/* -------------------------------- endpoint -------------------------------- */

function trackEnv() {
  const rows: Array<Record<string, unknown>> = [];
  return {
    rows,
    env: {
      STUDIO_DB: {
        prepare: () => ({
          bind: (...values: unknown[]) => {
            rows.push({
              path: values[2],
              referrerHost: values[3],
              event: values[12],
              target: values[13],
              source: values[14],
              utmSource: values[15],
              utmMedium: values[16],
              utmCampaign: values[17],
            });
            return { run: async () => ({ success: true }) };
          },
        }),
      },
    },
  };
}

const send = (body: unknown, headers: Record<string, string> = {}) => {
  const { rows, env } = trackEnv();
  return {
    rows,
    run: () =>
      trackPost({
        request: new Request('https://leomabuku.me/api/track', {
          method: 'POST',
          headers: { origin: 'https://leomabuku.me', 'content-type': 'application/json', ...headers },
          body: JSON.stringify(body),
        }),
        env,
      } as never),
  };
};

describe('POST /api/track', () => {
  it('stores a page load as the event its path implies', async () => {
    const call = send({ path: '/work/tongalang/' });
    await call.run();
    expect(call.rows[0]).toMatchObject({ event: 'project_view', target: 'tongalang' });
  });

  it('stores a named action', async () => {
    const call = send({ path: '/work/tongalang/', event: 'github_click', target: 'tongalang' });
    await call.run();
    expect(call.rows[0]).toMatchObject({ event: 'github_click', target: 'tongalang' });
  });

  it('refuses an event it does not define', async () => {
    // Otherwise the table would hold metric names that no report understands.
    const call = send({ path: '/', event: 'purchase' });
    const res = await call.run();
    expect(res.status).toBe(400);
    expect(call.rows).toHaveLength(0);
  });

  it('refuses a page load sent as an action, so the page is not counted twice', async () => {
    const call = send({ path: '/', event: 'page_view' });
    const res = await call.run();
    expect(res.status).toBe(400);
    expect(call.rows).toHaveLength(0);
  });

  it('records the acquisition source beside the raw referrer', async () => {
    const call = send({ path: '/', referrer: 'https://www.linkedin.com/feed/' });
    await call.run();
    expect(call.rows[0]).toMatchObject({
      source: 'social',
      referrerHost: 'www.linkedin.com',
    });
  });

  it('records a campaign and its parameters', async () => {
    const call = send({
      path: '/',
      utmSource: 'newsletter',
      utmMedium: 'email',
      utmCampaign: 'december',
    });
    await call.run();
    expect(call.rows[0]).toMatchObject({
      source: 'campaign',
      utmSource: 'newsletter',
      utmMedium: 'email',
      utmCampaign: 'december',
    });
  });

  it('caps free text rather than storing anything a browser sends', async () => {
    const call = send({ path: '/', event: 'external_link_click', target: 'x'.repeat(500) });
    await call.run();
    expect(String(call.rows[0].target).length).toBe(120);
  });

  it('never records the Studio itself', async () => {
    const call = send({ path: '/studio/' });
    const res = await call.run();
    expect(res.status).toBe(200);
    expect(call.rows).toHaveLength(0);
  });

  it('keeps every event it can store in the declared list', () => {
    for (const event of EVENT_TYPES) expect(isEventType(event)).toBe(true);
    expect(isEventType('pageview')).toBe(false);
  });

  it('rejects an unrelated pages.dev origin instead of trusting the suffix', async () => {
    const call = send({ path: '/' }, { origin: 'https://another-project.pages.dev' });
    const res = await call.run();
    expect(res.status).toBe(403);
    expect(call.rows).toHaveLength(0);
  });

  it('accepts the exact project Pages host', async () => {
    const call = send({ path: '/' }, { origin: 'https://leo-mabuku.pages.dev' });
    const res = await call.run();
    expect(res.status).toBe(200);
    expect(call.rows).toHaveLength(1);
  });
});
