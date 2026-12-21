import { describe, expect, it } from 'vitest';
import { JSDOM } from 'jsdom';
import { polishPublicHtml } from './public-html.mjs';
import { readFileSync } from 'node:fs';
const refs = [{ name: 'TongaLang', href: '/work/tongalang/' }, { name: 'SmartWater Zambia', href: '/work/smartwater-zambia/' }, { name: 'SmartWater', href: '/work/smartwater-zambia/' }];
const page = body => `<!doctype html><html><head><title>Test</title></head><body><main>${body}</main><footer><a href="mailto:hello@leomabuku.me">hello@leomabuku.me</a></footer></body></html>`;
describe('build-time cross-references and consistent public email', () => {
  it('links prose using the longest matching project name, without changing text', () => {
    const result = polishPublicHtml(page('<p>TongaLang and SmartWater Zambia are projects. SmartWater too.</p>'), '/about/', refs);
    const doc = new JSDOM(result.html).window.document; expect(result.linked).toBe(3); expect(doc.querySelectorAll('main a')).toHaveLength(3); expect(doc.querySelector('p')?.textContent).toBe('TongaLang and SmartWater Zambia are projects. SmartWater too.');
  });
  it('does not create nested links, self-case-study links or links in executable/interactive text', () => {
    const result = polishPublicHtml(page('<h1>TongaLang</h1><p>TongaLang</p><a href="/work/">SmartWater</a><button>SmartWater</button><pre>SmartWater</pre><script>const name="SmartWater"</script>'), '/work/tongalang/', refs);
    const doc = new JSDOM(result.html).window.document; expect(result.linked).toBe(0); expect(doc.querySelector('a a')).toBeNull(); expect(doc.querySelector('script')?.textContent).toContain('const name="SmartWater"');
  });
  it('respects word boundaries, literal text and repeated builds', () => {
    const once = polishPublicHtml(page('<p>MyTongaLang TongaLang &lt;script&gt;</p>'), '/about/', refs); const twice = polishPublicHtml(once.html, '/about/', refs);
    expect(once.linked).toBe(1); expect(twice.linked).toBe(0); expect(new JSDOM(twice.html).window.document.querySelector('main script')).toBeNull(); expect((twice.html.match(/<!--email_off-->/g) ?? [])).toHaveLength(1);
  });
  it('exempts the entire mail link from Cloudflare rewriting, including href', () => {
    const { html } = polishPublicHtml(page('<p>Contact me.</p>'), '/contact/', refs);
    expect(html).toContain('<!--email_off--><a href="mailto:hello@leomabuku.me">hello@leomabuku.me</a><!--/email_off-->');
  });
});
describe('private install shell contracts', () => {
  it('has a Studio-specific app identity, start URL and valid icon files', () => {
    const manifest = JSON.parse(readFileSync('public/studio.webmanifest','utf8')); expect(manifest.id).toBe('/studio/'); expect(manifest.start_url).toBe('/studio/'); expect(manifest.scope).toBe('/studio/'); expect(manifest.display).toBe('standalone');
    for (const icon of manifest.icons) expect(readFileSync('public' + icon.src).length).toBeGreaterThan(100);
  });
  it('never stores private HTML, API data or tokens in the Studio worker', () => {
    const worker = readFileSync('public/studio/sw.js','utf8'); expect(worker).not.toMatch(/caches\.|localStorage|indexedDB/); expect(worker).toContain('fetch(event.request)'); expect(worker).toContain("'Cache-Control': 'no-store'"); expect(worker).toContain('You’re offline');
  });
  it('does not let the public worker cache private Studio navigations', () => {
    const worker = readFileSync('public/sw.js','utf8'); expect(worker).toContain("['/api/', '/studio/']"); expect(worker).toContain("url.pathname === '/studio'");
  });
});

describe('public indexing configuration', () => {
  it('allows Studio to be discovered without removing its private caching safeguards', () => {
    const studio = readFileSync('src/pages/studio/index.astro', 'utf8');
    expect(studio).toContain('<meta name="robots" content="index,follow" />');
    expect(studio).toContain('rel="canonical"');
    expect(studio).toContain('name="description"');
    expect(readFileSync('public/robots.txt', 'utf8')).not.toContain('Disallow: /studio/');
    expect(readFileSync('public/_headers', 'utf8')).not.toContain('X-Robots-Tag: noindex');
    expect(readFileSync('astro.config.mjs', 'utf8')).not.toContain('studio|offline');
    expect(readFileSync('src/pages/explore.astro', 'utf8')).toContain("['/studio/','Leo Studio']");
  });
});
