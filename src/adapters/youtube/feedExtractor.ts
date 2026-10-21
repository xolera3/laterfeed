import type { YtFeedItem } from '../../shared/types';
import * as v from 'valibot';
import { YtInitialPagePayloadSchema } from '../../shared/schemas';

export interface YtRichGrid {
  contents?: YtFeedItem[];
  targetId?: string;
  reflowOptions?: {
    minimumRowsOfVideosAtStart?: number;
    [key: string]: unknown;
  };
}

/**
 * Extracts the feed items array from any YouTube JSON payload.
 * Returns a direct reference to the array (mutations affect the original).
 * Returns null if the structure doesn't match expected paths.
 */
export function extractFeedItems(data: unknown): YtFeedItem[] | null {
  // 1. Initial page data path (ytInitialData)
  const initialItems = extractRichGrid(data)?.contents;
  if (Array.isArray(initialItems)) return initialItems;

  // 2. Continuation responses path (/browse AJAX)
  if (v.is(YtInitialPagePayloadSchema, data)) {
    const actions = data.onResponseReceivedActions;
    if (Array.isArray(actions)) {
      for (const action of actions) {
        const payload = action?.reloadContinuationItemsCommand ?? action?.appendContinuationItemsAction;
        if (Array.isArray(payload?.continuationItems)) {
          return payload?.continuationItems as YtFeedItem[];
        }
      }
    }
  }

  return null;
}

/** Extracts the homepage rich grid object, including its live targetId. */
export function extractRichGrid(data: unknown): YtRichGrid | null {
  if (!v.is(YtInitialPagePayloadSchema, data)) return null;

  const richGrid = data.contents?.twoColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content?.richGridRenderer;
  if (!richGrid) return null;

  return richGrid as YtRichGrid;
}
