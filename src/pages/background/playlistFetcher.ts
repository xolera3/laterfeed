import { YTNodes, type Innertube, type YT } from 'youtubei.js/web';
import type { CachedVideo } from '../../shared/types';
import { mapPageVideos, readNonEmptyString, textOf } from './videoMapper';
import { logger } from '../../shared/logger';

export interface PlaylistPage {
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
  logger.debug(`[fetchPlaylistPages] playlist for "${playlistId}":`, playlist);
  const playlistTitle = extractPlaylistTitle(playlist);
  logger.debug(`[fetchPlaylistPages] resolved playlist title: "${playlistTitle}"`);

  while (true) {
    const videos = mapPageVideos(playlist, playlistId);
    yield { videos, pageNumber, playlistTitle };

    if (!playlist.has_continuation) {
      break;
    }

    playlist = await playlist.getContinuation();
    pageNumber += 1;
  }
}
