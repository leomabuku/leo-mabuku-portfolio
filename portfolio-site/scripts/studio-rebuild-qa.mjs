// Optional visual QA: npm install --no-save --package-lock=false playwright @sparticuz/chromium
// Uses mocked owner APIs, never production authentication or connectivity proof.
import { chromium } from 'playwright';
import serverChromium from '@sparticuz/chromium';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const browser = await chromium.launch({ executablePath: await serverChromium.executablePath(), args: serverChromium.args, headless: true });
const base = process.env.STUDIO_QA_URL ?? 'http://localhost:4321';
const output = fileURLToPath(new URL('../../qa/studio-rebuild/', import.meta.url));
await mkdir(output, { recursive: true });
const errors = [];
const memory = [{ id: 'memory-demo-1', kind: 'preference', text: 'I prefer concise answers with code examples', source: 'learned', evidence: 'I prefer concise answers with code examples', updatedAt: '2026-12-03T22:00:00Z' }];
const sessions = [{ id: 'session-demo-1', title: 'Improve the project summaries', expiresAt: '2027-01-02T22:00:00Z' }];
for (const [name, width, height] of [['mobile', 390, 844], ['small', 320, 740], ['desktop', 1440, 1000]]) {
  const page = await browser.newPage({ viewport: { width, height }, reducedMotion: 'reduce' });
  page.on('pageerror', e => { console.error(e.stack); errors.push(`${name}: ${e.message}`); });
  await page.route('**/api/studio/**', route => {
    const path = new URL(route.request().url()).pathname;
    let data = { ok: true };
    if (path.endsWith('/auth/me')) data = { authenticated: true, user: { login: 'leomabuku', name: 'Leo Mabuku' } };
    else if (path.endsWith('/overview')) data = { ok: true, user: {}, stats: { unreadMessages: 2, totalMessages: 18, analytics: { views: 1284, visitors: 326, days: 30, period: 'Last 30 days' } }, integrations: { d1: true }, recent: [], actions: [] };
    else if (path.endsWith('/schema')) data = { ok: true, dbConnected: true, tables: ['studio_state'], expected: [] };
    else if (path.endsWith('/memory')) data = { ok: true, learning: true, items: memory };
    else if (path.endsWith('/sessions')) data = { ok: true, sessions, chat: { ...sessions[0], messages: [{ role: 'user', content: 'Can we simplify my project summaries?' }, { role: 'assistant', content: 'Yes. Start with **the problem**, then explain your contribution and link to the evidence.' }] } };
    else if (path.endsWith('/models')) data = { ok: true, enabled: true, registry: { checkedAt: '2026-12-03T22:00:00Z' }, web: { dailyLimit: 50, providers: ['brave','tavily','searchapi','jina','firecrawl'].map(id => ({ id, key: `${id.toUpperCase()}_API_KEY`, configured: true, enabled: true, used: 2 })) } };
    else if (path.endsWith('/policy')) data = { ok: true, models: [], approved: [] };
    else if (path.endsWith('/check')) data = { ok: true, provider: 'workers-ai', model: 'test-only' };
    else if (path.endsWith('/chat')) data = route.request().method() === 'POST' ? { ok: true, reply: 'Here is a clearer direction.\n\n## Start with the problem\nExplain what was difficult, what you built and what you learned.\n\n- Keep your contribution clear.\n- Link to real evidence.\n- Avoid claims the source does not support.', label: 'Preview model (mock)', mode: { id: 'research' }, live: [{ url: 'https://leomabuku.me/', ok: true, checkedAt: '2026-12-03T22:00:00Z' }] } : { ok: true, configured: true, models: [{ id: 'preview-free', label: 'Preview free model', provider: 'workers-ai', model: 'preview', free: true, used: 0, dailyQuota: null, exhausted: false }], available: [], keys: { present: ['TEST_ONLY'], unexpected: [] }, modes: [], chainLength: 1 };
    return route.fulfill({ json: data });
  });
  await page.goto(base + '/studio/');
  await page.locator('[data-open-assistant]').click();
  await page.locator('[data-assistant-input]').waitFor();
  await page.addScriptTag({path: require.resolve('axe-core/axe.min.js')});
  const violations = await page.evaluate(async () => (await axe.run(document.querySelector('#studio-panel'), { rules: { 'color-contrast': { enabled: false } } })).violations.map(v => v.id));
  if (violations.length) errors.push(`${name}: axe ${violations.join(', ')}`);
  await page.screenshot({ path: `${output}/${name}-chat.png`, fullPage: true });
  const measure = await page.evaluate(() => {
    const composer = document.querySelector('[data-assistant-form]').getBoundingClientRect();
    const nav = document.querySelector('.studio-nav').getBoundingClientRect();
    return { overflow: document.documentElement.scrollWidth > innerWidth, composerBottom: composer.bottom, navTop: nav.top, height: innerHeight, sidebarHeight: document.querySelector('.studio-sidebar').getBoundingClientRect().height };
  });
  if (measure.overflow || measure.composerBottom > (width < 768 ? measure.navTop : height)) errors.push(`${name}: ${JSON.stringify(measure)}`);
  await page.locator('[data-assistant-input]').fill('How should I simplify the project summaries?');
  await page.locator('[data-assistant-send]').click();
  await page.locator('.studio-markdown h2').waitFor();
  await page.screenshot({ path: `${output}/${name}-answer.png`, fullPage: true });
  await page.locator('[data-open-history]').click();
  await page.locator('[data-history-dialog]').waitFor({ state: 'visible' });
  await page.screenshot({ path: `${output}/${name}-history.png`, fullPage: true });
  await page.locator('[data-history-dialog] [data-close-history]').click();
  await page.locator('[data-agent-settings]').click();
  await page.getByText('Memory & personalisation', { exact: true }).waitFor();
  await page.screenshot({ path: `${output}/${name}-settings.png`, fullPage: true });
  if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)) errors.push(`${name}: settings overflow`);
  await page.close();
}
await browser.close();
console.log(JSON.stringify({ errors }, null, 2));
if (errors.length) process.exitCode = 1;
