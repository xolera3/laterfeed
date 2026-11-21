import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installFeedInterception } from './feedInterception';
import { FeedSessionManager } from './FeedSessionManager';
import { modifyResponseData, type ModifyContext } from './feedModifier';
import { DEFAULT_SETTINGS, type BridgePayload, type YtFeedItem, type YtWindow } from '../../shared/types';
import * as v from 'valibot';
import { YtActionSchema } from '../../shared/schemas';

vi.mock('../../utils/grid', () => ({ getColumnCount: () => 1 }));

const items = (): YtFeedItem[] => [{ richItemRenderer: { content: { lockupViewModel: { contentId: 'native' } } } }];
function page(contents = items()) {
  return { contents: { twoColumnBrowseResultsRenderer: { tabs: [{ tabRenderer: { content: {
    richGridRenderer: { targetId: 'home-grid', contents },
  } } }] } } };
}
function ids(contents: YtFeedItem[]) {
  return contents.flatMap(item => {
    const id = item.richItemRenderer?.content?.lockupViewModel?.contentId;
    return typeof id === 'string' ? [id] : [];
  });
}
let context: ModifyContext;
let bridge: BridgePayload;
let cleanup: () => void;
let callbacks: ReturnType<typeof callbackOptions>;
let onNewFeed = vi.fn<() => void>();
function callbackOptions() {
  return { pageReceived: vi.fn(), updated: vi.fn(), chipChanged: vi.fn(),
    videoRemoved: vi.fn(), navigateStart: vi.fn(), navigateFinish: vi.fn() };
}
function publish(response: unknown) {
  document.body.dispatchEvent(new CustomEvent('yt-page-data-fetched', { detail: { pageData: { response } }, bubbles: true }));
}
function action(actionName: string, command?: unknown, target: Element = document.body) {
  target.dispatchEvent(new CustomEvent('yt-action', { detail: { actionName, args: [command] }, bubbles: true }));
}
beforeEach(() => {
  (window as unknown as YtWindow).ytcfg = { get: key => key === 'SESSION_INDEX' ? '0' : key === 'DATASYNC_ID' ? 'profile-a||' : undefined };
  bridge = { settings: { ...DEFAULT_SETTINGS, enabled: true, displayMode: 'full-feed', filterWatched: false },
    videos: Array.from({ length: 10 }, (_, i) => ({ id: `wl${i}`, title: `Saved ${i}`, thumbnailUrl: 'https://example.com/thumb.jpg' })),
    cachePlaylistId: 'WL', cacheStatus: 'ready', cacheOwnerSessionIndex: 0, settingsAccountId: 'profile-a||', cacheOwnerDataSyncId: 'profile-a||', cacheOwnerDelegatedSessionId: undefined };
  onNewFeed = vi.fn<() => void>();
  context = { bridgeData: bridge, currentPage: 'home', feedSession: new FeedSessionManager(), onNewFeed };
  callbacks = callbackOptions();
  cleanup = installFeedInterception({ ...callbacks, context: () => context });
});
afterEach(() => { cleanup(); document.body.replaceChildren(); vi.restoreAllMocks(); });

