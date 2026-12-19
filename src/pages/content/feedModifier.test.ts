import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  modifyFeedItemsFromContinuation,
  modifyResponseData,
  populateSyntheticFullFeedContinuation,
  replaceFullFeedItems,
  resetFullFeedState,
} from './feedModifier';
import { FeedSessionManager } from './FeedSessionManager';
import { extractRichGrid } from '../../adapters/youtube/feedExtractor';
import { DEFAULT_SETTINGS } from '../../shared/types';
import type { BridgePayload, CachedVideo, DisplayMode, VideoOrder, YtFeedItem } from '../../shared/types';
import * as feedLogging from './feedLogging';
import { configureLogging } from '../../shared/logger';
import type { SupportEntry } from '../../shared/supportDiagnostics';

import { getColumnCount } from '../../utils/grid';

vi.mock('../../utils/grid', () => ({
  getColumnCount: vi.fn(() => 1),
}));

interface AppendPayload {
  targetId?: string;
  continuationItems?: unknown[];
  ytwlSyntheticFullFeed?: boolean;
}

interface AppendEndpoint {
  appendContinuationItemsAction?: AppendPayload;
}

function makeVideo(id: string): CachedVideo {
  return {
    id,
    title: `WL Video ${id}`,
    thumbnailUrl: `https://${id}.jpg`,
    thumbnailWidth: 360,
    thumbnailHeight: 202,
    durationText: '10:00',
    authorName: 'WL Channel',
    authorUrl: '/c/wl',
    authorId: `UC_${id}`,
    viewCountText: '1K',
    publishedTimeText: '2h ago',
  };
}

function makeBridgeData(displayMode: DisplayMode, count: number, videoOrder: VideoOrder = 'default'): BridgePayload {
  return {
    videos: Array.from({ length: count }, (_, index) => makeVideo(`wl${index + 1}`)),
    settings: {
      ...DEFAULT_SETTINGS,
      displayMode,
      horizontalTopRow: true,
      videoOrder,
      filterAds: false,
      filterWatched: false,
    },
    cachePlaylistId: 'WL',
    cacheStatus: 'ready',
    cacheOwnerSessionIndex: 0,
    settingsAccountId: 'profile-a||', cacheOwnerDataSyncId: 'profile-a||',
    cacheOwnerDelegatedSessionId: undefined,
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

function makeContinuationData(contents: YtFeedItem[]) {
  return {
    onResponseReceivedActions: [{
      appendContinuationItemsAction: {
        continuationItems: contents,
      },
    }],
  };
}

function makeNativeItems(count: number): YtFeedItem[] {
  return Array.from({ length: count }, (_, index) => ({
    richItemRenderer: {
      content: {
        lockupViewModel: {
          contentId: `native${index + 1}`,
        },
      },
    },
  }));
}

function getAppendEndpoint(item: YtFeedItem): AppendEndpoint {
  return item.continuationItemRenderer?.continuationEndpoint as AppendEndpoint;
}

function getContentId(item: unknown): string | undefined {
  return (item as {
    richItemRenderer?: {
      content?: {
        lockupViewModel?: {
          contentId?: string;
        };
      };
    };
  }).richItemRenderer?.content?.lockupViewModel?.contentId;
}

let sessionManager: FeedSessionManager;

beforeEach(() => {
  vi.mocked(getColumnCount).mockReset().mockReturnValue(1);
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      documentElement: { clientWidth: 1280 },
    },
  });
  if (typeof window !== 'undefined') {
    (window as any).ytcfg = {
      get: (key: string) => {
        if (key === 'SESSION_INDEX') return '0';
        if (key === 'DATASYNC_ID') return 'profile-a||';
        return undefined;
      }
    };
  }
  sessionManager = new FeedSessionManager();
  sessionManager.resetFullFeed([]);
});

it('logs a modified Home response at info and keeps replay and pagination at debug', () => {
  const context = { bridgeData: makeBridgeData('mixed', 4), currentPage: 'home' as const, feedSession: sessionManager };
  const home = makeInitialData(makeNativeItems(8));
  const continuation = makeContinuationData(makeNativeItems(8));
  const record = vi.fn<(entry: SupportEntry) => void>();
  configureLogging(record);
  try {
    expect(modifyResponseData(home, 'Home', context).modified).toBe(true);
    expect(modifyResponseData(home, 'Replay', context).modified).toBe(false);
    expect(modifyResponseData(continuation, 'Next page', context, true).modified).toBe(true);

    const events = record.mock.calls.map(([entry]) => entry).filter(entry => entry.event !== 'log');
    expect(events.map(entry => [entry.event, entry.level])).toEqual([
      ['feed-processed', 'info'],
      ['feed-replayed', 'debug'],
      ['feed-processed', 'debug'],
    ]);
  } finally {
    configureLogging();
  }
});

