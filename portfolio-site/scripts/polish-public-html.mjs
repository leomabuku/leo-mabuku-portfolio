import { readFile, writeFile, readdir } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { JSDOM } from 'jsdom';
import { polishPublicHtml } from './public-html.mjs';
const root = 'dist';
async function walk(dir) { const entries = await readdir(dir, { withFileTypes: true }); return (await Promise.all(entries.map(e => e.isDirectory() ? walk(join(dir,e.name)) : join(dir,e.name)))).flat(); }
const pages = (await walk(root)).filter(f => f.endsWith('.html') && !/\/google[a-f0-9]+\.html$/i.test(f) && !f.includes('/studio/') && !f.endsWith('/404.html') && !f.includes('/offline/'));
const projects = JSON.parse(await readFile('src/data/projects.json','utf8'));
const references = projects.map(p => ({ name: p.name, href: `/work/${p.slug}/` }));
references.push({ name: 'SubTrack', href: '/work/subtrack-bh/' }, { name: 'SubTrackBH', href: '/work/subtrack-bh/' }, { name: 'SmartWater', href: '/work/smartwater-zambia/' }, { name: 'CBU Find', href: '/work/cbu-find/' }, { name: 'Leo M. Suppliers', href: '/experience/leo-m-suppliers/' });
for (const file of pages.filter(p => p.includes('/notes/') && !p.endsWith('/notes/index.html'))) {
  const dom = new JSDOM(await readFile(file,'utf8')); const name = dom.window.document.querySelector('h1')?.textContent?.trim().replace(/\s+/g,' ');
  if (name) references.push({ name, href: '/' + relative(root,file).replace(/index\.html$/, '') }); dom.window.close();
}
let linked = 0;
for (const file of pages) { const path = '/' + relative(root,file).replace(/index\.html$/, ''); const result = polishPublicHtml(await readFile(file,'utf8'), path, references); linked += result.linked; await writeFile(file,result.html); }
console.log(`Public HTML: ${linked} contextual references linked; email anchors exempted from Cloudflare rewriting.`);
