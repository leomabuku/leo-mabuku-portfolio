/** Copy the public contact address without taking away the mailto fallback. */
let cleanup: (() => void) | undefined;

export function destroyCopyEmail() {
  cleanup?.();
  cleanup = undefined;
}

export function initializeCopyEmail() {
  const button = document.querySelector<HTMLButtonElement>('[data-copy-email]');
  if (!button) return;
  destroyCopyEmail();

  const controller = new AbortController();
  const { signal } = controller;
  const email = button.dataset.copyEmail?.trim();
  const status = document.querySelector<HTMLElement>('[data-copy-email-status]');
  const label = button.querySelector<HTMLElement>('[data-copy-email-label]');
  const idleLabel = label?.textContent?.trim() || 'Copy email';
  let resetTimer: ReturnType<typeof setTimeout> | undefined;

  const setStatus = (message: string, state: 'success' | 'error') => {
    if (!status) return;
    status.textContent = message;
    status.dataset.state = state;
  };

  const reset = () => {
    if (label) label.textContent = idleLabel;
    button.removeAttribute('data-state');
    button.disabled = false;
  };

  const scheduleReset = () => {
    if (resetTimer) clearTimeout(resetTimer);
    resetTimer = setTimeout(reset, 2200);
  };

  button.addEventListener(
    'click',
    async () => {
      if (!email || button.disabled) return;
      button.disabled = true;
      try {
        if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
        await navigator.clipboard.writeText(email);
        if (signal.aborted) return;
        button.dataset.state = 'copied';
        if (label) label.textContent = 'Copied';
        setStatus('Email address copied to clipboard.', 'success');
      } catch {
        if (signal.aborted) return;
        if (label) label.textContent = idleLabel;
        setStatus('Copy failed. Select the email address manually.', 'error');
      } finally {
        if (!signal.aborted) {
          button.disabled = false;
          scheduleReset();
        }
      }
    },
    { signal },
  );

  cleanup = () => {
    controller.abort();
    if (resetTimer) clearTimeout(resetTimer);
    reset();
  };
}
