/** Sync engine for fetching and safely caching the Watch Later playlist. */

import { ClientType, Innertube, Log, Constants } from 'youtubei.js/web';
import type { CachedVideo, SessionInfo, SyncMeta, SyncProgress, SyncType } from '../../shared/types';
import {
  loadCachedVideos,
  loadSessionInfo,
  loadSettings,
  loadSyncMeta,
  saveSyncResult,
} from '../../shared/storage';
import { logger } from '../../shared/logger';
import type { AppSettings } from '../../shared/schemas';
import { mapPageVideos } from './videoMapper';

import { InnertubeStorageCache } from './innertubeCache';

const QUICK_SYNC_PAGE_SIZE = 20;
const KEEPALIVE_INTERVAL_MS = 20_000;

type ProgressReporter = (progress: SyncProgress) => void | Promise<void>;

interface FullSyncOutcome {
  videoCount: number;
}

interface FetchContext {
  sapisidCookie: string;
  sessionInfo: SessionInfo;
  settings: AppSettings;
}

interface FetchPlaylistOptions {
  type: SyncType;
  onProgress?: ProgressReporter;
  startedAt?: number;
}

interface FetchPlaylistResult {
  videos: CachedVideo[];
  page: number;
  /** Set when the fetch stopped early; `videos` still holds whatever was fetched so far. */
  error?: Error;
}

const SAPISID_COOKIE_CANDIDATES = [
  '__Secure-3PAPISID',
  '__Secure-1PAPISID',
  '__Secure-PAPISID',
  'SAPISID',
  'APISID',
] as const;

/**
 * Fetches the SAPISID cookie (or modern __Secure-* variants) needed by youtubei.js
 * to compute `Authorization: SAPISIDHASH`. The browser's cookie jar delivers
 * the full session (SID, HSID, SSID, etc.) via `credentials: 'include'`.
 *
 * WHY not getAll: (1) SAPISID is the only cookie the library reads from the
 * string — everything else was forwarded as a `Cookie:` header, which is a
 * forbidden request-header in browser `fetch()` and gets silently stripped.
 * (2) Avoids holding all session tokens in service-worker memory.
 */
export async function buildSapisidCookie(): Promise<string> {
  for (const name of SAPISID_COOKIE_CANDIDATES) {
    const cookie = await chrome.cookies.get({
      url: 'https://www.youtube.com',
      name,
    });
    if (cookie?.value) {
      return `SAPISID=${cookie.value}`;
    }
  }

  try {
    const cookies = await chrome.cookies.getAll({ domain: 'youtube.com' });
    for (const name of SAPISID_COOKIE_CANDIDATES) {
      const match = cookies.find((c) => c.name === name);
      if (match?.value) {
        return `SAPISID=${match.value}`;
      }
    }
  } catch (err) {
    logger.debug('Cookie domain search fallback failed:', err);
  }

  return '';
}

async function getFetchContext(): Promise<FetchContext> {
  const [sapisidCookie, sessionInfo, settings] = await Promise.all([
    buildSapisidCookie(),
    loadSessionInfo(),
    loadSettings(),
  ]);
  return { sapisidCookie, sessionInfo, settings };
}

let innertubeOverridesApplied = false;

function applyInnertubeOverrides(): void {
  if (innertubeOverridesApplied) return;
  innertubeOverridesApplied = true;
  Log.setLevel(Log.Level.WARNING);
  (Constants.CLIENTS.MWEB as { VERSION: string }).VERSION = '2.20260821.00.00';
}

const innertubeCache = new InnertubeStorageCache();

/**
 * Creates an authenticated Innertube client.
 *
 * Auth flow: youtubei.js extracts SAPISID from the cookie string, computes
 * `Authorization: SAPISIDHASH <ts>_<sha1>`, and sets `X-Goog-Authuser` /
 * `X-Goog-PageId` headers internally. Session cookies reach YouTube via the
 * browser's cookie jar (`credentials: 'include'`, also set by the library).
 *
 * The custom fetch wrapper only adds headers the library doesn't set in a
 * browser context: Origin, Referer, X-Origin, X-Youtube-Bootstrap-Logged-In.
 */