describe('custom first row leaves native rendering intact', () => {
  it.each([0, 1, 3, 4].flatMap(count => (['first-row', 'first-row-and-mixed'] as const).map(mode => ({ count, mode }))))(
    'flows $count saved videos directly into recommendations in $mode with four columns', ({ count, mode }) => {
      vi.mocked(getColumnCount).mockReturnValue(4);
      const items = makeNativeItems(8);
      const original = [...items];
      const captureFirstRow = vi.fn();
      const bridgeData = makeBridgeData(mode, count);
      const data = makeInitialData(items);
      const context = { bridgeData, currentPage: 'home' as const, feedSession: sessionManager, captureFirstRow };
      modifyResponseData(data, 'short cache', context);
      expect(items.map(getContentId)).toEqual([
        ...bridgeData.videos.map(video => video.id), ...original.map(getContentId),
      ]);
      expect(captureFirstRow).toHaveBeenLastCalledWith({ items, horizontal: false });
      modifyResponseData(data, 'Tier 2 replay', context);
      expect(items).toHaveLength(count + original.length);
      expect(captureFirstRow).toHaveBeenLastCalledWith({ items, horizontal: false });
    },
  );

  it('uses the eligible count after watched filtering and retains placement through cache updates', () => {
    vi.mocked(getColumnCount).mockReturnValue(4);
    const bridgeData = makeBridgeData('first-row', 6);
    bridgeData.settings.filterWatched = true;
    for (const video of bridgeData.videos.slice(1)) video.percentDurationWatched = 100;
    const items = makeNativeItems(5);
    const data = makeInitialData(items);
    const captureFirstRow = vi.fn();
    const context = { bridgeData, currentPage: 'home' as const, feedSession: sessionManager, captureFirstRow };
    modifyResponseData(data, 'filtered cache', context);
    expect(items.map(getContentId)).toEqual(['wl1', 'native1', 'native2', 'native3', 'native4', 'native5']);
    bridgeData.videos = makeBridgeData('first-row', 10).videos;
    modifyResponseData(data, 'cached payload', context);
    expect(captureFirstRow).toHaveBeenLastCalledWith({ items, horizontal: false });
    expect(items).toHaveLength(6);
    const fresh = makeNativeItems(5);
    modifyResponseData(makeInitialData(fresh), 'fresh payload', context);
    expect(fresh.map(getContentId)).toEqual(['native1', 'native2', 'native3', 'native4', 'native5']);
    expect(captureFirstRow).toHaveBeenLastCalledWith({ items: fresh, horizontal: true });
  });

  it('uses the ordinary first row when the horizontal toggle is off', () => {
    const items = makeNativeItems(3);
    const bridgeData = makeBridgeData('first-row', 8);
    bridgeData.settings.horizontalTopRow = false;
    const captureFirstRow = vi.fn();
    modifyResponseData(makeInitialData(items), 'ordinary row', { bridgeData, currentPage: 'home', feedSession: sessionManager, captureFirstRow });
    expect(items).toHaveLength(4);
    expect(getContentId(items[0])).toBe('wl1');
    expect(captureFirstRow).not.toHaveBeenCalled();
  });

  it('shows the previous playlist in the first row without giving its cards a Watch Later toggle', () => {
    const items = makeNativeItems(3);
    const bridgeData = makeBridgeData('first-row', 1);
    bridgeData.settings.horizontalTopRow = false;
    bridgeData.cachePlaylistId = 'PLprevious';
    bridgeData.cacheStatus = 'pending-sync';

    modifyResponseData(makeInitialData(items), 'previous playlist', { bridgeData, currentPage: 'home', feedSession: sessionManager });

    const card = items[0]?.richItemRenderer?.content?.lockupViewModel;
    expect(card).toMatchObject({
      contentId: 'wl1',
      contentImage: { thumbnailViewModel: { overlays: expect.arrayContaining([
        expect.objectContaining({ thumbnailHoverOverlayToggleActionsViewModel: { buttons: [expect.anything()] } }),
      ]) } },
    });
  });

  it('captures the horizontal row and mixes videos below it without another top row', () => {
    const items = makeNativeItems(8);
    const bridgeData = makeBridgeData('first-row-and-mixed', 8);
    const captureFirstRow = vi.fn();
    vi.spyOn(Math, 'random').mockReturnValue(0.99);
    try {
      modifyResponseData(makeInitialData(items), 'horizontal plus mixed', { bridgeData, currentPage: 'home', feedSession: sessionManager, captureFirstRow });
      expect(getContentId(items[0])).toBe('native1');
      expect(items.some(item => getContentId(item)?.startsWith('wl'))).toBe(true);
      expect(captureFirstRow).toHaveBeenCalledTimes(1);
      const continuation = makeNativeItems(8);
      modifyFeedItemsFromContinuation({ appendContinuationItemsAction: { targetId: 'rich-grid-target', continuationItems: continuation } },
        { bridgeData, currentPage: 'home', feedSession: sessionManager, captureFirstRow });
      expect(continuation.some(item => getContentId(item)?.startsWith('wl'))).toBe(true);
      expect(captureFirstRow).toHaveBeenCalledTimes(1);
    } finally { vi.mocked(Math.random).mockRestore(); }
  });

  it.each(['onNewFeed', 'captureFirstRow'] as const)('still inserts mixed videos when %s throws', callback => {
    const items = makeNativeItems(8);
    const data = makeInitialData(items);
    const fail = vi.fn(() => { throw new Error('Row callback failed'); });
    const context = {
      bridgeData: makeBridgeData('first-row-and-mixed', 8),
      currentPage: 'home' as const,
      feedSession: sessionManager,
      [callback]: fail,
    };

    const issueSpy = vi.spyOn(feedLogging, 'reportFeedIssue').mockImplementation(() => {});
    try {
      expect(modifyResponseData(data, 'horizontal plus mixed', context).modified).toBe(true);
      expect(fail).toHaveBeenCalledOnce();
      expect(issueSpy).toHaveBeenCalledWith('horizontal-row-capture-failed', context, expect.any(Error));
      expect(getContentId(items[0])).toBe('native1');
      expect(items.some(item => getContentId(item)?.startsWith('wl'))).toBe(true);
      expect(modifyResponseData(data, 'replay', context).modified).toBe(false);
    } finally {
      issueSpy.mockRestore();
    }
  });

  it('captures native metadata without changing recommendations or reflow', () => {
    const nativeItems = makeNativeItems(3);
    const data = makeInitialData(nativeItems);
    const grid = extractRichGrid(data);
    if (!grid) throw new Error('Missing test grid');
    const captureFirstRow = vi.fn();
    const context = {
      bridgeData: makeBridgeData('first-row', 500), currentPage: 'home',
      feedSession: sessionManager, captureFirstRow,
    } as const;
    const before = structuredClone(data);
    expect(modifyResponseData(data, 'initial', context).modified).toBe(false);
    expect(data).toEqual(before);
    expect(captureFirstRow).toHaveBeenCalledWith({ items: nativeItems, horizontal: true });
    expect(getColumnCount).toHaveBeenCalledTimes(1);

    const continuation = makeNativeItems(4);
    const copy = structuredClone(continuation);
    modifyFeedItemsFromContinuation({ appendContinuationItemsAction: {
      targetId: 'rich-grid-target', continuationItems: continuation,
    } }, context);
    expect(continuation).toEqual(copy);
    expect(captureFirstRow).toHaveBeenCalledTimes(1);
  });

  it('does not prepare custom cards while a native chip is active', () => {
    const captureFirstRow = vi.fn();
    const data = makeInitialData(makeNativeItems(3));
    sessionManager.activateFeed(data.contents.twoColumnBrowseResultsRenderer.tabs[0].tabRenderer.content.richGridRenderer);
    sessionManager.setNativeChipActive(true);
    const before = structuredClone(data);
    modifyResponseData(data, 'chip', {
      bridgeData: makeBridgeData('first-row', 8), currentPage: 'home',
      feedSession: sessionManager, captureFirstRow,
    });
    expect(data).toEqual(before);
    expect(captureFirstRow).not.toHaveBeenCalled();
  });

  it('recaptures presentation metadata on a response already handled by ad filtering', () => {
    const items = makeNativeItems(3);
    sessionManager.patchedResponses.add(items);
    const captureFirstRow = vi.fn();
    const data = makeInitialData(items);
    expect(modifyResponseData(data, 'Tier 2 replay', {
      bridgeData: makeBridgeData('first-row', 5), currentPage: 'home', feedSession: sessionManager, captureFirstRow,
    }).modified).toBe(false);
    expect(captureFirstRow).toHaveBeenCalledWith({ items, horizontal: true });
    expect(sessionManager.fullFeedVideos).toHaveLength(0);
  });
});

