import { extractFeedItems, extractRichGrid } from '../../adapters/youtube/feedExtractor';
import * as v from 'valibot';
import { YtActionSchema } from '../../shared/schemas';
import { getCurrentSessionInfo } from './dispatchSessionInfo';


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
import type { AppSettings, BridgePayload, YtPageType, YtFeedItem, CachedVideo, DisplayMode } from '../../shared/types';
import { reportFeedIssue, traceFeed } from './feedLogging';
import { logger } from '../../shared/logger';
import type { FeedSessionManager, FullFeedSource, HorizontalFeedSelection, ResetFullFeedOptions } from './FeedSessionManager';

const log = logger.withContext('Feed');

/** Number of visual card rows per page in full-feed pagination mode */
const FULL_FEED_ROWS_PER_PAGE = 4;

export interface ModifyContext {
  bridgeData: BridgePayload | null;
  currentPage: YtPageType;
  feedSession: FeedSessionManager;
  movedVideoIds?: ReadonlySet<string>;
  onNewFeed?: () => void;
  captureFirstRow?: (selection: HorizontalFeedSelection) => void;
}

export interface ModifyResult {
  data: unknown;
  modified: boolean;
}

export function usesHorizontalTopRow(settings: AppSettings): boolean {
  return settings.horizontalTopRow && (settings.displayMode === 'first-row' || settings.displayMode === 'first-row-and-mixed');
}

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

    let isNewFeed = false;
    const grid = !isContinuation ? extractRichGrid(data) : null;
    if (grid) {
      isNewFeed = context.feedSession.activateFeed(grid);
      if (isNewFeed) notifyHorizontalRow(context, () => context.onNewFeed?.());
    }

    // Publication without a bridge is deliberately native for this lifecycle.
    // Do not adopt its target later through an unrelated continuation.
    if (!context.bridgeData || !isCacheOwnerValid(context)) {
      log.event('feed-native', { reason: context.bridgeData ? 'owner-or-routing-mismatch' : 'bridge-absent', continuation: isContinuation });
      return { data, modified: false };
    }

    // Never modify feeds when a topic filter chip (e.g. Music, Gaming) is active.
    if (context.feedSession.isNativeChipActive) {
      log.event('feed-native', { reason: 'native-chip', continuation: isContinuation });
      const captured = grid ? context.feedSession.horizontalFeeds.get(grid) : undefined;
      if (captured) notifyHorizontalRow(context, () => context.captureFirstRow?.(captured));
      return { data, modified: false };
    }

    const feedItems = extractFeedItems(data);
    if (!feedItems) {
      log.event('feed-native', { reason: 'unsupported-feed', continuation: isContinuation });
      return { data, modified: false };
    }

    if (!isContinuation) updateActiveFeedTarget(data, context);

    if (context.feedSession.patchedResponses.has(feedItems)) {
      log.event('feed-replayed', { continuation: isContinuation });
      if (!isContinuation && context.bridgeData.settings.enabled && usesHorizontalTopRow(context.bridgeData.settings)) {
        const selection = selectHorizontalRow(feedItems, data, context);
        notifyHorizontalRow(context, () => context.captureFirstRow?.(selection));
      }
      return { data, modified: false };
    }

    const modified = modifyFeedItems(feedItems, data, label, context, isContinuation, isNewFeed);
    log.event('feed-processed', {
      modified, newFeed: isNewFeed, continuation: isContinuation, mode: context.bridgeData.settings.displayMode,
    }, modified && !isContinuation ? 'info' : 'debug');

    if (modified) {
      context.feedSession.patchedResponses.add(feedItems);
    }

    return { data, modified };
  } catch (error) {
    reportFeedIssue('response-modification-failed', context, error);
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
    reportFeedIssue('continuation-modification-failed', context, error);
  }
}

