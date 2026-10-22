import { extractFeedItems, extractRichGrid } from '../../adapters/youtube/feedExtractor';
import * as v from 'valibot';
import { YtActionSchema } from '../../shared/schemas';
import { extractSessionInfoFromYtcfg } from './dispatchSessionInfo';


import {
  buildFullFeedPage,
  extractThemedPalette,
  extractMenuLabels,
  injectFullFeed,
  injectFirstRow,
  injectMixed,
  injectFirstRowAndMixed,
  DEFAULT_MIXED_INTERVAL,
} from '../../adapters/youtube/feedInjector';
import { filterAds } from '../../adapters/youtube/adFilter';
import { getColumnCount } from '../../utils/grid';
import { isActivePage } from '../../shared/pageRouter';
import type { AppSettings, BridgePayload, YtPageType, YtFeedItem, CachedVideo, DisplayMode, YtWindow } from '../../shared/types';
import { logger } from '../../shared/logger';

/** Number of visual card rows per page in full-feed pagination mode */
const FULL_FEED_ROWS_PER_PAGE = 4;

export interface ModifyContext {
  bridgeData: BridgePayload | null;
  currentPage: YtPageType;
  feedSession: FeedSessionManager;
  captureFirstRow?: (items: YtFeedItem[], horizontal: boolean) => void;
}

export interface ModifyResult {
  data: unknown;
  modified: boolean;
}

export function usesHorizontalTopRow(settings: AppSettings): boolean {
  return settings.horizontalTopRow && (settings.displayMode === 'first-row' || settings.displayMode === 'first-row-and-mixed');
}

import { FeedSessionManager, type ResetFullFeedOptions } from './FeedSessionManager';

