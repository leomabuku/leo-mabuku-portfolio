// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import hero from '../src/data/hero.json';
import { takeTestingInvite, renderTestingEntry, renderTestingStudio, type TestingSession } from '../src/scripts/studio-testing';
import { renderTestingInvites } from '../src/scripts/studio-testing-invites';
vi.mock('../src/scripts/studio-proposal-preview', () => ({ openProposalPreview: vi.fn() }));
const pending: Array<() => void> = [];
const tick = async () => { for (let i=0;i<12;i++) await Promise.resolve(); };
function host() { const node = document.createElement('div'); document.body.append(node); return node; }
function session(): TestingSession { return { id: 'test-session', label: '<img src=x onerror=alert(1)>', expiresAt: Date.now() + 1800000, requests: 0 }; }
function stub() {
  const handler = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    const path = String(url);
    if (path.endsWith('/sandbox')) return Response.json({ ok: true, sections: [{ id: 'hero', label: 'Homepage hero', content: JSON.stringify(hero) }] });
    if (path.endsWith('/session')) return Response.json({ ok: true, ...session() });
    if (path.endsWith('/preview')) { const body = JSON.parse(String(init?.body)); return Response.json({ ok: true, change: { path: 'portfolio-site/src/data/hero.json', content: body.content } }); }
    if (path.endsWith('/chat')) return Response.json({ ok: true, reply: '**Preview only.** <script>alert(1)</script>', answeredBy: 'Test Auto model', change: { path: 'portfolio-site/src/data/hero.json', content: JSON.stringify({ ...hero, description: 'A preview-only assistant draft.' }) } });
    if (path.endsWith('/redeem')) return Response.json({ ok: true, ...session() });
    if (path.endsWith('/invites')) return Response.json({ ok: true, invites: [] });
    throw new Error('Unexpected owner endpoint: ' + path);
  }); vi.stubGlobal('fetch', handler); return handler;
}
afterEach(() => { for (const stop of pending.splice(0)) stop(); document.body.replaceChildren(); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); history.replaceState(null, '', '/'); });
describe('temporary invite entry', () => {
  it('removes the fragment secret before any network request and never stores it', () => {
    const token = 'a'.repeat(36) + '.' + 'b'.repeat(64); history.replaceState(null, '', '/studio/#tester=' + token);
    expect(takeTestingInvite()).toBe(token); expect(location.hash).toBe(''); expect(sessionStorage.length).toBe(0); expect(localStorage.length).toBe(0);
    history.replaceState(null, '', '/studio/#tester=invalid'); expect(takeTestingInvite()).toBe(''); expect(location.hash).toBe('');
  });
  it('requires deliberate redemption, sends JSON, and clears the entry after success', async () => {
    const fetch = stub(); const enter = vi.fn(); const node = host(); renderTestingEntry(node, 'opaque-token', enter);
    expect(fetch).not.toHaveBeenCalled(); expect(node.querySelector('details')?.open).toBe(true);
    node.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await tick();
    expect(fetch).toHaveBeenCalledWith('/api/studio/testing/redeem', expect.objectContaining({ method: 'POST', body: JSON.stringify({ token: 'opaque-token', name: '' }) })); expect(enter).toHaveBeenCalledOnce(); expect(node.querySelector('input')).toBeNull();
  });
});
describe('preview-only tester workspace', () => {
  it('contains no owner navigation or publish controls, and labels are inert text', async () => {
    const fetch = stub(); const node = host(); pending.push(await renderTestingStudio(node, session()));
    expect(node.querySelectorAll('[data-studio-tab]')).toHaveLength(0); expect(node.textContent).toContain('Temporary tester'); expect(node.querySelector('[data-testing-label] img')).toBeNull();
    expect([...node.querySelectorAll('button')].some(b => /publish|save to site|pull request/i.test(b.textContent ?? ''))).toBe(false);
    expect(fetch.mock.calls.every(([url]) => String(url).includes('/api/studio/testing/'))).toBe(true);
  });
  it('validates a manual draft, renders inert before/after, and shares it with the sandbox assistant', async () => {
    const fetch = stub(); const node = host(); pending.push(await renderTestingStudio(node, session()));
    const field = node.querySelector<HTMLTextAreaElement>('[data-field="description"]')!; field.value = '<img src=x onerror=alert(1)> My draft';
    node.querySelector('form[data-testing-editor-form]')!.dispatchEvent(new Event('submit', { cancelable: true })); await tick();
    expect(node.querySelector<HTMLElement>('[data-testing-preview]')!.hidden).toBe(false); expect(node.querySelector('[data-testing-preview-content] img')).toBeNull(); expect(node.querySelector('[data-testing-after]')?.textContent).toContain('My draft');
    expect(node.querySelector('[data-testing-before]')?.textContent).toContain(hero.description);
    node.querySelector<HTMLTextAreaElement>('[data-testing-chat-form] textarea')!.value = 'Make my draft shorter'; node.querySelector('[data-testing-chat-form]')!.dispatchEvent(new Event('submit', { cancelable: true })); await tick();
    const call = fetch.mock.calls.find(([url]) => String(url).endsWith('/chat'))!; expect(JSON.parse(String(call[1]?.body)).content).toContain('My draft');
    expect(node.querySelector('[data-testing-transcript] script')).toBeNull(); expect(node.querySelector('[data-testing-transcript] strong')?.textContent).toBe('Preview only.'); expect(field.isConnected).toBe(false);
    expect(node.querySelector<HTMLTextAreaElement>('[data-field="description"]')?.value).toBe('A preview-only assistant draft.');
    expect(fetch.mock.calls.every(([url]) => String(url).includes('/api/studio/testing/'))).toBe(true); expect(localStorage.length).toBe(0);
  });
  it('clears all drafts, transcript and preview at fixed expiry rather than extending access', async () => {
    vi.useFakeTimers(); stub(); const node = host(); const s = session(); pending.push(await renderTestingStudio(node, s));
    node.querySelector<HTMLTextAreaElement>('[data-field="description"]')!.value = 'Disposable secret-like user draft';
    await vi.advanceTimersByTimeAsync(1800000);
    expect(node.textContent).toContain('30-minute testing session has ended'); expect(node.querySelector('textarea')).toBeNull(); expect(node.querySelector('[data-testing-workspace]')?.childElementCount).toBe(0); expect(node.textContent).not.toContain('Disposable');
  });
  it('detects revocation on server check and clears the workspace', async () => {
    vi.useFakeTimers(); const fetch = stub(); const node = host(); pending.push(await renderTestingStudio(node, session()));
    fetch.mockImplementation(async () => Response.json({ ok: false, message: 'Revoked' }, { status: 401 })); await vi.advanceTimersByTimeAsync(30000);
    expect(node.textContent).toContain('expired or was revoked'); expect(node.querySelector('textarea')).toBeNull();
  });
});
describe('owner invite settings', () => {
  it('loads management data only on opening the disclosure, and shows one-time link without caching it', async () => {
    const fetch = stub(); const node = host(); renderTestingInvites(node); expect(fetch).not.toHaveBeenCalled();
    const details = node.querySelector('details')!; details.open = true; details.dispatchEvent(new Event('toggle')); await tick(); expect(fetch).toHaveBeenCalledWith('/api/studio/testing/invites', expect.anything());
    fetch.mockImplementation(async (_url, init) => Response.json(init?.method === 'POST' ? { ok: true, token: 'single-use-token' } : { ok: true, invites: [] }));
    node.querySelector<HTMLInputElement>('input[name="label"]')!.value = 'My friend'; node.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true })); await tick();
    expect(node.querySelector<HTMLInputElement>('[data-invite-link]')?.value).toContain('/studio/#tester=single-use-token'); expect(node.querySelector<HTMLInputElement>('[data-invite-token]')?.value).toBe('single-use-token');const writeText = vi.fn().mockResolvedValue(undefined); Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    node.querySelector<HTMLButtonElement>('[data-copy-invite]')!.click(); await tick();
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining("I'd like you to help me test Leo Studio,"));
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining("You can't publish"));
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('/studio/#tester=single-use-token')); expect(localStorage.length).toBe(0); expect(sessionStorage.length).toBe(0);
  });
});