export function populateSyntheticFullFeedContinuation(action: unknown, context: ModifyContext, canConsume = true): boolean {
  try {
    const payload = getAppendContinuationPayload(action);
    if (!payload?.ytwlSyntheticFullFeed) return false;

    if (!canConsume || !context.feedSession.canHandleSyntheticCommand(payload)
      || context.feedSession.isNativeChipActive || !isActivePage(context.currentPage)) {
      // Native append removes a sentinel even for an empty item list. An owned
      // stale/duplicate command must not address the current grid at all.
      // The native consumer requires matching targetId (capture: bundle 206665+).
      delete payload.targetId;
      payload.continuationItems = [];
      return true;
    }
    // Restore an unhandled cached owner's command if an earlier stale delivery
    // was suppressed while another feed was active.
    if (!payload.targetId) payload.targetId = context.feedSession.targetId;
    context.feedSession.markSyntheticCommandHandled(payload);

    if (!isCacheOwnerValid(context)) {
      payload.continuationItems = [];
      return true;
    }

    if (!context.bridgeData || !isActivePage(context.currentPage)) {
      traceFeed('Full-feed continuation ended: page is no longer active.');
      payload.continuationItems = [];
      return true;
    }
    const { settings, cachePlaylistId } = context.bridgeData;
    if (!settings.enabled || !cachePlaylistId || !isFullFeedMode(settings.displayMode)) {
      traceFeed('Full-feed continuation ended: extension disabled or display mode changed.');
      payload.continuationItems = [];
      return true;
    }

    if (!isActiveFeedContinuationTarget(payload.targetId, context)) {
      traceFeed('Full-feed continuation ignored: stale grid target.');
      payload.continuationItems = [];
      return true;
    }

    const videos = getInjectableVideos(context.bridgeData);
    if (videos.length === 0) {
      payload.continuationItems = [];
      return true;
    }

    if (!context.feedSession.fullFeedSource && context.feedSession.fullFeedVideos.length === 0) {
      const { eligibleVideos, source } = resolveFullFeedOrder(context.bridgeData, videos);
      resetFullFeedState(context, eligibleVideos, {
        targetId: payload.targetId ?? context.feedSession.targetId,
        themedPalette: context.feedSession.fullFeedThemedPalette,
        menuLabels: context.feedSession.fullFeedMenuLabels,
        source,
      });
    }

    if (context.feedSession.fullFeedOffset >= context.feedSession.fullFeedVideos.length) {
      traceFeed('Full-feed exhausted.');
      payload.continuationItems = [];
      return true;
    }

    const targetId = payload.targetId ?? context.feedSession.targetId;
    if (!targetId) {
      reportFeedIssue('full-feed-target-missing', context);
      payload.continuationItems = [];
      return true;
    }

    const archivePlaylistId = context.bridgeData.cachePlaylistEditable === false ? '' : settings.archivePlaylistId;
    const pageSize = getColumnCount(document.documentElement.clientWidth) * FULL_FEED_ROWS_PER_PAGE;
    const page = buildFullFeedPage(context.feedSession.fullFeedVideos, pageSize, context.feedSession.fullFeedOffset, {
      targetId,
      continuationMode: 'finite',
      themedPalette: context.feedSession.fullFeedThemedPalette,
      menuLabels: context.feedSession.fullFeedMenuLabels,
      playlistId: cachePlaylistId,
      archivePlaylistId,
      movedVideoIds: context.movedVideoIds,
    });

    payload.targetId = targetId;
    payload.continuationItems = page.items;
    bindSyntheticContinuationCommands(page.items, context.feedSession);
    context.feedSession.advanceOffset(page.nextOffset);
    return true;
  } catch (error) {
    reportFeedIssue('synthetic-continuation-failed', context, error);
    const payload = getAppendContinuationPayload(action);
    if (payload?.ytwlSyntheticFullFeed) {
      delete payload.targetId;
      payload.continuationItems = [];
      return true;
    }
    return false;
  }
}

function notifyHorizontalRow(context: ModifyContext, notify: () => void): void {
  try {
    notify();
  } catch (error) {
    reportFeedIssue('horizontal-row-capture-failed', context, error);
  }
}

function selectHorizontalRow(feedItems: YtFeedItem[], data: unknown, context: ModifyContext): HorizontalFeedSelection {
  const owner = extractRichGrid(data) ?? feedItems;
  const previous = context.feedSession.horizontalFeeds.get(owner);
  if (previous) return previous;
  const count = context.bridgeData ? getInjectableVideos(context.bridgeData).length : 0;
  // A cache that fits one row needs no viewport: native Top Row naturally flows
  // recommendations into the remaining cells. Use its existing column strategy.
  const horizontal = count > getColumnCount(document.documentElement.clientWidth, data, true);
  log.event('row-selected', { horizontal, eligibleCount: count });
  const selection = { items: feedItems, horizontal };
  context.feedSession.horizontalFeeds.set(owner, selection);
  return selection;
}

