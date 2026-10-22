import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CustomHorizontalRow } from './CustomHorizontalRow';
import { FeedSessionManager } from './FeedSessionManager';
import { DEFAULT_SETTINGS, type BridgePayload, type CachedVideo } from '../../shared/types';
import type { ModifyContext } from './feedModifier';

const fake = vi.hoisted(() => ({
  mounts: vi.fn(), disposals: vi.fn(), activity: vi.fn(),
  fail: null as ((reason: unknown) => void) | null,
}));
vi.mock('./HorizontalRowView', () => ({
  HorizontalRowView: class {
    root = document.createElement('section');
    constructor(private contents: HTMLElement, videos: CachedVideo[], options: unknown, onFailure: (reason: unknown) => void) {
      fake.mounts(videos, options);
      fake.fail = onFailure;
    }
    mount() { this.contents.before(this.root); }
    get isAttached() { return this.root.isConnected && this.contents.isConnected && this.root.parentElement === this.contents.parentElement; }
    setActive(active: boolean) { fake.activity(active); }
    dispose() { fake.disposals(); this.root.remove(); }
  },
}));
vi.mock('./feedModifier', async importOriginal => {
  const original = await importOriginal<typeof import('./feedModifier')>();
  return { ...original, isCacheOwnerValid: (context: ModifyContext) => context.bridgeData?.cacheOwnerSessionIndex === 0 };
});

let bridge: BridgePayload;
let context: ModifyContext;
let row: CustomHorizontalRow;
let grid: HTMLElement;
const tick = async () => { await vi.advanceTimersByTimeAsync(20); };