async function createClient(
  sapisidCookie: string,
  sessionInfo: SessionInfo,
  clientType: ClientType,
  playlistId: string,
): Promise<Innertube> {
  applyInnertubeOverrides();
  return Innertube.create({
    retrieve_player: false,
    retrieve_innertube_config: false,
    cache: innertubeCache,
    enable_session_cache: true,
    client_type: clientType,
    cookie: sapisidCookie,
    account_index: sessionInfo.sessionIndex,
    on_behalf_of_user: sessionInfo.delegatedSessionId,
    fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
      // Library already sets: Authorization (SAPISIDHASH), X-Goog-Authuser,
      // X-Goog-PageId, credentials:'include'. We only add browser-context
      // headers that the library skips (it only sets Origin on server-side).
      const headers = new Headers(init?.headers);
      headers.set('Origin', 'https://www.youtube.com');
      headers.set('Referer', `https://www.youtube.com/playlist?list=${playlistId}`);
      headers.set('X-Origin', 'https://www.youtube.com');
      headers.set('X-Youtube-Bootstrap-Logged-In', 'true');

      const urlStr = typeof input === 'string' ? input : (input instanceof URL ? input.href : input.url);
      try {
        const response = await fetch(input, { ...init, headers });
        if (!response.ok) {
          logger.warn(`API responded with ${response.status} ${response.statusText} for ${urlStr.split('?')[0]}`);
        }
        return response;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        logger.error(`Network error for ${urlStr.split('?')[0]}:`, err);
        throw new Error(`Network fetch failed (${urlStr.split('?')[0]}): ${msg}`);
      }
    },
  });
}

/**
 * Reconciles a fresh prefix with the old cache using ID-anchored merging.
 *
 * Finds the first video in `oldCache` that also exists in the fresh prefix
 * (using setVideoId if available, falling back to id). Everything in `oldCache`
 * from that anchor position onward — minus any video already in the fresh prefix
 * — is appended as the tail.
 *
 * WHY findIndex (first match) not findLastIndex (last match): using the last
 * match is catastrophic when a video is moved from deep in the old cache to the
 * top of the playlist. findIndex anchors on the earliest stable boundary, and the
 * subsequent filter() step removes any fresh videos that also appear deeper in
 * oldCache, preventing duplicates.
 *
 * Trade-off: a video deleted from *within* the fresh window but positioned in
 * oldCache after the anchor will temporarily remain in the tail as a "ghost"
 * until the next full sync removes it authoritatively.
 *
 * Falls back to positional merge when no anchor is found (complete reorder or
 * all-new content). This is no worse than the previous positional-only behaviour
 * and avoids silently discarding the entire cached tail.
 */
export function mergeByIdAnchor(
  freshVideos: CachedVideo[],
  oldCache: CachedVideo[],
): CachedVideo[] {
  if (oldCache.length === 0) return freshVideos;
  if (freshVideos.length === 0) return oldCache;

  const getId = (v: CachedVideo): string => v.setVideoId ?? v.id;
  const freshIds = new Set(freshVideos.map(getId));

  const anchorIdx = oldCache.findIndex((v) => freshIds.has(getId(v)));

  if (anchorIdx === -1) {
    // No overlap — complete reorder or entirely new content.
    // Positional fallback: no worse than previous behaviour;
    // next full sync will produce an authoritative result.
    return [...freshVideos, ...oldCache.slice(freshVideos.length)];
  }

  const tail = oldCache
    .slice(anchorIdx)
    .filter((v) => !freshIds.has(getId(v)));

  return [...freshVideos, ...tail];
}

async function reportProgress(
  onProgress: ProgressReporter | undefined,
  progress: SyncProgress,
): Promise<void> {
  if (onProgress) {
    await onProgress(progress);
  }
}

/**
 * Fetches up to `maxVideos` from a playlist, paging through continuations.
 * Used for both quick sync (single page, small maxVideos) and full sync
 * (many pages). Never throws — a mid-fetch failure is reported via
 * `result.error` alongside whatever videos were already collected, so the
 * caller decides how to handle a partial result.
 */
export async function fetchPaginatedPlaylist(
  client: Innertube,
  playlistId: string,
  maxVideos: number,
  options: FetchPlaylistOptions,
): Promise<FetchPlaylistResult> {
  const { type, onProgress, startedAt = Date.now() } = options;
  const videos: CachedVideo[] = [];
  let page = 1;

  try {
    let playlist = await client.getPlaylist(playlistId);
    logger.debug(`[fetchPaginatedPlaylist] playlist for "${playlistId}":`, playlist);

    while (videos.length < maxVideos) {
      const pageVideos = mapPageVideos(playlist, playlistId);
      const remainingSlots = maxVideos - videos.length;
      videos.push(...pageVideos.slice(0, remainingSlots));

      await reportProgress(onProgress, {
        type,
        phase: 'fetching',
        fetched: videos.length,
        total: maxVideos,
        page,
        startedAt,
      });

      if (videos.length >= maxVideos || !playlist.has_continuation) {
        break;
      }

      playlist = await playlist.getContinuation();
      page += 1;
    }
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error));
    return { videos, page, error: err };
  }

  return { videos, page };
}

