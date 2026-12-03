// @vitest-environment jsdom
/**
 * The assistant panel, in a real DOM, with a stubbed server.
 *
 * The server tests prove the mode is enforced. These prove the panel does not
 * undo that work in the telling: a read-only mode must look read-only, an answer
 * must show what it was built on, and a gap in the evidence must be visible
 * rather than a small grey footnote nobody reads.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MODES } from '../functions/api/studio/ai/_modes';
import { createAssistant } from '../src/scripts/studio-assistant';

let panel: HTMLElement;

const status = {
  ok: true,
  configured: true,
  provider: 'openai',
  model: 'gpt-test',
  chainLength: 1,
  canPublish: true,
  keys: { present: ['OPENAI_API_KEY'], missing: [], unexpected: [] },
  available: [],
  models: [],
  modes: MODES.map((entry) => ({ id: entry.id, label: entry.label, blurb: entry.blurb, canChange: entry.changes })),
};

const answer = (overrides: Record<string, unknown> = {}) => ({
  ok: true,
  reply: 'The contact form posts to /api/contact.',
  label: 'gpt-test',
  proposal: null,
  evidence: {
    files: [{ path: 'portfolio-site/functions/api/contact.ts', why: 'endpoint, serves /api/contact', truncated: false }],
    commit: 'abcdef1234567',
    usedMap: true,
    analytics: null,
    problems: [],
  },
  notice: null,
  mode: { id: 'research', label: 'Research', canChange: false },
  ...overrides,
});

let sent: Array<Record<string, unknown>> = [];

function stubServer(body: unknown = answer()) {
  sent = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/studio/ai/chat') && (!init || init.method !== 'POST')) {
        return new Response(JSON.stringify(status));
      }
      if (url.includes('/api/studio/ai/chat')) {
        sent.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return new Response(JSON.stringify(body));
      }
      if (url.includes('/api/studio/repo-map')) {
        return new Response(
          JSON.stringify({
            ok: true,
            built: true,
            commit: 'abcdef1234567',
            head: 'abcdef1234567',
            stale: false,
            staleReason: null,
            counts: { endpoint: 40, page: 14 },
            read: 200,
          })
        );
      }
      return new Response(JSON.stringify({ ok: true }));
    })
  );
}

const text = () => panel.textContent ?? '';
const modeButton = (id: string) => ({
  click: () => { const select = panel.querySelector<HTMLSelectElement>('[data-assistant-mode]')!; select.value = id; select.dispatchEvent(new Event('change', { bubbles: true })); },
  getAttribute: (_name: string) => String(panel.querySelector<HTMLSelectElement>('[data-assistant-mode]')?.value === id),
});

async function mount() {
  const assistant = createAssistant();
  await assistant.mount(panel);
}

async function ask(question: string) {
  const input = panel.querySelector<HTMLTextAreaElement>('[data-assistant-input]')!;
  input.value = question;
  panel.querySelector<HTMLFormElement>('[data-assistant-form]')!.dispatchEvent(new Event('submit', { cancelable: true }));
  // The send path awaits mount's async work and the fetch; let it settle.
  await vi.waitFor(() => {
    if (panel.querySelector('.studio-thinking')) throw new Error('still drafting');
    if (!panel.querySelector('.studio-msg.assistant')) throw new Error('no answer yet');
  });
}

beforeEach(() => {
  panel = document.createElement('section');
  document.body.replaceChildren(panel);
  localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('the four modes', () => {
  it('draws Auto plus the server modes and starts in Auto', async () => {
    stubServer();
    await mount();
    const buttons = [...panel.querySelectorAll<HTMLOptionElement>('[data-assistant-mode] option')].map(b => b.value);
    expect(buttons).toEqual(['auto', 'research', 'analysis', 'planning', 'implement']);
    expect(modeButton('auto')?.getAttribute('aria-selected')).toBe('true');
  });

  it('says out loud that a read-only mode is enforced by the server', async () => {
    stubServer();
    await mount();
    modeButton('research')!.click();
    expect(text().toLowerCase()).toContain('cannot change anything');
    expect(text()).toContain('refused by the server');
  });

  it('sends the chosen mode with the message', async () => {
    stubServer();
    await mount();
    modeButton('analysis')!.click();
    await ask('how did traffic move this month?');
    expect(sent[0]?.mode).toBe('analysis');
  });

  it('remembers the mode across a reload', async () => {
    stubServer();
    await mount();
    modeButton('planning')!.click();
    expect(localStorage.getItem('studio-ai-mode-v2')).toBe('planning');

    panel.replaceChildren();
    await mount();
    expect(modeButton('planning')?.getAttribute('aria-selected')).toBe('true');
  });

  it('changes the composer wording, so the panel does not invite an edit it will refuse', async () => {
    stubServer();
    await mount();
    const input = panel.querySelector<HTMLTextAreaElement>('[data-assistant-input]')!;
    expect(input.placeholder).toBe('Message your assistant…');
    expect(panel.querySelector('[data-assistant-mode]')?.getAttribute('aria-label')).toBe('Assistant mode');

    modeButton('research')!.click();
    expect(input.placeholder).toContain('Ask a question');
  });
});

describe('what an answer was built on', () => {
  it('shows the files that were read, with the commit', async () => {
    stubServer();
    await mount();
    await ask('where is the contact endpoint?');
    expect(text()).toContain('Read 1 file at abcdef1');
    expect(text()).toContain('portfolio-site/functions/api/contact.ts');
  });

  it('shows a read failure rather than quietly answering without it', async () => {
    stubServer(
      answer({
        evidence: {
          files: [],
          commit: 'abcdef1234567',
          usedMap: true,
          analytics: null,
          problems: ['portfolio-site/functions/api/contact.ts could not be read from GitHub at abcdef1.'],
        },
      })
    );
    await mount();
    await ask('where is the contact endpoint?');
    expect(text()).toContain('could not be read from GitHub');
  });

  it('says when the analytics report was consulted, and for which window', async () => {
    stubServer(
      answer({
        evidence: {
          files: [],
          commit: 'abcdef1234567',
          usedMap: true,
          analytics: { days: 90 },
          problems: [],
        },
      })
    );
    await mount();
    await ask('how did traffic move this quarter?');
    expect(text()).toContain('Leo Studio analytics, last 90 days');
  });

  it('repeats a mode clash the server reported', async () => {
    stubServer(
      answer({
        notice: 'This request sounds like a change, and the assistant is in Research mode, where it cannot change anything.',
      })
    );
    await mount();
    modeButton('research')!.click();
    await ask('add a country column to the report');
    expect(text()).toContain('Research mode, where it cannot change anything');
  });

  it('still shows a proposal in Implementation mode', async () => {
    stubServer(
      answer({
        mode: { id: 'implement', label: 'Implementation', canChange: true },
        proposal: {
          title: 'Refresh the status line',
          summary: 'One line changed.',
          changes: [{ path: 'portfolio-site/src/data/profile.json', content: '{"status":"Testing"}' }],
        },
      })
    );
    await mount();
    await ask('refresh my status line');
    expect(text()).toContain('Proposed change');
    expect(text()).toContain('Send to GitHub as PR');
  });
});

describe('automatic source checks', () => {
  it('does not require a map button before sending a message', async () => {
    stubServer(); await mount();
    expect(text()).toContain('checked automatically with each message');
    expect(panel.querySelector('[data-map-build]')).toBeNull();
    await ask('what changed on the site?'); expect(sent.length).toBe(1);
    expect(typeof sent[0].sessionId).toBe('string');
  });
});

describe('the mode list the server owns', () => {
  it('is the list the panel draws, so the two cannot drift', () => {
    expect(status.modes.map((entry) => entry.id)).toEqual(MODES.map((entry) => entry.id));
    // Only Implementation may change anything; a new mode must be decided here.
    expect(MODES.filter((entry) => entry.changes).map((entry) => entry.id)).toEqual(['implement']);
  });

  it('tells a read-only mode not to touch the repository, in its own words', () => {
    for (const mode of MODES.filter((entry) => !entry.changes)) {
      expect(mode.rules).toContain('"changes": []');
    }
    expect(MODES.find((entry) => entry.id === 'implement')?.rules).not.toContain('Return "changes": [] always');
  });
});

describe('saving an analysis as recommendations', () => {
  it('offers to keep the findings, and shows what was saved and what was skipped', async () => {
    let saved = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('/api/studio/ai/chat') && (!init || init.method !== 'POST')) return new Response(JSON.stringify(status));
        if (url.includes('/api/studio/ai/chat')) {
          return new Response(
            JSON.stringify(
              answer({
                mode: { id: 'analysis', label: 'Analysis', canChange: false },
                findings: [
                  { title: 'Add a title tag to /notes/', evidence: '0 clicks from 412 impressions.', impact: 'high', confidence: 'medium' },
                  { title: 'Fix the sitemap', evidence: 'No lastmod anywhere.', impact: 'medium', confidence: 'high' },
                ],
              })
            )
          );
        }
        if (url.includes('/api/studio/recommendations')) {
          saved += 1;
          return new Response(
            JSON.stringify({ ok: true, added: [{ id: 'rec-1' }], skipped: [{ title: 'Fix the sitemap', why: 'already implemented' }] })
          );
        }
        return new Response(JSON.stringify({ ok: true }));
      })
    );
    await mount();
    modeButton('analysis')!.click();
    await ask('what should I fix this month?');

    expect(text()).toContain('Recommendations from this analysis');
    expect(text()).toContain('Add a title tag to /notes/');
    expect(text()).toContain('high impact');

    panel.querySelector<HTMLButtonElement>('[data-save-findings]')!.click();
    await vi.waitFor(() => {
      if (saved === 0) throw new Error('not saved yet');
    });
    await vi.waitFor(() => {
      if (!(panel.textContent ?? '').includes('Saved 1 recommendation')) throw new Error('not reported');
    });
    // The duplicate is named, not silently dropped.
    expect(text()).toContain('1 already decided: already implemented');
  });

  it('shows no keep button when an analysis found nothing worth acting on', async () => {
    stubServer(answer({ findings: [] }));
    await mount();
    modeButton('analysis')!.click();
    await ask('how is the site doing?');
    expect(panel.querySelector('[data-save-findings]')).toBeNull();
  });
});


describe('conversation workspace controls', () => {
  it('sends web Off with the message and keeps errors outside collapsed diagnostics', async () => {
    stubServer({ ok: false, message: 'Provider unavailable' }); await mount();
    const web = panel.querySelector<HTMLSelectElement>('[data-web-mode]')!;
    web.value = 'off'; web.dispatchEvent(new Event('change'));
    await ask('Research documentation');
    expect(sent[0].webMode).toBe('off');
    expect(panel.querySelector('.studio-error')?.closest('details')).toBeNull();
    expect(panel.querySelector('[data-assistant-memory]')).toBeNull();
  });
  it('preserves the conversation and draft when remounting after Settings', async () => {
    stubServer(); const { createAssistant } = await import('../src/scripts/studio-assistant');
    const assistant = createAssistant(); await assistant.mount(panel); await ask('Explain the contact form');
    const input = panel.querySelector<HTMLTextAreaElement>('[data-assistant-input]')!;
    input.value = 'My next thought'; input.dispatchEvent(new Event('input'));
    await assistant.mount(panel);
    expect(panel.querySelector<HTMLTextAreaElement>('[data-assistant-input]')!.value).toBe('My next thought');
    expect(panel.querySelectorAll('.studio-msg')).toHaveLength(2);
  });
});