describe('populateSyntheticFullFeedContinuation', () => {
  it('fills a synthetic full-feed action with the next local page', () => {
    const data = makeInitialData();
    const context = { bridgeData: makeBridgeData('full-feed', 5), currentPage: 'home' as const, feedSession: sessionManager };
    const result = modifyResponseData(data, 'test initial data', context);
    const contents = data.contents.twoColumnBrowseResultsRenderer.tabs[0].tabRenderer.content.richGridRenderer.contents;
    const initialContinuation = contents[4];
    const action = {
      appendContinuationItemsAction: getAppendEndpoint(initialContinuation).appendContinuationItemsAction,
    };
    const handled = populateSyntheticFullFeedContinuation(action, context);

    expect(handled).toBe(true);
    expect(action.appendContinuationItemsAction?.continuationItems).toHaveLength(1);
    expect(getContentId(action.appendContinuationItemsAction?.continuationItems?.[0])).toBe('wl5');
    expect(result.modified).toBe(true);
  });

  it('stops after all videos are shown in shuffle mode', () => {
    const data = makeInitialData();
    const context = { bridgeData: makeBridgeData('full-feed', 5, 'shuffle'), currentPage: 'home' as const, feedSession: sessionManager };
    modifyResponseData(data, 'test initial data', context);
    const contents = data.contents.twoColumnBrowseResultsRenderer.tabs[0].tabRenderer.content.richGridRenderer.contents;
    const firstAction = {
      appendContinuationItemsAction: getAppendEndpoint(contents[4]).appendContinuationItemsAction,
    };

    const handled = populateSyntheticFullFeedContinuation(firstAction, context);
    const firstItems = firstAction.appendContinuationItemsAction?.continuationItems ?? [];
    const videoIds = firstItems.map(getContentId).filter((id): id is string => Boolean(id));

    expect(handled).toBe(true);
    expect(videoIds).toHaveLength(1); // 1 remaining video (wl5) after 4 shown on initial page
    // no continuation token — shuffle mode is finite, stops once all videos are shown
    expect(firstItems.some((item) => Boolean((item as YtFeedItem).continuationItemRenderer))).toBe(false);
  });

  it('preserves fullFeedMenuLabels when resetting fullFeedVideos on first synthetic continuation', () => {
    sessionManager.reset();
    sessionManager.fullFeedMenuLabels = { share: 'Share' };
    const context = { bridgeData: makeBridgeData('full-feed', 5), currentPage: 'home' as const, feedSession: sessionManager };
    const action = {
      appendContinuationItemsAction: {
        targetId: 'rich-grid-target',
        continuationItems: [],
        ytwlSyntheticFullFeed: true,
      },
    };
    sessionManager.bindSyntheticCommand(action.appendContinuationItemsAction);

    const handled = populateSyntheticFullFeedContinuation(action, context);
    expect(handled).toBe(true);
    expect(sessionManager.fullFeedMenuLabels).toEqual({ share: 'Share' });
  });
});



