/** Playlist mutation and archive-target verification workflows. */

import type { Innertube } from 'youtubei.js/web';
import {
  loadCachedVideos,
  loadSessionInfo,
  loadSettings,
  loadSyncMeta,
  removeCachedVideo,
} from '../../shared/storage';
import {
  canMoveBetweenPlaylists,
  isSystemLikedPlaylist,
} from '../../shared/schemas';
import { getSessionSyncBlockReason } from '../../shared/session';
import type { MovePlaylistVideoResult, VerifyArchivePlaylistResult } from '../../shared/types';
import { runAccountOperation } from './accountOperations';
import { bgLogger } from './backgroundLogger';
import { buildSapisidCookie, createWatchLaterClient } from './innertubeClient';
import { detectPlaylistEditable, extractPlaylistTitle } from './playlistFetcher';
import { extractHttpStatus } from './syncErrorClassifier';
import { cancelActiveSync } from './syncRunner';

const PLAYLIST_EDIT_ENDPOINT = 'browse/edit_playlist';
const MOVE_REQUEST_TIMEOUT_MS = 15_000;
const VERIFY_REQUEST_TIMEOUT_MS = 10_000;

interface EditPlaylistResponse {
  success: boolean;
  status_code: number;
  data?: unknown;
}

type EditAction =
  | { action: 'ACTION_ADD_VIDEO'; addedVideoId: string }
  | { action: 'ACTION_REMOVE_VIDEO'; setVideoId: string }
  | { action: 'ACTION_REMOVE_VIDEO_BY_VIDEO_ID'; removedVideoId: string };

class EditPlaylistError extends Error {
  constructor(message: string, readonly statusCode?: number) {
    super(message);
    this.name = 'EditPlaylistError';
  }
}

function assertEditSucceeded(response: EditPlaylistResponse): void {
  if (!response.success) {
    throw new EditPlaylistError(
      `YouTube rejected playlist edit (HTTP ${response.status_code})`,
      response.status_code,
    );
  }
  const data = typeof response.data === 'object' && response.data !== null
    ? (response.data as { status?: unknown; error?: unknown })
    : null;
  if (data?.error) {
    throw new EditPlaylistError('YouTube returned an error while updating the playlist', response.status_code);
  }
  if (data?.status !== 'STATUS_SUCCEEDED') {
    const statusLabel = typeof data?.status === 'string' ? data.status : 'missing status';
    throw new EditPlaylistError(`YouTube playlist edit returned ${statusLabel}`, response.status_code);
  }
}

async function executeEditPlaylist(
  client: Innertube,
  playlistId: string,
  actions: EditAction[],
): Promise<void> {
  const response = await client.actions.execute(PLAYLIST_EDIT_ENDPOINT, {
    playlistId,
    actions,
  });
  assertEditSucceeded(response);
}

function isPlaylistAlertError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const info = (error as { info?: unknown }).info;
  return typeof info === 'object' && info !== null && (info as { type?: unknown }).type === 'Alert';
}

export interface MoveVideoRequest {
  dataSyncId: string;
  playlistId: string;
  videoId: string;
}

/**
 * Verifies an archive playlist candidate against YouTube when the target account is active:
 * returns its human-readable title when editable, rejects missing/read-only playlists,
 * and skips silently when offline or when another YouTube account is active.
 */
export async function verifyArchivePlaylist(
  dataSyncId: string,
  playlistId: string,
): Promise<VerifyArchivePlaylistResult> {
  if (isSystemLikedPlaylist(playlistId)) {
    return { status: 'invalid', error: 'Liked playlists cannot be used as a destination' };
  }

  const session = await loadSessionInfo();
  if (session.dataSyncId !== dataSyncId || getSessionSyncBlockReason(session)) {
    return { status: 'skipped' };
  }

  try {
    const sapisidCookie = await buildSapisidCookie();
    const client = await createWatchLaterClient(
      sapisidCookie,
      session,
      playlistId,
      AbortSignal.timeout(VERIFY_REQUEST_TIMEOUT_MS),
    );
    const playlist = await client.getPlaylist(playlistId);

    if (detectPlaylistEditable(playlist, playlistId) === false) {
      return { status: 'invalid', error: 'You do not have permission to edit this playlist' };
    }

    const title = extractPlaylistTitle(playlist) ?? '';
    return { status: 'verified', title };
  } catch (error) {
    const httpStatus = extractHttpStatus(error);
    if (httpStatus === 400 || httpStatus === 404) {
      return { status: 'invalid', error: 'Playlist not found' };
    }
    if (httpStatus === 403) {
      return { status: 'invalid', error: 'You do not have permission to edit this playlist' };
    }
    if (isPlaylistAlertError(error)) {
      return { status: 'invalid', error: 'Playlist is unavailable or cannot be edited' };
    }

    bgLogger.warn('Archive', 'Could not verify archive playlist', error);
    return { status: 'skipped' };
  }
}

