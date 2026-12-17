import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createToastNotifier } from './toast';

let notifier: NonNullable<ReturnType<typeof createToastNotifier>>;
let host: HTMLDivElement;
let status: HTMLElement;
let dismiss: HTMLButtonElement;

beforeEach(() => {
  vi.useFakeTimers();
  const renderer = createToastNotifier();
  const toastHost = document.querySelector<HTMLDivElement>('#laterfeed-toast');
  const liveRegion = toastHost?.shadowRoot?.querySelector<HTMLElement>('[role="status"]');
  const button = toastHost?.shadowRoot?.querySelector('button');
  if (!renderer || !toastHost || !liveRegion || !button) throw new Error('Notification UI failed to mount');
  notifier = renderer;
  host = toastHost;
  status = liveRegion;
  dismiss = button;
});

afterEach(() => {
  host?.remove();
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe('tab notifications', () => {
  it('displays a plain-text message and auto-dismisses at the end of its duration', () => {
    expect(status.textContent).toBe('');
    expect(status.getAttribute('aria-label')).toBe('LaterFeed');
    expect(host.shadowRoot?.querySelector('img')?.src).toMatch(/^data:image\/png;base64,/);
    expect(dismiss.hidden).toBe(true);

    notifier.show('<b>Sync complete</b>', { duration: 1000 });
    expect(status.textContent).toBe('<b>Sync complete</b>');
    expect(status.children).toHaveLength(0);
    expect(dismiss.hidden).toBe(false);
    expect(host.shadowRoot?.activeElement).toBeNull();

    vi.advanceTimersByTime(1000);
    expect(status.textContent).toBe('');
    expect(dismiss.hidden).toBe(true);
  });

  it('replaces a message without letting its old timer or close request dismiss the replacement', () => {
    notifier.show('Syncing', { id: 'sync', duration: 1000 });
    vi.advanceTimersByTime(700);
    notifier.show('Synced', { id: 'result', duration: 1000 });

    notifier.close('sync');
    vi.advanceTimersByTime(300);
    expect(status.textContent).toBe('Synced');

    notifier.close('result');
    expect(status.textContent).toBe('');
  });

  it('honors showOnce per ID even after manual dismissal', () => {
    notifier.show('Refresh to view', { id: 'ready', showOnce: true });
    dismiss.click();
    expect(status.textContent).toBe('');

    notifier.show('Refresh to view', { id: 'ready', showOnce: true });
    expect(dismiss.hidden).toBe(true);

    notifier.show('Syncing', { id: 'sync' });
    expect(status.textContent).toBe('Syncing');
  });

  it('leaves the dismiss button available while it has keyboard focus', () => {
    notifier.show('Sync complete', { duration: 1000 });
    dismiss.focus();

    vi.advanceTimersByTime(1000);
    expect(dismiss.hidden).toBe(false);

    dismiss.blur();
    expect(dismiss.hidden).toBe(true);
  });

  it('falls back to a ShadowRoot style element when adoptedStyleSheets rejects Xray access', () => {
    host.remove();
    const descriptor = Object.getOwnPropertyDescriptor(ShadowRoot.prototype, 'adoptedStyleSheets');
    Object.defineProperty(ShadowRoot.prototype, 'adoptedStyleSheets', {
      configurable: true,
      get: () => [],
      set: () => { throw new Error('Accessing from Xray wrapper is not supported'); },
    });
    try {
      const fallback = createToastNotifier();
      const mounted = document.querySelector<HTMLDivElement>('#laterfeed-toast');
      const style = mounted?.shadowRoot?.querySelector('style');
      expect(fallback).not.toBeNull();
      expect(style?.textContent).toContain('.toast.visible');
      fallback?.show('Firefox toast');
      expect(mounted?.shadowRoot?.querySelector('[role="status"]')?.textContent).toBe('Firefox toast');
      mounted?.remove();
    } finally {
      if (descriptor) Object.defineProperty(ShadowRoot.prototype, 'adoptedStyleSheets', descriptor);
      else Reflect.deleteProperty(ShadowRoot.prototype, 'adoptedStyleSheets');
    }
  });

  it('replaces an orphaned toast host when re-initialized on the same document', () => {
    const replacement = createToastNotifier();
    expect(replacement).not.toBeNull();
    expect(document.querySelectorAll('#laterfeed-toast')).toHaveLength(1);
    host = document.querySelector<HTMLDivElement>('#laterfeed-toast')!;
  });
});
