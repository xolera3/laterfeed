import {
  loadCachedVideos,
  loadSyncMeta,
  saveSyncResult,
} from '../../shared/storage';
import type {
  SyncProgress,
  CachedVideo,
  SyncMeta,
  SyncType,
  AppSettings,
  SessionInfo,
} from '../../shared/types';
import { buildSapisidCookie, createWatchLaterClient } from './innertubeClient';
import { fetchPlaylistPages } from './playlistFetcher';
import { mergeByIdAnchor } from './cacheReconciliation';
import { fetchRemoteConfig } from './remoteConfig';
import { bgLogger } from './backgroundLogger';
import { logger } from '../../shared/logger';
import type { Innertube } from 'youtubei.js/web';

// MWEB typically returns 20 items per page with high-quality thumbnails.
const QUICK_SYNC_VIDEO_LIMIT = 20;
const KEEPALIVE_INTERVAL_MS = 20_000;

/**
 * Executes a long-running function while keeping the Manifest V3 service worker alive.
 *
 * WHY API heartbeat over offscreen documents: full sync is bounded to a few
 * minutes, so a lightweight Chrome API call is enough to reset MV3 idle time.
 */
async function withKeepalive<T>(fn: () => Promise<T>): Promise<T> {
  const intervalId: ReturnType<typeof setInterval> = setInterval(() => {
    chrome.runtime.getPlatformInfo(() => { });
  }, KEEPALIVE_INTERVAL_MS);

  try {
    return await fn();
  } finally {
    clearInterval(intervalId);
  }
}

type ProgressReporter = (progress: SyncProgress) => void | Promise<void>;

export interface SyncOptions {
  signal: AbortSignal;
  session: SessionInfo & { dataSyncId: string };
  settings: AppSettings;
}

async function reportProgress(
  onProgress: ProgressReporter | undefined,
  progress: SyncProgress,
): Promise<void> {
  if (onProgress) {
    await onProgress(progress);
  }
}

async function collectVideos(
  client: Innertube,
  playlistId: string,
  maxVideos: number,
  syncType: SyncType,
  startedAt: number,
  onProgress: ProgressReporter | undefined,
  stopAfterFirstUsablePage = false,
): Promise<{
  videos: CachedVideo[];
  page: number;
  playlistTitle?: string;
  playlistEditable?: boolean;
  hadVideoCandidates: boolean;
}> {
  const videos: CachedVideo[] = [];
  let page = 1;
  let playlistTitle: string | undefined;
  let playlistEditable: boolean | undefined;
  let hadVideoCandidates = false;

  for await (const pageData of fetchPlaylistPages(client, playlistId)) {
    playlistTitle ??= pageData.playlistTitle;
    playlistEditable ??= pageData.playlistEditable;
    hadVideoCandidates ||= pageData.hadVideoCandidates;
    const remainingSlots = maxVideos - videos.length;
    videos.push(...pageData.videos.slice(0, remainingSlots));

    page = pageData.pageNumber;

    await reportProgress(onProgress, {
      type: syncType,
      phase: 'fetching',
      fetched: videos.length,
      total: maxVideos,
      page,
      startedAt,
    });

    if (videos.length >= maxVideos || (stopAfterFirstUsablePage && videos.length > 0)) {
      break;
    }
  }

  return { videos, page, playlistTitle, playlistEditable, hadVideoCandidates };
}

export async function syncWatchLaterQuick(
  onProgress: ProgressReporter | undefined,
  options: SyncOptions,
): Promise<{ freshCount: number; totalCached: number }> {
  const startedAt = Date.now();
  if (options.signal.aborted) {
    throw new Error('Sync aborted before fetch');
  }

  await reportProgress(onProgress, {
    type: 'quick',
    phase: 'fetching',
    fetched: 0,
    total: QUICK_SYNC_VIDEO_LIMIT,
    page: 1,
    startedAt,
  });

  const { session, settings } = options;
  const [sapisidCookie, oldCache, meta] = await Promise.all([
    buildSapisidCookie(),
    loadCachedVideos(session.dataSyncId),
    loadSyncMeta(session.dataSyncId, settings.playlistId),
  ]);

  const client = await createWatchLaterClient(
    sapisidCookie,
    session,
    settings.playlistId,
    options.signal,
  );

  const { videos, page, playlistTitle, playlistEditable } = await collectVideos(
    client,
    settings.playlistId,
    QUICK_SYNC_VIDEO_LIMIT,
    'quick',
    startedAt,
    onProgress,
    oldCache.length === 0,
  );

  if (options.signal.aborted) {
    throw new Error('Sync aborted after fetch');
  }

  const nextCache = mergeByIdAnchor(videos, oldCache);
  await reportProgress(onProgress, {
    type: 'quick',
    phase: 'saving',
    fetched: videos.length,
    total: QUICK_SYNC_VIDEO_LIMIT,
    page,
    startedAt,
  });

  if (options.signal.aborted) {
    throw new Error('Sync aborted before save');
  }

  const syncedPlaylistEditable = playlistEditable ?? meta.syncedPlaylistEditable;
  await saveSyncResult(nextCache, {
    ...meta,
    lastQuickSyncTime: Date.now(),
    cachedVideoCount: nextCache.length,
    syncedPlaylistId: meta.syncedPlaylistId,
    syncedPlaylistTitle: playlistTitle ?? meta.syncedPlaylistTitle,
    ...(syncedPlaylistEditable !== undefined ? { syncedPlaylistEditable } : {}),
  }, session.dataSyncId);

  return {
    freshCount: videos.length,
    totalCached: nextCache.length,
  };
}

