import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as feedLogging from './feedLogging';
import { FullFeedSearch } from './FullFeedSearch';
import { FeedSessionManager } from './FeedSessionManager';
import { modifyResponseData, type ModifyContext } from './feedModifier';
import { DEFAULT_SETTINGS, type BridgePayload, type CachedVideo, type YtFeedItem } from '../../shared/types';
import { on, SET_SEARCH_PANEL_VISIBILITY_EVENT } from '../../shared/bridge';

vi.mock('../../utils/grid', () => ({
  getColumnCount: vi.fn(() => 2),
}));

function makeVideo(index: number, overrides: Partial<CachedVideo> = {}): CachedVideo {
  return {
    id: `v${index}`,
    title: `Video ${index}`,
    thumbnailUrl: `https://img/${index}.jpg`,
    durationText: '12:00',
    authorName: `Channel ${index}`,
    ...overrides,
  };
}

function makeInitialData(contents: YtFeedItem[] = [{}]) {
  return {
    contents: {
      twoColumnBrowseResultsRenderer: {
        tabs: [{
          tabRenderer: {
            content: {
              richGridRenderer: {
                targetId: 'rich-grid-target',
                contents,
              },
            },
          },
        }],
      },
    },
  };
}

const tick = async () => { await vi.advanceTimersByTimeAsync(20); };

let bridge: BridgePayload;
let context: ModifyContext;
let search: FullFeedSearch;
let grid: HTMLElement;
let contents: HTMLElement;
let reloadActions: Array<{ targetId?: string; slot?: string; continuationItems?: unknown[] }>;
let nativeGridData: { targetId: string; contents: unknown[] | undefined };
let acceptReload: boolean;
let initialData: ReturnType<typeof makeInitialData>;

function makeVisible(element: Element, rect = new DOMRect(0, 0, 120, 32)): void {
  Object.defineProperty(element, 'checkVisibility', { configurable: true, value: () => true });
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(rect);
}

function mountHomeShell(): void {
  const masthead = document.createElement('div');
  masthead.id = 'masthead-container';
  masthead.innerHTML = '<ytd-masthead><ytd-topbar-logo-renderer><a href="/">YouTube</a></ytd-topbar-logo-renderer><div role="search"><input role="combobox"></div><div id="end"><div id="buttons"><button>Account</button></div></div></ytd-masthead>';
  document.body.prepend(masthead);
  for (const el of masthead.querySelectorAll('a, input, button')) makeVisible(el);

  const header = document.createElement('div');
  header.id = 'header';
  header.innerHTML = '<ytd-feed-filter-chip-bar-renderer><div role="tablist"><button role="tab">All</button></div></ytd-feed-filter-chip-bar-renderer>';
  grid.prepend(header);
  makeVisible(header.querySelector('[role="tab"]')!);
}

let resizeCallbacks: ResizeObserverCallback[];
let originalResizeObserver: typeof ResizeObserver;

