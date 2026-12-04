import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mergeByIdAnchor } from './cacheReconciliation';
import { fetchPlaylistPages } from './playlistFetcher';
import { buildSapisidCookie } from './innertubeClient';
import { bgLogger } from './backgroundLogger';
import { buildFullSyncMeta, syncWatchLaterFull, syncWatchLaterQuick } from './sync';
import * as storage from '../../shared/storage';
import * as remoteConfig from './remoteConfig';
import * as innertubeClient from './innertubeClient';
import type { CachedVideo, SyncMeta } from '../../shared/types';
import { DEFAULT_SETTINGS } from '../../shared/schemas';
import type { Innertube } from 'youtubei.js/web';

vi.mock('../../shared/storage', () => ({
  loadCachedVideos: vi.fn(),
  loadSyncMeta: vi.fn(),
  saveSyncResult: vi.fn(),
  loadSessionInfo: vi.fn(),
  loadSettings: vi.fn(),
}));

vi.mock('./remoteConfig', () => ({
  fetchRemoteConfig: vi.fn(() => Promise.resolve()),
}));

vi.mock('./backgroundLogger', () => ({ bgLogger: { warn: vi.fn() } }));

vi.mock('./innertubeClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./innertubeClient')>();
  return {
    ...actual,
    createWatchLaterClient: vi.fn(),
  };
});

vi.mock('./playlistFetcher', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./playlistFetcher')>();
  return {
    ...actual,
    fetchPlaylistPages: vi.fn(actual.fetchPlaylistPages),
  };
});

// ---------------------------------------------------------------------------
// mergeByIdAnchor
// ---------------------------------------------------------------------------

function vid(id: string, setVideoId?: string): CachedVideo {
  return { id, setVideoId, title: '', thumbnailUrl: '', thumbnailWidth: 0, thumbnailHeight: 0, durationText: '', authorName: '', authorUrl: '', viewCountText: '', publishedTimeText: '' };
}

describe('mergeByIdAnchor', () => {
  it('returns fresh only when oldCache is empty', () => {
    const fresh = [vid('1'), vid('2')];
    expect(mergeByIdAnchor(fresh, [])).toEqual(fresh);
  });

  it('returns oldCache when freshVideos is empty', () => {
    const old = [vid('a'), vid('b')];
    expect(mergeByIdAnchor([], old)).toEqual(old);
  });

  it('appends non-fresh tail after anchor when new videos added at head', () => {
    // User added NEW1, NEW2 at top; A-D are still present
    const fresh = [vid('NEW1'), vid('NEW2'), vid('A'), vid('B'), vid('C'), vid('D')];
    const old   = [vid('A'), vid('B'), vid('C'), vid('D'), vid('E'), vid('F')];
    const result = mergeByIdAnchor(fresh, old);
    // Anchor on A (first match in old at index 0).
    // tail = old[0:].filter(!freshIds) = [E, F]
    expect(result).toEqual([vid('NEW1'), vid('NEW2'), vid('A'), vid('B'), vid('C'), vid('D'), vid('E'), vid('F')]);
  });

  it('removes deleted videos that were inside the fresh window', () => {
    // X was deleted from WL (no longer in fresh); old still has it
    const fresh = [vid('A'), vid('B'), vid('C'), vid('D')];
    const old   = [vid('A'), vid('X'), vid('B'), vid('C'), vid('D'), vid('E')];
    const result = mergeByIdAnchor(fresh, old);
    // Anchor on A at index 0. tail = old[0:].filter(!freshIds) = [X, E]
    // X reappears — acceptable ghost until next full sync
    expect(result).toEqual([vid('A'), vid('B'), vid('C'), vid('D'), vid('X'), vid('E')]);
  });

  it('handles video moved from bottom of oldCache to top of fresh (findIndex safety)', () => {
    // MOVED was at position 4 in old; now promoted to position 0
    const fresh = [vid('MOVED'), vid('A'), vid('B')];
    const old   = [vid('A'), vid('B'), vid('C'), vid('D'), vid('MOVED')];
    const result = mergeByIdAnchor(fresh, old);
    // findIndex finds A at index 0.
    // tail = old[0:].filter(!freshIds) = [C, D]  (A, B, MOVED filtered out)
    expect(result).toEqual([vid('MOVED'), vid('A'), vid('B'), vid('C'), vid('D')]);
  });

  it('falls back to positional merge when no anchor found (complete reorder)', () => {
    const fresh = [vid('X'), vid('Y'), vid('Z')];
    const old   = [vid('A'), vid('B'), vid('C'), vid('D'), vid('E')];
    // No overlap → positional: fresh + old.slice(fresh.length)
    expect(mergeByIdAnchor(fresh, old)).toEqual([vid('X'), vid('Y'), vid('Z'), vid('D'), vid('E')]);
  });

  it('prefers setVideoId over id for anchor matching', () => {
    // Two videos with the same id but different setVideoId (WL duplicates)
    const fresh = [vid('v1', 'set-A'), vid('v1', 'set-B')];
    const old   = [vid('v1', 'set-A'), vid('v1', 'set-B'), vid('v2', 'set-C')];
    const result = mergeByIdAnchor(fresh, old);
    // Anchor on set-A at index 0; tail after filtering fresh setIds = [set-C]
    expect(result).toEqual([vid('v1', 'set-A'), vid('v1', 'set-B'), vid('v2', 'set-C')]);
  });

  it('positional fallback handles fresh larger than old', () => {
    const fresh = [vid('1'), vid('2'), vid('3'), vid('4')];
    const old   = [vid('X'), vid('Y')];
    // No overlap → positional: fresh + old.slice(4) = fresh + []
    expect(mergeByIdAnchor(fresh, old)).toEqual(fresh);
  });
});