beforeEach(() => {
  vi.useFakeTimers();
  fake.mounts.mockClear();
  fake.disposals.mockClear();
  fake.activity.mockClear();
  document.body.innerHTML = '<ytd-browse page-subtype="home"><ytd-rich-grid-renderer><div id="contents" style="--ytd-rich-grid-item-margin:16px;--ytd-rich-grid-items-per-row:4"><ytd-rich-item-renderer><div id="content"><yt-lockup-view-model><h3><a href="/watch?v=native">Native</a></h3></yt-lockup-view-model></div></ytd-rich-item-renderer></div></ytd-rich-grid-renderer></ytd-browse>';
  if (!customElements.get('ytd-rich-item-renderer')) customElements.define('ytd-rich-item-renderer', class extends HTMLElement {});
  const native = document.querySelector('ytd-rich-item-renderer');
  if (!native) throw new Error('Missing fixture');
  vi.spyOn(native, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 420, 320));
  const element = document.querySelector('ytd-rich-grid-renderer');
  if (!(element instanceof HTMLElement)) throw new Error('Missing fixture grid');
  grid = element;
  const contents = grid.querySelector('#contents');
  if (!contents) throw new Error('Missing fixture contents');
  Object.defineProperty(contents, 'clientWidth', { value: 1744 });
  bridge = {
    videos: Array.from({ length: 5 }, (_, index) => ({ id: `saved${index}`, title: `Saved ${index}`, thumbnailUrl: 'https://example.com/image.jpg' })),
    settings: { ...DEFAULT_SETTINGS, enabled: true, displayMode: 'first-row', horizontalTopRow: true, filterWatched: true },
    cacheStatus: 'ready', cacheOwnerSessionIndex: 0, cacheOwnerDelegatedSessionId: undefined,
  };
  context = { bridgeData: bridge, currentPage: 'home', feedSession: new FeedSessionManager() };
  row = new CustomHorizontalRow(() => context);
  row.captureFeed([], true);
});
afterEach(async () => {
  bridge.settings.enabled = false;
  document.querySelector('ytd-browse')?.setAttribute('hidden', '');
  row.navigateStart();
  context.currentPage = 'unknown';
  row.navigateFinish();
  await tick();
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('custom row lifecycle and degradation', () => {
  it('mounts only after payload routing selects the viewport and omits it for native Top Row', async () => {
    row.beginFeed();
    row.refresh();
    await tick();
    expect(fake.mounts).not.toHaveBeenCalled();
    row.captureFeed([], true);
    await tick();
    expect(fake.mounts).toHaveBeenCalledTimes(1);
    const native = grid.querySelector('#contents')?.firstElementChild;
    row.captureFeed([], false);
    await tick();
    expect(fake.disposals).toHaveBeenCalledTimes(1);
    expect(grid.querySelector('#contents')?.firstElementChild).toBe(native);
    row.refresh();
    await tick();
    expect(fake.mounts).toHaveBeenCalledTimes(1);
  });

  it('waits for native CSS geometry instead of guessing or failing the mounting attempt', async () => {
    const contents = grid.querySelector<HTMLElement>('#contents');
    if (!contents) throw new Error('Missing native contents');
    contents.style.removeProperty('--ytd-rich-grid-items-per-row');
    row.refresh();
    await tick();
    expect(fake.mounts).not.toHaveBeenCalled();
    contents.style.setProperty('--ytd-rich-grid-items-per-row', '4');
    // Native rendering produces mutations while the bounded readiness wait runs.
    contents.append(document.createElement('div'));
    await tick();
    expect(fake.mounts).toHaveBeenCalledTimes(1);
  });

  it('releases chip listeners after failure instead of retaining a detached native grid', async () => {
    const chip = document.createElement('yt-chip-cloud-chip-renderer');
    grid.prepend(chip);
    row.refresh();
    await tick();
    document.querySelector('ytd-browse')?.remove();
    await tick();
    chip.dispatchEvent(new CustomEvent('yt-action', { bubbles: true,
      detail: { actionName: 'yt-chip-cloud-chip-select-action' } }));
    expect(context.feedSession.isNativeChipActive).toBe(false);
    expect(fake.disposals).toHaveBeenCalledTimes(1);
  });

  it('retains the outgoing row through navigation and pauses it on the hidden cached home', async () => {
    row.refresh();
    await tick();
    const root = grid.querySelector('section');
    row.navigateStart();
    row.beginFeed();
    bridge.videos = [...bridge.videos];
    row.refresh();
    await tick();
    expect(root?.isConnected).toBe(true);
    expect(fake.disposals).not.toHaveBeenCalled();
    context.currentPage = 'unknown';
    row.navigateFinish();
    row.refresh();
    await tick();
    expect(root?.isConnected).toBe(true);
    expect(fake.disposals).not.toHaveBeenCalled();
    document.querySelector('ytd-browse')?.setAttribute('hidden', '');
    await tick();
    expect(root?.isConnected).toBe(true);
    expect(fake.disposals).not.toHaveBeenCalled();
    expect(fake.activity).toHaveBeenLastCalledWith(false);
    expect(grid.querySelector('#contents > ytd-rich-item-renderer')).not.toBeNull();
  });

  it.each([false, true])('reuses cached cards when home unhide follows finish: %s', async unhideAfterFinish => {
    row.refresh();
    await tick();
    const root = grid.querySelector('section');
    row.navigateStart();
    const home = document.querySelector('ytd-browse');
    home?.setAttribute('hidden', '');
    await tick();
    expect(fake.disposals).not.toHaveBeenCalled();
    expect(fake.activity).toHaveBeenLastCalledWith(false);
    context.currentPage = 'unknown';
    row.navigateFinish();
    await tick();
    expect(fake.mounts).toHaveBeenCalledTimes(1);
    row.navigateStart();
    // A page-data notification does not imply that the native container changed.
    row.beginFeed();
    row.captureFeed([], true);
    if (!unhideAfterFinish) home?.removeAttribute('hidden');
    context.currentPage = 'home';
    row.navigateFinish();
    await tick();
    if (unhideAfterFinish) {
      expect(fake.mounts).toHaveBeenCalledTimes(1);
      home?.removeAttribute('hidden');
      await tick();
    }
    expect(fake.mounts).toHaveBeenCalledTimes(1);
    expect(grid.querySelector('section')).toBe(root);
    expect(fake.activity).toHaveBeenLastCalledWith(true);
  });

  it.each(['contents', 'home', 'subtype'])('disposes a cached row when its native %s changes', async target => {
    row.refresh();
    await tick();
    const home = document.querySelector('ytd-browse');
    row.navigateStart();
    home?.setAttribute('hidden', '');
    context.currentPage = 'unknown';
    row.navigateFinish();
    await tick();
    expect(fake.disposals).not.toHaveBeenCalled();
    if (target === 'contents') grid.querySelector('#contents')?.remove();
    if (target === 'home') home?.remove();
    if (target === 'subtype') home?.setAttribute('page-subtype', 'channels');
    await tick();
    expect(fake.disposals).toHaveBeenCalledTimes(1);
    expect(fake.mounts).toHaveBeenCalledTimes(1);
  });

  it('keeps the same view and restores chip handling when navigation returns to the visible home', async () => {
    row.refresh();
    await tick();
    const root = grid.querySelector('section');
    row.navigateStart();
    row.navigateFinish();
    await tick();
    expect(grid.querySelector('section')).toBe(root);
    expect(fake.mounts).toHaveBeenCalledTimes(1);
    expect(fake.disposals).not.toHaveBeenCalled();
    const chip = document.createElement('yt-chip-cloud-chip-renderer');
    grid.prepend(chip);
    chip.dispatchEvent(new CustomEvent('yt-action', { bubbles: true, detail: { actionName: 'yt-chip-cloud-chip-select-action' } }));
    expect(context.feedSession.isNativeChipActive).toBe(true);
    expect(fake.disposals).toHaveBeenCalledTimes(1);
  });

  it('mounts using a regular video when an ad occupies the first rich item', async () => {
    const ad = document.createElement('ytd-rich-item-renderer');
    ad.innerHTML = '<div id="content"><ytd-ad-slot-renderer><yt-lockup-view-model></yt-lockup-view-model></ytd-ad-slot-renderer></div>';
    grid.querySelector('#contents')?.prepend(ad);
    row.refresh();
    await tick();
    expect(fake.mounts).toHaveBeenCalledTimes(1);
    expect(ad.isConnected).toBe(true);
  });

  it('filters watched videos, keeps source data and native contents intact, and coalesces replays', async () => {
    bridge.videos[1].percentDurationWatched = 100;
    const contents = grid.querySelector('#contents');
    const native = contents?.firstElementChild;
    row.captureFeed([], true);
    row.refresh();
    await tick();
    expect(fake.mounts).toHaveBeenCalledTimes(1);
    expect(fake.mounts.mock.calls[0][0].map((video: CachedVideo) => video.id)).toEqual(['saved0', 'saved2', 'saved3', 'saved4']);
    expect(bridge.videos).toHaveLength(5);
    expect(contents?.firstElementChild).toBe(native);
    row.captureFeed([], true);
    await tick();
    expect(fake.mounts).toHaveBeenCalledTimes(1);
  });

  it.each(['disabled', 'chip', 'account', 'route', 'mode', 'empty', 'toggle'])(
    'omits the row for %s without touching native contents', async reason => {
      if (reason === 'disabled') bridge.settings.enabled = false;
      if (reason === 'chip') context.feedSession.setNativeChipActive(true);
      if (reason === 'account') bridge.cacheOwnerSessionIndex = 1;
      if (reason === 'route') context.currentPage = 'unknown';
      if (reason === 'mode') bridge.settings.displayMode = 'mixed';
      if (reason === 'empty') bridge.videos = [];
      if (reason === 'toggle') bridge.settings.horizontalTopRow = false;
      const original = grid.innerHTML;
      row.refresh();
      await tick();
      expect(fake.mounts).not.toHaveBeenCalled();
      expect(grid.innerHTML).toBe(original);
    },
  );

  it('keeps a mounted snapshot through cache refreshes without flicker', async () => {
    row.refresh();
    await tick();
    bridge.videos = [...bridge.videos, { id: 'new', title: 'New', thumbnailUrl: 'https://example.com/new.jpg' }];
    row.refresh();
    await tick();
    expect(fake.mounts).toHaveBeenCalledTimes(1);
    expect(fake.disposals).not.toHaveBeenCalled();
  });

  it('supports the horizontal row in Top Row & Mixed', async () => {
    bridge.settings.displayMode = 'first-row-and-mixed';
    row.refresh();
    await tick();
    expect(fake.mounts).toHaveBeenCalledTimes(1);
  });

  it('cleans up on chip selection and allows returning to All', async () => {
    row.refresh();
    await tick();
    context.feedSession.setNativeChipActive(true);
    row.refresh();
    await tick();
    expect(fake.disposals).toHaveBeenCalledTimes(1);
    context.feedSession.setNativeChipActive(false);
    row.refresh();
    await tick();
    expect(fake.mounts).toHaveBeenCalledTimes(2);
  });

  it('handles native default-chip cache restoration without waiting for a page response', async () => {
    row.refresh();
    await tick();
    // Native grid can consume the action before ytd-app's action hook sees it.
    grid.addEventListener('yt-action', event => event.stopPropagation());
    const chip = document.createElement('yt-chip-cloud-chip-renderer');
    grid.prepend(chip);
    const action = (actionName: unknown) => new CustomEvent('yt-action', { detail: { actionName }, bubbles: true });
    chip.dispatchEvent(action('yt-chip-cloud-chip-select-action'));
    expect(context.feedSession.isNativeChipActive).toBe(true);
    expect(fake.disposals).toHaveBeenCalledTimes(1);
    chip.dispatchEvent(action('yt-chip-cloud-chip-deselect-action'));
    await tick();
    expect(context.feedSession.isNativeChipActive).toBe(false);
    expect(fake.mounts).toHaveBeenCalledTimes(2);
    chip.dispatchEvent(action(42));
    chip.dispatchEvent(action('unknown-action'));
    grid.dispatchEvent(action('yt-chip-cloud-chip-select-action'));
    expect(context.feedSession.isNativeChipActive).toBe(false);
  });

  it('does not fight YouTube removing the row; a new navigation permits a new attempt', async () => {
    row.refresh();
    await tick();
    grid.querySelector('section')?.remove();
    await tick();
    row.refresh();
    await tick();
    expect(fake.disposals).toHaveBeenCalledTimes(1);
    expect(fake.mounts).toHaveBeenCalledTimes(1);
    row.navigateStart();
    row.captureFeed([], true);
    row.navigateFinish();
    await tick();
    expect(fake.mounts).toHaveBeenCalledTimes(2);
  });

  it('stops waiting after the deadline and cancels readiness work on navigation', async () => {
    grid.remove();
    row.refresh();
    await vi.advanceTimersByTimeAsync(15_100);
    document.querySelector('ytd-browse')?.append(grid);
    row.refresh();
    await tick();
    expect(fake.mounts).not.toHaveBeenCalled();
    row.navigateStart();
    row.refresh();
    await tick();
    expect(fake.mounts).not.toHaveBeenCalled();
    row.captureFeed([], true);
    row.navigateFinish();
    await tick();
    expect(fake.mounts).toHaveBeenCalledTimes(1);
  });

  it('removes the custom view on a component failure without retrying on storage updates', async () => {
    row.refresh();
    await tick();
    fake.fail?.(new Error('Unsupported native component'));
    bridge.videos = [...bridge.videos];
    row.refresh();
    await tick();
    expect(fake.disposals).toHaveBeenCalledTimes(1);
    expect(fake.mounts).toHaveBeenCalledTimes(1);
    expect(grid.querySelector('#contents > ytd-rich-item-renderer')).not.toBeNull();
    row.beginFeed();
    row.captureFeed([], true);
    await tick();
    expect(fake.mounts).toHaveBeenCalledTimes(2);
  });
});
