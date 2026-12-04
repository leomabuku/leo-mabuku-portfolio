// Real Studio UI and CSS, mocked authenticated/provider/model APIs. No live
// account browsing or credentials. Optional dependencies are outside the repo.
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const { default: packaged } = await import(process.env.CHROMIUM_MODULE ?? '@sparticuz/chromium');
const browser = await chromium.launch({ executablePath: await packaged.executablePath(), args: packaged.args, headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
const errors = []; page.on('pageerror', e => errors.push(e.message));
const out = fileURLToPath(new URL('../../qa/studio-browser/', import.meta.url)); await mkdir(out, { recursive: true });
let snapshots = []; let handoffs = []; let selected = false; let resumed = false;
await page.route('**/api/studio/**', async route => {
  const path = new URL(route.request().url()).pathname;
  const body = route.request().method() === 'POST' ? route.request().postDataJSON() : null;
  let data = { ok: true };
  if (path.endsWith('/auth/me')) data = { authenticated: true, user: { login: 'leomabuku', name: 'Leo Mabuku' } };
  else if (path.endsWith('/overview')) data = { stats: { unreadMessages: 0, totalMessages: 0, analytics: null }, integrations: {} };
  else if (path.endsWith('/sessions')) data = { ok: true, sessions: [] };
  else if (path.endsWith('/chat')) {
    if (!body) data = { ok: true, configured: true, canPublish: true, models: [{ id: 'mock', label: 'Mock free model', provider: 'workers-ai', model: 'mock', free: true, used: 0, dailyQuota: null }], keys: { present: [], unexpected: [] }, modes: [] };
    else { selected ||= body.snapshotId === 'snapshot-test-1234'; resumed ||= body.handoffId === 'handoff-test-1234'; data = { ok: true, reply: body.handoffId ? 'The fixed public integration check succeeded. Remote authenticated browsing is not implemented.' : 'I can use the selected public page snapshot. The text was retrieved with the direct reader.', mode: { id: 'research' } }; }
  } else if (path.endsWith('/browser')) {
    if (body?.operation === 'read') { const snapshot = { id: 'snapshot-test-1234', sessionId: body.sessionId, url: body.url, provider: 'direct', checkedAt: '2026-12-03T12:00:00Z', text: '# Public browser evidence\n\nReadable page content, not third-party executable HTML.\n\n<script>alert("not executable")</script>', links: ['https://developers.cloudflare.com/browser-run/'] }; snapshots = [snapshot]; data = { ok: true, snapshot }; }
    else if (body?.operation === 'setup') { const handoff = { id: 'handoff-test-1234', sessionId: body.sessionId, title: 'Set up Cloudflare browser rendering', url: 'https://dash.cloudflare.com/', instructions: 'Enable Browser Run, add the narrowly scoped secret in Pages, approve exact public hosts and redeploy. Do not paste a token here.', status: 'waiting', expiresAt: '2026-12-04T12:00:00Z' }; handoffs = [handoff]; data = { ok: true, handoff }; }
    else if (body?.operation === 'check') { handoffs[0].status = 'verified'; handoffs[0].verification = 'Mocked integration check: public content returned. Other account settings are not verified.'; data = { ok: true, handoff: handoffs[0] }; }
    else data = { ok: true, snapshots, handoffs };
  }
  return route.fulfill({ json: data });
});
await page.goto((process.env.STUDIO_QA_URL ?? 'http://localhost:4321') + '/studio/');
await page.locator('[data-open-assistant]').click();
await page.locator('.studio-browser > summary').click();
await page.locator('[data-browser-read] [name="url"]').fill('https://developers.cloudflare.com/browser-run/');
await page.locator('[data-browser-read] button').click();
await page.locator('[data-use-snapshot]').waitFor({ state: 'attached' });
await page.locator('.studio-browser-card > summary').click();
if (!(await page.locator('[data-snapshot-text]').textContent()).includes('<script>')) errors.push('Snapshot is not inert text.');
await page.screenshot({ path: out + 'desktop-snapshot.png' });
await page.locator('[data-use-snapshot]').click();
await page.locator('[data-assistant-send]').click();
await page.getByText('I can use the selected public page snapshot.', { exact: false }).waitFor();
if (!selected) errors.push('Selected snapshot was not sent to chat.');
await page.locator('.studio-browser > details > summary').click();
await page.locator('[data-browser-setup] button').click();
await page.locator('[data-check]').waitFor();
await page.locator('[data-check]').click();
await page.getByText('The fixed public integration check succeeded.', { exact: false }).waitFor();
if (!resumed) errors.push('Verified handoff did not resume in chat.');
for (const [name, width, height] of [['desktop',1440,1000], ['mobile',390,844], ['small',320,640]]) {
  await page.setViewportSize({ width, height });
  const bounds = await page.evaluate(() => ({ send: document.querySelector('[data-assistant-send]').getBoundingClientRect().bottom, nav: document.querySelector('.studio-nav').getBoundingClientRect().top, overflow: document.documentElement.scrollWidth > innerWidth }));
  if (bounds.overflow || (width < 768 && bounds.send > bounds.nav)) errors.push(`${name}: ${JSON.stringify(bounds)}`);
  await page.screenshot({ path: out + name + '-handoff.png' });
}
await browser.close();
console.log(JSON.stringify({ errors, selectedSnapshot: selected, verifiedResume: resumed, studioApis: 'mocked', viewports: [1440,390,320] }, null, 2));
if (errors.length) process.exitCode = 1;