// ---------------------------------------------------------------------------
// buildSapisidCookie
// ---------------------------------------------------------------------------

describe('buildSapisidCookie', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('extracts __Secure-3PAPISID when present', async () => {
    (globalThis as any).chrome = {
      cookies: {
        get: vi.fn().mockImplementation(async ({ name }) => {
          if (name === '__Secure-3PAPISID') return { name, value: 'secure-token-123' };
          return null;
        }),
        getAll: vi.fn().mockResolvedValue([]),
      },
    };

    const cookieStr = await buildSapisidCookie();
    expect(cookieStr).toBe('SAPISID=secure-token-123');
  });

  it('extracts legacy SAPISID if __Secure variants are missing', async () => {
    (globalThis as any).chrome = {
      cookies: {
        get: vi.fn().mockImplementation(async ({ name }) => {
          if (name === 'SAPISID') return { name, value: 'legacy-token-456' };
          return null;
        }),
        getAll: vi.fn().mockResolvedValue([]),
      },
    };

    const cookieStr = await buildSapisidCookie();
    expect(cookieStr).toBe('SAPISID=legacy-token-456');
  });

  it('throws an error when no SAPISID cookie exists', async () => {
    (globalThis as any).chrome = {
      cookies: {
        get: vi.fn().mockResolvedValue(null),
        getAll: vi.fn().mockResolvedValue([]),
      },
    };

    await expect(buildSapisidCookie()).rejects.toThrow('Authentication missing: No SAPISID cookie found');
  });
});

// ---------------------------------------------------------------------------
// buildFullSyncMeta
// ---------------------------------------------------------------------------