function modifyFeedItems(feedItems: YtFeedItem[], data: unknown, label: string, context: ModifyContext, isContinuation: boolean, isNewFeed = false): boolean {
  if (!context.bridgeData) return false;

  const { settings } = context.bridgeData;
  if (!settings.enabled) {
    log.event('feed-native', { reason: 'disabled' });
    return false;
  }

  let modified = false;

  if (settings.filterAds) {
    try {
      modified = applyAdFiltering(feedItems);
    } catch (error) {
      reportFeedIssue('ad-filter-failed', context, error);
    }
  }

  let horizontal = false;
  if (usesHorizontalTopRow(settings)) {
    if (!isContinuation) {
      const selection = selectHorizontalRow(feedItems, data, context);
      horizontal = selection.horizontal;
      notifyHorizontalRow(context, () => context.captureFirstRow?.(selection));
    }
    if (settings.displayMode === 'first-row' && (isContinuation || horizontal)) return modified;
  }

  const videosToInject = getInjectableVideos(context.bridgeData);
  if (videosToInject.length === 0) log.event('feed-native', { reason: 'no-eligible-videos' });

  if (videosToInject.length > 0) {
    try {
      const injected = applyVideoInjection(feedItems, videosToInject, data, context, isContinuation, horizontal, isNewFeed);
      if (injected) {
        modified = true;
        traceFeed(`Injected Watch Later videos (${settings.displayMode}) into ${label}`);
      }
    } catch (error) {
      // Ad filtering above may have already spliced feedItems in place — that mutation stands
      // regardless of this failure, so `modified` must still reflect it instead of reporting false.
      reportFeedIssue('video-injection-failed', context, error);
    }
  }

  return modified;
}

function applyAdFiltering(feedItems: YtFeedItem[]): boolean {
  const beforeCount = feedItems.length;
  const filtered = filterAds(feedItems);
  if (filtered.length === beforeCount) return false;

  feedItems.splice(0, feedItems.length, ...filtered);
  traceFeed(`Filtered ${beforeCount - filtered.length} ads.`);
  return true;
}

function applyVideoInjection(feedItems: YtFeedItem[], videos: CachedVideo[], data: unknown, context: ModifyContext, isContinuation: boolean, horizontal = false, isNewFeed = false): boolean {
  if (!context.bridgeData?.cachePlaylistId) return false;
  const { settings, cachePlaylistId: playlistId } = context.bridgeData;
  const mode = settings.displayMode;

  if (mode === 'first-row' && isContinuation) {
    return false;
  }

  const cols = () => getColumnCount(document.documentElement.clientWidth, data, !isContinuation);
  const themedPalette = extractThemedPalette(feedItems);
  const menuLabels = extractMenuLabels(feedItems);

  switch (mode) {
    case 'full-feed': {
      // Bootstrap and the page event can share a payload. Feed activation resets a
      // new owner even when targetId is reused; replay keeps its latest cursor.
      if (!isContinuation && (isNewFeed || (!context.feedSession.fullFeedSource && !context.feedSession.fullFeedVideos.length))) {
        const targetId = updateActiveFeedTarget(data, context);
        const { eligibleVideos, source } = resolveFullFeedOrder(context.bridgeData, videos);
        resetFullFeedState(context, eligibleVideos, { targetId, themedPalette, menuLabels, source });
      } else if (!context.feedSession.fullFeedSource && context.feedSession.fullFeedVideos.length === 0 && videos.length > 0) {
        // Safety net: continuation arrived before any non-continuation render.
        const { eligibleVideos, source } = resolveFullFeedOrder(context.bridgeData, videos);
        resetFullFeedState(context, eligibleVideos, {
          targetId: context.feedSession.targetId,
          themedPalette: context.feedSession.fullFeedThemedPalette,
          menuLabels: context.feedSession.fullFeedMenuLabels,
          source,
        });
      }

      if (!context.feedSession.targetId) {
        reportFeedIssue('full-feed-target-missing', context);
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
          archivePlaylistId: context.bridgeData?.cachePlaylistEditable === false ? '' : settings.archivePlaylistId,
          movedVideoIds: context.movedVideoIds,
        }
      );
      bindSyntheticContinuationCommands(feedItems, context.feedSession);
      context.feedSession.advanceOffset(nextOffset);
      return context.feedSession.fullFeedOffset !== previousOffset;
    }
    case 'mixed': {
      const orderedVideos = settings.videoOrder === 'shuffle' ? shuffleArray(videos) : videos;
      return injectMixed(feedItems, orderedVideos, {
        interval: DEFAULT_MIXED_INTERVAL,
        isContinuation,
        themedPalette,
        menuLabels,
        playlistId,
        archivePlaylistId: context.bridgeData?.cachePlaylistEditable === false ? '' : settings.archivePlaylistId,
        movedVideoIds: context.movedVideoIds,
      }) > 0;
    }
    case 'first-row-and-mixed': {
      const orderedVideos = settings.videoOrder === 'shuffle' ? shuffleArray(videos) : videos;
      if (horizontal) {
        return injectMixed(feedItems, orderedVideos, {
          interval: DEFAULT_MIXED_INTERVAL,
          isContinuation,
          themedPalette,
          menuLabels,
          playlistId,
          archivePlaylistId: context.bridgeData?.cachePlaylistEditable === false ? '' : settings.archivePlaylistId,
          movedVideoIds: context.movedVideoIds,
        }) > 0;
      }
      return injectFirstRowAndMixed(feedItems, orderedVideos, cols(), {
        interval: DEFAULT_MIXED_INTERVAL,
        isContinuation,
        themedPalette,
        menuLabels,
        playlistId,
        archivePlaylistId: context.bridgeData?.cachePlaylistEditable === false ? '' : settings.archivePlaylistId,
        movedVideoIds: context.movedVideoIds,
      }) > 0;
    }
    default: {
      const orderedVideos = settings.videoOrder === 'shuffle' ? shuffleArray(videos) : videos;
      return injectFirstRow(feedItems, orderedVideos, cols(), {
        themedPalette,
        menuLabels,
        playlistId,
        archivePlaylistId: context.bridgeData?.cachePlaylistEditable === false ? '' : settings.archivePlaylistId,
        movedVideoIds: context.movedVideoIds,
      }) > 0;
    }
  }
}

