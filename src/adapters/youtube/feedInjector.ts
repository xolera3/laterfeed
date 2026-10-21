/**
 * Injects Watch Later cards constructed from scratch into a feed items array.
 * Mutates the array in-place for efficiency (YouTube holds the same reference).
 */

import type { CachedVideo, ExtractedMenuLabels, NativeCopiedThemedPalette, YtFeedItem } from '../../shared/types';
import { createWatchLaterItem, type CreateCardOptions } from './cardCreator';

export const FULL_FEED_SYNTHETIC_CONTINUATION = 'ytwl-full-feed-continuation';

/** Default spacing interval between injected Watch Later cards in mixed feeds */
export const DEFAULT_MIXED_INTERVAL = 4;

type FullFeedContinuationMode = 'finite' | 'loop';

export interface FullFeedPageOptions {
  targetId?: string;
  continuationMode: FullFeedContinuationMode;
  themedPalette?: NativeCopiedThemedPalette;
  menuLabels?: ExtractedMenuLabels;
  playlistId: string;
}

export interface InjectOptions {
  themedPalette?: NativeCopiedThemedPalette;
  menuLabels?: ExtractedMenuLabels;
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

function asRecord(val: unknown): Record<string, unknown> | undefined {
  return typeof val === 'object' && val !== null ? (val as Record<string, unknown>) : undefined;
}

function extractMenuFromItem(item: YtFeedItem) {
  const content = asRecord(item?.richItemRenderer?.content);
  const lockup = asRecord(content?.lockupViewModel);
  const metadata = asRecord(lockup?.metadata);
  const lockupMetadata = asRecord(metadata?.lockupMetadataViewModel);
  const menuButton = asRecord(lockupMetadata?.menuButton);
  const btn = asRecord(menuButton?.buttonViewModel);
  if (!btn) return null;

  const moreActions = typeof btn.accessibilityText === 'string' ? btn.accessibilityText : undefined;
  const onTap = asRecord(btn.onTap);
  const innertubeCommand = asRecord(onTap?.innertubeCommand);
  const showSheetCommand = asRecord(innertubeCommand?.showSheetCommand);
  const strategy = asRecord(showSheetCommand?.panelLoadingStrategy);
  const inlineContent = asRecord(strategy?.inlineContent);
  const sheetViewModel = asRecord(inlineContent?.sheetViewModel);
  const contentVm = asRecord(sheetViewModel?.content);
  const listViewModel = asRecord(contentVm?.listViewModel);
  const items = listViewModel?.listItems;

  return {
    moreActions,
    listItems: Array.isArray(items) ? items : undefined,
  };
}

function extractLabelFromListItem(entry: unknown): { iconName?: string; text?: string } | null {
  const entryRecord = asRecord(entry);
  const vm = asRecord(entryRecord?.listItemViewModel);
  if (!vm) return null;

  const leadingImage = asRecord(vm.leadingImage);
  const sources = leadingImage?.sources;
  const firstSource = Array.isArray(sources) ? asRecord(sources[0]) : undefined;
  const clientResource = asRecord(firstSource?.clientResource);
  const iconName = typeof clientResource?.imageName === 'string' ? clientResource.imageName : undefined;

  const title = asRecord(vm.title);
  const text = typeof title?.content === 'string' ? title.content : undefined;

  return { iconName, text };
}

/**
 * Extracts localized 3-dots menu labels from native YouTube items in the feed.
 * Aggregates across items until all 4 labels are discovered, or all items scanned.
 * Returns undefined if no labels were found.
 */
export function extractMenuLabels(feedItems: YtFeedItem[]): ExtractedMenuLabels | undefined {
  const labels: ExtractedMenuLabels = {};

  for (const item of feedItems) {
    const menu = extractMenuFromItem(item);
    if (!menu) continue;

    if (!labels.moreActions && menu.moreActions) {
      labels.moreActions = menu.moreActions;
    }

    if (menu.listItems) {
      for (const entry of menu.listItems) {
        const { iconName, text } = extractLabelFromListItem(entry) ?? {};
        if (!text) continue;

        if (iconName === 'ADD_TO_QUEUE_TAIL' && !labels.addToQueue) {
          labels.addToQueue = text;
        } else if (iconName === 'BOOKMARK_BORDER' && !labels.saveToPlaylist) {
          labels.saveToPlaylist = text;
        } else if (iconName === 'SHARE' && !labels.share) {
          labels.share = text;
        }
      }
    }

    if (labels.moreActions && labels.addToQueue && labels.saveToPlaylist && labels.share) {
      break;
    }
  }

  return Object.keys(labels).length > 0 ? labels : undefined;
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
  const items = createFeedItems(page, options);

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
  const cards = createFeedItems(videos.slice(0, count), options);

  if (cards.length > 0) {
    feedItems.unshift(...cards);
  }

  return cards.length;
}

function createHorizontalArrow(iconType: 'CHEVRON_LEFT' | 'CHEVRON_RIGHT', label: string) {
  return {
    buttonRenderer: {
      style: 'STYLE_DEFAULT',
      size: 'SIZE_DEFAULT',
      icon: { iconType },
      accessibilityData: { accessibilityData: { label } },
    },
  };
}

/** Prototype: let YouTube scroll one ordered snapshot of the cached playlist. */
export function injectHorizontalFirstRow(
  feedItems: YtFeedItem[],
  videos: CachedVideo[],
  options: InjectOptions,
): number {
  if (videos.length === 0 || feedItems.length === 0) return 0;

  const items = videos.map((video) => createWatchLaterItem(video, options).richItemRenderer.content);

  // RULE EXCEPTION: This branch prototypes a source-verified renderer chain absent
  // from our homepage captures. See docs/youtube/horizontal-row-prototype.md.
  feedItems.unshift({
    richSectionRenderer: {
      content: {
        shelfRenderer: {
          hideHeader: true,
          content: {
            horizontalListRenderer: {
              items,
              force16By9ThumbnailAspectRatio: true,
              previousButton: createHorizontalArrow('CHEVRON_LEFT', 'Previous'),
              nextButton: createHorizontalArrow('CHEVRON_RIGHT', 'Next'),
            },
          },
        },
      },
    },
  });

  return items.length;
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
  const interval = options.interval ?? DEFAULT_MIXED_INTERVAL;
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

  const interval = options.interval ?? DEFAULT_MIXED_INTERVAL;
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
  options: CreateCardOptions = {},
): YtFeedItem[] {
  return videos.map((video) => createWatchLaterItem(video, options));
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
    feedItems.splice(
      i,
      0,
      createWatchLaterItem(videos[videoIndex], options)
    );
    videoIndex++;
  }
  return videoIndex;
}