describe('owner activity reports and summaries', () => {
  it('loads the timeline on demand, renders inert metadata and generates an explicitly labelled summary', async () => {
    const fetch=stub(); const node=host();
    fetch.mockImplementation(async (url,init)=> {
      if(String(url).includes('/activity')) return Response.json(init?.method==='POST' ? {ok:true,summary:'The tester tried the editor. Nothing was published.',answeredBy:'Test free model'} : {ok:true,activities:[{at:Date.now(),description:'Opened the Site Editor <img src=x>'}],limit:200});
      return Response.json({ok:true,invites:[{id:'test-id',label:'Jane',redeemedAt:Date.now(),createdAt:Date.now(),inviteExpiresAt:Date.now()+86400000,expiresAt:Date.now()+1800000,requests:1}]});
    });
    renderTestingInvites(node); const group=node.querySelector('details')!; group.open=true; group.dispatchEvent(new Event('toggle')); await tick();
    expect(fetch.mock.calls.some(([url])=>String(url).includes('/activity'))).toBe(false);
    const report=node.querySelector<HTMLDetailsElement>('.studio-testing-report')!; report.open=true; report.dispatchEvent(new Event('toggle')); await tick();
    expect(report.querySelector('li')?.textContent).toContain('Opened the Site Editor'); expect(report.querySelector('img')).toBeNull();
    report.querySelector<HTMLButtonElement>('button')!.click(); await tick(); expect(report.textContent).toContain('AI summary (Test free model)'); expect(report.textContent).toContain('Nothing was published');
  });
});