async function withKeepalive<T>(fn: () => Promise<T>): Promise<T> {
  // WHY API heartbeat over offscreen documents: full sync is bounded to a few
  // minutes, so a lightweight Chrome API call is enough to reset MV3 idle time.
  const intervalId: ReturnType<typeof setInterval> = setInterval(() => {
    chrome.runtime.getPlatformInfo(() => { });
  }, KEEPALIVE_INTERVAL_MS);

  try {
    return await fn();
  } finally {
    clearInterval(intervalId);
  }
}

export async function syncWatchLaterQuick(
  onProgress?: ProgressReporter,
  options?: { signal?: AbortSignal; epoch?: number },
): Promise<{ freshCount: number; totalCached: number }> {
  const startedAt = Date.now();
  if (options?.signal?.aborted) {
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

  const { sapisidCookie, sessionInfo, settings } = await getFetchContext();
  const client = await createClient(sapisidCookie, sessionInfo, ClientType.MWEB, settings.playlistId);
  const result = await fetchPaginatedPlaylist(client, settings.playlistId, QUICK_SYNC_PAGE_SIZE, {
    type: 'quick',
    onProgress,
    startedAt,
  });

  if (options?.signal?.aborted) {
    throw new Error('Sync aborted after fetch');
  }

  if (result.error) {
    throw result.error;
  }

  const oldCache = await loadCachedVideos();
  const nextCache = mergeByIdAnchor(result.videos, oldCache);
  const meta = await loadSyncMeta();

  await reportProgress(onProgress, {
    type: 'quick',
    phase: 'saving',
    fetched: result.videos.length,
    total: QUICK_SYNC_PAGE_SIZE,
    page: result.page,
    startedAt,
  });

  if (options?.signal?.aborted) {
    throw new Error('Sync aborted before save');
  }

  await saveSyncResult(nextCache, {
    ...meta,
    lastQuickSyncTime: Date.now(),
    cachedVideoCount: nextCache.length,
  });

  return {
    freshCount: result.videos.length,
    totalCached: nextCache.length,
  };
}

/**
 * Builds a fresh SyncMeta for a completed full sync.
 *
 * WHY explicit field enumeration instead of spread: avoids propagating stale
 * fields (sortOrder, partial, partialCount) from existing storage into the new
 * record. Users upgrading from older extension versions will have those fields
 * in chrome.storage.local; this function acts as a migration by simply not
 * copying them forward.
 */
function buildFullSyncMeta(meta: SyncMeta, videoCount: number): SyncMeta {
  return {
    lastQuickSyncTime: meta.lastQuickSyncTime,
    lastFullSyncTime: Date.now(),
    cachedVideoCount: videoCount,
    fullSyncFailureCount: 0,
  };
}

export async function syncWatchLaterFull(
  maxVideos: number,
  onProgress?: ProgressReporter,
  options?: { signal?: AbortSignal; epoch?: number },
): Promise<FullSyncOutcome> {
  return withKeepalive(async () => {
    const startedAt = Date.now();
    if (options?.signal?.aborted) {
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

    const { sapisidCookie, sessionInfo, settings } = await getFetchContext();

    const client = await createClient(sapisidCookie, sessionInfo, ClientType.MWEB, settings.playlistId);
    const result = await fetchPaginatedPlaylist(client, settings.playlistId, maxVideos, {
      type: 'full',
      onProgress,
      startedAt,
    });

    if (options?.signal?.aborted) {
      throw new Error('Sync aborted during full fetch');
    }

    if (result.error) {
      // All-or-nothing: leave cachedVideos untouched, let the caller record the failure.
      throw result.error;
    }

    await reportProgress(onProgress, {
      type: 'full',
      phase: 'saving',
      fetched: result.videos.length,
      total: maxVideos,
      page: result.page,
      startedAt,
    });

    if (options?.signal?.aborted) {
      throw new Error('Sync aborted before saving full cache');
    }

    // WHY loadSyncMeta here (after fetch): reads the freshest metadata
    // immediately before writing, minimising the stale-read window.
    const previousMeta = await loadSyncMeta();
    await saveSyncResult(result.videos, buildFullSyncMeta(previousMeta, result.videos.length));
    return { videoCount: result.videos.length };
  });
}