/**
 * Builds a fresh SyncMeta for a completed full sync.
 *
 * Write a fresh record so retired metadata fields disappear on the next successful full sync.
 * Full sync refreshes the quick-sync prefix while rebuilding the cache, so both timestamps advance.
 */
export function buildFullSyncMeta(
  meta: SyncMeta,
  videoCount: number,
  playlistId: string,
  playlistTitle?: string,
  now: number = Date.now(),
  playlistEditable?: boolean,
): SyncMeta {
  const syncedPlaylistEditable =
    playlistEditable ?? (playlistId === meta.syncedPlaylistId ? meta.syncedPlaylistEditable : undefined);
  return {
    lastQuickSyncTime: now,
    lastFullSyncTime: now,
    cachedVideoCount: videoCount,
    fullSyncFailureCount: 0,
    syncedPlaylistId: playlistId,
    syncedPlaylistTitle:
      playlistTitle ?? (playlistId === meta.syncedPlaylistId ? meta.syncedPlaylistTitle : undefined),
    ...(syncedPlaylistEditable !== undefined ? { syncedPlaylistEditable } : {}),
  };
}

// WHY: YouTube continuation tokens expire and return 400 Bad Request when stale.
// Retries cannot resume mid-pagination, so full sync always fetches fresh from page 1.
export async function syncWatchLaterFull(
  maxVideos: number,
  onProgress: ProgressReporter | undefined,
  options: SyncOptions,
): Promise<{ videoCount: number }> {
  return withKeepalive(async () => {
    const startedAt = Date.now();
    if (options.signal.aborted) {
      throw new Error('Sync aborted before full fetch');
    }

    await reportProgress(onProgress, {
      type: 'full',
      phase: 'fetching',
      fetched: 0,
      total: maxVideos,
      page: 0,
      startedAt,
    });

    const { session, settings } = options;
    const [sapisidCookie, meta] = await Promise.all([
      buildSapisidCookie(),
      loadSyncMeta(session.dataSyncId, settings.playlistId),
    ]);

    // Browser HTTP cache absorbs repeated checks within max-age; always refresh before full sync so retries can pick up fixes.
    await fetchRemoteConfig().catch((err) => {
      logger.warn('[syncWatchLaterFull] Remote config pre-fetch failed, continuing:', err);
    });

    const client = await createWatchLaterClient(
      sapisidCookie,
      session,
      settings.playlistId,
      options.signal,
    );

    const { videos, page, playlistTitle, playlistEditable, hadVideoCandidates } = await collectVideos(
      client,
      settings.playlistId,
      maxVideos,
      'full',
      startedAt,
      onProgress
    );

    if (options.signal.aborted) {
      throw new Error('Sync aborted during full fetch');
    }

    await reportProgress(onProgress, {
      type: 'full',
      phase: 'saving',
      fetched: videos.length,
      total: maxVideos,
      page,
      startedAt,
    });

    if (options.signal.aborted) {
      throw new Error('Sync aborted before saving full cache');
    }

    if (hadVideoCandidates && videos.length === 0) {
      bgLogger.warn('Playlist', 'Full sync could not map any of the playlist video candidates.');
    }

    await saveSyncResult(
      videos,
      buildFullSyncMeta(meta, videos.length, settings.playlistId, playlistTitle, undefined, playlistEditable),
      session.dataSyncId,
    );
    return { videoCount: videos.length };
  });
}