function shuffleArray<T>(arr: T[]): T[] {
  const result = [...arr];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

/** Resets pagination state. Must be called on cold load and SPA navigation. */
export function resetFullFeedState(
  context: ModifyContext,
  videos: CachedVideo[],
  options: ResetFullFeedOptions = {},
): void {
  context.feedSession.resetFullFeed(videos, options);
}



export function modifyResponseData(data: unknown, label: string, context: ModifyContext, isContinuation = false): ModifyResult {
  try {
    if (!data || !isActivePage(context.currentPage)) {
      return { data, modified: false };
    }

    // Never modify feeds when a topic filter chip (e.g. Music, Gaming) is active.
    if (context.feedSession.isNativeChipActive) {
      return { data, modified: false };
    }

    const feedItems = extractFeedItems(data);
    if (!feedItems) {
      return { data, modified: false };
    }

    if (!isContinuation) {
      updateActiveFeedTarget(data, context);
    }

    if (!isCacheOwnerValid(context)) {
      return { data, modified: false };
    }

    if (context.feedSession.patchedResponses.has(feedItems)) {
      if (context.bridgeData?.settings.enabled && usesHorizontalTopRow(context.bridgeData.settings)) {
        if (!isContinuation) context.captureFirstRow?.(feedItems, selectHorizontalRow(feedItems, data, context));
        return { data, modified: false };
      }
      context.feedSession.setNativeChipActive(false);
      const savedMeta = context.feedSession.patchedResponseMetadata.get(feedItems);
      if (savedMeta && context.bridgeData) {
        const restoredVideos = savedMeta.videos && savedMeta.videos.length > 0
          ? savedMeta.videos
          : getInjectableVideos(context.bridgeData);
        context.feedSession.restoreFullFeed(restoredVideos, savedMeta.offset, {
          targetId: savedMeta.targetId,
          themedPalette: savedMeta.themedPalette,
          menuLabels: savedMeta.menuLabels,
        });
      }
      return { data, modified: false };
    }

    const modified = modifyFeedItems(feedItems, data, label, context, isContinuation);

    if (modified) {
      context.feedSession.patchedResponses.add(feedItems);
      context.feedSession.patchedResponseMetadata.set(feedItems, {
        offset: context.feedSession.fullFeedOffset,
        videos: [...context.feedSession.fullFeedVideos],
        targetId: context.feedSession.targetId,
        themedPalette: context.feedSession.fullFeedThemedPalette,
        menuLabels: context.feedSession.fullFeedMenuLabels,
      });
    }

    return { data, modified };
  } catch (error) {
    logger.error(`Interception error in ${label}, degrading gracefully:`, error);
    return { data, modified: false };
  }
}

export function modifyFeedItemsFromContinuation(action: unknown, context: ModifyContext): void {
  try {
    if (!isCacheOwnerValid(context)) {
      return;
    }

    const payload = getContinuationPayload(action);
    if (!payload?.continuationItems || !Array.isArray(payload.continuationItems)) return;
    if (!isActiveFeedContinuationTarget(payload.targetId, context)) return;

    const items = payload.continuationItems;
    const feedItems = items as YtFeedItem[];
    if (!feedItems[0]) return;

    if (context.feedSession.patchedResponses.has(feedItems)) {
      return;
    }

    const hasFeedContent = extractFeedItems({ onResponseReceivedActions: [{ appendContinuationItemsAction: { continuationItems: feedItems } }] });
    if (!hasFeedContent) return;

    // Let native continuations pass through untouched when browsing a topic chip.
    if (context.feedSession.isNativeChipActive) {
      return;
    }

    const modified = modifyFeedItems(feedItems, null, 'onYtAction (continuation)', context, true);
    if (modified) {
      context.feedSession.patchedResponses.add(feedItems);
    }
  } catch (error) {
    logger.error('Continuation modification failed, leaving feed items as-is:', error);
  }
}

export function populateSyntheticFullFeedContinuation(action: unknown, context: ModifyContext): boolean {
  try {
    const payload = getAppendContinuationPayload(action);
    if (!payload?.ytwlSyntheticFullFeed) return false;

    if (context.feedSession.isNativeChipActive) {
      payload.continuationItems = [];
      return true;
    }

    if (!isCacheOwnerValid(context)) {
      payload.continuationItems = [];
      return true;
    }

    if (!context.bridgeData || !isActivePage(context.currentPage)) {
      logger.log('Full-feed continuation ended: page is no longer active. Reload the page to resume.');
      payload.continuationItems = [];
      return true;
    }
    const { settings } = context.bridgeData;
    if (!settings.enabled || !isFullFeedMode(settings.displayMode)) {
      logger.log('Full-feed continuation ended: extension disabled or display mode changed mid-session. Reload the page to restore the full feed.');
      payload.continuationItems = [];
      return true;
    }

    if (!isActiveFeedContinuationTarget(payload.targetId, context)) {
      logger.log('Full-feed continuation ignored: belongs to a stale grid instance (page likely navigated since it was scheduled).');
      payload.continuationItems = [];
      return true;
    }

    const videos = getInjectableVideos(context.bridgeData);
    if (videos.length === 0) {
      payload.continuationItems = [];
      return true;
    }

    if (context.feedSession.fullFeedVideos.length === 0) {
      const orderedVideos = settings.videoOrder === 'shuffle' ? shuffleArray(videos) : videos;
      resetFullFeedState(context, orderedVideos, {
        targetId: payload.targetId ?? context.feedSession.targetId,
        themedPalette: context.feedSession.fullFeedThemedPalette,
        menuLabels: context.feedSession.fullFeedMenuLabels,
      });
    }

    if (context.feedSession.fullFeedOffset >= context.feedSession.fullFeedVideos.length) {
      logger.log('Full-feed exhausted: all cached Watch Later videos shown. New syncs or setting changes won\'t appear until the page is reloaded.');
      payload.continuationItems = [];
      return true;
    }

    const targetId = payload.targetId ?? context.feedSession.targetId;
    if (!targetId) {
      logger.warn('Synthetic full-feed continuation skipped: missing rich grid targetId.');
      payload.continuationItems = [];
      return true;
    }

    const pageSize = getColumnCount(document.documentElement.clientWidth) * FULL_FEED_ROWS_PER_PAGE;
    const playlistId = settings.playlistId;
    const page = buildFullFeedPage(context.feedSession.fullFeedVideos, pageSize, context.feedSession.fullFeedOffset, {
      targetId,
      continuationMode: 'finite',
      themedPalette: context.feedSession.fullFeedThemedPalette,
      menuLabels: context.feedSession.fullFeedMenuLabels,
      playlistId,
    });

    payload.targetId = targetId;
    payload.continuationItems = page.items;
    context.feedSession.advanceOffset(page.nextOffset);
    return true;
  } catch (error) {
    logger.error('Synthetic full-feed continuation failed, degrading gracefully:', error);
    const payload = getAppendContinuationPayload(action);
    if (payload?.ytwlSyntheticFullFeed) {
      payload.continuationItems = [];
      return true;
    }
    return false;
  }
}

function selectHorizontalRow(feedItems: YtFeedItem[], data: unknown, context: ModifyContext): boolean {
  const previous = context.feedSession.horizontalRowChoices.get(feedItems);
  if (previous !== undefined) return previous;
  const count = context.bridgeData ? getInjectableVideos(context.bridgeData).length : 0;
  // A cache that fits one row needs no viewport: native Top Row naturally flows
  // recommendations into the remaining cells. Use its existing column strategy.
  const horizontal = count > getColumnCount(document.documentElement.clientWidth, data, true);
  context.feedSession.horizontalRowChoices.set(feedItems, horizontal);
  return horizontal;
}

function modifyFeedItems(feedItems: YtFeedItem[], data: unknown, label: string, context: ModifyContext, isContinuation: boolean): boolean {
  if (!context.bridgeData) return false;

  const { settings } = context.bridgeData;
  if (!settings.enabled) return false;

  let modified = false;

  if (settings.filterAds) {
    try {
      modified = applyAdFiltering(feedItems, label);
    } catch (error) {
      logger.error(`Ad filtering failed in ${label}:`, error);
    }
  }

  let horizontal = false;
  if (usesHorizontalTopRow(settings)) {
    if (!isContinuation) {
      horizontal = selectHorizontalRow(feedItems, data, context);
      context.captureFirstRow?.(feedItems, horizontal);
    }
    if (settings.displayMode === 'first-row' && (isContinuation || horizontal)) return modified;
  }

  const videosToInject = getInjectableVideos(context.bridgeData);

  if (videosToInject.length > 0) {
    try {
      const injected = applyVideoInjection(feedItems, videosToInject, data, context, isContinuation, horizontal);
      if (injected) {
        modified = true;
        logger.log(`Injected Watch Later videos (${settings.displayMode}) into ${label}`);
      }
    } catch (error) {
      // Ad filtering above may have already spliced feedItems in place — that mutation stands
      // regardless of this failure, so `modified` must still reflect it instead of reporting false.
      logger.error(`Video injection failed in ${label}, feed left as-is beyond any ad filtering already applied:`, error);
    }
  }

  return modified;
}

function applyAdFiltering(feedItems: YtFeedItem[], label: string): boolean {
  const beforeCount = feedItems.length;
  const filtered = filterAds(feedItems);
  if (filtered.length === beforeCount) return false;

  feedItems.splice(0, feedItems.length, ...filtered);
  logger.log(`Filtered ${beforeCount - filtered.length} ads from ${label}`);
  return true;
}

function applyVideoInjection(feedItems: YtFeedItem[], videos: CachedVideo[], data: unknown, context: ModifyContext, isContinuation: boolean, horizontal = false): boolean {
  if (!context.bridgeData) return false;
  const { settings } = context.bridgeData;
  const mode = settings.displayMode;
  const playlistId = settings.playlistId;

  if (mode === 'first-row' && isContinuation) {
    return false;
  }

  const cols = () => getColumnCount(document.documentElement.clientWidth, data, !isContinuation);
  const orderedVideos = settings.videoOrder === 'shuffle' ? shuffleArray(videos) : videos;
  const themedPalette = extractThemedPalette(feedItems);
  const menuLabels = extractMenuLabels(feedItems);

  switch (mode) {
    case 'full-feed': {
      // WHY reset here, not in hookPageDataFetched: both Tier 1 and Tier 2 fire on cold
      // load. patchedResponses ensures applyVideoInjection runs only once per feedItems
      // array, so resetting here on !isContinuation is safe and executes exactly once
      // per page render, avoiding the duplicate-first-page bug.
      if (!isContinuation) {
        const targetId = updateActiveFeedTarget(data, context);
        resetFullFeedState(context, orderedVideos, { targetId, themedPalette, menuLabels });
      } else if (context.feedSession.fullFeedVideos.length === 0 && orderedVideos.length > 0) {
        // Safety net: continuation arrived before any non-continuation render.
        resetFullFeedState(context, orderedVideos, {
          targetId: context.feedSession.targetId,
          themedPalette: context.feedSession.fullFeedThemedPalette,
          menuLabels: context.feedSession.fullFeedMenuLabels,
        });
      }

      if (!context.feedSession.targetId) {
        logger.warn('Full-feed injection has no continuation token: missing rich grid targetId. Scrolling past this page will not load more videos.');
      }

      const previousOffset = context.feedSession.fullFeedOffset;
      const nextOffset = injectFullFeed(
        feedItems,
        context.feedSession.fullFeedVideos,
        cols() * FULL_FEED_ROWS_PER_PAGE,
        context.feedSession.fullFeedOffset,
        {
          targetId: context.feedSession.targetId,
          continuationMode: 'finite',
          themedPalette,
          menuLabels: context.feedSession.fullFeedMenuLabels ?? menuLabels,
          playlistId,
        }
      );
      context.feedSession.advanceOffset(nextOffset);
      return context.feedSession.fullFeedOffset !== previousOffset;
    }
    case 'mixed':
      return injectMixed(feedItems, orderedVideos, { interval: DEFAULT_MIXED_INTERVAL, isContinuation, themedPalette, menuLabels, playlistId }) > 0;
    case 'first-row-and-mixed':
      if (horizontal) {
        return injectMixed(feedItems, orderedVideos, { interval: DEFAULT_MIXED_INTERVAL, isContinuation, themedPalette, menuLabels, playlistId }) > 0;
      }
      return injectFirstRowAndMixed(feedItems, orderedVideos, cols(), { interval: DEFAULT_MIXED_INTERVAL, isContinuation, themedPalette, menuLabels, playlistId }) > 0;
    default:
      return injectFirstRow(feedItems, orderedVideos, cols(), { themedPalette, menuLabels, playlistId }) > 0;
  }
}

function getAppendContinuationPayload(action: unknown) {
  if (!v.is(YtActionSchema, action)) return null;
  return action.appendContinuationItemsAction ?? null;
}

function getContinuationPayload(action: unknown) {
  if (!v.is(YtActionSchema, action)) return null;
  return action.appendContinuationItemsAction ?? action.reloadContinuationItemsCommand ?? null;
}

/**
 * Records the currently-rendered grid's targetId. When it names a DIFFERENT grid
 * than the current session, the whole session is replaced — any full-feed
 * pagination progress belonged to the old grid and must not leak into the new one.
 */
function updateActiveFeedTarget(data: unknown, context: ModifyContext): string | undefined {
  const targetId = extractRichGrid(data)?.targetId;
  return context.feedSession.updateTargetIfChanged(targetId);
}

function isActiveFeedContinuationTarget(targetId: string | undefined, context: ModifyContext): boolean {
  return context.feedSession.isActiveContinuationTarget(targetId);
}



export function getInjectableVideos(bridgeData: BridgePayload): CachedVideo[] {
  const { videos, settings } = bridgeData;
  if (!settings.filterWatched) return videos;
  return videos.filter(v => (v.percentDurationWatched ?? 0) < settings.filterWatchedThreshold);
}

function isFullFeedMode(mode: DisplayMode): boolean {
  return mode === 'full-feed';
}

function getCurrentSessionInfo(win: YtWindow): { sessionIndex?: number | null, delegatedSessionId?: string } {
  return extractSessionInfoFromYtcfg(win.ytcfg) ?? { sessionIndex: null };
}

export function isCacheOwnerValid(context: ModifyContext): boolean {
  if (!context.bridgeData) return false;
  
  // Guard for Node.js test environments (e.g. Vitest runs without DOM window simulation in isolated unit tests).
  if (typeof window === 'undefined') return true;

  const win = window as unknown as YtWindow;
  const currentSession = getCurrentSessionInfo(win);

  const { cacheOwnerSessionIndex, cacheOwnerDelegatedSessionId } = context.bridgeData;

  const currentSessionIndex = currentSession.sessionIndex ?? null;
  const ownerSessionIndex = cacheOwnerSessionIndex ?? null;
  const currentDelegatedId = currentSession.delegatedSessionId ?? null;
  const ownerDelegatedId = cacheOwnerDelegatedSessionId ?? null;

  if (currentSessionIndex !== ownerSessionIndex || currentDelegatedId !== ownerDelegatedId) {
    logger.log('Feed modification blocked: bridge cache belongs to a different YouTube account.', {
      cacheOwner: { index: cacheOwnerSessionIndex, delegated: cacheOwnerDelegatedSessionId },
      currentSession: { index: currentSession.sessionIndex, delegated: currentSession.delegatedSessionId }
    });
    return false;
  }
  
  return true;
}
