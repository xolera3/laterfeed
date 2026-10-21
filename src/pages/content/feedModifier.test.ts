import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  modifyFeedItemsFromContinuation,
  modifyResponseData,
  populateSyntheticFullFeedContinuation,
  resetFullFeedState,
} from './feedModifier';
import { FeedSessionManager } from './FeedSessionManager';
import { extractRichGrid } from '../../adapters/youtube/feedExtractor';
import { DEFAULT_SETTINGS } from '../../shared/types';
import type { BridgePayload, CachedVideo, DisplayMode, VideoOrder, YtFeedItem } from '../../shared/types';
import { logger } from '../../shared/logger';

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
      videoOrder,
      filterAds: false,
      filterWatched: false,
    },
    cacheStatus: 'ready',
    cacheOwnerSessionIndex: 0,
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
  vi.mocked(getColumnCount).mockClear();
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
        return undefined;
      }
    };
  }
  sessionManager = new FeedSessionManager();
  sessionManager.resetFullFeed([]);
});

describe('horizontal first-row prototype', () => {
  it('allows a leading section while preserving the other native reflow settings', () => {
    const data = makeInitialData(makeNativeItems(3));
    const grid = extractRichGrid(data);
    if (!grid) throw new Error('Missing test rich grid');
    const originalOptions = { minimumRowsOfVideosAtStart: 1, minimumRowsOfVideosBetweenSections: 1 };
    grid.reflowOptions = originalOptions;
    const context = {
      bridgeData: makeBridgeData('first-row', 8),
      currentPage: 'home',
      feedSession: sessionManager,
    } as const;

    expect(modifyResponseData(data, 'ytInitialData', context).modified).toBe(true);
    expect(grid.reflowOptions).toEqual({ minimumRowsOfVideosAtStart: 0, minimumRowsOfVideosBetweenSections: 1 });
    expect(originalOptions.minimumRowsOfVideosAtStart).toBe(1);
  });

  it.each(['mixed', 'first-row-and-mixed', 'full-feed'] as const)(
    'preserves native section placement in %s mode',
    (mode) => {
      const data = makeInitialData(makeNativeItems(8));
      const grid = extractRichGrid(data);
      if (!grid) throw new Error('Missing test rich grid');
      const options = { minimumRowsOfVideosAtStart: 1, minimumRowsOfVideosBetweenSections: 1 };
      grid.reflowOptions = options;
      const context = { bridgeData: makeBridgeData(mode, 8), currentPage: 'home', feedSession: sessionManager } as const;

      modifyResponseData(data, 'ytInitialData', context);
      expect(grid.reflowOptions).toBe(options);
    },
  );

  it('does not change native section placement when no videos are injected', () => {
    const data = makeInitialData(makeNativeItems(3));
    const grid = extractRichGrid(data);
    if (!grid) throw new Error('Missing test rich grid');
    const options = { minimumRowsOfVideosAtStart: 1 };
    grid.reflowOptions = options;
    const context = {
      bridgeData: makeBridgeData('first-row', 0),
      currentPage: 'home',
      feedSession: sessionManager,
    } as const;

    expect(modifyResponseData(data, 'ytInitialData', context).modified).toBe(false);
    expect(grid.reflowOptions).toBe(options);
  });

  it('uses watched filtering and does not modify a native continuation', () => {
    const bridgeData = makeBridgeData('first-row', 5);
    bridgeData.settings.filterWatched = true;
    bridgeData.videos[1].percentDurationWatched = 90;
    const context = { bridgeData, currentPage: 'home', feedSession: sessionManager } as const;
    const nativeItems = makeNativeItems(3);
    const originalNativeItems = [...nativeItems];
    const data = makeInitialData(nativeItems);

    expect(modifyResponseData(data, 'ytInitialData', context).modified).toBe(true);
    expect(nativeItems).toHaveLength(4);
    expect(nativeItems.slice(1)).toEqual(originalNativeItems);
    expect(nativeItems[0]).toMatchObject({
      richSectionRenderer: {
        content: {
          richShelfRenderer: {
            contents: ['wl1', 'wl3', 'wl4', 'wl5'].map((id) => ({
              richItemRenderer: { content: { lockupViewModel: { contentId: id } } },
            })),
          },
        },
      },
    });
    expect(extractRichGrid(data)?.reflowOptions?.minimumRowsOfVideosAtStart).toBe(0);
    expect(getColumnCount).not.toHaveBeenCalled();

    // Tier 1/Tier 2 replay must not insert another section.
    expect(modifyResponseData(data, 'onYtPageDataFetched', context).modified).toBe(false);
    expect(nativeItems).toHaveLength(4);

    const nextNativeItems = makeNativeItems(4);
    const originalNextItems = [...nextNativeItems];
    const action = { appendContinuationItemsAction: { targetId: 'rich-grid-target', continuationItems: nextNativeItems } };
    modifyFeedItemsFromContinuation(action, context);
    expect(nextNativeItems).toEqual(originalNextItems);
  });

  it('keeps the horizontal video order stable when an already-patched response is reused', () => {
    const random = vi.spyOn(Math, 'random').mockReturnValue(0);
    try {
      const context = {
        bridgeData: makeBridgeData('first-row', 4, 'shuffle'),
        currentPage: 'home',
        feedSession: sessionManager,
      } as const;
      const nativeItems = makeNativeItems(2);
      const data = makeInitialData(nativeItems);

      expect(modifyResponseData(data, 'ytInitialData', context).modified).toBe(true);
      const section = structuredClone(nativeItems[0]);
      expect(random).toHaveBeenCalledTimes(3);

      sessionManager.reset();
      expect(modifyResponseData(data, 'Back', context).modified).toBe(false);
      expect(nativeItems[0]).toEqual(section);
      expect(nativeItems).toHaveLength(3);
      expect(random).toHaveBeenCalledTimes(3);
    } finally {
      random.mockRestore();
    }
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
    sessionManager.fullFeedMenuLabels = { share: 'Поділитися' };
    const context = { bridgeData: makeBridgeData('full-feed', 5), currentPage: 'home' as const, feedSession: sessionManager };
    const action = {
      appendContinuationItemsAction: {
        targetId: 'rich-grid-target',
        continuationItems: [],
        ytwlSyntheticFullFeed: true,
      },
    };

    const handled = populateSyntheticFullFeedContinuation(action, context);
    expect(handled).toBe(true);
    expect(sessionManager.fullFeedMenuLabels).toEqual({ share: 'Поділитися' });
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
    const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => {});
    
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
          get settings() {
            throw new TypeError('Cannot read properties of null');
          }
        };
      },
      feedSession: sessionManager,
      currentPage: 'home'
    } as any;

    // This throws a TypeError internally and catches it, logging the error but NOT malformedData
    const result = modifyResponseData(malformedData, 'ytInitialData', context);

    expect(result).toEqual({ data: malformedData, modified: false }); // Fails gracefully, returns original
    expect(errorSpy).toHaveBeenCalled();
    
    // Ensure the payload is not passed to logger.error
    const loggedArgs = errorSpy.mock.calls[0];
    expect(loggedArgs).toHaveLength(2);
    expect(loggedArgs[0]).toMatch(/Interception error/);
    expect(loggedArgs[1]).toBeInstanceOf(Error);
    expect((loggedArgs[1] as Error).message).toMatch(/Cannot read properties of null|Cannot read property/);
    expect(loggedArgs).not.toContain(malformedData);

    errorSpy.mockRestore();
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
    const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => {});

    const context = {
      get bridgeData(): any {
        return {
          get settings(): any {
            throw new Error('Unexpected settings explosion');
          },
          cacheOwnerSessionIndex: 0,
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
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it('populateSyntheticFullFeedContinuation degrades gracefully without throwing on error', () => {
    const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => {});

    const context = {
      get bridgeData(): any {
        return {
          get settings(): any {
            throw new Error('Boom in synthetic settings');
          },
          cacheOwnerSessionIndex: 0,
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

    let result = false;
    expect(() => {
      result = populateSyntheticFullFeedContinuation(action, context);
    }).not.toThrow();

    expect(result).toBe(true);
    expect(action.appendContinuationItemsAction.continuationItems).toEqual([]);
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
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
    sessionManager.updateTargetIfChanged('different-channel-grid');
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
    sessionManager.updateTargetIfChanged('other-grid');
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
