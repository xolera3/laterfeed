/** Video mapping adapter module for normalizing YouTube playlist items (PlaylistVideo & LockupView) into CachedVideo. */

import { YTNodes, type YT, type Misc } from 'youtubei.js/web';
import { BADGE_STYLE_DEFAULT, BADGE_STYLE_LIVE, BADGE_STYLE_SPECIAL, type CachedVideo } from '../../shared/types';
import { logger } from '../../shared/logger';

/**
 * Maps InnerTube ThumbnailOverlayTimeStatus.style values to Desktop Kevlar thumbnailBadgeViewModel badgeStyle.
 * Only styles with dedicated visual rendering in YouTube Kevlar (LIVE, SPECIAL) are mapped.
 * Standard styles (DEFAULT, UPCOMING, etc.) evaluate to undefined and are omitted from storage.
 */
const PLAYLIST_STYLE_TO_BADGE_STYLE: Readonly<Record<string, string>> = {
  LIVE: BADGE_STYLE_LIVE,
  SPECIAL: BADGE_STYLE_SPECIAL,
};

// ============================================================================
// Text Parsing & Extraction Helpers
// ============================================================================

// Text.text is always populated by the library's own constructor (joined from `runs`,
// or `simpleText` directly) — read it directly rather than Text.toString(), which falls
// back to the literal string 'N/A' and would masquerade as real data.
export function textOf(value: Misc.Text | null | undefined): string | undefined {
  const text = value?.text?.trim();
  return text ? text : undefined;
}