/**
 * Moves a video from the synced playlist into the account's configured archive playlist:
 * 1) Validates ownership and reads target settings.
 * 2) Adds the video to the archive playlist first, outside the global account queue.
 * 3) Only on confirmed STATUS_SUCCEEDED, removes it from the source playlist.
 * 4) Acquires the account queue briefly to drain active sync and update local cache.
 */
export async function moveVideoToArchivePlaylist(request: MoveVideoRequest): Promise<MovePlaylistVideoResult> {
  const { dataSyncId, playlistId, videoId } = request;
  const [settings, meta, session, cachedVideos] = await Promise.all([
    loadSettings(dataSyncId),
    loadSyncMeta(dataSyncId, playlistId),
    loadSessionInfo(),
    loadCachedVideos(dataSyncId),
  ]);

  if (!settings.enabled || settings.playlistId !== playlistId || meta.syncedPlaylistId !== playlistId) {
    return { ok: false, error: 'Synced playlist changed — refresh YouTube' };
  }

  if (meta.syncedPlaylistEditable === false) {
    return { ok: false, error: 'Cannot remove videos from a read-only playlist' };
  }

  const targetPlaylistId = settings.archivePlaylistId;
  if (!canMoveBetweenPlaylists(playlistId, targetPlaylistId)) {
    return { ok: false, error: 'Destination playlist is not configured' };
  }

  if (session.dataSyncId !== dataSyncId || getSessionSyncBlockReason(session)) {
    return { ok: false, error: 'Open this account on YouTube to move videos' };
  }

  const sapisidCookie = await buildSapisidCookie();
  const client = await createWatchLaterClient(
    sapisidCookie,
    session,
    playlistId,
    AbortSignal.timeout(MOVE_REQUEST_TIMEOUT_MS),
  );

  try {
    await executeEditPlaylist(client, targetPlaylistId, [
      { action: 'ACTION_ADD_VIDEO', addedVideoId: videoId },
    ]);
  } catch (error) {
    const httpStatus = error instanceof EditPlaylistError ? error.statusCode : extractHttpStatus(error);
    bgLogger.error('Archive', 'Failed to add video to archive playlist', error);
    return {
      ok: false,
      error: httpStatus === 403
        ? 'No permission to edit destination playlist'
        : 'Could not add video to destination playlist',
    };
  }

  const cachedVideo = cachedVideos.find(video => video.id === videoId);
  const removeAction: EditAction = cachedVideo?.setVideoId
    ? { action: 'ACTION_REMOVE_VIDEO', setVideoId: cachedVideo.setVideoId }
    : { action: 'ACTION_REMOVE_VIDEO_BY_VIDEO_ID', removedVideoId: videoId };

  try {
    await executeEditPlaylist(client, playlistId, [removeAction]);
  } catch (error) {
    bgLogger.error('Archive', 'Added video to destination playlist, but failed to remove from source', error);
    return { ok: false, error: 'Added to destination playlist, but failed to remove from source' };
  }

  await runAccountOperation(async () => {
    const [latestSettings, latestMeta] = await Promise.all([
      loadSettings(dataSyncId),
      loadSyncMeta(dataSyncId, playlistId),
    ]);
    if (!latestSettings.enabled || latestSettings.playlistId !== playlistId || latestMeta.syncedPlaylistId !== playlistId) {
      return;
    }
    await cancelActiveSync(dataSyncId);
    await removeCachedVideo(videoId, dataSyncId);
  });

  bgLogger.info('Archive', 'Moved video to archive playlist');
  return { ok: true };
}