describe('named Kevlar capture interception', () => {
  it.each(['bootstrap', 'page event'])('starts a new feed before capturing its horizontal row via %s', entry => {
    bridge.settings.displayMode = 'first-row';
    bridge.settings.horizontalTopRow = true;
    const order: string[] = [];
    onNewFeed.mockImplementation(() => { order.push('new-feed'); });
    context.captureFirstRow = () => { order.push('capture'); };
    const response = page();

    if (entry === 'bootstrap') modifyResponseData(response, 'ytInitialData', context);
    else publish(response);
    expect(order).toEqual(['new-feed', 'capture']);

    publish(response);
    expect(onNewFeed).toHaveBeenCalledOnce();
    expect(order).toEqual(['new-feed', 'capture', 'capture']);
  });

  it('keeps the bootstrap page and its continuation cursor when the same owner is published', () => {
    const response = page();
    const grid = response.contents.twoColumnBrowseResultsRenderer.tabs[0].tabRenderer.content.richGridRenderer;
    modifyResponseData(response, 'ytInitialData', context);
    publish(response);
    expect(ids(grid.contents)).toEqual(['wl0', 'wl1', 'wl2', 'wl3']);
    expect(context.feedSession.fullFeedOffset).toBe(4);
    expect(onNewFeed).toHaveBeenCalledOnce();

    action('yt-append-continuation-items-action', grid.contents.at(-1)?.continuationItemRenderer?.continuationEndpoint);
    expect(context.feedSession.fullFeedOffset).toBe(8);
  });

  it('mutates original page data before a native listener registered earlier, with no app element', () => {
    cleanup();
    const response = page();
    const contents = response.contents.twoColumnBrowseResultsRenderer.tabs[0].tabRenderer.content.richGridRenderer.contents;
    const native = vi.fn(() => ids(contents));
    document.body.addEventListener('yt-page-data-fetched', native, { once: true });
    cleanup = installFeedInterception({ ...callbacks, context: () => context });
    publish(response);
    expect(native).toHaveBeenCalledOnce();
    expect(native.mock.results[0].value).toEqual(['wl0', 'wl1', 'wl2', 'wl3']);
    expect(onNewFeed).toHaveBeenCalledOnce();
    expect(document.querySelector('ytd-app')).toBeNull();
  });

  it('fills successive owned synthetic commands and preserves latest cursor/order on cached replay', () => {
    const response = page();
    const grid = response.contents.twoColumnBrowseResultsRenderer.tabs[0].tabRenderer.content.richGridRenderer;
    publish(response);
    const first = grid.contents.at(-1)?.continuationItemRenderer?.continuationEndpoint;
    action('yt-append-continuation-items-action', first);
    expect(context.feedSession.fullFeedOffset).toBe(8);
    publish(response);
    expect(context.feedSession.fullFeedOffset).toBe(8);
    expect(onNewFeed).toHaveBeenCalledOnce();
    // Original endpoint is opaque in the DOM contract; narrow it as the consumer does.
    if (!v.is(YtActionSchema, first)) throw new Error('Missing synthetic endpoint');
    const continuation = first.appendContinuationItemsAction?.continuationItems;
    const next = continuation?.at(-1);
    if (!v.is(v.object({ continuationItemRenderer: v.object({ continuationEndpoint: v.unknown() }) }), next)) throw new Error('Missing next sentinel');
    action('yt-append-continuation-items-action', next.continuationItemRenderer.continuationEndpoint);
    expect(context.feedSession.fullFeedOffset).toBe(10);
    const snapshot = context.feedSession.fullFeedVideos.map(video => video.id);
    const newer = page();
    publish(newer);
    expect(context.feedSession.fullFeedOffset).toBe(4);
    publish(response);
    expect(context.feedSession.fullFeedOffset).toBe(10);
    expect(context.feedSession.fullFeedVideos.map(video => video.id)).toEqual(snapshot);
  });

  it('rejects stale synthetic commands even when the new page uses the same targetId, and handles a command once', () => {
    const first = page();
    publish(first);
    const oldCommand = first.contents.twoColumnBrowseResultsRenderer.tabs[0].tabRenderer.content.richGridRenderer.contents.at(-1)?.continuationItemRenderer?.continuationEndpoint;
    const second = page();
    publish(second);
    const nativeAppend = vi.fn();
    const consumer = (event: Event) => {
      if (!(event instanceof CustomEvent)) return;
      const detail: unknown = event.detail;
      const parsed = v.safeParse(v.object({ args: v.array(v.unknown()) }), detail);
      const command = parsed.success ? parsed.output.args[0] : undefined;
      if (v.is(YtActionSchema, command) && command.appendContinuationItemsAction?.targetId === 'home-grid') nativeAppend();
    };
    document.body.addEventListener('yt-action', consumer);
    action('yt-append-continuation-items-action', oldCommand);
    expect(context.feedSession.fullFeedOffset).toBe(4);
    expect(nativeAppend).not.toHaveBeenCalled();
    const current = second.contents.twoColumnBrowseResultsRenderer.tabs[0].tabRenderer.content.richGridRenderer.contents.at(-1)?.continuationItemRenderer?.continuationEndpoint;
    action('yt-append-continuation-items-action', current);
    expect(context.feedSession.fullFeedOffset).toBe(8);
    action('yt-append-continuation-items-action', current);
    expect(context.feedSession.fullFeedOffset).toBe(8);
    expect(nativeAppend).toHaveBeenCalledOnce();
    document.body.removeEventListener('yt-action', consumer);
  });

  it.each(['navigation', 'unsupported publication'])('suppresses owned synthetic commands during %s and resumes them afterward', reason => {
    const response = page();
    publish(response);
    const command = response.contents.twoColumnBrowseResultsRenderer.tabs[0].tabRenderer.content.richGridRenderer.contents.at(-1)?.continuationItemRenderer?.continuationEndpoint;
    if (!v.is(YtActionSchema, command) || !command.appendContinuationItemsAction) throw new Error('Missing synthetic endpoint');
    const payload = command.appendContinuationItemsAction;
    if (reason === 'navigation') window.dispatchEvent(new Event('yt-navigate-start'));
    else publish({ contents: {} });

    action('yt-append-continuation-items-action', command);
    expect(context.currentPage).toBe('home');
    expect(context.feedSession.fullFeedOffset).toBe(4);
    expect(payload.targetId).toBeUndefined();
    expect(payload.continuationItems).toEqual([]);

    if (reason === 'navigation') window.dispatchEvent(new Event('yt-pending-navigation-cancelled'));
    else publish(response);
    action('yt-append-continuation-items-action', command);
    expect(payload.targetId).toBe('home-grid');
    expect(context.feedSession.fullFeedOffset).toBe(8);
  });

  it('injects mixed native append before the consumer and skips foreign or navigating feeds', () => {
    bridge.settings.displayMode = 'mixed';
    publish(page());
    const native = Array.from({ length: 8 }, () => items()[0]);
    const command = { appendContinuationItemsAction: { targetId: 'home-grid', continuationItems: native } };
    const consumer = vi.fn(() => ids(native));
    document.body.addEventListener('yt-action', consumer, { once: true });
    action('yt-append-continuation-items-action', command);
    expect(consumer.mock.results[0].value.some((id: string) => id.startsWith('wl'))).toBe(true);
    const foreign = items();
    action('yt-append-continuation-items-action', { appendContinuationItemsAction: { targetId: 'other', continuationItems: foreign } });
    expect(ids(foreign)).toEqual(['native']);
    window.dispatchEvent(new Event('yt-navigate-start'));
    const pending = items();
    action('yt-append-continuation-items-action', { appendContinuationItemsAction: { targetId: 'home-grid', continuationItems: pending } });
    expect(ids(pending)).toEqual(['native']);
    expect(callbacks.navigateStart).toHaveBeenCalledOnce();
  });

  it('relays only a validated removal for the displayed cache source', () => {
    bridge.cachePlaylistId = 'PLprevious';
    const removal = (playlistId: string) => ({ openPopupAction: { popup: { notificationActionRenderer: {
      actionButton: { buttonRenderer: { command: { playlistEditEndpoint: { playlistId, actions: [{ addedVideoId: 'wl0' }] } } } },
    } } } });
    action('yt-open-popup-action', removal(bridge.settings.playlistId));
    action('yt-open-popup-action', { openPopupAction: {} });
    expect(callbacks.videoRemoved).not.toHaveBeenCalled();
    action('yt-open-popup-action', removal(bridge.cachePlaylistId));
    expect(callbacks.videoRemoved).toHaveBeenCalledWith('wl0');
  });

  it.each(['yt-navigate-error', 'yt-pending-navigation-cancelled'])('resumes the retained Home after %s', eventName => {
    bridge.settings.displayMode = 'mixed';
    publish(page());
    window.dispatchEvent(new Event('yt-navigate-start'));
    window.dispatchEvent(new Event(eventName));
    const contents = Array.from({ length: 8 }, () => items()[0]);
    action('yt-append-continuation-items-action', { appendContinuationItemsAction: { targetId: 'home-grid', continuationItems: contents } });
    expect(ids(contents).some(id => id.startsWith('wl'))).toBe(true);
    expect(callbacks.navigateFinish).toHaveBeenCalledOnce();
  });

  it('sees chip selection before a native grid stops propagation, and keeps topic reload native', () => {
    document.body.innerHTML = '<ytd-browse page-subtype="home"><ytd-rich-grid-renderer><yt-chip-cloud-chip-renderer></yt-chip-cloud-chip-renderer></ytd-rich-grid-renderer></ytd-browse>';
    const grid = document.querySelector('ytd-rich-grid-renderer');
    const chip = document.querySelector('yt-chip-cloud-chip-renderer');
    if (!grid || !chip) throw new Error('Missing fixture');
    grid.addEventListener('yt-action', event => event.stopPropagation());
    const response = page();
    publish(response);
    action('yt-chip-cloud-chip-select-action', undefined, chip);
    expect(context.feedSession.isNativeChipActive).toBe(true);
    const sentinel = response.contents.twoColumnBrowseResultsRenderer.tabs[0].tabRenderer.content.richGridRenderer.contents.at(-1)?.continuationItemRenderer?.continuationEndpoint;
    action('yt-append-continuation-items-action', sentinel);
    expect(context.feedSession.fullFeedOffset).toBe(4);
    const topic = items();
    action('yt-reload-continuation-items-command', { reloadContinuationItemsCommand: { targetId: 'home-grid', continuationItems: topic } });
    expect(ids(topic)).toEqual(['native']);
    publish(response);
    expect(context.feedSession.isNativeChipActive).toBe(true);
    action('yt-chip-cloud-chip-deselect-action', undefined, chip);
    expect(context.feedSession.isNativeChipActive).toBe(false);
    expect(callbacks.chipChanged.mock.calls).toEqual([[true], [false]]);
    action('yt-append-continuation-items-action', sentinel);
    expect(context.feedSession.fullFeedOffset).toBe(8);
  });

  it('does not classify an arbitrary reload as a topic and rejects wrong chip provenance', () => {
    publish(page());
    action('yt-chip-cloud-chip-select-action');
    expect(context.feedSession.isNativeChipActive).toBe(false);
    action('yt-reload-continuation-items-command', { reloadContinuationItemsCommand: { targetId: 'elsewhere', continuationItems: items() } });
    expect(context.feedSession.isNativeChipActive).toBe(false);
  });

  it('does not reuse the previous supported session after an unsupported Home publication', () => {
    bridge.settings.displayMode = 'mixed';
    publish(page());
    publish({ contents: {} });
    window.dispatchEvent(new Event('yt-navigate-finish'));
    const contents = Array.from({ length: 8 }, () => items()[0]);
    action('yt-append-continuation-items-action', { appendContinuationItemsAction: { targetId: 'home-grid', continuationItems: contents } });
    expect(ids(contents)).toEqual(Array(8).fill('native'));
  });

  it('leaves bridge-late data native synchronously and does not mutate it when bridge becomes ready', () => {
    context.bridgeData = null;
    const response = page();
    const contents = response.contents.twoColumnBrowseResultsRenderer.tabs[0].tabRenderer.content.richGridRenderer.contents;
    publish(response);
    context.bridgeData = bridge;
    expect(ids(contents)).toEqual(['native']);
    expect(callbacks.pageReceived).toHaveBeenCalledOnce();
    expect(callbacks.pageReceived).toHaveBeenCalledWith(response);
    expect(onNewFeed).toHaveBeenCalledOnce();
    expect(context.feedSession.targetId).toBeUndefined();
    bridge.settings.displayMode = 'mixed';
    const continuation = Array.from({ length: 8 }, () => items()[0]);
    action('yt-append-continuation-items-action', { appendContinuationItemsAction: { targetId: 'home-grid', continuationItems: continuation } });
    expect(ids(continuation)).toEqual(Array(8).fill('native'));
    bridge.settings.displayMode = 'full-feed';
    // A later actual navigation replay is a new chance before the native consumer.
    publish(response);
    expect(ids(contents)).toEqual(['wl0', 'wl1', 'wl2', 'wl3']);
  });

  it('isolates malformed input, removes its listeners, and leaves native propagation intact', () => {
    const native = vi.fn();
    document.body.addEventListener('yt-page-data-fetched', native, { once: true });
    publish(null);
    expect(native).toHaveBeenCalledOnce();
    expect(onNewFeed).not.toHaveBeenCalled();
    cleanup();
    publish(page());
    expect(context.feedSession.hasActiveFeed()).toBe(false);
  });
});
