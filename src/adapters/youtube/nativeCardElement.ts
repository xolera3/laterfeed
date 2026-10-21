import { createWatchLaterItem, type CreateCardOptions } from './cardCreator';
import type { CachedVideo } from '../../shared/types';

/** Observed Polymer data contract; unsupported renderer implementations return null. */
export function createNativeCardElement(video: CachedVideo, options: CreateCardOptions): HTMLElement | null {
  const card = document.createElement('ytd-rich-item-renderer');
  const data = createWatchLaterItem(video, options).richItemRenderer;
  if (!data || !('data' in card)) return null;
  if ('force16By9ThumbnailAspectRatio' in card) card.force16By9ThumbnailAspectRatio = true;

  // RULE EXCEPTION: This branch tests independent native component mounting rather
  // than payload-only rendering (ADR 0001). No private factory or minified handle.
  // Contract evidence and failure policy: docs/youtube/custom-scroll-prototype.md.
  card.data = data;
  return card;
}
