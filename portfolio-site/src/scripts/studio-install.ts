type InstallPrompt = Event & { prompt(): Promise<void>; userChoice: Promise<{ outcome: string }> };
let promptEvent: InstallPrompt | null = null;
let installed = false;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach(fn => fn());
window.addEventListener('beforeinstallprompt', event => { event.preventDefault(); promptEvent = event as InstallPrompt; notify(); });
window.addEventListener('appinstalled', () => { installed = true; promptEvent = null; notify(); });
/** A Studio-scoped worker never stores owner pages, API responses or tokens. */
export function registerStudioWorker() {
  if ('serviceWorker' in navigator && location.protocol === 'https:') void navigator.serviceWorker.register('/studio/sw.js', { scope: '/studio/' }).catch(() => undefined);
}
export function renderStudioInstall(host: HTMLElement) {
  notify();
  host.innerHTML = `<details class="studio-settings-group"><summary>Install Leo Studio</summary><div class="studio-settings-section"><p>Launch directly into Studio from your home screen, taskbar or Dock. Signing in is still required. Private pages and conversations are not saved for offline use.</p><button type="button" class="studio-btn" data-install-studio>Install Studio</button><p role="status" data-install-status></p><details><summary>Installation instructions by platform</summary><ul><li><strong>Android:</strong> open Studio in Chrome or Edge, then use the browser menu → Install app or Add to Home screen.</li><li><strong>iPhone / iPad:</strong> open Studio in Safari → Share → Add to Home Screen, with Open as Web App enabled if offered.</li><li><strong>Windows / Linux:</strong> Chrome or Edge → the address-bar install icon, or the browser’s app menu.</li><li><strong>Mac:</strong> Safari → File → Add to Dock on supported macOS versions, or use Chrome / Edge’s install action.</li></ul><p>Menu names and installation support vary by browser and operating system. If installation is unavailable, bookmark this page. Installation does not bypass owner authentication.</p></details></div></details>`;
  const button = host.querySelector<HTMLButtonElement>('[data-install-studio]')!;
  const status = host.querySelector<HTMLElement>('[data-install-status]')!;
  const paint = () => {
    if (!host.isConnected) { listeners.delete(paint); return; }
    const standalone = installed || window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone;
    button.hidden = Boolean(standalone); button.disabled = !promptEvent;
    status.textContent = standalone ? 'Studio is running as an installed app.' : promptEvent ? 'Your browser is ready to install Studio.' : 'Use your browser’s install or Add to Home Screen action. Instructions below.';
  };
  listeners.add(paint); paint();
  button.onclick = async () => { const event = promptEvent; if (!event) return; button.disabled = true; try { await event.prompt(); const choice = await event.userChoice; promptEvent = null; paint(); status.textContent = choice.outcome === 'accepted' ? 'Installation accepted. Look for Leo Studio in your apps.' : 'Installation dismissed. You can use the browser menu later.'; } catch { status.textContent = 'Use the browser menu to install Studio.'; } };
}
export function studioSection(search: string): string {
  const section = new URLSearchParams(search).get('section');
  if (section === 'analytics') return 'visitors';
  return ['overview','assistant','messages','visitors','projects','notes','settings','editor','audit','media'].includes(section ?? '') ? section! : 'overview';
}
