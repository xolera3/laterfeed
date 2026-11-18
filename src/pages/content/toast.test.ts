import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createToastNotifier } from './toast';

let notifier: NonNullable<ReturnType<typeof createToastNotifier>>;
let host: HTMLDivElement;
let status: HTMLElement;
let dismiss: HTMLButtonElement;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('chrome', { runtime: { getURL: (path: string) => `https://extension.example/${path}` } });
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
  vi.unstubAllGlobals();
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe('tab notifications', () => {
  it('displays a plain-text message and auto-dismisses at the end of its duration', () => {
    expect(status.textContent).toBe('');
    expect(status.getAttribute('aria-label')).toBe('LaterFeed');
    expect(host.shadowRoot?.querySelector('img')?.src).toBe('https://extension.example/icon-32.png');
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
});