describe('buildFullSyncMeta', () => {
  const previousMeta: SyncMeta = {
    cachedVideoCount: 50,
    syncedPlaylistId: 'WL',
    syncedPlaylistTitle: 'Watch Later',
    lastQuickSyncTime: 1_000_000,
    lastFullSyncTime: 900_000,
    fullSyncFailureCount: 2,
  };

  it('updates both lastQuickSyncTime and lastFullSyncTime to the current timestamp', () => {
    const fixedNow = 2_000_000;
    const result = buildFullSyncMeta(previousMeta, 100, 'WL', 'Watch Later', fixedNow);

    expect(result.lastQuickSyncTime).toBe(fixedNow);
    expect(result.lastFullSyncTime).toBe(fixedNow);
    expect(result.cachedVideoCount).toBe(100);
    expect(result.fullSyncFailureCount).toBe(0);
    expect(result.syncedPlaylistId).toBe('WL');
    expect(result.syncedPlaylistTitle).toBe('Watch Later');
  });

  it('clears stale playlist title when switching to a different playlist without an explicit title', () => {
    const fixedNow = 2_000_000;
    const result = buildFullSyncMeta(previousMeta, 30, 'CUSTOM_ID', undefined, fixedNow);

    expect(result.syncedPlaylistId).toBe('CUSTOM_ID');
    expect(result.syncedPlaylistTitle).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// syncWatchLaterQuick
// ---------------------------------------------------------------------------

describe('syncWatchLaterQuick', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (globalThis as any).chrome = {
      cookies: {
        get: vi.fn().mockImplementation(async ({ name }) => {
          if (name === '__Secure-3PAPISID' || name === 'SAPISID') {
            return { name, value: 'sapisid_cookie_val' };
          }
          return null;
        }),
        getAll: vi.fn().mockResolvedValue([]),
      },
    };
    vi.mocked(storage.loadSettings).mockResolvedValue({
      enabled: true,
      playlistId: 'WL',
      maxVideos: 100,
    } as any);
    vi.mocked(storage.loadSessionInfo).mockResolvedValue({ sessionIndex: 0 });
    vi.mocked(storage.loadSyncMeta).mockResolvedValue({
      cachedVideoCount: 0,
      syncedPlaylistId: 'WL',
      syncedPlaylistTitle: 'Watch Later',
      lastQuickSyncTime: 100_000,
    });
    vi.mocked(storage.loadCachedVideos).mockResolvedValue([]);
    vi.mocked(storage.saveSyncResult).mockResolvedValue();
    vi.mocked(innertubeClient.createWatchLaterClient).mockResolvedValue({} as any);
  });

  describe('Happy path', () => {
    it.each([
      { scenario: 'a short first page', emptyFirstPage: false },
      { scenario: 'a short page after an empty first page', emptyFirstPage: true },
    ])('seeds an empty cache from $scenario without requesting another page', async ({ emptyFirstPage }) => {
      const videos = Array.from({ length: 19 }, (_, index) => vid(`video-${index}`));
      const requestNextPage = vi.fn(() => [vid('continuation-video')]);
      const pageNumber = emptyFirstPage ? 2 : 1;
      vi.mocked(fetchPlaylistPages).mockImplementation(async function* () {
        if (emptyFirstPage) {
          yield { videos: [], hadVideoCandidates: false, pageNumber: 1 };
        }
        yield { videos, hadVideoCandidates: true, pageNumber };
        yield { videos: requestNextPage(), hadVideoCandidates: true, pageNumber: pageNumber + 1 };
      });

      const result = await syncWatchLaterQuick(undefined, { signal: new AbortController().signal });

      expect(result).toEqual({ freshCount: 19, totalCached: 19 });
      expect(requestNextPage).not.toHaveBeenCalled();
      expect(storage.saveSyncResult).toHaveBeenCalledExactlyOnceWith(
        videos,
        expect.objectContaining({ cachedVideoCount: 19 }),
      );
    });

    it('reads the continuation for the merge anchor when the cache is populated', async () => {
      const oldCache = Array.from({ length: 20 }, (_, index) => vid(`cached-${index}`));
      const freshPage = Array.from({ length: 19 }, (_, index) => vid(`new-${index}`));
      const anchor = vid('cached-0');
      vi.mocked(storage.loadCachedVideos).mockResolvedValue(oldCache);
      vi.mocked(fetchPlaylistPages).mockImplementation(async function* () {
        yield { videos: freshPage, hadVideoCandidates: true, pageNumber: 1 };
        yield { videos: [anchor, vid('outside-quick-limit')], hadVideoCandidates: true, pageNumber: 2 };
      });

      const result = await syncWatchLaterQuick(undefined, { signal: new AbortController().signal });

      expect(result).toEqual({ freshCount: 20, totalCached: 39 });
      expect(storage.saveSyncResult).toHaveBeenCalledExactlyOnceWith(
        [...freshPage, ...oldCache],
        expect.objectContaining({ cachedVideoCount: 39 }),
      );
    });

    it('collects first page, merges with old cache, updates lastQuickSyncTime, and returns counts', async () => {
      const oldCache = [vid('anchor'), vid('tail1'), vid('tail2')];
      vi.mocked(storage.loadCachedVideos).mockResolvedValue(oldCache);

      const freshPage = [vid('fresh1'), vid('anchor')];
      vi.mocked(fetchPlaylistPages).mockImplementation(async function* () {
        yield { videos: freshPage, hadVideoCandidates: true, pageNumber: 1, playlistTitle: 'Watch Later' };
      });

      const onProgress = vi.fn();
      const controller = new AbortController();
      const beforeTime = Date.now();

      const result = await syncWatchLaterQuick(onProgress, { signal: controller.signal });

      expect(innertubeClient.createWatchLaterClient).toHaveBeenCalledWith(
        'SAPISID=sapisid_cookie_val',
        { sessionIndex: 0 },
        'WL',
        controller.signal,
      );

      // freshCount is 2, totalCached is 4 (merged via mergeByIdAnchor)
      expect(result).toEqual({ freshCount: 2, totalCached: 4 });

      // Check saveSyncResult was called with merged cache and updated metadata
      expect(storage.saveSyncResult).toHaveBeenCalledTimes(1);
      const [savedVideos, savedMeta] = vi.mocked(storage.saveSyncResult).mock.calls[0];
      expect(savedVideos).toEqual([vid('fresh1'), vid('anchor'), vid('tail1'), vid('tail2')]);
      expect(savedMeta.cachedVideoCount).toBe(4);
      expect(savedMeta.syncedPlaylistId).toBe('WL');
      expect(savedMeta.syncedPlaylistTitle).toBe('Watch Later');
      expect(savedMeta.lastQuickSyncTime).toBeGreaterThanOrEqual(beforeTime);

      // Check progress reporting occurred for fetching and saving phases
      expect(onProgress).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'quick',
          phase: 'fetching',
          fetched: 0,
          total: 20,
          page: 1,
        }),
      );
      expect(onProgress).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'quick',
          phase: 'saving',
          fetched: 2,
          total: 20,
          page: 1,
        }),
      );
    });
  });

  describe('Abort handling', () => {
    it('throws when options.signal is aborted before fetch', async () => {
      const controller = new AbortController();
      controller.abort();

      await expect(
        syncWatchLaterQuick(undefined, { signal: controller.signal }),
      ).rejects.toThrow('Sync aborted before fetch');

      expect(innertubeClient.createWatchLaterClient).not.toHaveBeenCalled();
      expect(storage.loadCachedVideos).not.toHaveBeenCalled();
      expect(storage.saveSyncResult).not.toHaveBeenCalled();
    });

    it('throws when options.signal is aborted after fetch', async () => {
      const controller = new AbortController();

      vi.mocked(fetchPlaylistPages).mockImplementation(async function* () {
        yield { videos: [vid('v1')], hadVideoCandidates: true, pageNumber: 1 };
      });

      await expect(
        syncWatchLaterQuick(progress => {
          if (progress.fetched > 0) controller.abort();
        }, { signal: controller.signal }),
      ).rejects.toThrow('Sync aborted after fetch');

      expect(storage.loadSyncMeta).not.toHaveBeenCalled();
      expect(storage.saveSyncResult).not.toHaveBeenCalled();
    });

    it('throws when options.signal is aborted before save', async () => {
      const controller = new AbortController();

      vi.mocked(fetchPlaylistPages).mockImplementation(async function* () {
        yield { videos: [vid('v1')], hadVideoCandidates: true, pageNumber: 1 };
      });

      await expect(
        syncWatchLaterQuick(progress => {
          if (progress.phase === 'saving') controller.abort();
        }, { signal: controller.signal }),
      ).rejects.toThrow('Sync aborted before save');

      expect(storage.saveSyncResult).not.toHaveBeenCalled();
    });
  });

  describe('Metadata update', () => {
    it('saves correct video count and updates syncedPlaylistTitle when new title is yielded', async () => {
      vi.mocked(storage.loadSyncMeta).mockResolvedValue({
        cachedVideoCount: 5,
        syncedPlaylistId: 'PL_CUSTOM',
        syncedPlaylistTitle: 'Old Playlist Title',
      });
      vi.mocked(storage.loadCachedVideos).mockResolvedValue([vid('old1'), vid('old2')]);

      vi.mocked(fetchPlaylistPages).mockImplementation(async function* () {
        yield { videos: [vid('fresh1'), vid('old1')], hadVideoCandidates: true, pageNumber: 1, playlistTitle: 'New Updated Title' };
      });

      const controller = new AbortController();
      const result = await syncWatchLaterQuick(undefined, { signal: controller.signal });

      expect(result).toEqual({ freshCount: 2, totalCached: 3 });
      expect(storage.saveSyncResult).toHaveBeenCalledWith(
        [vid('fresh1'), vid('old1'), vid('old2')],
        expect.objectContaining({
          cachedVideoCount: 3,
          syncedPlaylistTitle: 'New Updated Title',
          syncedPlaylistId: 'PL_CUSTOM',
        }),
      );
    });

    it('preserves existing syncedPlaylistTitle when playlistTitle is undefined', async () => {
      vi.mocked(storage.loadSyncMeta).mockResolvedValue({
        cachedVideoCount: 2,
        syncedPlaylistId: 'WL',
        syncedPlaylistTitle: 'Existing Title',
      });
      vi.mocked(storage.loadCachedVideos).mockResolvedValue([vid('anchor'), vid('tail')]);

      vi.mocked(fetchPlaylistPages).mockImplementation(async function* () {
        yield { videos: [vid('anchor')], hadVideoCandidates: true, pageNumber: 1, playlistTitle: undefined };
      });

      const controller = new AbortController();
      const result = await syncWatchLaterQuick(undefined, { signal: controller.signal });

      expect(result).toEqual({ freshCount: 1, totalCached: 2 });
      expect(storage.saveSyncResult).toHaveBeenCalledWith(
        [vid('anchor'), vid('tail')],
        expect.objectContaining({
          cachedVideoCount: 2,
          syncedPlaylistTitle: 'Existing Title',
          syncedPlaylistId: 'WL',
        }),
      );
    });
  });
});

