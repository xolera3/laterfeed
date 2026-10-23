import { YTNodes, type Innertube, type YT } from 'youtubei.js/web';
import type { CachedVideo } from '../../shared/types';
import { mapPageVideos, readNonEmptyString, textOf } from './videoMapper';
import { bgLogger } from './backgroundLogger';
import { logger } from '../../shared/logger';

export interface PlaylistPage {
  videos: CachedVideo[];
  pageNumber: number;
  playlistTitle?: string;
  totalVideos?: number;
  isTruncated?: boolean;
}

const MIN_TRUNCATION_MISSING_COUNT = 20;

/**
 * Parses numeric video count from dedicated count strings like "120 videos", "1,250", "20", "2 764".
 * Strips formatting characters (spaces, non-breaking spaces \u00a0, thin spaces \u202f, commas, dots) and extracts digits.
 */
export function parseVideoCountString(rawText: string | undefined): number | undefined {
  if (!rawText || rawText === 'N/A') return undefined;
  const digits = rawText.replace(/[^\d]/g, '');
  if (!digits) return undefined;
  const count = parseInt(digits, 10);
  return Number.isFinite(count) && count >= 0 ? count : undefined;
}

function extractFromPageHeader(header: YTNodes.PageHeader): number | undefined {
  const metadata = header.content?.metadata;
  if (!metadata?.is(YTNodes.ContentMetadataView)) return undefined;

  for (const row of metadata.metadata_rows) {
    if (!row.metadata_parts) continue;
    for (const part of row.metadata_parts) {
      const text = textOf(part.text);
      if (text && /\d/.test(text)) {
        const count = parseVideoCountString(text);
        if (count !== undefined) return count;
      }
    }
  }
  return undefined;
}

function extractFromPlaylistHeader(header: YTNodes.PlaylistHeader): number | undefined {
  return parseVideoCountString(textOf(header.num_videos));
}

function extractFromBylineList(bylineList: Array<Record<string, unknown>>): number | undefined {
  for (const item of bylineList) {
    const bylineRenderer = item.playlistBylineRenderer as
      | { text?: { runs?: Array<{ text?: string }>; simpleText?: string } }
      | undefined;
    const text =
      bylineRenderer?.text?.runs?.map((r) => r.text ?? '').join('') ??
      bylineRenderer?.text?.simpleText;
    if (text && /\d/.test(text)) {
      const count = parseVideoCountString(text);
      if (count !== undefined) return count;
    }
  }
  return undefined;
}

/**
 * Extracts declared total video count from YouTube playlist header or metadata.
 * Uses strictly structural, language-independent inspection:
 * 1. Modern PageHeader (contentMetadataViewModel -> metadataRows -> metadataParts):
 *    First metadataPart containing digits is the video count (preceded by playlist type, followed by views).
 * 2. Legacy PlaylistHeader (header.num_videos).
 * 3. Byline renderer (playlistBylineRenderer.text.runs / simpleText).
 * 4. Legacy desktop sidebar (playlist.info.total_items).
 *
 * If parsing yields no valid count, returns undefined (no speculative fallbacks).
 */
export function extractPlaylistTotalVideos(playlist: YT.Playlist): number | undefined {
  try {
    const header = playlist.page?.header?.item();

    // 1. Modern ViewModel (pageHeaderRenderer / PageHeader)
    if (header?.is(YTNodes.PageHeader)) {
      const count = extractFromPageHeader(header);
      if (count !== undefined) return count;
    }

    // 2. Legacy PlaylistHeader (playlistHeaderRenderer / PlaylistHeader)
    if (header?.is(YTNodes.PlaylistHeader)) {
      const count = extractFromPlaylistHeader(header);
      if (count !== undefined) return count;
    }

    // 3. Raw byline (playlistBylineRenderer) in header if present
    const rawHeader = header as Record<string, unknown> | undefined;
    const bylineList = rawHeader?.byline as Array<Record<string, unknown>> | undefined;
    if (Array.isArray(bylineList)) {
      const count = extractFromBylineList(bylineList);
      if (count !== undefined) return count;
    }

    // 4. Legacy desktop sidebar (playlist.info.total_items) fallback
    const fromInfo = parseVideoCountString(playlist.info?.total_items);
    if (fromInfo !== undefined) return fromInfo;
  } catch (err) {
    logger.debug('[extractPlaylistTotalVideos] Failed to extract declared video count:', err);
  }

  return undefined;
}

/**
 * Extracts human-readable playlist title from YouTube header (supports modern PageHeader and legacy PlaylistHeader).
 */
function extractPlaylistTitle(playlist: YT.Playlist): string | undefined {
  try {
    const header = playlist.page?.header?.item();

    // Modern ViewModel (pageHeaderRenderer / PageHeader)
    if (header?.is(YTNodes.PageHeader)) {
      return readNonEmptyString(header.page_title);
    }

    // Legacy Header (playlistHeaderRenderer / PlaylistHeader)
    if (header?.is(YTNodes.PlaylistHeader)) {
      return textOf(header.title);
    }
  } catch (err) {
    logger.warn('[extractPlaylistTitle] Failed to extract playlist title:', err);
  }

  return undefined;
}

/**
 * An async generator that fetches a playlist page by page.
 * It yields each page as it arrives, leaving pagination limits, progress
 * reporting, and business logic (quick vs full sync) to the caller.
 * 
 * If a network error or API schema mismatch occurs, it throws directly so the
 * caller can handle the failure naturally.
 */
export async function* fetchPlaylistPages(
  client: Innertube,
  playlistId: string,
): AsyncGenerator<PlaylistPage> {
  let pageNumber = 1;
  let totalProcessedVideos = 0;
  let playlist = await client.getPlaylist(playlistId);
  const playlistTitle = extractPlaylistTitle(playlist);
  const totalVideos = extractPlaylistTotalVideos(playlist);
  bgLogger.debug('Playlist', `Fetched playlist metadata; declared count ${totalVideos ?? 'unknown'}`);

  while (true) {
    const { videos, rawCount, failedCount } = mapPageVideos(playlist);
    totalProcessedVideos += rawCount;

    if (failedCount > 0) {
      bgLogger.warn('Playlist', `Skipped ${failedCount} playlist item${failedCount === 1 ? '' : 's'} that could not be mapped on page ${pageNumber}.`);
    }

    const missingCount = totalVideos !== undefined ? totalVideos - totalProcessedVideos : 0;
    // TRUNCATION: YouTube's InnerTube API sometimes terminates pagination prematurely
    // (omits continuation tokens) due to client version mismatch or server hiccups.
    // We detect this using raw received nodes (declared totalVideos - processed >= 20)
    // so full sync can rescue the existing cache via prefix merging without being misled
    // by legitimately skipped unplayable/deleted videos.
    const isTruncated = !playlist.has_continuation && totalVideos !== undefined && missingCount >= MIN_TRUNCATION_MISSING_COUNT;
    if (isTruncated) {
      bgLogger.warn(
        'Playlist',
        `Playlist pagination ended early after page ${pageNumber}: received ${totalProcessedVideos} of ${totalVideos} declared items.`,
      );
    }

    yield { videos, pageNumber, playlistTitle, totalVideos, isTruncated };

    if (!playlist.has_continuation) {
      break;
    }

    playlist = await playlist.getContinuation();
    pageNumber += 1;
  }
}