export function readNonEmptyString(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

/** Matches solitary delimiter characters or strings composed strictly of delimiters and whitespace. */
const SEPARATOR_PATTERN = /^[\s•·|–—-]*$/;
const SPLIT_PATTERN = /\s*[•·|–—-]\s*/;

/**
 * Extracts views and publication time from legacy PlaylistVideo.video_info.
 * Prioritizes raw runs: finds the separator run (" • ") between views and date.
 * If no separator exists (e.g. LIVE stream "2.4K watching" or single run), treats the entire text as a single metric.
 */
function parseVideoInfo(videoInfo: Misc.Text | undefined): {
  viewCountText?: string;
  publishedTimeText?: string;
} {
  if (!videoInfo) return {};

  // 1. Semantic runs (YouTube sends [views runs..., separator run, date runs...])
  if (videoInfo.runs && videoInfo.runs.length > 0) {
    const separatorIdx = videoInfo.runs.findIndex(
      (r) => r.text && SEPARATOR_PATTERN.test(r.text)
    );

    if (separatorIdx !== -1) {
      const viewParts = videoInfo.runs.slice(0, separatorIdx).map((r) => r.text?.trim()).filter(Boolean);
      const dateParts = videoInfo.runs.slice(separatorIdx + 1).map((r) => r.text?.trim()).filter(Boolean);

      const viewText = viewParts.join(' ');
      const dateText = dateParts.join(' ');

      return {
        ...(viewText ? { viewCountText: viewText } : {}),
        ...(dateText ? { publishedTimeText: dateText } : {}),
      };
    }

    // No separator run found (e.g. LIVE stream runs: ["2.4K watching"] or single run)
    const joined = textOf(videoInfo);
    return joined ? { viewCountText: joined } : {};
  }

  // 2. Fallback to string splitting (e.g. simpleText or test mocks)
  const text = textOf(videoInfo);
  if (!text) return {};

  const parts = text.split(SPLIT_PATTERN).filter(Boolean);
  if (parts.length === 1) {
    return { viewCountText: parts[0] };
  }

  return {
    ...(parts[0] ? { viewCountText: parts[0] } : {}),
    ...(parts[1] ? { publishedTimeText: parts[1] } : {}),
  };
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

  const { viewCountText, publishedTimeText } = parseVideoInfo(raw.video_info);

  const resumeOverlay = raw.thumbnail_overlays.firstOfType(YTNodes.ThumbnailOverlayResumePlayback);
  const timeStatus = raw.thumbnail_overlays.firstOfType(YTNodes.ThumbnailOverlayTimeStatus);
  const style = timeStatus?.style;

  // NOTE: The YouTube API never returns the string 'N/A'.
  // 'N/A' is synthesized exclusively by youtubei.js (Text.toString() -> this.text || 'N/A')
  // when an expected text field is missing (e.g. live streams omit duration.lengthText).
  const rawDuration = (raw.duration?.text && raw.duration.text !== 'N/A') ? raw.duration.text : undefined;
  const overlayText = (timeStatus?.text && timeStatus.text !== 'N/A') ? timeStatus.text : undefined;

  // For live streams, timeStatus overlay text contains "LIVE" (or localized equivalent).
  // For regular videos, premieres, or scheduled streams, prefer rawDuration and fall back to overlayText.
  const durationText = style === 'LIVE'
    ? (overlayText ?? 'LIVE')
    : (rawDuration ?? overlayText);

  // BADGE_STYLE_DEFAULT is deliberately omitted from storage for standard videos to save
  // quota and IPC serialization overhead; cardCreator defaults missing badgeStyle to BADGE_STYLE_DEFAULT.
  // Styles without explicit custom rendering in YouTube Kevlar (e.g. UPCOMING, DEFAULT) evaluate to undefined.
  const badgeStyle = style ? PLAYLIST_STYLE_TO_BADGE_STYLE[style] : undefined;

  return {
    id,
    title,
    thumbnailUrl: bestThumbnail.url,
    ...(bestThumbnail.width !== undefined ? { thumbnailWidth: bestThumbnail.width } : {}),
    ...(bestThumbnail.height !== undefined ? { thumbnailHeight: bestThumbnail.height } : {}),
    ...(durationText ? { durationText } : {}),
    ...(badgeStyle ? { badgeStyle } : {}),
    ...(raw.author.name ? { authorName: raw.author.name } : {}),
    ...((() => {
      // Native YouTube navigation endpoints carry relative paths ('/@handle' or '/channel/UC...').
      // Discard absolute URLs (such as raw.author.url which prepends https://www.youtube.com).
      const authorUrl = raw.author.endpoint?.payload?.canonicalBaseUrl
        ?? raw.author.endpoint?.metadata?.url
        ?? (raw.author.url?.startsWith('/') ? raw.author.url : undefined);
      return authorUrl ? { authorUrl } : {};
    })()),
    ...(raw.author.id && raw.author.id !== 'N/A'
      ? { authorId: raw.author.id }
      : raw.author.endpoint?.payload?.browseId
        ? { authorId: raw.author.endpoint.payload.browseId }
        : {}),
    ...(viewCountText ? { viewCountText } : {}),
    ...(publishedTimeText ? { publishedTimeText } : {}),
    ...(resumeOverlay?.percent_duration_watched !== undefined
      ? { percentDurationWatched: resumeOverlay.percent_duration_watched }
      : {}),
    ...(raw.set_video_id ? { setVideoId: raw.set_video_id } : {}),
  };
}

/**
 * Safely extracts setVideoId from a LockupView node.
 * Checks direct properties as well as nested menu button onTap commands across InnerTube API revisions.
 */
function extractLockupSetVideoId(raw: YTNodes.LockupView): string | undefined {
  const asRecord = (val: unknown): Record<string, unknown> | undefined =>
    val && typeof val === 'object' ? (val as Record<string, unknown>) : undefined;

  const rawRec = asRecord(raw);
  if (!rawRec) return undefined;

  // 1. Direct property check on LockupView node
  const directId = readNonEmptyString(
    (typeof rawRec.set_video_id === 'string' ? rawRec.set_video_id : undefined) ??
      (typeof rawRec.setVideoId === 'string' ? rawRec.setVideoId : undefined)
  );
  if (directId) return directId;

  // 2. Nested menu button command traversal
  const metadata = asRecord(rawRec.metadata);
  const menuButton = asRecord(metadata?.menu_button ?? metadata?.menuButton);
  const buttonViewModel = asRecord(menuButton?.button_view_model ?? menuButton?.buttonViewModel);
  const onTap = asRecord(buttonViewModel?.on_tap ?? buttonViewModel?.onTap);

  if (onTap) {
    try {
      const stringified = JSON.stringify(onTap);
      const match = /"(?:set_video_id|setVideoId)"\s*:\s*"([^"]+)"/.exec(stringified);
      if (match?.[1]) {
        return readNonEmptyString(match[1]);
      }
    } catch {
      // Ignore serialization errors
    }
  }

  return undefined;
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
  const badge = bottomOverlay?.badges[0];
  const durationText = (badge?.text && badge.text !== 'N/A') ? badge.text : undefined;
  const rawBadgeStyle = badge?.badge_style;
  // Omit BADGE_STYLE_DEFAULT to save storage quota; cardCreator defaults missing badgeStyle.
  const badgeStyle = rawBadgeStyle && rawBadgeStyle !== BADGE_STYLE_DEFAULT ? rawBadgeStyle : undefined;
  const percentDurationWatched = bottomOverlay?.progress_bar?.start_percent;

  const metadataRows = raw.metadata?.metadata?.metadata_rows ?? [];
  const authorName = textOf(metadataRows[0]?.metadata_parts?.[0]?.text);
  const statsParts = metadataRows[1]?.metadata_parts
    ?.map((p) => textOf(p.text))
    .filter((t): t is string => Boolean(t)) ?? [];
  const [viewCountText, publishedTimeText] = statsParts;

  const avatarContext = raw.metadata?.image?.renderer_context.command_context?.on_tap;
  // Native YouTube LockupView carries relative channel URL in browseEndpoint (canonicalBaseUrl / metadata.url)
  const authorUrl = avatarContext?.payload?.canonicalBaseUrl ?? avatarContext?.metadata?.url;
  const authorId = avatarContext?.payload?.browseId;

  const setVideoId = extractLockupSetVideoId(raw);

  return {
    id,
    title,
    thumbnailUrl: bestImage.url,
    ...(bestImage.width !== undefined ? { thumbnailWidth: bestImage.width } : {}),
    ...(bestImage.height !== undefined ? { thumbnailHeight: bestImage.height } : {}),
    ...(durationText ? { durationText } : {}),
    ...(badgeStyle ? { badgeStyle } : {}),
    ...(authorName ? { authorName } : {}),
    ...(authorUrl ? { authorUrl } : {}),
    ...(authorId ? { authorId } : {}),
    ...(viewCountText ? { viewCountText } : {}),
    ...(publishedTimeText ? { publishedTimeText } : {}),
    ...(percentDurationWatched !== undefined ? { percentDurationWatched } : {}),
    ...(setVideoId ? { setVideoId } : {}),
  };
}

