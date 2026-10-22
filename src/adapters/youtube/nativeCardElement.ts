import { createWatchLaterItem, type CreateCardOptions } from './cardCreator';
import type { CachedVideo } from '../../shared/types';

/** Observed Polymer data contract; unsupported renderer implementations return null. */
export function createNativeCardElement(video: CachedVideo, options: CreateCardOptions): HTMLElement | null {
  const card = document.createElement('ytd-rich-item-renderer');
  const data = createWatchLaterItem(video, options).richItemRenderer;
  if (!data || !('data' in card)) return null;

  // RULE EXCEPTION: ADR 0004 permits independent native component mounting for
  // the owned horizontal row. No private factory or minified handle.
  // Contract evidence and failure policy: docs/youtube/horizontal-top-row.md.
  card.data = data;
  return card;
}