describe('feed continuation target filtering', () => {
  it('skips chip continuations that target a non-All homepage shelf', () => {
    const context = { bridgeData: makeBridgeData('mixed', 3), currentPage: 'home' as const, feedSession: sessionManager };
    const initialData = makeInitialData(makeNativeItems(8));
    const chipItems = makeNativeItems(8);
    const chipAction = {
      appendContinuationItemsAction: {
        targetId: 'chips_shelf_with_video_content',
        continuationItems: chipItems,
      },
    };

    modifyResponseData(initialData, 'test initial data', context);
    modifyFeedItemsFromContinuation(chipAction, context);

    expect(getWatchLaterIds(chipItems)).toHaveLength(0);
    expect(chipItems).toHaveLength(8);
  });

  it('allows continuations that target the active homepage rich grid', () => {
    const context = { bridgeData: makeBridgeData('mixed', 3), currentPage: 'home' as const, feedSession: sessionManager };
    const initialData = makeInitialData(makeNativeItems(8));
    const feedItems = makeNativeItems(8);
    const feedAction = {
      appendContinuationItemsAction: {
        targetId: 'rich-grid-target',
        continuationItems: feedItems,
      },
    };

    modifyResponseData(initialData, 'test initial data', context);
    modifyFeedItemsFromContinuation(feedAction, context);

    expect(getWatchLaterIds(feedItems).length).toBeGreaterThan(0);
  });
});

function getWatchLaterIds(items: unknown[]): string[] {
  return items
    .map(getContentId)
    .filter((id): id is string => Boolean(id?.startsWith('wl')));
}

describe('full-feed-shuffle chip/tab reload', () => {
  it('passes through original YouTube content when chip fires yt-reload-continuation-items-command', () => {
    // Simulate initial page that sets activeFeedTargetId and advances fullFeedOffset
    const context = { bridgeData: makeBridgeData('full-feed', 3, 'shuffle'), currentPage: 'home' as const, feedSession: sessionManager };
    modifyResponseData(makeInitialData(makeNativeItems(4)), 'test initial data', context);

    // Chip selection fires reloadContinuationItemsCommand with fresh YouTube items
    // In production, hookContinuationActions (mainWorld) sets isNativeChipActive = true
    context.feedSession.isNativeChipActive = true;
    const chipItems = makeNativeItems(8);
    const chipReloadAction = {
      reloadContinuationItemsCommand: {
        targetId: 'rich-grid-target',
        continuationItems: chipItems,
      },
    };

    modifyFeedItemsFromContinuation(chipReloadAction, context);

    // Native content must be preserved — no WL cards injected, items untouched
    expect(getWatchLaterIds(chipItems)).toHaveLength(0);
    expect(chipItems).toHaveLength(8);
  });

  it('does NOT pass through for a normal append continuation (infinite scroll)', () => {
    // Initial page loads all 3 WL videos (pageSize=4 with cols=1)
    const context = { bridgeData: makeBridgeData('full-feed', 3), currentPage: 'home' as const, feedSession: sessionManager };
    modifyResponseData(makeInitialData(makeNativeItems(4)), 'test initial data', context);

    // Normal infinite scroll — should go through modifyFeedItems, not bail out
    const scrollItems = makeNativeItems(4);
    const appendAction = {
      appendContinuationItemsAction: {
        targetId: 'rich-grid-target',
        continuationItems: scrollItems,
      },
    };

    // fullFeedOffset is already at 3 (all videos shown), so no new WL cards appear
    modifyFeedItemsFromContinuation(appendAction, context);
    expect(getWatchLaterIds(scrollItems)).toHaveLength(0);
  });
  it('preserves native content for append continuations AFTER a chip reload has occurred', () => {
    const context = { bridgeData: makeBridgeData('full-feed', 5), currentPage: 'home' as const, feedSession: sessionManager };
    
    // Step 1: Initial load (replaces with Watch Later)
    modifyResponseData(makeInitialData(makeNativeItems(4)), 'test initial data', context);

    // Step 2: User clicks a chip (e.g. Music), YouTube sends a reload action
    // In production, hookContinuationActions (mainWorld) sets isNativeChipActive = true
    context.feedSession.isNativeChipActive = true;
    const chipItems = makeNativeItems(8);
    const chipReloadAction = {
      reloadContinuationItemsCommand: {
        targetId: 'rich-grid-target',
        continuationItems: chipItems,
      },
    };
    modifyFeedItemsFromContinuation(chipReloadAction, context);

    // Step 3: User scrolls within that chip, YouTube sends an append action
    const scrollItems = makeNativeItems(4);
    const appendAction = {
      appendContinuationItemsAction: {
        targetId: 'rich-grid-target',
        continuationItems: scrollItems,
      },
    };
    modifyFeedItemsFromContinuation(appendAction, context);

    // Verify: The appended items should remain native, without Watch Later videos mixed in
    expect(getWatchLaterIds(scrollItems)).toHaveLength(0);
    expect(scrollItems).toHaveLength(4);
  });
});

