import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { JSDOM } from 'jsdom';
const walk = dir => readdirSync(dir,{withFileTypes:true}).flatMap(e => e.isDirectory() ? walk(join(dir,e.name)) : [join(dir,e.name)]);
const origin = 'https://leomabuku.me'; const graph = new Map(); const problems = [];
const titles = new Map(); const descriptions = new Map();
for (const file of walk('dist').filter(f => f.endsWith('.html') && !/\/google[a-f0-9]+\.html$/i.test(f))) {
  const path = '/' + relative('dist',file).replace(/index\.html$/,'');
  const source = readFileSync(file,'utf8'); if (!/<body[\s>]/i.test(source)) continue;
  const dom = new JSDOM(source); const doc = dom.window.document;
  if (!doc.querySelector('body') || /noindex/i.test(doc.querySelector('meta[name="robots"]')?.content ?? '') || path === '/404.html' || path.startsWith('/offline/')) { dom.window.close(); continue; }
  const canonical = doc.querySelector('link[rel="canonical"]')?.getAttribute('href');
  if (canonical !== origin + path) problems.push(`${path}: missing or inconsistent canonical`);
  const title = doc.title?.trim(); const description = doc.querySelector('meta[name="description"]')?.getAttribute('content')?.trim();
  if (!title) problems.push(`${path}: missing title`);
  else { const key = title.toLowerCase(); if (titles.has(key)) problems.push(`${path}: duplicate title shared with ${titles.get(key)}`); else titles.set(key, path); }
  if (!description) problems.push(`${path}: missing description`);
  else { const key = description.toLowerCase(); if (descriptions.has(key)) problems.push(`${path}: duplicate description shared with ${descriptions.get(key)}`); else descriptions.set(key, path); }
  const links = [...doc.querySelectorAll('a[href]')].flatMap(a => { try { const u = new URL(a.getAttribute('href'), origin+path); return u.origin === origin ? [u.pathname] : []; } catch { return []; } });
  graph.set(path, links); dom.window.close();
}
const reached = new Set(); const queue = ['/']; while(queue.length) { const path = queue.shift(); if(reached.has(path)) continue; reached.add(path); for(const next of graph.get(path) ?? []) if(graph.has(next)) queue.push(next); }
for (const path of graph.keys()) if(!reached.has(path)) problems.push(`${path}: not reachable by HTML links from home`);
const sitemap = readFileSync('dist/sitemap-0.xml','utf8');
for (const path of graph.keys()) if(!sitemap.includes(`<loc>${origin}${path}</loc>`)) problems.push(`${path}: absent from sitemap`);
const profile = JSON.parse(readFileSync('src/data/profile.json','utf8'));
const home = new JSDOM(readFileSync('dist/index.html','utf8')).window.document;
const person = [...home.querySelectorAll('script[type="application/ld+json"]')]
  .map((node) => { try { return JSON.parse(node.textContent); } catch { return null; } })
  .find((node) => node?.['@type'] === 'Person');
const expectedLocality = profile.location.split(',')[0].split(' · ')[0].trim();
if (person?.address?.addressLocality !== expectedLocality) problems.push(`/: Person address locality must match profile.json (${expectedLocality})`);
for (const excluded of ['/studio/','/offline/','/404']) if(sitemap.includes(`<loc>${origin}${excluded}`)) problems.push(`${excluded}: private/error URL in sitemap`);
if(problems.length) { console.error(problems.join('\n')); process.exitCode=1; } else console.log(`Discovery audit: ${graph.size} canonical public pages with unique titles/descriptions, sitemap coverage and HTML reachability from home. This does not guarantee Google indexing.`);
