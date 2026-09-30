import {
  loadCachedVideos,
  loadSyncMeta,
  saveSyncResult,
  loadSessionInfo,
  loadSettings,
} from '../../shared/storage';
import type {
  SyncProgress,
  CachedVideo,
  SyncMeta,
  SyncType,
} from '../../shared/types';
import { buildSapisidCookie, createWatchLaterClient } from './innertubeClient';
import { fetchPlaylistPages } from './playlistFetcher';
import { mergeByIdAnchor } from './cacheReconciliation';
import { fetchRemoteConfig } from './remoteConfig';
import { logger } from '../../shared/logger';
import type { Innertube } from 'youtubei.js/web';

// MWEB returns 20 items per page with high-quality thumbnails (unlike WEB which returns 100 with lower quality).
const QUICK_SYNC_PAGE_SIZE = 20;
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

interface SyncOptions {
  signal: AbortSignal;
}

interface FullSyncOutcome {
  videoCount: number;
  isTruncated?: boolean;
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
  onProgress: ProgressReporter | undefined
): Promise<{ videos: CachedVideo[]; page: number; playlistTitle?: string; isTruncated?: boolean }> {
  const videos: CachedVideo[] = [];
  let page = 1;
  let playlistTitle: string | undefined;
  let isTruncated = false;

  for await (const pageData of fetchPlaylistPages(client, playlistId)) {
    if (!playlistTitle && pageData.playlistTitle) {
      playlistTitle = pageData.playlistTitle;
    }
    if (pageData.isTruncated) {
      isTruncated = true;
    }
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

    if (videos.length >= maxVideos) {
      break;
    }
  }

  return { videos, page, playlistTitle, isTruncated };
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
    total: QUICK_SYNC_PAGE_SIZE,
    page: 1,
    startedAt,
  });

  const [sapisidCookie, sessionInfo, settings] = await Promise.all([
    buildSapisidCookie(),
    loadSessionInfo(),
    loadSettings(),
  ]);

  const client = await createWatchLaterClient(
    sapisidCookie,
    sessionInfo,
    settings.playlistId,
    options.signal,
  );

  const { videos, page, playlistTitle } = await collectVideos(
    client,
    settings.playlistId,
    QUICK_SYNC_PAGE_SIZE,
    'quick',
    startedAt,
    onProgress
  );

  if (options.signal.aborted) {
    throw new Error('Sync aborted after fetch');
  }

  const oldCache = await loadCachedVideos();
  const nextCache = mergeByIdAnchor(videos, oldCache);
  const meta = await loadSyncMeta();

  await reportProgress(onProgress, {
    type: 'quick',
    phase: 'saving',
    fetched: videos.length,
    total: QUICK_SYNC_PAGE_SIZE,
    page,
    startedAt,
  });

  if (options.signal.aborted) {
    throw new Error('Sync aborted before save');
  }

  await saveSyncResult(nextCache, {
    ...meta,
    lastQuickSyncTime: Date.now(),
    cachedVideoCount: nextCache.length,
    syncedPlaylistId: meta.syncedPlaylistId,
    syncedPlaylistTitle: playlistTitle ?? meta.syncedPlaylistTitle,
  });

  return {
    freshCount: videos.length,
    totalCached: nextCache.length,
  };
}

/**
 * Builds a fresh SyncMeta for a completed full sync.
 *
 * WHY explicit field enumeration instead of spread: avoids propagating stale
 * fields (sortOrder, partial, partialCount) from existing storage into the new
 * record. Users upgrading from older extension versions will have those fields
 * WHY update lastQuickSyncTime: Full sync is a strict superset of quick sync,
 * fetching page 1 (the newest videos) plus all subsequent pages. Marking both
 * as fresh prevents confusing UI state ('Quick sync: 12m ago • Full sync: Just now').
 */
export function buildFullSyncMeta(
  meta: SyncMeta,
  videoCount: number,
  playlistId: string,
  playlistTitle?: string,
  now: number = Date.now(),
  isTruncated: boolean = false,
): SyncMeta {
  return {
    lastQuickSyncTime: now,
    lastFullSyncTime: now,
    cachedVideoCount: videoCount,
    fullSyncFailureCount: 0,
    syncedPlaylistId: playlistId,
    syncedPlaylistTitle:
      playlistTitle ?? (playlistId === meta.syncedPlaylistId ? meta.syncedPlaylistTitle : undefined),
    isTruncated,
  };
}

// WHY: YouTube continuation tokens expire and return 400 Bad Request when stale.
// Retries cannot resume mid-pagination, so full sync always fetches fresh from page 1.
export async function syncWatchLaterFull(
  maxVideos: number,
  onProgress: ProgressReporter | undefined,
  options: SyncOptions,
): Promise<FullSyncOutcome> {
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

    const [sapisidCookie, sessionInfo, settings, meta] = await Promise.all([
      buildSapisidCookie(),
      loadSessionInfo(),
      loadSettings(),
      loadSyncMeta(),
    ]);

    // Check remote config before full sync only if not in a transient retry loop
    if (!meta.fullSyncFailureCount) {
      await fetchRemoteConfig().catch((err) => {
        logger.warn('[syncWatchLaterFull] Remote config pre-fetch failed, continuing:', err);
      });
    }

    const client = await createWatchLaterClient(
      sapisidCookie,
      sessionInfo,
      settings.playlistId,
      options.signal,
    );

    const { videos, page, playlistTitle, isTruncated } = await collectVideos(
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

    // WHY loadSyncMeta here (after fetch): reads the freshest metadata
    // immediately before writing, minimising the stale-read window.
    const previousMeta = await loadSyncMeta();
    let finalVideos = videos;
    // CACHE RESCUE ON TRUNCATION:
    // If YouTube prematurely terminated pagination, merge the fresh prefix with the
    // existing cache to protect the user's library from being shrunken down to 20-40 videos.
    // Crucially, ONLY merge if the cache belongs to the SAME playlist: if the user switched
    // to a different playlist, old videos must never leak into the new playlist's cache.
    const isSamePlaylist = previousMeta.syncedPlaylistId === settings.playlistId;

    if (isTruncated) {
      if (isSamePlaylist && previousMeta.cachedVideoCount > videos.length) {
        logger.warn(
          `[syncWatchLaterFull] Full sync was truncated (${videos.length} valid videos processed vs ${previousMeta.cachedVideoCount} previously cached). Merging prefix to preserve cache.`,
        );
        const oldCache = await loadCachedVideos();
        finalVideos = mergeByIdAnchor(videos, oldCache);
      } else if (!isSamePlaylist) {
        logger.warn(
          `[syncWatchLaterFull] Full sync for new playlist ${settings.playlistId} was truncated (${videos.length} valid videos processed). Previous cache for ${previousMeta.syncedPlaylistId} not merged.`,
        );
      }
    }

    await saveSyncResult(
      finalVideos,
      buildFullSyncMeta(
        previousMeta,
        finalVideos.length,
        settings.playlistId,
        playlistTitle,
        Date.now(),
        Boolean(isTruncated),
      ),
    );
    return { videoCount: finalVideos.length, isTruncated: Boolean(isTruncated) };
  });
}