describe('Privacy by Design (Error Logging)', () => {
  it('does NOT log the raw YouTube payload when an error occurs during feed modification', () => {
    const issueSpy = vi.spyOn(feedLogging, 'reportFeedIssue').mockImplementation(() => {});
    
    // We pass a valid payload so it passes schema validation and reaches the modification logic.
    // However, we pass `null` for bridgeData (which is typed as non-null), 
    // causing a TypeError when the code tries to read `bridgeData.settings`.
    const malformedData = {
      contents: {
        twoColumnBrowseResultsRenderer: {
          tabs: [
            {
              tabRenderer: {
                content: {
                  richGridRenderer: {
                    contents: [{ richItemRenderer: { content: {} } }],
                  },
                },
              },
            },
          ],
        },
      },
    };
    const context = {
      get bridgeData() {
        return {
          videos: [makeVideo('1')],
          cacheOwnerSessionIndex: 0,
    settingsAccountId: 'profile-a||', cacheOwnerDataSyncId: 'profile-a||',
          get settings() {
            throw new TypeError('Cannot read properties of null');
          }
        };
      },
      feedSession: sessionManager,
      currentPage: 'home'
    } as any;

    // The failure is reported with bounded metadata, not the page-derived payload.
    const result = modifyResponseData(malformedData, 'ytInitialData', context);

    expect(result).toEqual({ data: malformedData, modified: false });
    expect(issueSpy).toHaveBeenCalledOnce();
    const [code, reportedContext, actualError] = issueSpy.mock.calls[0];
    expect(code).toBe('response-modification-failed');
    expect(reportedContext).toBe(context);
    expect(actualError).toBeInstanceOf(TypeError);
    expect((actualError as TypeError).message).toMatch(/Cannot read properties of null|Cannot read property/);
    expect(issueSpy.mock.calls.flat()).not.toContain(malformedData);

    issueSpy.mockRestore();
  });
});

