import type { Innertube } from 'youtubei.js/web';
import type { CachedVideo } from '../../shared/types';
import { mapPageVideos } from './videoMapper';
import { logger } from '../../shared/logger';

export interface PlaylistPage {
  videos: CachedVideo[];
  pageNumber: number;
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

  while (true) {
    const videos = mapPageVideos(playlist, playlistId);
    yield { videos, pageNumber };

    if (!playlist.has_continuation) {
      break;
    }

    playlist = await playlist.getContinuation();
    pageNumber += 1;
  }
}
