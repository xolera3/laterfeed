import type { CachedVideo } from '../../shared/types';

/**
 * Reconciles a fresh prefix with the old cache using ID-anchored merging.
 *
 * Finds the first video in `oldCache` that also exists in the fresh prefix
 * (using setVideoId if available, falling back to id). Everything in `oldCache`
 * from that anchor position onward — minus any video already in the fresh prefix
 * — is appended as the tail.
 *
 * WHY findIndex (first match) not findLastIndex (last match): using the last
 * match is catastrophic when a video is moved from deep in the old cache to the
 * top of the playlist. findIndex anchors on the earliest stable boundary, and the
 * subsequent filter() step removes any fresh videos that also appear deeper in
 * oldCache, preventing duplicates.
 *
 * Trade-off: a video deleted from *within* the fresh window but positioned in
 * oldCache after the anchor will temporarily remain in the tail as a "ghost"
 * until the next full sync removes it authoritatively.
 *
 * Falls back to positional merge when no anchor is found (complete reorder or
 * all-new content). This is no worse than the previous positional-only behaviour
 * and avoids silently discarding the entire cached tail.
 */
export function mergeByIdAnchor(
  freshVideos: CachedVideo[],
  oldCache: CachedVideo[],
): CachedVideo[] {
  if (oldCache.length === 0) return freshVideos;
  if (freshVideos.length === 0) return oldCache;

  const getId = (v: CachedVideo): string => v.setVideoId ?? v.id;
  const freshIds = new Set(freshVideos.map(getId));

  const anchorIdx = oldCache.findIndex((v) => freshIds.has(getId(v)));

  if (anchorIdx === -1) {
    // No overlap — complete reorder or entirely new content.
    // Positional fallback: no worse than previous behaviour;
    // next full sync will produce an authoritative result.
    return [...freshVideos, ...oldCache.slice(freshVideos.length)];
  }

  const tail = oldCache
    .slice(anchorIdx)
    .filter((v) => !freshIds.has(getId(v)));

  return [...freshVideos, ...tail];
}