function bindSyntheticContinuationCommands(items: YtFeedItem[], feedSession: FeedSessionManager): void {
  for (const item of items) {
    const endpoint = item.continuationItemRenderer?.continuationEndpoint;
    if (!endpoint || !v.is(YtActionSchema, endpoint)) continue;
    const payload = endpoint.appendContinuationItemsAction;
    if (payload?.ytwlSyntheticFullFeed) feedSession.bindSyntheticCommand(payload);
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



export function replaceFullFeedItems(context: ModifyContext, videos: readonly CachedVideo[]): YtFeedItem[] | null {
  if (!context.bridgeData || !isCacheOwnerValid(context) || !isActivePage(context.currentPage)) return null;
  if (context.feedSession.isNativeChipActive) return null;
  const { settings, cachePlaylistId } = context.bridgeData;
  const targetId = context.feedSession.targetId;
  if (!settings.enabled || !cachePlaylistId || !isFullFeedMode(settings.displayMode) || !targetId) return null;

  context.feedSession.replaceFullFeedVideos(videos);
  const pageSize = getColumnCount(document.documentElement.clientWidth) * FULL_FEED_ROWS_PER_PAGE;
  const page = buildFullFeedPage(context.feedSession.fullFeedVideos, pageSize, 0, {
    targetId,
    continuationMode: 'finite',
    themedPalette: context.feedSession.fullFeedThemedPalette,
    menuLabels: context.feedSession.fullFeedMenuLabels,
    playlistId: cachePlaylistId,
  });
  context.feedSession.patchedResponses.add(page.items);
  bindSyntheticContinuationCommands(page.items, context.feedSession);
  context.feedSession.advanceOffset(page.nextOffset);
  return page.items;
}

function resolveFullFeedOrder(bridgeData: BridgePayload, eligible: CachedVideo[]): {
  eligibleVideos: CachedVideo[];
  source: FullFeedSource;
} {
  const shuffled = bridgeData.settings.videoOrder === 'shuffle';
  const currentOrder = shuffled ? shuffleArray(bridgeData.videos) : bridgeData.videos;
  let eligibleVideos = eligible;
  if (currentOrder !== bridgeData.videos) {
    const allowed = new Set(eligible);
    eligibleVideos = currentOrder.filter(video => allowed.has(video));
  }
  return {
    eligibleVideos,
    source: {
      playlistVideos: bridgeData.videos,
      currentOrder,
      eligibleVideos,
      canIncludeWatched: bridgeData.settings.filterWatched,
      canChoosePlaylistOrder: shuffled,
    },
  };
}

export function getInjectableVideos(bridgeData: BridgePayload): CachedVideo[] {
  const { videos, settings } = bridgeData;
  if (!settings.filterWatched) return videos;
  return videos.filter(v => (v.percentDurationWatched ?? 0) < settings.filterWatchedThreshold);
}

function isFullFeedMode(mode: DisplayMode): boolean {
  return mode === 'full-feed';
}

export function isCacheOwnerValid(context: ModifyContext): boolean {
  const bridge = context.bridgeData;
  if (!bridge || typeof window === 'undefined') return false;
  const currentSession = getCurrentSessionInfo();
  // A matching authuser index alone cannot establish a persistent profile owner.
  if (!currentSession?.dataSyncId || currentSession.sessionIndex == null
    || bridge.settingsAccountId !== currentSession.dataSyncId
    || bridge.cacheOwnerDataSyncId !== currentSession.dataSyncId) return false;
  if (currentSession.sessionIndex !== bridge.cacheOwnerSessionIndex
    || (currentSession.delegatedSessionId ?? null) !== (bridge.cacheOwnerDelegatedSessionId ?? null)) {
    traceFeed('Feed modification blocked: bridge cache belongs to a different YouTube account.');
    return false;
  }
  return true;
}
