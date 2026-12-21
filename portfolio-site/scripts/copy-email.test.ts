// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { destroyExperience, initExperience } from '../src/scripts/experience';

const markup = `
  <a href="mailto:hello@leomabuku.me">hello@leomabuku.me</a>
  <button type="button" data-copy-email="hello@leomabuku.me" aria-describedby="copy-email-status">
    <span data-copy-email-label>Copy email</span>
  </button>
  <p id="copy-email-status" data-copy-email-status role="status" aria-live="polite"></p>
`;

const mediaQuery = (query: string) =>
  ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  }) as unknown as MediaQueryList;

const writeText = vi.fn<(text: string) => Promise<void>>();
const button = () => document.querySelector<HTMLButtonElement>('[data-copy-email]')!;
const label = () => document.querySelector<HTMLElement>('[data-copy-email-label]')!;
const status = () => document.querySelector<HTMLElement>('[data-copy-email-status]')!;

beforeEach(() => {
  document.body.innerHTML = markup;
  vi.stubGlobal('matchMedia', mediaQuery);
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  writeText.mockReset();
  writeText.mockResolvedValue(undefined);
});

afterEach(() => {
  destroyExperience();
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

describe('copy email control', () => {
  it('copies the configured address and announces the result', async () => {
    initExperience();

    button().click();

    await vi.waitFor(() => expect(label().textContent).toBe('Copied'));
    expect(writeText).toHaveBeenCalledWith('hello@leomabuku.me');
    expect(status().textContent).toBe('Email address copied to clipboard.');
    expect(status().getAttribute('aria-live')).toBe('polite');
    expect(button().disabled).toBe(false);
  });

  it('reports clipboard failure without claiming success', async () => {
    writeText.mockRejectedValue(new Error('denied'));
    initExperience();

    button().click();

    await vi.waitFor(() => expect(status().dataset.state).toBe('error'));
    expect(label().textContent).toBe('Copy email');
    expect(status().textContent).toContain('Select the email address manually');
    expect(button().disabled).toBe(false);
  });

  it('removes the click handler during experience teardown', () => {
    initExperience();
    destroyExperience();

    button().click();

    expect(writeText).not.toHaveBeenCalled();
  });
});
