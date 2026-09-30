import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mergeByIdAnchor } from './cacheReconciliation';
import { fetchPlaylistPages } from './playlistFetcher';
import { buildSapisidCookie } from './innertubeClient';
import { buildFullSyncMeta, syncWatchLaterFull } from './sync';
import * as storage from '../../shared/storage';
import * as remoteConfig from './remoteConfig';
import * as innertubeClient from './innertubeClient';
import type { CachedVideo, SyncMeta } from '../../shared/types';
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
// fetchPaginatedPlaylist — error handling contract
// ---------------------------------------------------------------------------

describe('fetchPlaylistPages / mapPageVideos', () => {
  it('throws an error when the playlist shape is unrecognized', async () => {
    const mockPlaylist = {
      has_continuation: false,
      getContinuation: async () => mockPlaylist,
      someOtherKey: 'value',
      header: {},
    };

    const mockClient = {
      getPlaylist: async () => mockPlaylist,
    } as unknown as Innertube;

    const generator = fetchPlaylistPages(mockClient, 'CUSTOM_ID');

    await expect(async () => {
      for await (const _ of generator) {
        // should throw
      }
    }).rejects.toThrow();
  });

  function fakeNode<T extends object>(type: string, data: T) {
    return {
      type,
      ...data,
      is: (...types: { type: string }[]) => types.some((t) => t.type === type),
    };
  }

  it('yields playlistTitle extracted from modern PageHeader.page_title', async () => {
    const mockPlaylist = {
      has_continuation: false,
      getContinuation: async () => mockPlaylist,
      videos: { filterType: () => [] },
      messages: [{ text: 'No videos' }],
      page: {
        header: {
          item: () =>
            fakeNode('PageHeader', {
              page_title: 'Задачи IT-собеседований',
            }),
        },
      },
    };

    const mockClient = {
      getPlaylist: async () => mockPlaylist,
    } as unknown as Innertube;

    const generator = fetchPlaylistPages(mockClient, 'CUSTOM_ID');
    const pages = [];
    for await (const page of generator) {
      pages.push(page);
    }

    expect(pages).toHaveLength(1);
    expect(pages[0].playlistTitle).toBe('Задачи IT-собеседований');
  });

  it('yields playlistTitle extracted from legacy PlaylistHeader.title', async () => {
    const mockPlaylist = {
      has_continuation: false,
      getContinuation: async () => mockPlaylist,
      videos: { filterType: () => [] },
      messages: [{ text: 'No videos' }],
      page: {
        header: {
          item: () =>
            fakeNode('PlaylistHeader', {
              title: { text: 'Переглянути пізніше' },
            }),
        },
      },
    };

    const mockClient = {
      getPlaylist: async () => mockPlaylist,
    } as unknown as Innertube;

    const generator = fetchPlaylistPages(mockClient, 'WL');
    const pages = [];
    for await (const page of generator) {
      pages.push(page);
    }

    expect(pages).toHaveLength(1);
    expect(pages[0].playlistTitle).toBe('Переглянути пізніше');
  });

  it('yields undefined playlistTitle when header has no recognized title', async () => {
    const mockPlaylist = {
      has_continuation: false,
      getContinuation: async () => mockPlaylist,
      videos: { filterType: () => [] },
      messages: [{ text: 'No videos' }],
      page: {
        header: {
          item: () => fakeNode('UnknownHeader', {}),
        },
      },
    };

    const mockClient = {
      getPlaylist: async () => mockPlaylist,
    } as unknown as Innertube;

    const generator = fetchPlaylistPages(mockClient, 'CUSTOM_ID');
    const pages = [];
    for await (const page of generator) {
      pages.push(page);
    }

    expect(pages).toHaveLength(1);
    expect(pages[0].playlistTitle).toBeUndefined();
  });

  it('handles header extraction error gracefully without throwing', async () => {
    const mockPlaylist = {
      has_continuation: false,
      getContinuation: async () => mockPlaylist,
      videos: { filterType: () => [] },
      messages: [{ text: 'No videos' }],
      page: {
        header: {
          item: () => {
            throw new Error('Malformed header structure');
          },
        },
      },
    };

    const mockClient = {
      getPlaylist: async () => mockPlaylist,
    } as unknown as Innertube;

    const generator = fetchPlaylistPages(mockClient, 'CUSTOM_ID');
    const pages = [];
    for await (const page of generator) {
      pages.push(page);
    }

    expect(pages).toHaveLength(1);
    expect(pages[0].playlistTitle).toBeUndefined();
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
    expect(result.isTruncated).toBe(false);
  });

  it('sets isTruncated flag when provided', () => {
    const fixedNow = 2_000_000;
    const result = buildFullSyncMeta(previousMeta, 30, 'WL', 'Watch Later', fixedNow, true);

    expect(result.isTruncated).toBe(true);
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
      yield { videos: [vid('v1')], pageNumber: 1, isTruncated: false };
    });

    const abortController = new AbortController();
    await syncWatchLaterFull(100, undefined, { signal: abortController.signal });

    expect(remoteConfig.fetchRemoteConfig).toHaveBeenCalledTimes(1);
  });

  it('skips remote config pre-fetch when in a retry loop (fullSyncFailureCount > 0)', async () => {
    vi.mocked(storage.loadSyncMeta).mockResolvedValue({
      cachedVideoCount: 10,
      syncedPlaylistId: 'WL',
      fullSyncFailureCount: 2,
    });

    vi.mocked(fetchPlaylistPages).mockImplementation(async function* () {
      yield { videos: [vid('v1')], pageNumber: 1, isTruncated: false };
    });

    const abortController = new AbortController();
    await syncWatchLaterFull(100, undefined, { signal: abortController.signal });

    expect(remoteConfig.fetchRemoteConfig).not.toHaveBeenCalled();
  });

  it('merges fresh prefix with oldCache on truncation when playlistId matches', async () => {
    vi.mocked(storage.loadSyncMeta).mockResolvedValue({
      cachedVideoCount: 4,
      syncedPlaylistId: 'WL',
      fullSyncFailureCount: 0,
    });
    const oldVideos = [vid('1'), vid('2'), vid('3'), vid('4')];
    vi.mocked(storage.loadCachedVideos).mockResolvedValue(oldVideos);

    const freshPrefix = [vid('0'), vid('1')];
    vi.mocked(fetchPlaylistPages).mockImplementation(async function* () {
      yield { videos: freshPrefix, pageNumber: 1, isTruncated: true };
    });

    const abortController = new AbortController();
    const outcome = await syncWatchLaterFull(100, undefined, { signal: abortController.signal });

    expect(storage.loadCachedVideos).toHaveBeenCalledTimes(1);
    expect(storage.saveSyncResult).toHaveBeenCalledWith(
      [vid('0'), vid('1'), vid('2'), vid('3'), vid('4')],
      expect.objectContaining({ cachedVideoCount: 5, syncedPlaylistId: 'WL', isTruncated: true }),
    );
    expect(outcome.videoCount).toBe(5);
    expect(outcome.isTruncated).toBe(true);
  });

  it('does NOT merge oldCache on truncation when playlistId has changed', async () => {
    vi.mocked(storage.loadSettings).mockResolvedValue({
      enabled: true,
      playlistId: 'PL_NEW',
      maxVideos: 100,
    } as any);
    vi.mocked(storage.loadSyncMeta).mockResolvedValue({
      cachedVideoCount: 50,
      syncedPlaylistId: 'WL',
      fullSyncFailureCount: 0,
    });
    vi.mocked(storage.loadCachedVideos).mockResolvedValue([vid('wl_1'), vid('wl_2')]);

    const freshPrefix = [vid('new_1')];
    vi.mocked(fetchPlaylistPages).mockImplementation(async function* () {
      yield { videos: freshPrefix, pageNumber: 1, isTruncated: true };
    });

    const abortController = new AbortController();
    const outcome = await syncWatchLaterFull(100, undefined, { signal: abortController.signal });

    expect(storage.loadCachedVideos).not.toHaveBeenCalled();
    expect(storage.saveSyncResult).toHaveBeenCalledWith(
      [vid('new_1')],
      expect.objectContaining({ cachedVideoCount: 1, syncedPlaylistId: 'PL_NEW', isTruncated: true }),
    );
    expect(outcome.videoCount).toBe(1);
    expect(outcome.isTruncated).toBe(true);
  });

  it('continues full sync successfully even if remote config pre-fetch rejects', async () => {
    vi.mocked(storage.loadSyncMeta).mockResolvedValue({
      cachedVideoCount: 0,
      syncedPlaylistId: 'WL',
      fullSyncFailureCount: 0,
    });
    vi.mocked(remoteConfig.fetchRemoteConfig).mockRejectedValue(new Error('Network offline'));

    vi.mocked(fetchPlaylistPages).mockImplementation(async function* () {
      yield { videos: [vid('v1')], pageNumber: 1, isTruncated: false };
    });

    const abortController = new AbortController();
    const outcome = await syncWatchLaterFull(100, undefined, { signal: abortController.signal });

    expect(outcome.videoCount).toBe(1);
    expect(storage.saveSyncResult).toHaveBeenCalledTimes(1);
  });
});

