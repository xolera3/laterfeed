import { logger } from '../../shared/logger';
import type { ToastOptions } from '../../shared/toastMessage';
// Inline the icon to avoid YouTube's cross-origin connection reports.
import toastIconUrl from '../../../public/icon-32.png?inline';

const log = logger.withContext('Toast');
const DEFAULT_DURATION_MS = 4000;

const styles = `
  :host {
    all: initial;
    color-scheme: dark;
    position: fixed;
    left: 16px;
    bottom: 72px;
    /* Above both captured YouTube guide layers (2021 / 2030). */
    z-index: 2040;
    max-width: min(344px, calc(100% - 32px));
    pointer-events: none;
  }

  .toast {
    display: flex;
    align-items: center;
    font: 400 14px/20px system-ui, sans-serif;
    color: #f1f1f1;
    direction: ltr;
    overflow-wrap: anywhere;
  }

  .toast.visible {
    gap: 10px;
    padding: 6px 6px 6px 10px;
    border-radius: 6px;
    background: #2b2b2b;
    box-shadow: 0 3px 10px rgb(0 0 0 / 25%);
  }

  .brand { flex: none; width: 24px; height: 24px; border-radius: 6px; }
  .toast:not(.visible) .brand { display: none; }

  button {
    flex: none;
    width: 32px;
    height: 32px;
    padding: 0;
    border: 0;
    border-radius: 4px;
    background: transparent;
    color: #d4d4d4;
    cursor: pointer;
    pointer-events: auto;
  }

  button:not([hidden]) { display: grid; place-items: center; }
  button:hover { color: #f1f1f1; background: #3a3a3a; }
  button:focus-visible { outline: 2px solid #2b89f5; }

  .close-icon {
    width: 14px;
    height: 14px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5;
    stroke-linecap: round;
  }
`;

/** A single toast slot per document, independent of YouTube's renderer. */
function attachStyles(shadow: ShadowRoot): void {
  try {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(styles);
    shadow.adoptedStyleSheets = [sheet];
  } catch {
    // Firefox isolated-world Xray wrappers can reject adoptedStyleSheets assignment.
    const style = document.createElement('style');
    style.textContent = styles;
    shadow.append(style);
  }
}

export function createToastNotifier() {
  const host = document.createElement('div');
  host.id = 'laterfeed-toast';
  const shadow = host.attachShadow({ mode: 'open' });
  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.lang = 'en';
  const brand = document.createElement('img');
  brand.className = 'brand';
  brand.alt = '';
  const message = document.createElement('span');
  message.setAttribute('role', 'status');
  message.setAttribute('aria-label', 'LaterFeed');
  message.setAttribute('aria-atomic', 'true');
  const dismiss = document.createElement('button');
  dismiss.type = 'button';
  dismiss.setAttribute('aria-label', 'Dismiss LaterFeed notification');
  dismiss.hidden = true;
  const svgNamespace = 'http://www.w3.org/2000/svg';
  const closeIcon = document.createElementNS(svgNamespace, 'svg');
  closeIcon.classList.add('close-icon');
  closeIcon.setAttribute('viewBox', '0 0 14 14');
  closeIcon.setAttribute('aria-hidden', 'true');
  const closePath = document.createElementNS(svgNamespace, 'path');
  closePath.setAttribute('d', 'M3.5 3.5l7 7m0-7l-7 7');
  closeIcon.append(closePath);
  dismiss.append(closeIcon);

  try {
    attachStyles(shadow);
    brand.src = toastIconUrl;
    toast.append(brand, message, dismiss);
    shadow.append(toast);
    // Replace any orphaned host left behind when Firefox re-injects content scripts on reload.
    document.getElementById('laterfeed-toast')?.remove();
    // Mount the empty live region at document_start, before the first message.
    document.documentElement.append(host);
  } catch (error) {
    log.warn('Could not mount notification UI', error);
    return null;
  }

  let activeId: string | undefined;
  let timer: number | undefined;
  const shownOnce = new Set<string>();

  function hide(): void {
    window.clearTimeout(timer);
    timer = undefined;
    activeId = undefined;
    dismiss.hidden = true;
    message.textContent = '';
    toast.classList.remove('visible');
  }

  function show(text: string, { id = 'ytwl-toast', duration = DEFAULT_DURATION_MS, showOnce = false }: ToastOptions = {}): void {
    if (!text.trim() || (showOnce && shownOnce.has(id))) return;
    if (showOnce) shownOnce.add(id);

    window.clearTimeout(timer);
    activeId = id;
    message.textContent = text;
    toast.classList.add('visible');
    dismiss.hidden = false;
    timer = window.setTimeout(() => {
      timer = undefined;
      if (shadow.activeElement !== dismiss) hide();
    }, duration);
  }

  function close(id: string): void {
    if (activeId === id) hide();
  }

  dismiss.addEventListener('click', hide);
  dismiss.addEventListener('blur', () => {
    if (activeId !== undefined && timer === undefined) hide();
  });

  return { show, close };
}
