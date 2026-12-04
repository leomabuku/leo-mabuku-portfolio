// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bindStudioBrowser } from '../src/scripts/studio-browser';
const snapshot = { id: 'snapshot-1234', url: 'https://example.com/article', provider: 'direct', checkedAt: '2026-12-03T12:00:00Z', text: '<script>stealCookies()</script><img src=x onerror=alert(1)>', links: ['https://example.com/more', 'javascript:alert(1)'] };
const handoff = { id: 'handoff-1234', title: 'Cloudflare setup', url: 'https://dash.cloudflare.com/', instructions: 'Keep keys out of chat.', status: 'waiting', expiresAt: '2026-12-04T12:00:00Z' };
async function fixture(overrides = {}) {
  const host = document.createElement('div'); document.body.append(host);
  const options = { sessionId: () => 'conversation-1234', webMode: () => 'auto', busy: () => false, use: vi.fn(), ...overrides };
  const binding = bindStudioBrowser(host, options); await binding.refresh();
  return { host, options, binding };
}
const flush = () => new Promise(resolve => setTimeout(resolve, 20));
afterEach(() => { document.body.innerHTML = ''; vi.unstubAllGlobals(); });
describe('public text-browser UI', () => {
  it('renders external text inertly and offers only safe links', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ ok: true, snapshots: [snapshot], handoffs: [handoff] })));
    const { host, options } = await fixture(); expect(host.querySelector('script')).toBeNull(); expect(host.querySelector('img')).toBeNull(); expect(host.querySelector('pre')?.textContent).toContain('<script>');
    expect(host.querySelectorAll('[data-follow]')).toHaveLength(1);
    host.querySelector<HTMLButtonElement>('[data-use-snapshot]')!.click(); expect(options.use).toHaveBeenCalledWith('snapshot', snapshot.id, expect.any(String), false);
    expect(host.querySelector('a')?.getAttribute('rel')).toBe('noopener noreferrer');
  });
  it('does not inspect external tabs or resume merely because a dashboard was opened', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ ok: true, snapshots: [], handoffs: [handoff] })));
    const { host, options } = await fixture(); expect(options.use).not.toHaveBeenCalled(); expect(host.textContent).toContain('does not verify completion'); expect(host.querySelector('iframe')).toBeNull();
  });
  it.each([['verified', true], ['waiting', false]])('continues only after a successful live check (%s)', async (status, continued) => {
    vi.stubGlobal('fetch', vi.fn(async (_url, init) => init?.method === 'POST' ? Response.json({ ok: true, handoff: { ...handoff, status, verification: 'Fixed integration check result.' } }) : Response.json({ ok: true, handoffs: [handoff], snapshots: [] })));
    const { host, options } = await fixture(); host.querySelector<HTMLButtonElement>('[data-check]')!.click(); await flush();
    expect(options.use.mock.calls.length > 0).toBe(continued);
    if (continued) expect(options.use).toHaveBeenCalledWith('handoff', handoff.id, expect.stringContaining('exactly what was verified'), true);
  });
  it('permits an explicit unverified confirmation without labelling it verified', async () => {
    vi.stubGlobal('fetch', vi.fn(async (_url, init) => init?.method === 'POST' ? Response.json({ ok: true, handoff: { ...handoff, status: 'confirmed', verification: 'Owner confirmation, not independently verified.' } }) : Response.json({ ok: true, handoffs: [handoff], snapshots: [] })));
    const { host, options } = await fixture(); host.querySelector<HTMLButtonElement>('[data-confirm]')!.click(); await flush(); expect(options.use).toHaveBeenCalledWith('handoff', handoff.id, expect.any(String), true); expect(host.querySelector('[data-browser-status]')?.textContent).toContain('not independently verified');
  });
  it('blocks network browser work while Web Off', async () => {
    const f = vi.fn(async () => Response.json({ ok: true, snapshots: [], handoffs: [handoff] })); vi.stubGlobal('fetch', f);
    const { host } = await fixture({ webMode: () => 'off' }); f.mockClear(); host.querySelector<HTMLButtonElement>('[data-check]')!.click(); await flush(); expect(f).not.toHaveBeenCalled(); expect(host.textContent).toContain('Web tools are off');
  });
  it('discards a late response after switching conversations', async () => {
    let id = 'conversation-1234'; let resolve: (v: Response) => void;
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(r => { resolve = r; })));
    const host = document.createElement('div'); document.body.append(host); const options = { sessionId: () => id, webMode: () => 'auto', busy: () => false, use: vi.fn() };
    const binding = bindStudioBrowser(host, options); const loading = binding.refresh(); id = 'conversation-5678'; resolve!(Response.json({ ok: true, snapshots: [snapshot], handoffs: [handoff] })); await loading;
    expect(host.querySelector('[data-use-snapshot]')).toBeNull(); expect(options.use).not.toHaveBeenCalled();
  });
  it('reports verification errors without continuing', async () => {
    vi.stubGlobal('fetch', vi.fn(async (_url, init) => init?.method === 'POST' ? Response.json({ ok: false, message: 'Check failed safely.' }, { status: 503 }) : Response.json({ ok: true, handoffs: [handoff], snapshots: [] })));
    const { host, options } = await fixture(); host.querySelector<HTMLButtonElement>('[data-check]')!.click(); await flush(); expect(host.textContent).toContain('Check failed safely.'); expect(options.use).not.toHaveBeenCalled(); expect(host.querySelector<HTMLButtonElement>('[data-check]')?.disabled).toBe(false);
  });
});
