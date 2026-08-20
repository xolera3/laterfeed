/** Video mapping adapter module for normalizing YouTube playlist items (PlaylistVideo & LockupView) into CachedVideo. */

import { YTNodes, type YT, type Misc } from 'youtubei.js/web';
import type { CachedVideo } from '../../shared/types';
import { logger } from '../../shared/logger';

// ============================================================================
// Text Parsing & Extraction Helpers
// ============================================================================

// Text.text is always populated by the library's own constructor (joined from `runs`,
// or `simpleText` directly) — read it directly rather than Text.toString(), which falls
// back to the literal string 'N/A' and would masquerade as real data.
function textOf(value: Misc.Text | null | undefined): string | undefined {
  const text = value?.text?.trim();
  return text ? text : undefined;
}

function readNonEmptyString(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

// ============================================================================
// Shapes & Type Guards
// ============================================================================

// `.is()` is the real YTNode type-guard; the `type` fallback covers plain-object mocks
// (unit tests, cached/serialized data) that carry the same `type` field but skip the
// class prototype — both are genuine YTNode contract fields, neither is guessed.
function isLockupView(item: unknown): item is YTNodes.LockupView {
  if (!item || typeof item !== 'object') return false;
  const node = item as YTNodes.LockupView;
  return node.is?.(YTNodes.LockupView) === true || node.type === 'LockupView';
}

function isPlaylistVideo(item: unknown): item is YTNodes.PlaylistVideo {
  if (!item || typeof item !== 'object') return false;
  const node = item as YTNodes.PlaylistVideo;
  return node.is?.(YTNodes.PlaylistVideo) === true || node.type === 'PlaylistVideo';
}

// ============================================================================
// Mappers
// ============================================================================

/**
 * Maps a legacy InnerTube PlaylistVideo node to a CachedVideo object.
 * Returns null (and logs a warning) when a mandatory field is missing.
 */
export function mapPlaylistVideo(raw: YTNodes.PlaylistVideo): CachedVideo | null {
  const id = readNonEmptyString(raw.id);
  const title = textOf(raw.title);
  const bestThumbnail = raw.thumbnails[0];

  if (!id || !title || !bestThumbnail?.url) {
    logger.warn(`Skipping PlaylistVideo (id=${id ?? raw.id ?? 'unknown'}): missing mandatory id/title/thumbnail`);
    return null;
  }

  const [viewCountText = '', publishedTimeText = ''] = textOf(raw.video_info)?.split(/\s*[•·]\s*/) ?? [];

  const resumeOverlay = raw.thumbnail_overlays.firstOfType(YTNodes.ThumbnailOverlayResumePlayback);

  return {
    id,
    title,
    thumbnailUrl: bestThumbnail.url,
    thumbnailWidth: bestThumbnail.width,
    thumbnailHeight: bestThumbnail.height,
    durationText: raw.duration?.text ?? '',
    authorName: raw.author.name,
    authorUrl: raw.author.url,
    authorId: raw.author.id,
    viewCountText,
    publishedTimeText,
    percentDurationWatched: resumeOverlay?.percent_duration_watched,
    setVideoId: raw.set_video_id,
  };
}

/**
 * Maps a modern ViewModel LockupView node to a CachedVideo object.
 * Field paths below are snake_case only — confirmed against real youtubei.js output;
 * there is no camelCase variant to fall back to.
 * Returns null (and logs a warning) when a mandatory field is missing.
 */
export function mapLockupView(raw: YTNodes.LockupView): CachedVideo | null {
  const id = readNonEmptyString(raw.content_id);
  const title = textOf(raw.metadata?.title);

  // content_image is a union (video lockups use ThumbnailView; collection lockups use
  // CollectionThumbnailView, which has no image/overlays) — narrow with 'in' rather than `any`.
  const contentImage = raw.content_image;
  const thumbnailView = contentImage && 'image' in contentImage ? contentImage : undefined;
  const bestImage = thumbnailView?.image[0];

  if (!id || !title || !bestImage?.url) {
    logger.warn(`Skipping LockupView (id=${id ?? raw.content_id ?? 'unknown'}): missing mandatory id/title/thumbnail`);
    return null;
  }

  // Duration and watch-progress both live on the same ThumbnailBottomOverlayView node —
  // other overlay variants (hover, badge-only, animated) carry unrelated badges (e.g.
  // "LIVE"/"4K"), so picking the wrong overlay would mislabel durationText.
  const bottomOverlay = thumbnailView?.overlays.firstOfType(YTNodes.ThumbnailBottomOverlayView);
  const durationText = bottomOverlay?.badges[0]?.text ?? '';
  const percentDurationWatched = bottomOverlay?.progress_bar?.start_percent;

  const metadataRows = raw.metadata?.metadata?.metadata_rows ?? [];
  const authorName = textOf(metadataRows[0]?.metadata_parts?.[0]?.text) ?? '';
  const [viewCountText = '', publishedTimeText = ''] = metadataRows[1]?.metadata_parts?.map((p) => textOf(p.text) ?? '') ?? [];

  const avatarContext = raw.metadata?.image?.renderer_context.command_context?.on_tap;

  return {
    id,
    title,
    thumbnailUrl: bestImage.url,
    thumbnailWidth: bestImage.width,
    thumbnailHeight: bestImage.height,
    durationText,
    authorName,
    authorUrl: avatarContext?.metadata.url ?? avatarContext?.payload?.canonicalBaseUrl ?? '',
    authorId: avatarContext?.payload?.browseId ?? '',
    viewCountText,
    publishedTimeText,
    percentDurationWatched,
  };
}

/**
 * Maps a generic playlist video node (PlaylistVideo or LockupView) to a CachedVideo object.
 * Returns null for unsupported node types instead of throwing.
 */
export function mapToCachedVideo(item: unknown): CachedVideo | null {
  if (isLockupView(item)) {
    return mapLockupView(item);
  }

  if (isPlaylistVideo(item)) {
    return mapPlaylistVideo(item);
  }

  const typeStr = item && typeof item === 'object' ? (item as { type?: string }).type ?? 'Unknown' : typeof item;
  logger.warn(`Unsupported playlist item type: ${typeStr}`);
  return null;
}

// ============================================================================
// Page Orchestration
// ============================================================================

/**
 * Extracts and maps all playable videos from a playlist page.
 * Isolates per-item mapping failures with a try/catch at this boundary so one
 * unexpectedly-shaped item can't abort the whole page — mapToCachedVideo itself
 * returns null for expected/known-invalid items rather than throwing.
 */
export function mapPageVideos(playlist: YT.Playlist, playlistId: string): CachedVideo[] {
  // videos may include node types other than PlaylistVideo/LockupView (e.g. Shorts) —
  // filterType silently skips those instead of throwing like .as() would.
  const rawVideos = playlist.videos.filterType(YTNodes.PlaylistVideo, YTNodes.LockupView);

  if (rawVideos.length === 0) {
    logger.warn(`mapPageVideos: 0 items extracted from playlist ${playlistId}. This may indicate an unsupported playlist type or schema change.`);
    return [];
  }

  const validVideos: CachedVideo[] = [];

  for (const video of rawVideos) {
    if (isPlaylistVideo(video) && !video.is_playable) {
      continue;
    }

    try {
      const mapped = mapToCachedVideo(video);
      if (mapped) {
        validVideos.push(mapped);
      }
    } catch (err) {
      const idContext = isPlaylistVideo(video) ? `id=${video.id}` : isLockupView(video) ? `id=${video.content_id}` : 'unknown node';
      logger.error(`Unexpected error mapping playlist item (${idContext}):`, err);
    }
  }

  return validVideos;
}