describe('Tier 3 Continuation Security & Resilience', () => {
  it('blocks modifyFeedItemsFromContinuation when cache owner session does not match active session', () => {
    // Active session in window.ytcfg is '1', but bridge data cache belongs to '0'
    (window as any).ytcfg = {
      get: (key: string) => (key === 'SESSION_INDEX' ? '1' : undefined),
    };

    const context = {
      bridgeData: makeBridgeData('mixed', 10),
      currentPage: 'home' as const,
      feedSession: sessionManager,
    };

    // First initialize activeFeedTarget so continuation target matches
    sessionManager.targetId = 'rich-grid-target';

    const scrollItems = makeNativeItems(8);
    const appendAction = {
      appendContinuationItemsAction: {
        targetId: 'rich-grid-target',
        continuationItems: scrollItems,
      },
    };

    modifyFeedItemsFromContinuation(appendAction, context);

    // No Watch Later videos should be injected into the foreign account's continuation
    expect(getWatchLaterIds(scrollItems)).toHaveLength(0);
  });

  it('prevents double-injection in modifyFeedItemsFromContinuation via patchedResponses', () => {
    const context = {
      bridgeData: makeBridgeData('mixed', 10),
      currentPage: 'home' as const,
      feedSession: sessionManager,
    };

    sessionManager.targetId = 'rich-grid-target';

    const scrollItems = makeNativeItems(8);
    const appendAction = {
      appendContinuationItemsAction: {
        targetId: 'rich-grid-target',
        continuationItems: scrollItems,
      },
    };

    modifyFeedItemsFromContinuation(appendAction, context);
    const firstInjectCount = getWatchLaterIds(scrollItems).length;
    expect(firstInjectCount).toBeGreaterThan(0);
    expect(context.feedSession.patchedResponses.has(scrollItems)).toBe(true);

    const lengthBeforeSecondCall = scrollItems.length;
    // Replay the same continuation action
    modifyFeedItemsFromContinuation(appendAction, context);
    // Should be untouched (no additional items injected)
    expect(scrollItems.length).toBe(lengthBeforeSecondCall);
    expect(getWatchLaterIds(scrollItems).length).toBe(firstInjectCount);
  });

  it('modifyFeedItemsFromContinuation degrades gracefully and does not throw on unexpected errors', () => {
    const issueSpy = vi.spyOn(feedLogging, 'reportFeedIssue').mockImplementation(() => {});

    const context = {
      get bridgeData(): any {
        return {
          get settings(): any {
            throw new Error('Unexpected settings explosion');
          },
          cacheOwnerSessionIndex: 0,
    settingsAccountId: 'profile-a||', cacheOwnerDataSyncId: 'profile-a||',
        };
      },
      currentPage: 'home' as const,
      feedSession: sessionManager,
    };

    sessionManager.targetId = 'rich-grid-target';

    const scrollItems = makeNativeItems(4);
    const appendAction = {
      appendContinuationItemsAction: {
        targetId: 'rich-grid-target',
        continuationItems: scrollItems,
      },
    };

    expect(() => modifyFeedItemsFromContinuation(appendAction, context)).not.toThrow();
    expect(issueSpy).toHaveBeenCalledOnce();
    const [code, reportedContext, actualError] = issueSpy.mock.calls[0];
    expect(code).toBe('continuation-modification-failed');
    expect(reportedContext).toBe(context);
    expect(actualError).toBeInstanceOf(Error);
    expect((actualError as Error).message).toBe('Unexpected settings explosion');
    expect(issueSpy.mock.calls.flat()).not.toContain(scrollItems);
    issueSpy.mockRestore();
  });

  it('populateSyntheticFullFeedContinuation degrades gracefully without throwing on error', () => {
    const issueSpy = vi.spyOn(feedLogging, 'reportFeedIssue').mockImplementation(() => {});
    sessionManager.activateFeed({});
    sessionManager.resetFullFeed([makeVideo('already-rendered'), makeVideo('pending')], { targetId: 'rich-grid-target' });
    sessionManager.advanceOffset(1);

    const context = {
      get bridgeData(): any {
        return {
          get settings(): any {
            throw new Error('Boom in synthetic settings');
          },
          cacheOwnerSessionIndex: 0,
    settingsAccountId: 'profile-a||', cacheOwnerDataSyncId: 'profile-a||',
        };
      },
      currentPage: 'home' as const,
      feedSession: sessionManager,
    };

    const action = {
      appendContinuationItemsAction: {
        targetId: 'rich-grid-target',
        continuationItems: [{}],
        ytwlSyntheticFullFeed: true,
      },
    };
    sessionManager.bindSyntheticCommand(action.appendContinuationItemsAction);

    let result = false;
    expect(() => {
      result = populateSyntheticFullFeedContinuation(action, context);
    }).not.toThrow();

    expect(result).toBe(true);
    expect(action.appendContinuationItemsAction.continuationItems).toEqual([]);
    expect(action.appendContinuationItemsAction.targetId).toBeUndefined();
    expect(sessionManager.fullFeedOffset).toBe(1);
    const nativeWouldRemoveSentinel = action.appendContinuationItemsAction.targetId === sessionManager.targetId;
    expect(nativeWouldRemoveSentinel).toBe(false);
    expect(issueSpy).toHaveBeenCalledOnce();
    const [code, reportedContext, actualError] = issueSpy.mock.calls[0];
    expect(code).toBe('synthetic-continuation-failed');
    expect(reportedContext).toBe(context);
    expect(actualError).toBeInstanceOf(Error);
    expect((actualError as Error).message).toBe('Boom in synthetic settings');
    expect(issueSpy.mock.calls.flat()).not.toContain(action.appendContinuationItemsAction);
    issueSpy.mockRestore();
  });

  it('restores full-feed session on cache hit (Back navigation) and avoids duplicate videos when continuing scroll', () => {
    const context = {
      bridgeData: makeBridgeData('full-feed', 10),
      currentPage: 'home' as const,
      feedSession: sessionManager,
    };

    const initialData = makeInitialData(makeNativeItems(4));
    // Step 1: Initial page load renders videos wl1..wl4 and sets offset=4
    const firstResult = modifyResponseData(initialData, 'initial load', context);
    expect(firstResult.modified).toBe(true);
    expect(sessionManager.fullFeedOffset).toBe(4);

    // Step 2: User navigates away to another page with a different grid target
    sessionManager.activateFeed({});
    expect(sessionManager.fullFeedVideos).toHaveLength(0);
    expect(sessionManager.fullFeedOffset).toBe(0);

    // Step 3: User hits Back button — Kevlar re-evaluates the cached home page
    const backResult = modifyResponseData(initialData, 'onYtPageDataFetched cache hit', context);
    expect(backResult.modified).toBe(false); // Already patched
    // Session is restored to offset 4!
    expect(sessionManager.fullFeedVideos).toHaveLength(10);
    expect(sessionManager.fullFeedOffset).toBe(4);
    expect(sessionManager.isNativeChipActive).toBe(false);

    // Step 4: User scrolls down on the restored page
    const appendAction = {
      appendContinuationItemsAction: {
        targetId: 'rich-grid-target',
        continuationItems: [{}],
        ytwlSyntheticFullFeed: true,
      },
    };
    sessionManager.bindSyntheticCommand(appendAction.appendContinuationItemsAction);

    const continuationHandled = populateSyntheticFullFeedContinuation(appendAction, context);
    expect(continuationHandled).toBe(true);

    const continuationItems = appendAction.appendContinuationItemsAction.continuationItems as YtFeedItem[];
    const continuationIds = getWatchLaterIds(continuationItems);

    // Verify continuation produces videos wl5..wl8, NOT repeating wl1..wl4
    expect(continuationIds).toEqual(['wl5', 'wl6', 'wl7', 'wl8']);
    expect(sessionManager.fullFeedOffset).toBe(8);
  });

  it('preserves exact shuffled video ordering across Back navigation without reshuffling', () => {
    const context = {
      bridgeData: makeBridgeData('full-feed', 10, 'shuffle'),
      currentPage: 'home' as const,
      feedSession: sessionManager,
    };

    const initialData = makeInitialData(makeNativeItems(4));
    // Step 1: Initial page load renders shuffled videos
    const firstResult = modifyResponseData(initialData, 'initial load', context);
    expect(firstResult.modified).toBe(true);
    const initialOrder = sessionManager.fullFeedVideos.map((v) => v.id);
    expect(initialOrder).toHaveLength(10);
    expect(sessionManager.fullFeedOffset).toBe(4);

    // Step 2: Navigate away
    sessionManager.activateFeed({});
    expect(sessionManager.fullFeedVideos).toHaveLength(0);

    // Step 3: Back navigation
    const backResult = modifyResponseData(initialData, 'onYtPageDataFetched cache hit', context);
    expect(backResult.modified).toBe(false);
    // Exact same shuffled order must be restored without calling shuffleArray again
    const restoredOrder = sessionManager.fullFeedVideos.map((v) => v.id);
    expect(restoredOrder).toEqual(initialOrder);
    expect(sessionManager.fullFeedOffset).toBe(4);
  });
});


