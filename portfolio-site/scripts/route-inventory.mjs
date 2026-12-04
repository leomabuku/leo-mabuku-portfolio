import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { JSDOM } from 'jsdom';

const root = 'dist';
const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
  const path = join(dir, entry.name);
  return entry.isDirectory() ? walk(path) : [path];
});
const records = [];
for (const file of walk(root).filter((item) => item.endsWith('.html'))) {
  const html = readFileSync(file, 'utf8');
  if (!/<body[\s>]/i.test(html)) continue;
  const path = `/${relative(root, file).replace(/index\.html$/, '')}`;
  const dom = new JSDOM(html);
  const doc = dom.window.document;
  const robots = doc.querySelector('meta[name="robots"]')?.getAttribute('content') ?? 'index,follow';
  const excluded = path === '/404.html' || path.startsWith('/studio/') || path.startsWith('/offline/') || /noindex/i.test(robots);
  records.push({
    path,
    title: doc.title,
    indexable: !excluded,
    canonical: doc.querySelector('link[rel="canonical"]')?.getAttribute('href') ?? null,
    section: path.split('/').filter(Boolean)[0] ?? 'home',
  });
  dom.window.close();
}
const sitemap = readFileSync(join(root, 'sitemap-0.xml'), 'utf8');
const sitemapPaths = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => new URL(match[1]).pathname);
const indexable = records.filter((record) => record.indexable);
const output = {
  methodology: 'Count HTML files with a body, exclude 404, offline, Studio and any noindex document, then compare against sitemap-0.xml. Assets, APIs, redirects and RSS are not editorial pages.',
  htmlDocuments: records.length,
  indexablePublicPages: indexable.length,
  sitemapUrls: sitemapPaths.length,
  tongaLangPages: indexable.filter((record) => record.path.startsWith('/tongalang/')).length,
  excluded: records.filter((record) => !record.indexable).map((record) => record.path),
  pages: indexable.sort((a, b) => a.path.localeCompare(b.path)),
};
console.log(JSON.stringify(output, null, 2));
