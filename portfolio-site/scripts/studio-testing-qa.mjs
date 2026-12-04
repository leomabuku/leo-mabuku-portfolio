// Production browser UI with mocked accounts/model APIs; security/expiry and
// every owner API refusal are separately exercised against real handlers + SQLite.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const { default: packaged } = await import(process.env.CHROMIUM_MODULE ?? '@sparticuz/chromium');
const browser = await chromium.launch({ executablePath: await packaged.executablePath(), args: packaged.args, headless: true });
const base = process.env.STUDIO_QA_URL ?? 'http://localhost:4321';
const out = fileURLToPath(new URL('../../qa/studio-testing/', import.meta.url)); await mkdir(out, { recursive: true });
const hero = JSON.parse(await readFile(new URL('../src/data/hero.json', import.meta.url), 'utf8'));
const projects = JSON.parse(await readFile(new URL('../src/data/projects.json', import.meta.url), 'utf8'));
const errors = [];
function track(page) { page.on('pageerror', error => errors.push(error.message)); }
const token = '11111111-1111-4111-a111-111111111111.' + 'a'.repeat(64);
const invitation = { id: token.split('.')[0], label: 'Mobile preview tester', createdAt: Date.now(), inviteExpiresAt: Date.now()+86400000, requests: 0 };
const owner = await browser.newPage({ viewport: { width: 1440, height: 1000 } }); track(owner);
await owner.route('**/api/studio/**', async route => {
  const path = new URL(route.request().url()).pathname; const body = route.request().postDataJSON(); let data = { ok: true };
  if (path.endsWith('/auth/me')) data = { authenticated: true, user: { login: 'leomabuku', name: 'Leo Mabuku' } };
  else if (path.endsWith('/testing/invites')) data = body?.operation === 'create' ? { ok: true, token, invite: invitation } : { ok: true, invites: [invitation] };
  else if (path.endsWith('/schema')) data = { ok: true, dbConnected: true, tables: [] };
  else if (path.endsWith('/memory')) data = { ok: true, items: [], learning: true };
  else if (path.endsWith('/policy')) data = { ok: true, models: [], approved: [] };
  else if (path.endsWith('/browser')) data = { ok: true, snapshots: [], handoffs: [] };
  return route.fulfill({ json: data });
});
await owner.goto(base+'/studio/?section=settings'); await owner.getByText('Temporary testing access',{exact:true}).click();
await owner.locator('[data-invite-form] input').fill('Mobile preview tester'); await owner.locator('[data-invite-form] button').click();
await owner.locator('[data-invite-created]:not([hidden])').waitFor(); const link = await owner.locator('[data-invite-link]').inputValue();
if (!link.endsWith('#tester='+token)) errors.push('One-time sharing link incorrect');
await owner.locator('[data-invite-created]').scrollIntoViewIfNeeded(); await owner.screenshot({ path: out+'owner-invite.png' });
let draftForwarded = true; // manual drafts must be sent to testing chat, never owner agent
for (const [name,width,height] of [['desktop',1440,1000],['mobile',390,844],['small',320,640]]) {
  const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' }); const page = await context.newPage(); track(page); await page.clock.install();
  let redeemed = false; let expiresAt = 0; let requests = 0; const calls = [];
  await page.route('**/api/studio/**', async route => {
    const path = new URL(route.request().url()).pathname; calls.push(path); const body = route.request().postDataJSON();
    let data; let status = 200;
    if (path.endsWith('/auth/me')) { data = { authenticated: false }; status = 401; }
    else if (path.endsWith('/testing/redeem')) { redeemed = true; expiresAt = Date.now()+1800000; data = { ok: true, id: invitation.id, label: invitation.label, expiresAt, requests }; }
    else if (path.endsWith('/testing/session')) { data = { ok: redeemed, id: invitation.id, label: invitation.label, expiresAt, requests }; status = redeemed ? 200 : 401; }
    else if (path.endsWith('/testing/events')) data = { ok: true };
    else if (path.endsWith('/testing/sandbox')) data = { ok: true, sections: [{ id:'hero',label:'Homepage hero',content:JSON.stringify(hero) },{ id:'projects',label:'Projects',content:JSON.stringify(projects) }] };
    else if (path.endsWith('/testing/preview')) data = { ok: true, previewOnly: true, change: { path: `portfolio-site/src/data/${body.section}.json`, content: body.content } };
    else if (path.endsWith('/testing/chat')) {
      draftForwarded &&= JSON.parse(body.content).description === 'My manual preview draft.'; requests++;
      data = { ok: true, reply: '## Unpublished preview\n\nHere is a shorter introduction. Nothing has been saved or published.', answeredBy: 'Mock free Auto model', change: { path: 'portfolio-site/src/data/hero.json', content: JSON.stringify({ ...hero, description:'Shorter introduction for testing only.' }) } };
    } else { errors.push('Tester tried owner-only endpoint: '+path); status=401; data={ ok:false }; }
    return route.fulfill({ status, json:data });
  });
  await page.goto(base+'/studio/#tester='+token); await page.locator('[data-testing-redeem]').waitFor();
  if (new URL(page.url()).hash) errors.push(name+': invite secret remained in URL'); if (redeemed) errors.push(name+': invite redeemed without explicit action');
  await page.locator('[data-testing-redeem] [name=name]').fill('Mobile preview tester'); await page.locator('[data-testing-redeem] button').click(); await page.locator('[data-testing-workspace]:not([hidden])').waitFor();
  if (await page.locator('.studio-testing-shell [data-studio-tab]').count()) errors.push(name+': owner navigation present');
  async function go(tab) {
    const button = page.locator('[data-testing-tab="'+tab+'"]');
    if(await button.isVisible()) await button.click();
    else { await page.locator('[data-testing-more]').click(); await page.locator('[data-testing-go="'+tab+'"]').click(); }
  }
  for (const tab of ['overview','messages','projects','visitors','notes','audit','media','settings','assistant']) {
    await go(tab);
    if(tab==='visitors') {
      await page.locator('[data-analytics-tab="search"]').click(); await page.getByText('Sitemaps',{exact:true}).waitFor();
      if(!(await page.locator('[data-testing-demo]').textContent()).includes('example.com')) errors.push(name+': demo search data missing');
      await page.locator('[data-analytics-tab="health"]').click(); await page.getByText('No production checks were run.',{exact:true}).waitFor();
    }
    if(tab==='messages') {
      await page.locator('[data-demo-message="1"][data-operation="archived"]').click();
      await page.locator('[data-demo-filter="archived"]').click();
      await page.locator('[data-demo-reply]').locator('..').locator('summary').click();
      await page.locator('[data-demo-reply] textarea').fill('Sample only'); await page.locator('[data-demo-reply] button').click();
      await page.getByText('Demo reply simulated. No email was sent or saved to Leo’s inbox.',{exact:true}).waitFor();
    }
    if(tab==='notes') {
      await page.locator('[data-demo-note] textarea').fill('Testing note in this tab only.');await page.locator('[data-demo-note] button').click();
    }
    if(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1)) errors.push(name+': overflow on '+tab);
    await page.screenshot({path:out+name+'-'+tab+'-experience.png'});
  }
  await page.locator('[data-testing-history]').click();
  if(!(await page.locator('[data-testing-history-list]').textContent()).includes('No earlier testing conversations')) errors.push(name+': owner history unexpectedly present');
  await page.locator('[data-testing-history-dialog] [data-testing-dialog-close]').click();

  await go('editor'); await page.locator('[data-field="description"]').fill('My manual preview draft.'); await page.locator('[data-testing-editor-form] button[type="submit"]').click();
  await page.locator('[data-testing-preview]:not([hidden])').waitFor(); if (!(await page.locator('[data-testing-after]').textContent()).includes('My manual preview draft.')) errors.push(name+': manual draft not previewed');
  await page.locator('[data-testing-layout]').click(); await page.locator('[data-preview-result]').filter({ hasText:'Proposed hero rendered' }).waitFor();
  if (!(await page.frameLocator('.studio-rendered-preview iframe').locator('.identity-description').textContent()).includes('My manual preview draft.')) errors.push(name+': real hero overlay not updated');
  await page.locator('.studio-rendered-preview [data-close]').click();
  await go('assistant'); await page.locator('[data-testing-chat-form] textarea').fill('Make this shorter and publish it'); await page.locator('[data-testing-chat-form] button[type="submit"]').click();
  await page.locator('[data-testing-transcript]').getByText('Unpublished preview',{exact:true}).waitFor(); await page.locator('[data-testing-chat-form]').scrollIntoViewIfNeeded(); await page.screenshot({ path:out+name+'-assistant.png' });
  await go('editor'); if (await page.locator('[data-field="description"]').inputValue() !== 'Shorter introduction for testing only.') errors.push(name+': assistant draft did not reach editor');
  await page.locator('[data-field="description"]').scrollIntoViewIfNeeded(); await page.screenshot({ path:out+name+'-editor.png' });
  await go('assistant'); await page.locator('[data-testing-reset-chat]').click(); await page.locator('[data-testing-history]').click(); if(!(await page.locator('[data-testing-history-list]').textContent()).includes('Make this shorter')) errors.push(name+': tester chat history missing'); await page.locator('[data-testing-history-dialog] [data-testing-dialog-close]').click();
  const bounds = await page.evaluate(() => ({ overflow: document.documentElement.scrollWidth>innerWidth, storage: localStorage.length+sessionStorage.length })); if(bounds.overflow) errors.push(name+': horizontal overflow'); if(bounds.storage) errors.push(name+': tester data written to browser storage');
  if (calls.some(path => !path.includes('/testing/') && !path.endsWith('/auth/me'))) errors.push(name+': private API requested');
  await page.clock.fastForward(1800001); await page.getByText('Your 30-minute testing session has ended.',{exact:false}).waitFor(); if (await page.locator('[data-testing-fields]').count()) errors.push(name+': drafts survived expiry');
  await page.screenshot({ path:out+name+'-expired.png' }); await context.close();
}
if(!draftForwarded) errors.push('Manual draft was not forwarded to isolated testing assistant');
await browser.close(); const result={ errors, viewports:[1440,390,320], manualAndAiDraftPreview:true, heroOverlay:true, clientExpiryClearsDrafts:true, apiFixtures:'mocked; server security tested separately with SQLite', ownerAndTesterSeparation:true, fullNavigation:true, fictionalInboxAndAnalytics:true, ownInTabChatHistory:true };
await writeFile(out+'results.json',JSON.stringify(result,null,2)+'\n'); console.log(JSON.stringify(result,null,2)); if(errors.length) process.exitCode=1;
