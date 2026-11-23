import { YTNodes, type Innertube, type YT } from 'youtubei.js/web';
import type { CachedVideo } from '../../shared/types';
import { mapPageVideos, readNonEmptyString, textOf } from './videoMapper';
import { bgLogger } from './backgroundLogger';
import { logger } from '../../shared/logger';

interface PlaylistPage {
  videos: CachedVideo[];
  pageNumber: number;
  playlistTitle?: string;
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
  let playlist = await client.getPlaylist(playlistId);
  const playlistTitle = extractPlaylistTitle(playlist);

  while (true) {
    const { videos, failedCount } = mapPageVideos(playlist);

    if (failedCount > 0) {
      bgLogger.warn('Playlist', `Skipped ${failedCount} playlist item${failedCount === 1 ? '' : 's'} that could not be mapped on page ${pageNumber}.`);
    }

    yield { videos, pageNumber, playlistTitle };

    if (!playlist.has_continuation) {
      return;
    }

    playlist = await playlist.getContinuation();
    pageNumber += 1;
  }
}
