/**
 * Injects Watch Later cards constructed from scratch into a feed items array.
 * Mutates the array in-place for efficiency (YouTube holds the same reference).
 */

import type { CachedVideo, NativeCopiedThemedPalette, YtFeedItem } from '../../shared/types';
import { createWatchLaterItem } from './cardCreator';

export const FULL_FEED_SYNTHETIC_CONTINUATION = 'ytwl-full-feed-continuation';

type FullFeedContinuationMode = 'finite' | 'loop';

export interface FullFeedPageOptions {
  targetId?: string;
  continuationMode: FullFeedContinuationMode;
  themedPalette?: NativeCopiedThemedPalette;
  playlistId: string;
}

export interface InjectOptions {
  themedPalette?: NativeCopiedThemedPalette;
  playlistId: string;
  interval?: number;
  isContinuation?: boolean;
}

export interface FullFeedPage {
  items: YtFeedItem[];
  nextOffset: number;
}

export function extractThemedPalette(feedItems: YtFeedItem[]): NativeCopiedThemedPalette | undefined {
  for (const item of feedItems) {
    const lockup = item.richItemRenderer?.content?.lockupViewModel;
    const themedPalette = lockup?.themedPalette;
    if (themedPalette !== undefined) {
      return themedPalette;
    }
  }
  return undefined;
}

export function createSyntheticFullFeedContinuation(targetId: string): YtFeedItem {
  return {
    continuationItemRenderer: {
      trigger: 'CONTINUATION_TRIGGER_ON_ITEM_SHOWN',
      ytwlSyntheticFullFeed: true,
      continuationEndpoint: {
        appendContinuationItemsAction: {
          targetId,
          continuationItems: [],
          ytwlSyntheticFullFeed: true,
          syntheticContinuationId: FULL_FEED_SYNTHETIC_CONTINUATION,
        },
      },
    },
  };
}

export function buildFullFeedPage(
  videos: CachedVideo[],
  pageSize: number,
  offset: number,
  options: FullFeedPageOptions,
): FullFeedPage {
  if (videos.length === 0) {
    return { items: [], nextOffset: offset };
  }

  const safePageSize = Math.max(1, pageSize);
  const safeOffset = Math.max(0, Math.min(offset, videos.length));
  const page = videos.slice(safeOffset, safeOffset + safePageSize);
  const nextOffset = safeOffset + page.length;
  const items = createFeedItems(page, options.themedPalette, options.playlistId);

  if (options.targetId && shouldAppendFullFeedContinuation(videos.length, nextOffset, options)) {
    items.push(createSyntheticFullFeedContinuation(options.targetId));
  }

  return { items, nextOffset };
}

function shouldAppendFullFeedContinuation(
  videoCount: number,
  nextOffset: number,
  options: FullFeedPageOptions,
): boolean {
  if (!options.targetId) return false;
  if (options.continuationMode === 'loop') return videoCount > 0;
  return nextOffset < videoCount;
}

/**
 * Injects Watch Later videos as the first N items in the feed.
 * @param feedItems - Mutable reference to the feed contents array.
 * @param videos - Cached Watch Later videos to inject.
 * @param columnCount - Number of columns (determines how many cards to inject).
 */
export function injectFirstRow(
  feedItems: YtFeedItem[],
  videos: CachedVideo[],
  columnCount: number,
  options: InjectOptions
): number {
  if (videos.length === 0 || feedItems.length === 0) return 0;

  const count = Math.min(videos.length, columnCount);
  const cards = createFeedItems(videos.slice(0, count), options.themedPalette, options.playlistId);

  if (cards.length > 0) {
    feedItems.unshift(...cards);
  }

  return cards.length;
}

/**
 * Injects Watch Later videos mixed into the feed at regular intervals.
 * @param feedItems - Mutable reference to the feed contents array.
 * @param videos - Cached Watch Later videos to inject.
 * @param interval - Index spacing between injected items (default is every 4th item).
 */
export function injectMixed(
  feedItems: YtFeedItem[],
  videos: CachedVideo[],
  options: InjectOptions
): number {
  const interval = options.interval ?? 4;
  const isContinuation = options.isContinuation ?? false;
  const startIndex = isContinuation ? interval : Math.floor(Math.random() * interval) + 1;
  return insertMixedItems(feedItems, videos, startIndex, interval, options);
}

/**
 * Injects Watch Later videos as the first N items in the feed,
 * and mixes the remaining Watch Later videos into the feed at regular intervals.
 * @param feedItems - Mutable reference to the feed contents array.
 * @param videos - Cached Watch Later videos to inject (already ordered).
 * @param columnCount - Number of columns (determines how many cards to inject in the first row).
 * @param isContinuation - Whether this is a continuation load (if true, skips first row injection).
 * @param interval - Index spacing between injected items in the mixed feed.
 */
export function injectFirstRowAndMixed(
  feedItems: YtFeedItem[],
  videos: CachedVideo[],
  columnCount: number,
  options: InjectOptions
): number {
  if (videos.length === 0 || feedItems.length === 0) return 0;

  const interval = options.interval ?? 4;
  if (options.isContinuation) {
    return injectMixed(feedItems, videos, options);
  }

  const count = Math.min(videos.length, columnCount);
  const firstRowVideos = videos.slice(0, count);
  const remainingVideos = videos.slice(count);

  const firstRowCount = injectFirstRow(feedItems, firstRowVideos, columnCount, options);
  const mixedCount = insertMixedItems(feedItems, remainingVideos, count + interval, interval, options);

  return firstRowCount + mixedCount;
}

/**
 * Replaces the entire feed with a page of Watch Later videos.
 * Clears all native YouTube content and fills the feed with our videos only.
 * Preserves the continuationItemRenderer at the end if more videos remain,
 * so YouTube continues to trigger scroll continuations.
 * @param feedItems - Mutable reference to the feed contents array.
 * @param videos - Pre-ordered Watch Later videos (already filtered and optionally shuffled).
 * @param pageSize - Number of videos to show per page.
 * @param offset - Current pagination cursor (index into videos array).
 * @returns The next offset value after this page is consumed.
 */
export function injectFullFeed(
  feedItems: YtFeedItem[],
  videos: CachedVideo[],
  pageSize: number,
  offset: number,
  options: FullFeedPageOptions
): number {
  if (videos.length === 0) return offset;

  const { items, nextOffset } = buildFullFeedPage(videos, pageSize, offset, options);

  feedItems.splice(0);
  feedItems.push(...items);

  return nextOffset;
}

function createFeedItems(
  videos: CachedVideo[],
  themedPalette: NativeCopiedThemedPalette | undefined,
  playlistId: string = 'WL'
): YtFeedItem[] {
  return videos.map((video) => createWatchLaterItem(video, themedPalette, playlistId) as YtFeedItem);
}

function insertMixedItems(
  feedItems: YtFeedItem[],
  videos: CachedVideo[],
  startIndex: number,
  interval: number,
  options: InjectOptions
): number {
  if (videos.length === 0 || feedItems.length === 0) return 0;

  let videoIndex = 0;
  for (
    let i = startIndex;
    i < feedItems.length && videoIndex < videos.length;
    i += interval + 1
  ) {
    feedItems.splice(i, 0, createWatchLaterItem(videos[videoIndex], options.themedPalette, options.playlistId) as YtFeedItem);
    videoIndex++;
  }
  return videoIndex;
}
