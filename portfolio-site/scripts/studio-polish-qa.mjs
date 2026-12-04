// Actual production HTML/CSS/JS with mocked owner APIs. Never sends email,
// changes an account or consumes real model/browser-provider credits.
import { mkdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const { default: packaged } = await import(process.env.CHROMIUM_MODULE ?? '@sparticuz/chromium');
const browser = await chromium.launch({ executablePath: await packaged.executablePath(), args: packaged.args, headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
const errors = [];
const sitemap = await readFile(new URL('../dist/sitemap-0.xml', import.meta.url),'utf8');
const publicPaths = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => new URL(m[1]).pathname); page.on('pageerror', e => errors.push(e.message));
const base = process.env.STUDIO_QA_URL ?? 'http://localhost:4321';
const out = fileURLToPath(new URL('../../qa/studio-polish/', import.meta.url)); await mkdir(out, { recursive: true });
const projects = JSON.parse(await readFile(new URL('../src/data/projects.json', import.meta.url), 'utf8'));
const schema = ['studio_messages','studio_audit_logs','visit_events','content_revisions','content_releases','studio_state','studio_mobile_tokens'];
const analytics = { ok: true, dbConnected: true, days: 30, totals: { views: 20, dailyUniqueVisitors: 8 }, period: { days: 30, current: {}, previous: {} }, events: {}, trend: [{ day: '2026-12-01', views: 3, visitors: 2 }], definitions: {}, projects: [], articles: [], pages: [], acquisition: [], comparison: {} };
const longUrl = 'https://leomabuku.me/notes/smart-water-geographic-insights/';
let shared = false; let snapshot;
await page.route('**/api/studio/**', route => {
  const path = new URL(route.request().url()).pathname; const body = route.request().method() === 'POST' ? route.request().postDataJSON() : null;
  let data = { ok: true };
  if (path.endsWith('/auth/me')) data = { authenticated: true, user: { login: 'leomabuku', name: 'Leo Mabuku' } };
  else if (path.endsWith('/overview')) data = { ok: true, stats: { unreadMessages: 0, totalMessages: 0, analytics: null }, integrations: { d1: true } };
  else if (path.endsWith('/schema')) data = { ok: true, dbConnected: true, tables: schema };
  else if (path.endsWith('/content')) data = { projects: projects.map(p => ({ ...p, url: '/work/' + p.slug + '/' })), notes: [{ title: 'TongaLang: a language and an IDE', href: '/notes/from-an-idea-to-tongalang/', tags: ['Python','Interpreter'], date: '2026-11-01', topic: 'Programming languages' }] };
  else if (path.endsWith('/messages')) data = { dbConnected: true, messages: [] };
  else if (path.endsWith('/history')) data = { ok: true, revisions: [], releases: [], dbConnected: true };
  else if (path.endsWith('/audit')) data = { dbConnected: true, logs: [] };
  else if (path.endsWith('/memory')) data = { ok: true, items: [], learning: true };
  else if (path.endsWith('/policy')) data = { ok: true, models: [], approved: [] };
  else if (path.endsWith('/models')) data = { ok: true, web: { providers: ['brave','tavily','searchapi','jina','cloudflare','firecrawl'].map(id => ({ id, key: id.toUpperCase() + '_API_KEY', configured: true, enabled: true, used: 2 })), dailyLimit: 50, browser: { accountConfigured: true, hosts: ['developers.cloudflare.com','leomabuku.me'] } } };
  else if (path.endsWith('/sessions')) data = { ok: true, sessions: [] };
  else if (path.endsWith('/analytics')) data = analytics;
  else if (path.endsWith('/search-console')) data = { ok: true, connected: true, configured: true, site: 'sc-domain:leomabuku.me', period: { startDate: '2026-11-01', endDate: '2026-12-01' }, totals: { clicks: 4, impressions: 241, ctr: 1.7, position: 9 }, pages: Array.from({ length: 7 }, () => ({ key: longUrl, clicks: 1, impressions: 30, ctr: 3.3, position: 9 })), queries: [], devices: [{ key: 'MOBILE', clicks: 4, impressions: 30, ctr: 13.3, position: 13.7 }], sitemaps: { note: 'Submitted sitemap status, not a crawl diagnosis.', items: [{ path: 'https://leomabuku.me/sitemap-index.xml', errors: 0, warnings: 0 }] } };
  else if (path.endsWith('/site/manifest')) return route.fulfill({ status: 503, json: { ok: false, message: 'Site editor unavailable in this QA fixture.' } });
  else if (path.endsWith('/media/list')) data = { ok: true, objects: [], files: [], items: [] };
  else if (path.endsWith('/chat')) { if (!body) data = { ok: true, configured: true, canPublish: true, models: [{ id: 'mock', label: 'Mock free model', provider: 'workers-ai', model: 'mock', free: true, used: 0, dailyQuota: null }], keys: { present: [], unexpected: [] }, modes: [] }; else { shared = body.snapshotId === 'snapshot-test'; data = { ok: true, reply: '## Source-based answer\n\nThis is a test reply with a [public source](https://leomabuku.me/about/).\n\n' + 'Readable answer text. '.repeat(80), mode: { id: 'research' } }; } }
  else if (path.endsWith('/browser')) {
    if (body?.operation === 'read') { snapshot = { id: 'snapshot-test', url: body.url, provider: 'direct', text: 'Inert public page snapshot', links: [], checkedAt: '2026-12-03T12:00:00Z' }; data = { ok: true, snapshot }; }
    else data = { ok: true, snapshots: snapshot ? [snapshot] : [], handoffs: [] };
  }
  return route.fulfill({ json: data });
});
async function bounds(label) {
  const result = await page.evaluate(() => ({ over: document.documentElement.scrollWidth > innerWidth + 1, offenders: [...document.querySelectorAll('body *')].filter(el => el.getBoundingClientRect().right > innerWidth + 2 && getComputedStyle(el).position !== 'fixed' && !el.closest('.studio-table-wrap, pre, dialog:not([open])')).slice(0,5).map(el => el.className) }));
  if (result.over) errors.push(label + ': overflow ' + JSON.stringify(result));
}
for (const [name,width,height] of [['desktop',1440,1000],['mobile',390,740],['small',320,640]]) {
  await page.setViewportSize({ width, height });
  await page.goto(base + '/studio/?section=assistant'); await page.locator('[data-assistant-input]').waitFor();
  if (await page.locator('[data-studio-browser]').isVisible()) errors.push('Browser unexpectedly visible over chat');
  await page.locator('[data-assistant-input]').fill('Research a public topic'); await page.locator('[data-assistant-send]').click(); await page.locator('.studio-markdown').waitFor();
  await bounds(name + ' assistant');
  const send = await page.locator('[data-assistant-send]').boundingBox(); const nav = await page.locator('.studio-nav').boundingBox(); if (width < 768 && send.y + send.height > nav.y) errors.push(name + ': composer overlaps navigation');
  await page.screenshot({ path: out + name + '-assistant.png' });
  await page.locator('[data-open-history]').click(); await page.locator('[data-history-dialog] [data-history-pages]').click();
  await page.locator('[data-browser-dialog] [name="url"]').fill('https://leomabuku.me/about/'); await page.locator('[data-browser-read] button').click(); await page.locator('.studio-browser-card > summary').click(); await page.locator('[data-use-snapshot]').click();
  await page.locator('[data-assistant-send]').click(); await page.getByText('Source-based answer', { exact: false }).first().waitFor();
  await page.goto(base + '/studio/?section=settings'); await page.locator('[data-install-studio]').waitFor({ state: 'attached' }); await page.locator('[data-browser-setup]').waitFor({ state: 'attached' });
  if (await page.locator('.studio-settings-group[open]').count()) errors.push('Settings default disclosures expanded');
  await bounds(name + ' settings'); await page.screenshot({ path: out + name + '-settings.png' });
  await page.getByText('Web connections & diagnostics', { exact: true }).click(); await bounds(name + ' web settings');
  await page.goto(base + '/studio/?section=visitors'); await page.locator('[data-analytics-tab="search"]').click(); await page.getByText('Sitemaps', { exact: true }).waitFor(); await bounds(name + ' search console'); await page.getByText('Sitemaps', { exact: true }).scrollIntoViewIfNeeded(); await bounds(name + ' scrolled search console'); await page.screenshot({ path: out + name + '-search-console.png' });
  for (const section of ['overview','messages','projects','notes','editor','media','audit']) { await page.goto(base + '/studio/?section=' + section); await page.locator('#studio-app:not([hidden])').waitFor(); await page.waitForTimeout(150); await bounds(name + ' studio ' + section); }
  for (const path of publicPaths) { await page.goto(base + path); await bounds(name + ' ' + path); }
}
if (!shared) errors.push('Snapshot was not attached to the conversation');
await page.goto(base + '/about/'); if (!(await page.locator('main a.context-reference').count())) errors.push('Static contextual links missing');
const html = await (await page.request.get(base + '/contact/')).text(); if (!html.includes('<!--email_off--><a href="mailto:hello@leomabuku.me"')) errors.push('Public email exemption missing');
await browser.close(); console.log(JSON.stringify({ errors, snapshotShared: shared, viewports: [1440,390,320], studioApis: 'mocked', publicRoutesChecked: publicPaths.length, studioSectionsChecked: 10 }, null, 2)); if(errors.length) process.exitCode=1;
