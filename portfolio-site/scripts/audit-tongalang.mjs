import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { JSDOM } from 'jsdom';
import axe from 'axe-core';

const root = 'dist';
const origin = 'https://leomabuku.me';
const problems = [];
const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
  const path = join(dir, entry.name);
  return entry.isDirectory() ? walk(path) : [path];
});
const pages = walk(join(root, 'tongalang')).filter((file) => file.endsWith('.html'));
const sitemap = readFileSync(join(root, 'sitemap-0.xml'), 'utf8');

for (const file of pages) {
  const path = `/${relative(root, file).replace(/index\.html$/, '')}`;
  const dom = new JSDOM(readFileSync(file, 'utf8'), { runScripts: 'outside-only' });
  const doc = dom.window.document;
  if (doc.querySelector('link[rel="canonical"]')?.getAttribute('href') !== origin + path) problems.push(`${path}: canonical mismatch`);
  if ((doc.querySelectorAll('h1').length) !== 1) problems.push(`${path}: expected one h1`);
  if (!doc.querySelector('meta[name="description"]')?.getAttribute('content')?.trim()) problems.push(`${path}: missing description`);
  if (!doc.querySelector('meta[property="og:image"]')?.getAttribute('content')?.endsWith('/tongalang-social.png')) problems.push(`${path}: missing TongaLang social image`);
  if (!sitemap.includes(`<loc>${origin}${path}</loc>`)) problems.push(`${path}: missing from sitemap`);
  if (!doc.querySelector('.tg-mobile-menu')) problems.push(`${path}: missing mobile navigation`);
  for (const button of doc.querySelectorAll('[data-tg-copy]')) {
    if (!button.getAttribute('aria-label')) problems.push(`${path}: copy button without accessible name`);
    if (!(button.getAttribute('data-tg-copy') ?? '').trim()) problems.push(`${path}: empty copy payload`);
  }
  for (const anchor of doc.querySelectorAll('a[href^="/"]')) {
    const href = anchor.getAttribute('href');
    if (href.startsWith('/_astro/') || href.startsWith('/uploads/')) continue;
    const clean = href.split('#')[0].split('?')[0];
    if (![join(root, clean), join(root, clean, 'index.html'), join(root, `${clean}.html`)].some((candidate) => existsSync(candidate))) {
      problems.push(`${path}: broken internal link ${href}`);
    }
  }
  if (path === '/tongalang/') {
    const schemas = [...doc.querySelectorAll('script[type="application/ld+json"]')].map((node) => node.textContent ?? '');
    if (!schemas.some((schema) => schema.includes('"SoftwareSourceCode"'))) problems.push(`${path}: missing SoftwareSourceCode schema`);
    if (!schemas.some((schema) => schema.includes('"WebSite"'))) problems.push(`${path}: missing WebSite schema`);
  }
  dom.window.eval(axe.source);
  const accessibility = await dom.window.axe.run(doc.body, {
    rules: { 'color-contrast': { enabled: false } },
  });
  for (const violation of accessibility.violations) {
    problems.push(`${path}: axe ${violation.id}: ${violation.nodes.length} node(s)`);
  }
  dom.window.close();
}

if (pages.length !== 14) problems.push(`Expected 14 TongaLang pages, found ${pages.length}.`);
if (problems.length) {
  console.error(problems.join('\n'));
  process.exitCode = 1;
} else {
  console.log(`TongaLang audit: ${pages.length} canonical, sitemap-covered pages with mobile navigation, social metadata, axe semantics (contrast excluded), structured data and working internal links.`);
}