export type SupportedPlaylistNode = YTNodes.LockupView | YTNodes.PlaylistVideo;

/**
 * Maps a supported playlist item (LockupView or PlaylistVideo) to a CachedVideo object.
 * Returns null if the item cannot be mapped, is unplayable, or has an unsupported type.
 */
export function mapToCachedVideo(node: SupportedPlaylistNode): CachedVideo | null {
  if (node.is(YTNodes.LockupView)) {
    return mapLockupView(node);
  }
  if (node.is(YTNodes.PlaylistVideo)) {

    if (!node.is_playable) {
      return null;
    }
    return mapPlaylistVideo(node);
  }

  return null;
}

// ============================================================================
// Page Orchestration
// ============================================================================

/**
 * Extracts and maps all playable videos from a playlist page.
 * Isolates per-item mapping failures with a try/catch at this boundary so one
 * unexpectedly-shaped item can't abort the whole page.
 */
export interface MappedPageVideos {
  videos: CachedVideo[];
  rawCount: number;
}

export function mapPageVideos(playlist: YT.Playlist, playlistId: string): MappedPageVideos {
  // Capture once: `playlist.videos` is a getter that builds from memo on each call.
  // It returns ALL known video-type nodes (Video, GridVideo, ReelItem, ShortsLockupView,
  // PlaylistVideo, LockupView, etc.) — not limited to the two types we support.
  const allVideos = playlist.videos;
  const rawVideos = allVideos.filterType(YTNodes.PlaylistVideo, YTNodes.LockupView);

  if (rawVideos.length === 0) {
    // Determine whether this is a valid empty state or a schema failure.
    //
    // Valid (return []):
    //   - messages.length > 0: YouTube signals "No videos in this playlist yet"
    //   - allVideos contains only explicitly ignored types (e.g. Shorts)
    //
    // Schema drift (throw): YouTube returned 0 nodes of any supported type AND no empty-state
    // message, AND the nodes it did return are not known to be ignored (e.g. new schema).
    const hasMessages = (playlist.messages?.length ?? 0) > 0;
    const hasTotalContent = allVideos.length > 0;

    if (hasMessages) {
      logger.debug(
        `mapPageVideos: 0 recognized nodes in playlist ${playlistId} (empty state message present). Returning [].`
      );
      return { videos: [], rawCount: 0 };
    }

    if (hasTotalContent) {
      // Prevent silent cache deletion on schema drift: only return [] if all nodes are explicitly ignored
      const hasOnlyIgnoredTypes = Array.from(allVideos).every((v) => v?.type === 'ReelItem' || v?.type === 'ShortsLockupView');
      
      if (hasOnlyIgnoredTypes) {
        logger.debug(
          `mapPageVideos: 0 recognized nodes in playlist ${playlistId}, but all nodes are known ignored types. Returning [].`
        );
        return { videos: [], rawCount: 0 };
      }
    }

    const unhandledTypeMsg = allVideos.length > 0 
      ? `contains unhandled types (e.g. ${allVideos[0]?.type})` 
      : 'response returned 0 video nodes';

    throw new Error(
      `Schema drift detected: playlist ${playlistId} has 0 supported nodes, no empty-state message, and ${unhandledTypeMsg}.`
    );
  }

  const validVideos: CachedVideo[] = [];

  for (const video of rawVideos) {
    try {
      const mapped = mapToCachedVideo(video);
      if (mapped) {
        validVideos.push(mapped);
      }
    } catch (err) {
      // video is SupportedPlaylistNode from filterType — .is() only reads this.type (set in
      // constructor), so it is safe to call here even when mapToCachedVideo threw.
      const idContext = video.is(YTNodes.LockupView) ? video.content_id : video.id;
      logger.error(`Unexpected error mapping playlist item (id=${idContext}):`, err);
    }
  }

  return { videos: validVideos, rawCount: allVideos.length };
}

