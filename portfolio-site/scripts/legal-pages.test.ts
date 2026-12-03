/**
 * The privacy page makes claims about the code. These tests keep the two together,
 * because a privacy policy that has drifted from the implementation is worse than
 * no policy: it is a confident, wrong statement about someone else's data.
 *
 * Each assertion below names the behaviour it protects, so a change to the tracker
 * that invalidates the text fails here instead of shipping quietly.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const tracker = readFileSync(new URL('../functions/api/track.ts', import.meta.url), 'utf8');
const contact = readFileSync(new URL('../functions/api/contact.ts', import.meta.url), 'utf8');
const privacy = readFileSync(new URL('../src/pages/privacy.astro', import.meta.url), 'utf8');
const terms = readFileSync(new URL('../src/pages/terms.astro', import.meta.url), 'utf8');
const layout = readFileSync(new URL('../src/layouts/BaseLayout.astro', import.meta.url), 'utf8');

describe('what the privacy page promises', () => {
  it('says the visitor hash rotates daily, and the tracker does salt it with the day', () => {
    expect(privacy).toContain('changes at midnight');
    // The hash input must include the day, or the page is lying about the rotation.
    expect(tracker).toContain('${salt}|${day}|${ip}|${ua}');
  });

  it('says no IP is stored, and only geography is written', () => {
    expect(privacy).toContain('never stored');
    // The insert binds resolved geography, never the address itself.
    expect(tracker).toContain('cf.country ?? null');
    expect(tracker).not.toMatch(/INSERT INTO visit_events[\s\S]{0,600}?cf\.ip/);
  });

  it('says privacy signals drop the geography, and the tracker nulls it', () => {
    expect(privacy).toContain('Global Privacy Control');
    expect(tracker).toContain("sec-gpc");
    expect(tracker).toContain('privacySignal ? null : (cf.city ?? null)');
  });

  it('says studio traffic is never counted, and the tracker refuses it', () => {
    expect(privacy).toContain('never records a visit');
    expect(tracker).toContain("if (path.startsWith('/studio')) return jsonResponse({ ok: true, stored: false })");
  });

  it('describes the contact rate limiter as a hash of the network address, not the email', () => {
    expect(privacy).toContain('hash of the network address');
    // The limiter keys on the request address. If that ever changes to the email,
    // this test and the page must change together.
    expect(contact).toContain('contact:${windowStart}:${ip}');
  });

  it('does not claim the site uses Google Analytics or advertising cookies', () => {
    expect(privacy).toContain('No third-party analytics');
    expect(privacy).toContain('No advertising or profiling cookies');
    expect(tracker).not.toContain('googletagmanager');
  });
});

describe('what Google requires before an OAuth app may go public', () => {
  // The Branding page in Google Cloud will not accept a published app without a
  // public home page, privacy policy and terms. These are the pages it needs.
  it('serves a real home page at the root', () => {
    expect(readFileSync(new URL('../src/pages/index.astro', import.meta.url), 'utf8')).toContain('BaseLayout');
  });

  it('serves privacy and terms at stable public URLs', () => {
    expect(privacy).toContain('BaseLayout');
    expect(terms).toContain('BaseLayout');
    expect(privacy).not.toContain('noindex');
    expect(terms).not.toContain('noindex');
  });

  it('links both from the footer, so they are reachable from every page', () => {
    expect(layout).toContain('href="/privacy/"');
    expect(layout).toContain('href="/terms/"');
  });

  it('does not put a bare placeholder where a contact route is required', () => {
    // Google's reviewer opens these. They must name a real, monitored address.
    expect(privacy).toMatch(/mailto:\$\{profile\.email\}/);
    expect(terms).toMatch(/mailto:\$\{profile\.email\}/);
  });
});
