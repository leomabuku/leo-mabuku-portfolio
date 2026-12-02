/**
 * Contact form.
 *
 * The form posts to /api/contact, which emails the message to Leo. With
 * JavaScript on, the submit goes out in the background and the page reports
 * what happened in place. With JavaScript off, the browser posts the form
 * itself and the endpoint answers with a small confirmation page.
 */

type TurnstileApi = {
  render: (container: HTMLElement, options: { sitekey: string; theme?: 'auto' | 'light' | 'dark' }) => string;
  reset: (widgetId?: string) => void;
  remove: (widgetId: string) => void;
};

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

type EndpointConfig = { turnstile?: boolean; siteKey?: string | null };
type EndpointResult = { ok?: boolean; error?: string; message?: string; fields?: Record<string, string> };

const TURNSTILE_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

let cleanup: (() => void) | undefined;

export function destroyContactForm() {
  cleanup?.();
  cleanup = undefined;
}

export function initializeContactForm() {
  const form = document.querySelector<HTMLFormElement>('.contact-form');
  if (!form) return;
  destroyContactForm();

  const controller = new AbortController();
  const { signal } = controller;
  const status = form.querySelector<HTMLElement>('.form-status');
  const button = form.querySelector<HTMLButtonElement>('button[type="submit"]');
  const label = button?.querySelector<HTMLElement>('[data-submit-label]');
  const idleLabel = label?.textContent ?? '';
  const slot = form.querySelector<HTMLElement>('[data-turnstile]');
  let widgetId: string | undefined;

  const setStatus = (
    state: 'sending' | 'sent' | 'error',
    message: string,
    link?: { href: string; text: string },
  ) => {
    if (!status) return;
    status.textContent = message;
    if (link) {
      const anchor = document.createElement('a');
      anchor.href = link.href;
      anchor.textContent = link.text;
      status.append(' ', anchor);
    }
    status.dataset.state = state;
  };

  const setBusy = (busy: boolean) => {
    const hadFocus = document.activeElement === button;
    form.setAttribute('aria-busy', String(busy));
    if (button) button.disabled = busy;
    if (label) label.textContent = busy ? 'Sending…' : idleLabel;
    // A disabled button gives up focus in some browsers, so hand it back when it returns.
    if (!busy && hadFocus) button?.focus();
  };

  /** Anything the visitor cannot fix by editing a field also offers the direct address. */
  const showFailure = (message: string, offerEmail: boolean) => {
    const email = form.dataset.contactEmail;
    setStatus('error', offerEmail && email ? `${message} You can also email me directly at` : message, offerEmail && email ? { href: `mailto:${email}`, text: email } : undefined);
  };

  const loadTurnstile = () =>
    new Promise<void>((resolve, reject) => {
      if (window.turnstile) {
        resolve();
        return;
      }
      const existing = document.querySelector<HTMLScriptElement>('script[data-turnstile-script]');
      const script = existing ?? document.createElement('script');
      script.addEventListener('load', () => resolve(), { once: true });
      script.addEventListener('error', () => reject(new Error('Turnstile did not load')), { once: true });
      if (existing) return;
      script.src = TURNSTILE_SRC;
      script.async = true;
      script.dataset.turnstileScript = 'true';
      document.head.append(script);
    });

  /** The endpoint decides whether a widget is needed, so the two cannot drift apart. */
  const prepareTurnstile = async () => {
    if (!slot) return;
    try {
      const response = await fetch('/api/contact', { headers: { accept: 'application/json' }, signal });
      const config = (await response.json()) as EndpointConfig;
      if (!config.turnstile || !config.siteKey) return;
      await loadTurnstile();
      if (signal.aborted || !window.turnstile) return;
      widgetId = window.turnstile.render(slot, { sitekey: config.siteKey, theme: 'dark' });
      slot.hidden = false;
    } catch {
      // The server still has the final say, and the form reports what it answers.
    }
  };

  form.addEventListener(
    'submit',
    async (event) => {
      event.preventDefault();
      if (button?.disabled || !form.reportValidity()) return;
      const data = new FormData(form);
      const payload = {
        name: String(data.get('name') ?? ''),
        email: String(data.get('email') ?? ''),
        subject: String(data.get('subject') ?? ''),
        message: String(data.get('message') ?? ''),
        fax: String(data.get('fax') ?? ''),
        'cf-turnstile-response': String(data.get('cf-turnstile-response') ?? ''),
      };

      setBusy(true);
      setStatus('sending', 'Sending your message…');
      try {
        const response = await fetch(form.action, {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify(payload),
          signal,
        });
        const result = (await response.json().catch(() => null)) as EndpointResult | null;
        if (response.ok && result?.ok) {
          form.reset();
          setStatus('sent', result.message ?? 'Thanks. Your message has been sent.');
        } else {
          const fieldMessage = result?.fields ? Object.values(result.fields)[0] : undefined;
          showFailure(fieldMessage ?? result?.message ?? 'Your message could not be sent right now.', result?.error !== 'validation');
        }
      } catch {
        if (!signal.aborted) showFailure('Your message could not be sent right now.', true);
      } finally {
        if (!signal.aborted) setBusy(false);
        // A Turnstile token works once, so the next attempt needs a fresh one.
        if (widgetId) window.turnstile?.reset(widgetId);
      }
    },
    { signal },
  );

  void prepareTurnstile();

  cleanup = () => {
    controller.abort();
    if (widgetId) window.turnstile?.remove(widgetId);
  };
}