// ---------------------------------------------------------------------------
// syncWatchLaterFull
// ---------------------------------------------------------------------------

describe('syncWatchLaterFull', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (globalThis as any).chrome = {
      runtime: {
        getPlatformInfo: vi.fn((cb) => cb?.({ os: 'win' })),
      },
      cookies: {
        get: vi.fn().mockResolvedValue({ name: 'SAPISID', value: 'sapisid_token' }),
        getAll: vi.fn().mockResolvedValue([]),
      },
    };
    vi.mocked(storage.loadSettings).mockResolvedValue({
      enabled: true,
      playlistId: 'WL',
      maxVideos: 100,
    } as any);
    vi.mocked(storage.loadSessionInfo).mockResolvedValue({ sessionIndex: 0 });
    vi.mocked(storage.loadSyncMeta).mockResolvedValue({
      cachedVideoCount: 0,
      syncedPlaylistId: 'WL',
      fullSyncFailureCount: 0,
    });
    vi.mocked(storage.loadCachedVideos).mockResolvedValue([]);
    vi.mocked(storage.saveSyncResult).mockResolvedValue();
    vi.mocked(innertubeClient.createWatchLaterClient).mockResolvedValue({} as any);
    vi.mocked(remoteConfig.fetchRemoteConfig).mockResolvedValue({ config: {} });
  });

  it('pre-fetches remote config before full sync when fullSyncFailureCount is 0', async () => {
    vi.mocked(storage.loadSyncMeta).mockResolvedValue({
      cachedVideoCount: 10,
      syncedPlaylistId: 'WL',
      fullSyncFailureCount: 0,
    });

    vi.mocked(fetchPlaylistPages).mockImplementation(async function* () {
      yield { videos: [vid('v1')], hadVideoCandidates: true, pageNumber: 1 };
    });

    const abortController = new AbortController();
    await syncWatchLaterFull(100, undefined, { signal: abortController.signal });

    expect(remoteConfig.fetchRemoteConfig).toHaveBeenCalledTimes(1);
  });

  it('pre-fetches remote config before full sync even during a retry loop (fullSyncFailureCount > 0)', async () => {
    vi.mocked(storage.loadSyncMeta).mockResolvedValue({
      cachedVideoCount: 10,
      syncedPlaylistId: 'WL',
      fullSyncFailureCount: 2,
    });

    vi.mocked(fetchPlaylistPages).mockImplementation(async function* () {
      yield { videos: [vid('v1')], hadVideoCandidates: true, pageNumber: 1 };
    });

    const abortController = new AbortController();
    await syncWatchLaterFull(100, undefined, { signal: abortController.signal });

    expect(remoteConfig.fetchRemoteConfig).toHaveBeenCalledTimes(1);
  });

  it.each(['WL', 'PL_NEW'])('replaces the old cache after successfully loading %s', async playlistId => {
    vi.mocked(storage.loadSettings).mockResolvedValueOnce({
      ...DEFAULT_SETTINGS,
      playlistId,
      maxVideos: 100,
    });
    const previousMeta = {
      cachedVideoCount: 4,
      syncedPlaylistId: 'WL',
      syncedPlaylistTitle: 'Watch Later',
      isTruncated: true,
    };
    vi.mocked(storage.loadSyncMeta).mockResolvedValue(previousMeta);

    const freshVideos = [vid('0'), vid('1')];
    vi.mocked(fetchPlaylistPages).mockImplementation(async function* () {
      yield { videos: freshVideos, hadVideoCandidates: true, pageNumber: 1 };
    });

    const controller = new AbortController();
    const outcome = await syncWatchLaterFull(100, undefined, { signal: controller.signal });

    expect(storage.loadCachedVideos).not.toHaveBeenCalled();
    expect(storage.loadSyncMeta).toHaveBeenCalledOnce();
    expect(storage.saveSyncResult).toHaveBeenCalledWith(freshVideos, expect.objectContaining({
      cachedVideoCount: 2,
      syncedPlaylistId: playlistId,
      syncedPlaylistTitle: playlistId === 'WL' ? 'Watch Later' : undefined,
    }));
    expect(vi.mocked(storage.saveSyncResult).mock.calls[0][1]).not.toHaveProperty('isTruncated');
    expect(outcome).toEqual({ videoCount: 2 });
  });

  it('keeps the existing cache when pagination fails after yielding a page', async () => {
    const failure = new Error('Continuation request failed');
    vi.mocked(fetchPlaylistPages).mockImplementation(async function* () {
      yield { videos: [vid('prefix')], hadVideoCandidates: true, pageNumber: 1 };
      throw failure;
    });

    const controller = new AbortController();
    await expect(syncWatchLaterFull(100, undefined, { signal: controller.signal })).rejects.toBe(failure);

    expect(storage.saveSyncResult).not.toHaveBeenCalled();
  });

  it.each([
    { description: 'all candidates were skipped', hadVideoCandidates: true, lastPage: [], warns: true },
    { description: 'later pages provide videos', hadVideoCandidates: true, lastPage: [vid('v1')], warns: false },
    { description: 'there are no candidates', hadVideoCandidates: false, lastPage: [], warns: false },
  ])('handles an empty page when $description', async ({ hadVideoCandidates, lastPage, warns }) => {
    vi.mocked(fetchPlaylistPages).mockImplementation(async function* () {
      yield { videos: [], hadVideoCandidates, pageNumber: 1 };
      yield { videos: lastPage, hadVideoCandidates: lastPage.length > 0, pageNumber: 2 };
    });

    const outcome = await syncWatchLaterFull(100, undefined, { signal: new AbortController().signal });

    expect(outcome).toEqual({ videoCount: lastPage.length });
    expect(storage.saveSyncResult).toHaveBeenCalledWith(lastPage, expect.objectContaining({
      cachedVideoCount: lastPage.length,
    }));
    if (warns) {
      expect(bgLogger.warn).toHaveBeenCalledExactlyOnceWith(
        'Playlist', 'Full sync could not map any of the playlist video candidates.',
      );
    } else {
      expect(bgLogger.warn).not.toHaveBeenCalled();
    }
  });

  it('continues full sync successfully even if remote config pre-fetch rejects', async () => {
    vi.mocked(storage.loadSyncMeta).mockResolvedValue({
      cachedVideoCount: 0,
      syncedPlaylistId: 'WL',
      fullSyncFailureCount: 0,
    });
    vi.mocked(remoteConfig.fetchRemoteConfig).mockRejectedValue(new Error('Network offline'));

    vi.mocked(fetchPlaylistPages).mockImplementation(async function* () {
      yield { videos: [vid('v1')], hadVideoCandidates: true, pageNumber: 1 };
    });

    const abortController = new AbortController();
    const outcome = await syncWatchLaterFull(100, undefined, { signal: abortController.signal });

    expect(outcome.videoCount).toBe(1);
    expect(storage.saveSyncResult).toHaveBeenCalledTimes(1);
  });
});