beforeEach(() => {
  vi.useFakeTimers();
  reloadActions = [];
  acceptReload = true;
  resizeCallbacks = [];
  originalResizeObserver = globalThis.ResizeObserver;
  globalThis.ResizeObserver = class implements ResizeObserver {
    constructor(cb: ResizeObserverCallback) { resizeCallbacks.push(cb); }
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  };
  (window as unknown as { ytcfg?: { get: (key: string) => unknown } }).ytcfg = {
    get: key => (key === 'SESSION_INDEX' ? '0' : key === 'DATASYNC_ID' ? 'profile-a||' : undefined),
  };
  document.body.innerHTML = '<ytd-browse page-subtype="home"><ytd-rich-grid-renderer><div id="contents" style="--ytd-rich-grid-item-margin:16px;--ytd-rich-grid-items-per-row:2"><ytd-rich-item-renderer><div id="content"><yt-lockup-view-model><h3><a href="/watch?v=v0">Video 0</a></h3></yt-lockup-view-model></div></ytd-rich-item-renderer></div></ytd-rich-grid-renderer></ytd-browse>';
  grid = document.querySelector('ytd-rich-grid-renderer')!;
  nativeGridData = { targetId: 'rich-grid-target', contents: [] };
  Object.assign(grid, { data: nativeGridData });
  contents = document.querySelector('#contents')!;
  const card = contents.querySelector('ytd-rich-item-renderer')!;
  vi.spyOn(card, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 420, 320));
  Object.defineProperty(contents, 'clientWidth', { configurable: true, value: 880 });

  grid.addEventListener('yt-action', event => {
    const detail = (event as CustomEvent<{ actionName?: string; args?: Array<{ reloadContinuationItemsCommand?: { targetId?: string; slot?: string; continuationItems?: unknown[] } }> }>).detail;
    if (detail?.actionName === 'yt-reload-continuation-items-command' && detail.args?.[0]?.reloadContinuationItemsCommand) {
      const command = detail.args[0].reloadContinuationItemsCommand;
      reloadActions.push(command);
      if (acceptReload && command.targetId === nativeGridData.targetId) {
        nativeGridData.contents = command.continuationItems;
      }
    }
  });

  bridge = {
    videos: [
      makeVideo(0, { title: 'Short match', durationText: '5:00' }),
      makeVideo(1, { title: 'Long React tutorial', durationText: '45:00' }),
      makeVideo(2, { title: 'Watched match', durationText: '8:00', percentDurationWatched: 95 }),
      makeVideo(3, { title: 'Another React video', durationText: '9:30' }),
    ],
    settings: {
      ...DEFAULT_SETTINGS,
      enabled: true,
      displayMode: 'full-feed',
      filterWatched: true,
      filterWatchedThreshold: 80,
    },
    searchPanelVisible: true,
    cachePlaylistId: 'WL',
    cacheStatus: 'ready',
    settingsAccountId: 'profile-a||',
    cacheOwnerDataSyncId: 'profile-a||',
    cacheOwnerSessionIndex: 0,
    cacheOwnerDelegatedSessionId: undefined,
  };
  context = { bridgeData: bridge, currentPage: 'home', feedSession: new FeedSessionManager() };
  initialData = makeInitialData([{ richItemRenderer: {} }]);
  modifyResponseData(initialData, 'initial', context);
  search = new FullFeedSearch(() => context);
});

