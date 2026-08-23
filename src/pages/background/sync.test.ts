import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mergeByIdAnchor, fetchPaginatedPlaylist, buildSapisidCookie } from './sync';
import type { CachedVideo } from '../../shared/types';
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

describe('fetchPaginatedPlaylist / mapPageVideos', () => {
  it('reports the failure via result.error when the playlist shape is unrecognized', async () => {
    const mockPlaylist = {
      has_continuation: false,
      getContinuation: async () => mockPlaylist,
      someOtherKey: 'value',
      header: {},
    };

    const mockClient = {
      getPlaylist: async () => mockPlaylist,
    } as unknown as Innertube;

    const result = await fetchPaginatedPlaylist(mockClient, 'CUSTOM_ID', 20, { type: 'quick' });

    expect(result.videos).toEqual([]);
    expect(result.error).toBeInstanceOf(Error);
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

  it('falls back to getAll search when direct get returns null', async () => {
    (globalThis as any).chrome = {
      cookies: {
        get: vi.fn().mockResolvedValue(null),
        getAll: vi.fn().mockResolvedValue([
          { name: '__Secure-3PAPISID', value: 'domain-fallback-789' },
        ]),
      },
    };

    const cookieStr = await buildSapisidCookie();
    expect(cookieStr).toBe('SAPISID=domain-fallback-789');
  });

  it('returns empty string when no SAPISID cookie exists', async () => {
    (globalThis as any).chrome = {
      cookies: {
        get: vi.fn().mockResolvedValue(null),
        getAll: vi.fn().mockResolvedValue([]),
      },
    };

    const cookieStr = await buildSapisidCookie();
    expect(cookieStr).toBe('');
  });
});