describe('stable account ownership', () => {
  it('does not inject or filter ads for another profile sharing the same account index', () => {
    const bridgeData = makeBridgeData('full-feed', 5);
    bridgeData.cacheOwnerDataSyncId = 'profile-b||';
    bridgeData.settings.filterAds = true;
    const items: YtFeedItem[] = [{ richItemRenderer: { content: { adSlotRenderer: {} } } }, ...makeNativeItems(2)];
    const original = [...items];
    const data = makeInitialData(items);
    const result = modifyResponseData(data, 'foreign identity', { bridgeData, currentPage: 'home', feedSession: sessionManager });
    expect(result.modified).toBe(false);
    expect(items).toEqual(original);
  });

  it('does not apply settings from another profile even when cache owner matches', () => {
    const bridgeData = makeBridgeData('full-feed', 5);
    bridgeData.settingsAccountId = 'profile-b||';
    const items = makeNativeItems(2);
    expect(modifyResponseData(makeInitialData(items), 'foreign settings', {
      bridgeData, currentPage: 'home', feedSession: sessionManager,
    }).modified).toBe(false);
    expect(getWatchLaterIds(items)).toEqual([]);
  });

  it('preserves native feed when the page identity is unknown despite a matching account index', () => {
    (window as unknown as { ytcfg: { get: (key: string) => unknown } }).ytcfg = {
      get: key => key === 'SESSION_INDEX' ? '0' : undefined,
    };
    const bridgeData = makeBridgeData('full-feed', 5);
    const items = makeNativeItems(2);
    expect(modifyResponseData(makeInitialData(items), 'unknown identity', {
      bridgeData, currentPage: 'home', feedSession: sessionManager,
    }).modified).toBe(false);
    expect(getWatchLaterIds(items)).toEqual([]);
  });
});

