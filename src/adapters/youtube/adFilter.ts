/**
 * Filters out advertisement and promotional items from YouTube feed items.
 * Bypasses mutation and returns a new array.
 */

import type { YtFeedItem } from '../../shared/types';
import { logger } from '../../shared/logger';

const AD_CONTENT_KEYS = new Set([
  'adSlotRenderer',
  'promotedVideoRenderer',
  'promotedSparklesWebRenderer',
  'promotedSparklesTextRenderer',
]);

/** Loose hint for renderer keys that look ad-related but aren't in AD_CONTENT_KEYS yet. */
const AD_KEY_HINT_PATTERN = /ad|promo|sponsor/i;

function isAd(item: YtFeedItem): boolean {
  if (!item || typeof item !== 'object') return false;
  const content = item.richItemRenderer?.content;
  if (!content) return false;

  const keys = Object.keys(content);
  return keys.some((key) => AD_CONTENT_KEYS.has(key));
}

/**
 * AD_CONTENT_KEYS is a fixed allow-list, so any new/A-B-tested YouTube ad renderer
 * slips through unfiltered until someone notices and adds it. This doesn't change
 * filtering behavior — it just surfaces candidates for AD_CONTENT_KEYS in the logs.
 */
function warnOnUnrecognizedAdLikeKeys(items: YtFeedItem[]): void {
  for (const item of items) {
    const content = item?.richItemRenderer?.content;
    if (!content) continue;

    for (const key of Object.keys(content)) {
      if (!AD_CONTENT_KEYS.has(key) && AD_KEY_HINT_PATTERN.test(key)) {
        logger.warn(`filterAds: unrecognized ad-like renderer key "${key}" passed through unfiltered. Consider adding it to AD_CONTENT_KEYS.`);
      }
    }
  }
}

/**
 * Returns a new array of feed items with all advertisement items removed.
 * Does not mutate the input array.
 */
export function filterAds(items: YtFeedItem[]): YtFeedItem[] {
  if (!Array.isArray(items)) return [];
  warnOnUnrecognizedAdLikeKeys(items);
  return items.filter((item) => !isAd(item));
}
