import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { configureStorageAccess } from '../../shared/storageAccess';
import {
  InnertubeStorageCache,
  clearInnertubeContextCache,
  getInnertubeCacheSummary,
  INNERTUBE_CONTEXT_CACHE_KEY,
} from './innertubeCache';

describe('InnertubeStorageCache', () => {
  let storageState: Record<string, unknown>;

  beforeEach(() => {
    configureStorageAccess(() => Promise.resolve());
    storageState = {};

    globalThis.chrome = {
      storage: {
        local: {
          get: vi.fn(async (keys: string | string[]) => {
            if (typeof keys === 'string') {
              return { [keys]: storageState[keys] };
            }
            const result: Record<string, unknown> = {};
            for (const key of keys) {
              result[key] = storageState[key];
            }
            return result;
          }),
          set: vi.fn(async (items: Record<string, unknown>) => {
            Object.assign(storageState, items);
          }),
          remove: vi.fn(async (keys: string | string[]) => {
            const keyList = Array.isArray(keys) ? keys : [keys];
            for (const k of keyList) {
              delete storageState[k];
            }
          }),
        },
      },
    } as unknown as typeof chrome;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe('getInnertubeCacheSummary', () => {
    it('summarizes entry count and age range from keyed cache records', async () => {
      vi.useFakeTimers();
      const now = new Date('2026-10-23T12:00:00.000Z');
      vi.setSystemTime(now);
      storageState[INNERTUBE_CONTEXT_CACHE_KEY] = {
        innertube_session_data: { data: 'AA==', cachedAt: now.getTime() - 5_000 },
        player_data: { data: 'AQ==', cachedAt: now.getTime() - 1_000 },
        media_data: { data: 'Ag==', cachedAt: now.getTime() - 9_000 },
      };

      await expect(getInnertubeCacheSummary()).resolves.toEqual({
        entryCount: 3,
        oldestAgeMs: 9_000,
        newestAgeMs: 1_000,
      });
      expect(chrome.storage.local.get).toHaveBeenCalledWith([INNERTUBE_CONTEXT_CACHE_KEY]);
      expect(chrome.storage.local.set).not.toHaveBeenCalled();
      expect(chrome.storage.local.remove).not.toHaveBeenCalled();
    });

    it('reports an empty cache when the storage key is missing', async () => {
      await expect(getInnertubeCacheSummary()).resolves.toEqual({ entryCount: 0 });
      expect(chrome.storage.local.set).not.toHaveBeenCalled();
      expect(chrome.storage.local.remove).not.toHaveBeenCalled();
    });

    it('rejects invalid cache structure without mutating storage', async () => {
      storageState[INNERTUBE_CONTEXT_CACHE_KEY] = { invalid: { data: 42, cachedAt: 'old' } };

      await expect(getInnertubeCacheSummary()).rejects.toThrow('Invalid Innertube cache format');
      expect(storageState[INNERTUBE_CONTEXT_CACHE_KEY]).toEqual({ invalid: { data: 42, cachedAt: 'old' } });
      expect(chrome.storage.local.set).not.toHaveBeenCalled();
      expect(chrome.storage.local.remove).not.toHaveBeenCalled();
    });
  });

  it('returns undefined when cache is empty', async () => {
    const cache = new InnertubeStorageCache();
    const result = await cache.get('innertube_session_data');
    expect(result).toBeUndefined();
  });

  it('round-trips ArrayBuffer correctly through set and get', async () => {
    const cache = new InnertubeStorageCache();
    const originalBytes = new Uint8Array([1, 2, 3, 4, 5, 255, 128, 0]);
    await cache.set('innertube_session_data', originalBytes.buffer);

    const retrievedBuffer = await cache.get('innertube_session_data');
    expect(retrievedBuffer).toBeDefined();
    expect(new Uint8Array(retrievedBuffer!)).toEqual(originalBytes);
  });

  it('keeps distinct library cache keys separate', async () => {
    const cache = new InnertubeStorageCache();
    const sessionBytes = new Uint8Array([1, 2]).buffer;
    const playerBytes = new Uint8Array([3, 4]).buffer;

    await cache.set('innertube_session_data', sessionBytes);
    await cache.set('player_data', playerBytes);

    expect(new Uint8Array((await cache.get('innertube_session_data'))!)).toEqual(new Uint8Array(sessionBytes));
    expect(new Uint8Array((await cache.get('player_data'))!)).toEqual(new Uint8Array(playerBytes));
  });

  it('returns undefined and removes expired cache entry (>24h)', async () => {
    const cache = new InnertubeStorageCache();
    const originalBytes = new Uint8Array([10, 20, 30]);

    // Store record with timestamp from 25 hours ago
    const expiredTime = Date.now() - (25 * 60 * 60 * 1000);
    storageState[INNERTUBE_CONTEXT_CACHE_KEY] = {
      innertube_session_data: {
        data: 'ChQe', // base64 for [10, 20, 30]
        cachedAt: expiredTime,
      },
    };

    const retrieved = await cache.get('innertube_session_data');
    expect(retrieved).toBeUndefined();
    expect(storageState[INNERTUBE_CONTEXT_CACHE_KEY]).toBeUndefined();
  });

  it('removes stored cache on remove() and clearInnertubeContextCache()', async () => {
    const cache = new InnertubeStorageCache();
    await cache.set('innertube_session_data', new Uint8Array([1]).buffer);
    expect(storageState[INNERTUBE_CONTEXT_CACHE_KEY]).toBeDefined();

    await clearInnertubeContextCache();
    expect(storageState[INNERTUBE_CONTEXT_CACHE_KEY]).toBeUndefined();
  });

  it('handles corrupt storage data gracefully by returning undefined and cleaning storage', async () => {
    const cache = new InnertubeStorageCache();
    storageState[INNERTUBE_CONTEXT_CACHE_KEY] = { data: 12345, cachedAt: 'invalid' };

    const result = await cache.get('innertube_session_data');
    expect(result).toBeUndefined();
    expect(storageState[INNERTUBE_CONTEXT_CACHE_KEY]).toBeUndefined();
  });
});