describe('replaceFullFeedItems', () => {
  const accept = () => true;

  it('replaces active full-feed videos, resets pagination, and marks items as patched', () => {
    vi.mocked(getColumnCount).mockReturnValue(2);
    const bridgeData = makeBridgeData('full-feed', 12);
    const context = { bridgeData, currentPage: 'home' as const, feedSession: sessionManager };
    modifyResponseData(makeInitialData(makeNativeItems(4)), 'initial', context);

    const subset = bridgeData.videos.slice(5, 11);
    const items = replaceFullFeedItems(context, subset, accept);
    expect(items).not.toBeNull();
    expect(getWatchLaterIds(items!)).toEqual(['wl6', 'wl7', 'wl8', 'wl9', 'wl10', 'wl11']);
    expect(sessionManager.fullFeedVideos).toEqual(subset);
    expect(sessionManager.fullFeedOffset).toBe(6);
    expect(sessionManager.patchedResponses.has(items!)).toBe(true);

    // Continuation guard ignores our synthetic reload items
    const reloadAction = {
      reloadContinuationItemsCommand: {
        targetId: 'rich-grid-target',
        slot: 'RELOAD_CONTINUATION_SLOT_BODY',
        continuationItems: items!,
      },
    };
    modifyFeedItemsFromContinuation(reloadAction, context);
    expect(getWatchLaterIds(reloadAction.reloadContinuationItemsCommand.continuationItems)).toEqual([
      'wl6', 'wl7', 'wl8', 'wl9', 'wl10', 'wl11',
    ]);
  });

  it('returns null when native chip is active or displayMode is not full-feed', () => {
    const bridgeData = makeBridgeData('full-feed', 4);
    const context = { bridgeData, currentPage: 'home' as const, feedSession: sessionManager };
    modifyResponseData(makeInitialData(makeNativeItems(2)), 'initial', context);
    sessionManager.setNativeChipActive(true);
    expect(replaceFullFeedItems(context, bridgeData.videos, accept)).toBeNull();

    sessionManager.setNativeChipActive(false);
    bridgeData.settings.displayMode = 'first-row';
    expect(replaceFullFeedItems(context, bridgeData.videos, accept)).toBeNull();
  });

  it('does not resurrect unfiltered videos after replacing full-feed with empty search results', () => {
    vi.mocked(getColumnCount).mockReturnValue(2);
    const bridgeData = makeBridgeData('full-feed', 4);
    const context = { bridgeData, currentPage: 'home' as const, feedSession: sessionManager };
    const initial = makeInitialData(makeNativeItems(2));
    modifyResponseData(initial, 'initial', context);
    const sourceBefore = sessionManager.fullFeedSource;

    const items = replaceFullFeedItems(context, [], accept);
    expect(items).toEqual([]);
    expect(sessionManager.fullFeedVideos).toEqual([]);

    const appendAction = {
      appendContinuationItemsAction: { targetId: 'rich-grid-target', continuationItems: [], ytwlSyntheticFullFeed: true },
    };
    sessionManager.bindSyntheticCommand(appendAction.appendContinuationItemsAction);
    expect(populateSyntheticFullFeedContinuation(appendAction, context)).toBe(true);
    expect(appendAction.appendContinuationItemsAction.continuationItems).toEqual([]);
    expect(sessionManager.fullFeedVideos).toEqual([]);
    expect(sessionManager.fullFeedSource).toBe(sourceBefore);

    modifyResponseData(initial, 'replay', context);
    expect(sessionManager.fullFeedVideos).toEqual([]);
  });

  it('preserves archivePlaylistId, editability guard, and movedVideoIds when replacing full-feed items', () => {
    vi.mocked(getColumnCount).mockReturnValue(2);
    const bridgeData = makeBridgeData('full-feed', 3);
    bridgeData.settings.archivePlaylistId = 'PLarchive';
    const movedVideoIds = new Set(['wl2']);
    const context = { bridgeData, currentPage: 'home' as const, feedSession: sessionManager, movedVideoIds };
    modifyResponseData(makeInitialData(makeNativeItems(2)), 'initial', context);

    const items = replaceFullFeedItems(context, bridgeData.videos, accept);
    expect(items).not.toBeNull();
    const serialized = JSON.stringify(items);
    expect(serialized).toContain('ytwl-move-to-archive:wl1');
    expect(serialized).not.toContain('ytwl-move-to-archive:wl2');
    expect(serialized).toContain('Moved to playlist');

    bridgeData.cachePlaylistEditable = false;
    const readOnlyItems = replaceFullFeedItems(context, bridgeData.videos, accept);
    expect(JSON.stringify(readOnlyItems)).not.toContain('ytwl-move-to-archive:');
  });

  it('only invalidates old continuations when a replacement is accepted', () => {
    vi.mocked(getColumnCount).mockReturnValue(1);
    const bridgeData = makeBridgeData('full-feed', 12);
    const context = { bridgeData, currentPage: 'home' as const, feedSession: sessionManager };
    const initial = makeNativeItems(2);
    modifyResponseData(makeInitialData(initial), 'initial', context);
    const stale = initial.at(-1)?.continuationItemRenderer?.continuationEndpoint;
    const payload = stale?.appendContinuationItemsAction;
    if (!payload) throw new Error('Initial Full Feed is missing its continuation');
    const subset = bridgeData.videos.slice(4, 10);
    expect(sessionManager.canHandleSyntheticCommand(payload)).toBe(true);
    expect(replaceFullFeedItems(context, subset, () => false)).toBeNull();
    expect(sessionManager.canHandleSyntheticCommand(payload)).toBe(true);
    expect(sessionManager.fullFeedVideos).toEqual(bridgeData.videos);

    const items = replaceFullFeedItems(context, subset, accept);
    const fresh = items?.at(-1)?.continuationItemRenderer?.continuationEndpoint;
    expect(populateSyntheticFullFeedContinuation(stale, context)).toBe(true);
    expect(payload).not.toHaveProperty('targetId');
    expect(sessionManager.fullFeedOffset).toBe(4);
    expect(populateSyntheticFullFeedContinuation(fresh, context)).toBe(true);
    expect(sessionManager.fullFeedOffset).toBe(6);
  });
});