afterEach(async () => {
  search.resetAccount();
  await tick();
  globalThis.ResizeObserver = originalResizeObserver;
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('FullFeedSearch', () => {
  it('mounts before #contents, waits for Home readiness, and reveals the toolbar', async () => {
    search.refresh();
    await tick();
    const host = grid.querySelector<HTMLElement>('.ytwl-full-feed-search');
    expect(host).not.toBeNull();
    expect(host?.nextElementSibling).toBe(contents);
    expect(host?.style.visibility).toBe('');

    mountHomeShell();
    await tick();
    expect(host?.style.visibility).toBe('visible');
    expect(host?.dataset.ytwlReady).toBe('true');
  });

  it('reveals after the 3s probe timeout even if Home chips never appear', async () => {
    search.refresh();
    await tick();
    const host = grid.querySelector<HTMLElement>('.ytwl-full-feed-search');
    expect(host?.style.visibility).toBe('');
    await vi.advanceTimersByTimeAsync(3050);
    expect(host?.style.visibility).toBe('visible');
  });

  it('debounces text search, applies duration/watched filters immediately, and preserves input focus', async () => {
    mountHomeShell();
    search.refresh();
    await tick();

    const host = grid.querySelector<HTMLElement>('.ytwl-full-feed-search')!;
    const input = host.querySelector<HTMLInputElement>('input[type="search"]')!;
    input.focus();
    input.value = 'React';
    input.dispatchEvent(new Event('input'));

    expect(reloadActions).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(180);
    expect(reloadActions).toHaveLength(1);
    expect(reloadActions[0]).toMatchObject({
      targetId: 'rich-grid-target',
      slot: 'RELOAD_CONTINUATION_SLOT_BODY',
    });
    expect(reloadActions[0].continuationItems).toHaveLength(2);
    expect(document.activeElement).toBe(input);

    // Duration filter applies immediately without waiting for debounce
    host.querySelector<HTMLButtonElement>('.ytwl-search-duration-inline [aria-label="Up to 10 minutes"]')!.click();
    expect(reloadActions).toHaveLength(2);
    expect(reloadActions[1].continuationItems).toHaveLength(1);
    expect(host.querySelector('.ytwl-search-count')?.textContent).toBe('1 result');

    // Empty search shows empty state and clears grid contents
    input.value = 'nomatch';
    input.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(180);
    expect(reloadActions).toHaveLength(3);
    expect(reloadActions[2].continuationItems).toEqual([]);
    expect(host.querySelector<HTMLElement>('.ytwl-search-empty')?.hidden).toBe(false);

    // Clear button restores immediately
    host.querySelector<HTMLButtonElement>('.ytwl-search-reset')!.click();
    expect(reloadActions).toHaveLength(4);
    expect(reloadActions[3].continuationItems).toHaveLength(3);
  });

  it('restores unfiltered feed and persists visibility when hiding the toolbar', async () => {
    mountHomeShell();
    const events: unknown[] = [];
    const unsubscribe = on(SET_SEARCH_PANEL_VISIBILITY_EVENT, payload => { events.push(payload); });

    search.refresh();
    await tick();
    const host = grid.querySelector<HTMLElement>('.ytwl-full-feed-search')!;
    host.querySelector<HTMLButtonElement>('.ytwl-search-duration-inline [aria-label="Up to 10 minutes"]')!.click();
    expect(reloadActions).toHaveLength(1);

    host.querySelector<HTMLButtonElement>('.ytwl-search-hide')!.click();
    unsubscribe();
    expect(events).toEqual([{ visible: false }]);
    expect(reloadActions).toHaveLength(2);
    expect(reloadActions[1].continuationItems).toHaveLength(3);
  });

  it('filters the native grid by channel while the picker keeps the full eligible channel list', async () => {
    mountHomeShell();
    search.refresh();
    await tick();

    const host = grid.querySelector<HTMLElement>('.ytwl-full-feed-search')!;
    host.querySelector<HTMLButtonElement>('.ytwl-search-channel')!.click();
    const picker = host.querySelector<HTMLElement>('.ytwl-search-channel-menu')!;
    const choices = [...picker.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    expect(choices.map(choice => choice.getAttribute('aria-label'))).toEqual(['Channel 0', 'Channel 1', 'Channel 3']);
    choices[1].focus();
    choices[1].click();
    expect(context.feedSession.fullFeedVideos.map(video => video.id)).toEqual(['v1']);
    expect(host.querySelector('.ytwl-search-count')?.textContent).toBe('1 result');
    expect(picker.hidden).toBe(false);
    expect(document.activeElement).toBe(choices[1]);

    choices[2].click();
    expect(context.feedSession.fullFeedVideos.map(video => video.id)).toEqual(['v1', 'v3']);
    expect(picker.querySelectorAll('input[type="checkbox"]')).toHaveLength(3);

    host.querySelector<HTMLButtonElement>('.ytwl-search-clear-all')!.click();
    expect(context.feedSession.fullFeedVideos.map(video => video.id)).toEqual(['v0', 'v1', 'v3']);
  });

  it('preserves the native list and existing pagination if the grid ignores the first query', async () => {
    mountHomeShell();
    acceptReload = false;
    search.refresh();
    await tick();
    const previousItems = nativeGridData.contents;
    const host = grid.querySelector<HTMLElement>('.ytwl-full-feed-search')!;
    const input = host.querySelector<HTMLInputElement>('input[type="search"]')!;
    input.value = 'nomatch';
    input.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(180);
    expect(reloadActions).toHaveLength(1);
    expect(nativeGridData.contents).toBe(previousItems);
    expect(context.feedSession.fullFeedVideos.map(video => video.id)).toEqual(['v0', 'v1', 'v3']);
    expect(context.feedSession.fullFeedOffset).toBe(3);
    expect(grid.contains(host)).toBe(false);
  });

  it('restores the last applied controls if a later reload fails', async () => {
    mountHomeShell();
    search.refresh();
    await tick();
    const host = grid.querySelector<HTMLElement>('.ytwl-full-feed-search')!;
    const input = host.querySelector<HTMLInputElement>('input[type="search"]')!;
    input.value = 'React';
    input.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(180);

    acceptReload = false;
    input.value = 'nomatch';
    input.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(180);
    expect(input.value).toBe('React');
    expect(context.feedSession.fullFeedVideos.map(video => video.id)).toEqual(['v1', 'v3']);
    expect(host.querySelector('.ytwl-search-error')?.textContent).toContain('Could not update');
    expect(host.querySelector<HTMLElement>('.ytwl-search-empty')?.hidden).toBe(true);
  });

  it('restores the applied filter without reloading when returning from a native topic chip', async () => {
    mountHomeShell();
    search.refresh();
    await tick();
    const host = grid.querySelector<HTMLElement>('.ytwl-full-feed-search')!;
    host.querySelector<HTMLButtonElement>('.ytwl-search-duration-inline [aria-label="Up to 10 minutes"]')!.click();
    expect(reloadActions).toHaveLength(1);
    expect(context.feedSession.fullFeedVideos).toHaveLength(2);

    context.feedSession.setNativeChipActive(true);
    search.nativeChipChanged(true);
    await tick();
    expect(grid.querySelector('.ytwl-full-feed-search')).toBeNull();

    context.feedSession.setNativeChipActive(false);
    search.nativeChipChanged(false);
    await tick();
    expect(grid.querySelector('.ytwl-full-feed-search')).not.toBeNull();
    expect(reloadActions).toHaveLength(1);
    expect(context.feedSession.fullFeedVideos).toHaveLength(2);
    expect(grid.querySelector('[aria-label="Up to 10 minutes"]')?.getAttribute('aria-pressed')).toBe('true');
  });

  it('restores the empty state when returning from a topic chip after a search with no matches', async () => {
    mountHomeShell();
    search.refresh();
    await tick();
    const host = grid.querySelector<HTMLElement>('.ytwl-full-feed-search')!;
    const input = host.querySelector<HTMLInputElement>('input[type="search"]')!;
    input.value = 'nomatch';
    input.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(180);
    expect(reloadActions).toHaveLength(1);
    expect(reloadActions[0].continuationItems).toEqual([]);

    // YouTube cleared #contents for the 0-match result and kept it empty when returning to All
    contents.replaceChildren();
    context.feedSession.setNativeChipActive(true);
    search.nativeChipChanged(true);
    await tick();
    expect(grid.querySelector('.ytwl-full-feed-search')).toBeNull();

    context.feedSession.setNativeChipActive(false);
    search.nativeChipChanged(false);
    await tick();
    expect(grid.querySelector('.ytwl-full-feed-search')).not.toBeNull();
    expect(reloadActions).toHaveLength(1);
    expect(grid.querySelector<HTMLElement>('.ytwl-search-empty')?.hidden).toBe(false);
    expect(grid.querySelector<HTMLInputElement>('input[type="search"]')?.value).toBe('nomatch');
    expect(context.feedSession.fullFeedVideos).toHaveLength(0);
  });

  it('drops an unfinished edit and rebinds controls when cached feed owners reuse the same grid', async () => {
    mountHomeShell();
    search.refresh();
    await tick();

    const host = grid.querySelector<HTMLElement>('.ytwl-full-feed-search')!;
    const input = host.querySelector<HTMLInputElement>('input[type="search"]')!;
    input.value = 'React';
    input.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(180);
    expect(reloadActions).toHaveLength(1);

    // Cached navigation (Home -> video -> Back) keeps the mounted panel and active query
    const home = document.querySelector('ytd-browse')!;
    input.value = 'Short';
    input.dispatchEvent(new Event('input'));
    search.navigateStart();
    home.setAttribute('hidden', '');
    await tick();
    // Pending debounce timer is cancelled when home becomes hidden
    await vi.advanceTimersByTimeAsync(200);
    expect(reloadActions).toHaveLength(1);

    home.removeAttribute('hidden');
    search.navigateFinish();
    await tick();
    expect(grid.querySelector<HTMLInputElement>('.ytwl-full-feed-search input[type="search"]')?.value).toBe('React');
    expect(reloadActions).toHaveLength(1);
    expect(context.feedSession.fullFeedVideos.map(video => video.id)).toEqual(['v1', 'v3']);

    // A different payload takes ownership of the same grid.
    const nextData = makeInitialData([{ richItemRenderer: {} }]);
    modifyResponseData(nextData, 'fresh feed', context);
    search.refresh();
    await tick();
    const remounted = grid.querySelector<HTMLInputElement>('.ytwl-full-feed-search input[type="search"]');
    expect(remounted).not.toBeNull();
    expect(remounted?.value).toBe('');

    modifyResponseData(initialData, 'cached feed', context);
    search.refresh();
    await tick();
    expect(grid.querySelector<HTMLInputElement>('input[type="search"]')?.value).toBe('React');
    expect(context.feedSession.fullFeedVideos.map(video => video.id)).toEqual(['v1', 'v3']);
    expect(reloadActions).toHaveLength(1);
  });

  it('keeps open menus when #contents height changes and closes them only on width changes', async () => {
    mountHomeShell();
    search.refresh();
    await tick();

    const host = grid.querySelector<HTMLElement>('.ytwl-full-feed-search')!;
    const orderTrigger = host.querySelector<HTMLButtonElement>('.ytwl-search-order-trigger')!;
    const orderMenu = host.querySelector<HTMLElement>('.ytwl-search-order-menu')!;
    orderTrigger.click();
    expect(orderMenu.hidden).toBe(false);

    // Height-only ResizeObserver callback leaves menu open
    resizeCallbacks[0]?.([], {} as ResizeObserver);
    expect(orderMenu.hidden).toBe(false);

    // Width change resizes panel and closes menu
    const card = contents.querySelector('ytd-rich-item-renderer')!;
    vi.spyOn(card, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 300, 320));
    Object.defineProperty(contents, 'clientWidth', { configurable: true, value: 640 });
    resizeCallbacks[0]?.([], {} as ResizeObserver);
    expect(orderMenu.hidden).toBe(true);
    expect(host.style.width).toBe('616px');
  });

  it('keeps the native grid and pagination after removal and hides outdated result counts', async () => {
    mountHomeShell();
    search.refresh();
    await tick();

    const host = grid.querySelector<HTMLElement>('.ytwl-full-feed-search')!;
    const input = host.querySelector<HTMLInputElement>('input[type="search"]')!;
    input.value = 'React';
    input.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(180);
    expect(host.querySelector('.ytwl-search-count')?.textContent).toBe('2 results');
    expect(reloadActions).toHaveLength(1);

    context.feedSession.removeVideo('v0');
    search.videoRemoved();
    await vi.advanceTimersByTimeAsync(300);
    expect(host.querySelector('.ytwl-search-count')?.textContent).toBe('');
    expect(host.querySelector('[role="status"]')?.textContent).toBe('');

    const rendered = nativeGridData.contents;
    context.feedSession.removeVideo('v1');
    search.videoRemoved();
    expect(reloadActions).toHaveLength(1);
    expect(context.feedSession.fullFeedOffset).toBe(1);

    context.feedSession.removeVideo('v3');
    search.videoRemoved();
    expect(host.querySelector<HTMLElement>('.ytwl-search-empty')?.hidden).toBe(true);
    expect(context.feedSession.fullFeedOffset).toBe(0);
    expect(nativeGridData.contents).toBe(rendered);

    input.value = 'nomatch';
    input.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(180);
    expect(host.querySelector<HTMLElement>('.ytwl-search-empty')?.hidden).toBe(false);
    expect(nativeGridData.contents).toEqual([]);
  });

  it('backs off if YouTube removes the toolbar alone', async () => {
    const issueSpy = vi.spyOn(feedLogging, 'reportFeedIssue').mockImplementation(() => {});
    mountHomeShell();
    search.refresh();
    await tick();
    const host = grid.querySelector<HTMLElement>('.ytwl-full-feed-search')!;
    // External removal of only the search root reports the omission and does not loop-remount
    host.remove();
    await tick();
    search.refresh();
    await tick();
    expect(grid.querySelector('.ytwl-full-feed-search')).toBeNull();
    expect(issueSpy).toHaveBeenCalledWith('full-feed-search-unavailable', context, undefined, 'native-row-removed');
  });

  it('replaces the last archived card when a first search yields no results', async () => {
    bridge.videos = [makeVideo(0)];
    modifyResponseData(makeInitialData([{ richItemRenderer: {} }]), 'single-video feed', context);
    mountHomeShell();
    search.refresh();
    await tick();

    context.feedSession.removeVideo('v0');
    search.videoRemoved();
    expect(reloadActions).toHaveLength(0);
    expect(grid.querySelector<HTMLElement>('.ytwl-search-empty')?.hidden).toBe(true);

    const input = grid.querySelector<HTMLInputElement>('input[type="search"]')!;
    input.value = 'nomatch';
    input.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(180);
    expect(reloadActions).toHaveLength(1);
    expect(nativeGridData.contents).toEqual([]);
    expect(grid.querySelector<HTMLElement>('.ytwl-search-empty')?.hidden).toBe(false);
  });

  it('keeps the empty query and its reset control when YouTube replaces #contents', async () => {
    mountHomeShell();
    search.refresh();
    await tick();
    const host = grid.querySelector<HTMLElement>('.ytwl-full-feed-search')!;
    const input = host.querySelector<HTMLInputElement>('input[type="search"]')!;
    input.value = 'nomatch';
    input.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(180);

    const replacement = document.createElement('div');
    replacement.id = 'contents';
    contents.replaceWith(replacement);
    await tick();
    expect(host.nextElementSibling).toBe(replacement);
    expect(input.value).toBe('nomatch');
    host.querySelector<HTMLButtonElement>('.ytwl-search-reset')!.click();
    expect(nativeGridData.contents).toHaveLength(3);
    expect(input.value).toBe('');
  });

  it('rehydrates the active query when the grid of the same feed is remounted without cards', async () => {
    mountHomeShell();
    search.refresh();
    await tick();
    const oldInput = grid.querySelector<HTMLInputElement>('.ytwl-full-feed-search input[type="search"]')!;
    oldInput.value = 'nomatch';
    oldInput.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(180);

    const replacement = document.createElement('ytd-rich-grid-renderer');
    const replacementContents = document.createElement('div');
    replacementContents.id = 'contents';
    Object.defineProperty(replacementContents, 'clientWidth', { value: 880 });
    replacement.append(replacementContents);
    grid.replaceWith(replacement);
    await tick();

    const input = replacement.querySelector<HTMLInputElement>('.ytwl-full-feed-search input[type="search"]');
    expect(input).not.toBe(oldInput);
    expect(input?.value).toBe('nomatch');
    expect(replacement.querySelector<HTMLElement>('.ytwl-search-empty')?.hidden).toBe(false);
    expect(reloadActions).toHaveLength(1);
  });

  it('resizes the toolbar when #contents has no rendered cards (0 matching videos)', async () => {
    mountHomeShell();
    search.refresh();
    await tick();

    const host = grid.querySelector<HTMLElement>('.ytwl-full-feed-search')!;
    const input = host.querySelector<HTMLInputElement>('input[type="search"]')!;
    input.value = 'nomatch';
    input.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(180);

    // Simulate YouTube clearing all cards from #contents after empty reload
    contents.replaceChildren();
    Object.defineProperty(contents, 'clientWidth', { configurable: true, value: 380 });
    resizeCallbacks[0]?.([], {} as ResizeObserver);

    expect(host.style.width).toBe('364px');
    expect(input.placeholder).toBe('Search');
  });

  it('stops retrying and reports an issue when the 15s mount wait deadline expires', async () => {
    const issueSpy = vi.spyOn(feedLogging, 'reportFeedIssue').mockImplementation(() => {});
    contents.replaceChildren();
    search.refresh();
    await tick();

    await vi.advanceTimersByTimeAsync(15_000);
    expect(issueSpy).toHaveBeenCalledWith('full-feed-search-unavailable', context, undefined, 'native-geometry-unavailable');

    // A later refresh without a new feed/navigation does not re-mount
    contents.innerHTML = '<ytd-rich-item-renderer><div id="content"><yt-lockup-view-model><h3><a href="/watch?v=v0">Video 0</a></h3></yt-lockup-view-model></div></ytd-rich-item-renderer>';
    vi.spyOn(contents.firstElementChild!, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 420, 320));
    search.refresh();
    await tick();
    expect(grid.querySelector('.ytwl-full-feed-search')).toBeNull();
  });

  it('does not mount when displayMode is not full-feed or targetId is missing', async () => {
    bridge.settings.displayMode = 'first-row';
    search.refresh();
    await tick();
    expect(grid.querySelector('.ytwl-full-feed-search')).toBeNull();

    bridge.settings.displayMode = 'full-feed';
    context.feedSession.targetId = undefined;
    search.refresh();
    await tick();
    expect(grid.querySelector('.ytwl-full-feed-search')).toBeNull();
  });

  it('keeps Playlist order as the default without replacing an identical result list or resetting pagination', async () => {
    bridge.videos = Array.from({ length: 20 }, (_, index) => makeVideo(index));
    modifyResponseData(makeInitialData([{ richItemRenderer: {} }]), 'larger feed', context);
    context.feedSession.advanceOffset(16);
    mountHomeShell();
    search.refresh();
    await tick();

    grid.querySelector<HTMLButtonElement>('.ytwl-search-order-trigger')!.click();
    const playlistOrder = [...grid.querySelectorAll<HTMLButtonElement>('.ytwl-search-order-menu button')]
      .find(button => button.textContent === 'Playlist order');
    playlistOrder!.click();

    expect(context.feedSession.fullFeedSource?.confirmedResult.query).toBeUndefined();
    expect(context.feedSession.fullFeedOffset).toBe(16);
    expect(reloadActions).toHaveLength(0);
  });

  it('dynamically shuffles, restores default order, re-shuffles, and keeps shuffle across chips', async () => {
    mountHomeShell();
    search.refresh();
    await tick();

    const host = grid.querySelector<HTMLElement>('.ytwl-full-feed-search')!;
    const shuffle = host.querySelector<HTMLButtonElement>('.ytwl-search-shuffle')!;
    expect(shuffle.getAttribute('aria-pressed')).toBe('false');

    const idsFromReload = (index: number) =>
      (reloadActions[index].continuationItems ?? []).map(item =>
        ((item as { richItemRenderer?: { content?: { lockupViewModel?: { contentId?: string } } } })
          .richItemRenderer?.content?.lockupViewModel?.contentId));

    const randomSpy = vi.spyOn(Math, 'random').mockReturnValue(0);
    shuffle.click();
    expect(shuffle.getAttribute('aria-pressed')).toBe('true');
    expect(reloadActions).toHaveLength(1);
    expect(idsFromReload(0)).toEqual(['v1', 'v3', 'v0']);

    // Returning to All uses the native cached grid with its previous shuffle.
    context.feedSession.setNativeChipActive(true);
    search.nativeChipChanged(true);
    await tick();
    context.feedSession.setNativeChipActive(false);
    search.nativeChipChanged(false);
    await tick();
    expect(reloadActions).toHaveLength(1);

    const remountedShuffle = grid.querySelector<HTMLButtonElement>('.ytwl-full-feed-search .ytwl-search-shuffle')!;
    expect(remountedShuffle.getAttribute('aria-pressed')).toBe('true');

    // Toggling Shuffle OFF restores original playlist order immediately
    remountedShuffle.click();
    expect(remountedShuffle.getAttribute('aria-pressed')).toBe('false');
    expect(reloadActions).toHaveLength(2);
    expect(idsFromReload(1)).toEqual(['v0', 'v1', 'v3']);

    // Re-shuffling produces a random order again and respects active search query without debounce
    const input = grid.querySelector<HTMLInputElement>('.ytwl-full-feed-search input[type="search"]')!;
    input.value = 'React';
    input.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(180);
    expect(reloadActions).toHaveLength(3);
    expect(idsFromReload(2)).toEqual(['v1', 'v3']);

    randomSpy.mockReset();
    randomSpy.mockReturnValueOnce(0).mockReturnValue(0.99);
    remountedShuffle.click();
    expect(remountedShuffle.getAttribute('aria-pressed')).toBe('true');
    expect(reloadActions).toHaveLength(4);
    expect(idsFromReload(3)).toEqual(['v3', 'v1']);
  });

  it('applies narrow placeholder on initial mount and tracks leading space and trigger lane across resize and visibility', async () => {
    const card = contents.querySelector('ytd-rich-item-renderer')!;
    vi.spyOn(card, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 136, 180, 320));
    vi.spyOn(contents, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 112, 380, 500));
    Object.defineProperty(contents, 'clientWidth', { configurable: true, value: 380 });
    bridge.searchPanelVisible = false;
    mountHomeShell();
    search.refresh();
    await tick();

    const host = grid.querySelector<HTMLElement>('.ytwl-full-feed-search')!;
    vi.spyOn(host, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 112, 364, 0));
    resizeCallbacks.at(-1)?.([], {} as ResizeObserver);
    await tick();
    expect(host.querySelector<HTMLInputElement>('input[type="search"]')?.placeholder).toBe('Search');
    expect(host.dataset.triggerLane).toBe('true');
    expect(host.style.getPropertyValue('--ytwl-row-native-top-padding')).toBe('24px');

    // Leading space updates when YouTube reduces top margin or changes gap without changing width.
    vi.spyOn(card, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 128, 180, 320));
    resizeCallbacks.at(-1)?.([], {} as ResizeObserver);
    await tick();
    expect(host.style.getPropertyValue('--ytwl-row-native-top-padding')).toBe('16px');

    // Expanding clears trigger lane; collapsing restores it.
    host.querySelector<HTMLButtonElement>('.ytwl-search-trigger')!.click();
    await tick();
    expect(host.dataset.triggerLane).toBe('false');

    host.querySelector<HTMLButtonElement>('.ytwl-search-hide')!.click();
    await tick();
    expect(host.dataset.triggerLane).toBe('true');
  });
});
