import { YTNodes, type Innertube, type YT } from 'youtubei.js/web';
import { DEFAULT_PLAYLIST_ID, type CachedVideo } from '../../shared/types';
import { isSystemLikedPlaylist } from '../../shared/schemas';
import { mapPageVideos, readNonEmptyString, textOf } from './videoMapper';
import { logger } from '../../shared/logger';

interface PlaylistPage {
  videos: CachedVideo[];
  hadVideoCandidates: boolean;
  pageNumber: number;
  playlistTitle?: string;
  playlistEditable?: boolean;
}

/**
 * Extracts human-readable playlist title from YouTube header (supports modern PageHeader and legacy PlaylistHeader).
 */
export function extractPlaylistTitle(playlist: YT.Playlist): string | undefined {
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
 * Determines playlist editability strictly from YouTube's explicit server-side signals:
 * - `WL` is always editable; `LL`/`LM` are read-only;
 * - explicit `is_editable` on PlaylistVideoList or PlaylistHeader is authoritative;
 * - playlists without legacy `is_editable` (including Wiz PageHeader + LockupView and empty playlists)
 *   return `undefined` (unknown) so user-owned playlists are never falsely blocked.
 */
export function detectPlaylistEditable(
  playlist: YT.Playlist,
  playlistId: string,
): boolean | undefined {
  if (playlistId === DEFAULT_PLAYLIST_ID) return true;
  if (isSystemLikedPlaylist(playlistId)) return false;
  if (typeof playlist.info?.is_editable === 'boolean') return playlist.info.is_editable;

  try {
    const header = playlist.page?.header?.item();
    if (header?.is(YTNodes.PlaylistHeader) && typeof header.is_editable === 'boolean') {
      return header.is_editable;
    }
  } catch (err) {
    logger.warn('[detectPlaylistEditable] Failed to inspect playlist header:', err);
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
  let playlistEditable: boolean | undefined;

  while (true) {
    const mapped = mapPageVideos(playlist);
    if (pageNumber === 1) {
      playlistEditable = detectPlaylistEditable(playlist, playlistId);
    }

    yield {
      ...mapped,
      pageNumber,
      playlistTitle,
      ...(playlistEditable !== undefined ? { playlistEditable } : {}),
    };

    if (!playlist.has_continuation) {
      return;
    }

    playlist = await playlist.getContinuation();
    pageNumber += 1;
  }
}
