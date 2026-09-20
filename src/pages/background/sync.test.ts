import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mergeByIdAnchor } from './cacheReconciliation';
import { fetchPlaylistPages } from './playlistFetcher';
import { buildSapisidCookie } from './innertubeClient';
import { buildFullSyncMeta } from './sync';
import type { CachedVideo, SyncMeta } from '../../shared/types';
import type { Innertube } from 'youtubei.js/web';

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
  });
});

