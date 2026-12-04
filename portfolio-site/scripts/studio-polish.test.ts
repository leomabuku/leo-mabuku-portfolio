// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderSettings } from '../src/scripts/studio-settings';
import { renderStudioInstall, studioSection } from '../src/scripts/studio-install';
import { bindStudioBrowser } from '../src/scripts/studio-browser';
const flush = () => new Promise(r => setTimeout(r, 30));
afterEach(() => { document.body.innerHTML = ''; vi.unstubAllGlobals(); });
function host() { const el = document.createElement('div'); document.body.append(el); return el; }
const stub = () => vi.stubGlobal('fetch', vi.fn(async url => {
  const path = String(url);
  if (path.includes('/schema')) return Response.json({ ok: true, dbConnected: true, tables: [] });
  if (path.includes('/auth/me')) return Response.json({ authenticated: true, user: { name: 'Leo', login: 'leomabuku' } });
  if (path.includes('/memory')) return Response.json({ ok: true, items: [], learning: true });
  if (path.includes('/policy')) return Response.json({ ok: true, models: [], approved: [] });
  if (path.includes('/browser')) return Response.json({ ok: true, snapshots: [], handoffs: [] });
  return Response.json({ ok: true, integrations: {}, web: { providers: [] } });
}));
describe('progressively disclosed Studio settings', () => {
  it('groups administrative controls instead of exposing a long configuration wall', async () => {
    stub(); const el = host(); await renderSettings(el); await flush();
    expect(el.querySelectorAll('.studio-settings-group').length).toBeGreaterThanOrEqual(8);
    expect(el.querySelectorAll('.studio-settings-group[open]')).toHaveLength(0);
    for (const selector of ['#studio-revoke-all','#studio-create-tables','#studio-mobile-code','[data-policy-form]','[data-browser-setup]']) expect(el.querySelector(selector)?.closest('.studio-settings-group')).not.toBeNull();
    expect(el.querySelectorAll(':scope > h3')).toHaveLength(0);
  });
  it('keeps only page-reading interactions in the Assistant tool view', async () => {
    stub(); const el = host(); const binding = bindStudioBrowser(el, { view: 'reader', sessionId: () => 'conversation-123', webMode: () => 'auto', busy: () => false, use: vi.fn() }); await binding.refresh();
    expect(el.querySelector('[data-browser-setup]')?.closest('details')?.hidden).toBe(true);
    expect(el.querySelector('[data-browser-handoffs]')?.hasAttribute('hidden')).toBe(true);
    expect(el.querySelector<HTMLFormElement>('[data-browser-read]')?.hidden).toBe(false);
  });
  it('keeps page input out of Settings and loads all owner integration steps', async () => {
    stub(); const el = host(); const binding = bindStudioBrowser(el, { view: 'settings', sessionId: () => 'integration-setup', webMode: () => 'auto', busy: () => false, use: vi.fn() }); await binding.refresh();
    expect(el.querySelector<HTMLFormElement>('[data-browser-read]')?.hidden).toBe(true);
    expect(fetch).toHaveBeenCalledWith(expect.stringContaining('scope=integrations'));
  });
  it('checks an existing conversation step using its original session, without sending a chat', async () => {
    const use = vi.fn(); const h = { id: 'handoff-123', sessionId: 'original-session', title: 'Check Cloudflare', url: 'https://dash.cloudflare.com/', status: 'waiting', expiresAt: '2027-01-01' };
    const f = vi.fn(async (_url, init) => Response.json(init?.method === 'POST' ? { ok: true, handoff: { ...h, status: 'verified' } } : { ok: true, snapshots: [], handoffs: [h] })); vi.stubGlobal('fetch', f);
    const el = host(); const binding = bindStudioBrowser(el, { view: 'settings', sessionId: () => 'integration-setup', webMode: () => 'auto', busy: () => false, use }); await binding.refresh();
    el.querySelector<HTMLButtonElement>('[data-check]')!.click(); await flush();
    expect(JSON.parse(String(f.mock.calls.find(c => c[1]?.method === 'POST')?.[1]?.body)).sessionId).toBe('original-session'); expect(use).not.toHaveBeenCalled();
  });
});
describe('Studio install UX', () => {
  it('provides honest manual platform instructions without a native prompt', () => {
    const el = host(); renderStudioInstall(el); expect(el.textContent).toContain('iPhone / iPad'); expect(el.textContent).toContain('Mac'); expect(el.textContent).toContain('Private pages'); expect(el.querySelector<HTMLButtonElement>('[data-install-studio]')?.disabled).toBe(true);
  });
  it('uses the real browser install event only on an explicit click', async () => {
    const el = host(); renderStudioInstall(el); const event = new Event('beforeinstallprompt', { cancelable: true }) as Event & { prompt: ReturnType<typeof vi.fn>; userChoice: Promise<{ outcome: string }> };
    event.prompt = vi.fn(async () => {}); event.userChoice = Promise.resolve({ outcome: 'accepted' }); window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true); expect(event.prompt).not.toHaveBeenCalled(); el.querySelector<HTMLButtonElement>('[data-install-studio]')!.click(); await flush(); expect(event.prompt).toHaveBeenCalledOnce(); expect(el.textContent).toContain('Installation accepted');
  });
  it('supports install shortcuts and refuses arbitrary sections', () => {
    expect(studioSection('?section=assistant')).toBe('assistant'); expect(studioSection('?section=analytics')).toBe('visitors'); expect(studioSection('?section=visitors')).toBe('visitors'); expect(studioSection('?section=javascript:alert(1)')).toBe('overview');
  });
});
