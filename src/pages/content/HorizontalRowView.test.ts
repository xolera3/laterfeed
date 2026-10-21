import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { HorizontalRowView } from './HorizontalRowView';
import type { CachedVideo } from '../../shared/types';

// Simulate the native boundary, not YouTube's implementation. Browser verification
// is still required to establish that real native cards satisfy this contract.
vi.mock('../../adapters/youtube/nativeCardElement', () => ({
  createNativeCardElement: (video: CachedVideo) => {
    const card = document.createElement('article');
    card.dataset.videoId = video.id;
    card.innerHTML = '<yt-lockup-view-model><h3><a href="/watch">Title</a></h3><yt-thumbnail-view-model><img></yt-thumbnail-view-model><yt-lockup-metadata-view-model><button>Menu</button></yt-lockup-metadata-view-model></yt-lockup-view-model>';
    vi.spyOn(card, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 420, 336));
    Object.defineProperties(card, { scrollWidth: { value: 432 }, scrollHeight: { value: 348 } });
    return card;
  },
}));

let row: HorizontalRowView;
let viewport: HTMLElement;
let failure: Mock<(reason: unknown) => void>;
const tick = async () => { await vi.advanceTimersByTimeAsync(20); };

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  document.body.innerHTML = '<div id="grid"><div id="contents" style="--ytd-rich-grid-item-margin:16px;--ytd-rich-grid-items-per-row:4"><ytd-rich-item-renderer><div id="content"><yt-lockup-view-model><h3><a href="/watch?v=native">Native</a></h3></yt-lockup-view-model></div></ytd-rich-item-renderer></div></div>';
  const contents = document.getElementById('contents');
  const native = contents?.firstElementChild;
  if (!contents || !native) throw new Error('Missing fixture');
  vi.spyOn(native, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 420, 336));
  const ad = document.createElement('ytd-rich-item-renderer');
  ad.innerHTML = '<div id="content"><ytd-ad-slot-renderer><yt-lockup-view-model></yt-lockup-view-model></ytd-ad-slot-renderer></div>';
  vi.spyOn(ad, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 420, 900));
  contents.prepend(ad);
  Object.defineProperty(contents, 'clientWidth', { value: 1744 });
  failure = vi.fn();
  row = new HorizontalRowView(contents, Array.from({ length: 5000 }, (_, index) => ({
    id: `video${index}`, title: 'Saved', thumbnailUrl: 'https://example.com/image.jpg',
  })), {}, failure);
  row.mount();
  const element = row.root.querySelector('.ytwl-horizontal-viewport');
  if (!(element instanceof HTMLElement)) throw new Error('Missing viewport');
  viewport = element;
  viewport.scrollTo = vi.fn((options?: ScrollToOptions | number) => {
    if (typeof options !== 'object') return;
    viewport.scrollLeft = options.left ?? 0;
    viewport.dispatchEvent(new Event('scroll'));
  });
});
afterEach(() => {
  row.dispose();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('custom viewport observable behavior', () => {
  it('retains bounded cards even after jumping through a large playlist', async () => {
    await tick();
    expect(row.root.querySelectorAll('.ytwl-horizontal-card')).toHaveLength(8);
    viewport.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }));
    await tick();
    expect(row.root.querySelectorAll('.ytwl-horizontal-card').length).toBeLessThanOrEqual(12);
    expect(row.root.querySelector('[data-video-id="video4999"]')).not.toBeNull();
    expect(row.root.querySelector('.ytwl-horizontal-next')?.hasAttribute('hidden')).toBe(true);
    expect(viewport.scrollTo).toHaveBeenLastCalledWith({ left: 5000 * 436 - 16 - 1728, behavior: 'instant' });
    viewport.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true }));
    await tick();
    expect(viewport.scrollLeft).toBe(0);
    expect(row.root.querySelector('[data-video-id="video0"]')).not.toBeNull();
    expect(Array.from(row.root.querySelectorAll('.ytwl-horizontal-card')).map(card => card.getAttribute('data-video-id')))
      .toEqual(Array.from({ length: 8 }, (_, index) => `video${index}`));
    expect(failure).not.toHaveBeenCalled();
  });

  it('closes a card popup once on scroll and does not reserve space for overscan height', async () => {
    await tick();
    expect(viewport.style.padding).toBe('12px');
    const source = row.root.querySelector('[data-video-id="video0"]');
    const actions: unknown[] = [];
    row.root.addEventListener('yt-action', event => { if (event instanceof CustomEvent) actions.push(event.detail); });
    source?.querySelector('button')?.click();
    if (!source) throw new Error('Missing source card');
    vi.mocked(source.getBoundingClientRect).mockReturnValue(new DOMRect(0, 0, 420, 900));
    viewport.scrollLeft = 100 * 436;
    viewport.scrollTop = 12;
    viewport.dispatchEvent(new Event('scroll'));
    await tick();
    expect(source.isConnected).toBe(false);
    expect(row.root.querySelectorAll('.ytwl-horizontal-card')).toHaveLength(12);
    expect(row.root.querySelector('.ytwl-horizontal-track')?.getAttribute('style')).toContain('height: 336px');
    expect(actions).toEqual([expect.objectContaining({ actionName: 'yt-close-popup-action', args: null })]);
    viewport.dispatchEvent(new Event('scroll'));
    await tick();
    expect(actions).toHaveLength(1);
    expect(viewport.scrollTop).toBe(0);
    expect(document.querySelector('#contents > ytd-rich-item-renderer')).not.toBeNull();
  });

  it('does not abort horizontal smooth scrolling by writing an unchanged scrollTop', async () => {
    const setTop = vi.fn();
    Object.defineProperty(viewport, 'scrollTop', { configurable: true, get: () => 0, set: setTop });
    await tick();
    row.root.querySelector<HTMLElement>('.ytwl-horizontal-next')?.click();
    await tick();
    expect(viewport.scrollLeft).toBe(4 * 436);
    expect(viewport.scrollTo).toHaveBeenCalledWith({ left: 4 * 436, behavior: 'smooth' });
    expect(setTop).not.toHaveBeenCalled();
  });

  it('does not trap vertical wheel movement at either edge or zoom input', async () => {
    await tick();
    const event = (deltaY: number, ctrlKey = false) => {
      const wheel = new WheelEvent('wheel', { deltaY, bubbles: true, cancelable: true });
      // happy-dom's WheelEvent constructor drops MouseEvent modifier options.
      Object.defineProperty(wheel, 'ctrlKey', { value: ctrlKey });
      return wheel;
    };
    const up = event(-100);
    viewport.dispatchEvent(up);
    expect(up.defaultPrevented).toBe(false);
    const down = event(100);
    viewport.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
    const zoom = event(100, true);
    viewport.dispatchEvent(zoom);
    expect(zoom.defaultPrevented).toBe(false);
    viewport.scrollLeft = 5000 * 436 - 16 - 1728;
    const end = event(100);
    viewport.dispatchEvent(end);
    expect(end.defaultPrevented).toBe(false);
    row.dispose();
    const afterDispose = event(-100);
    viewport.dispatchEvent(afterDispose);
    expect(afterDispose.defaultPrevented).toBe(false);
  });
});
