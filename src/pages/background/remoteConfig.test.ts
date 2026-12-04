import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  DEFAULT_CLIENT_VERSION,
  DEFAULT_REMOTE_CONFIG,
  fetchRemoteConfig,
  getEffectiveClientVersion,
} from './remoteConfig';
import * as storage from '../../shared/storage';
import * as innertubeCache from './innertubeCache';
import type { RemoteConfigState } from '../../shared/types';

vi.mock('../../shared/storage', async (importOriginal) => {
  const actual = await importOriginal<typeof storage>();
  return {
    ...actual,
    loadRemoteConfigState: vi.fn(),
    saveRemoteConfigState: vi.fn(),
    clearRemoteConfigState: vi.fn(),
    appendSyncLog: vi.fn().mockResolvedValue(undefined),
  };
});

vi.mock('./innertubeCache', () => ({
  clearInnertubeContextCache: vi.fn(async () => {}),
}));

const API_ORIGIN = 'https://api.example.test';

describe('remoteConfig', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('__LATERFEED_API_ORIGIN__', API_ORIGIN);
    vi.mocked(storage.saveRemoteConfigState).mockResolvedValue(undefined);
    vi.mocked(storage.clearRemoteConfigState).mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  describe('getEffectiveClientVersion', () => {
    it('returns default version when no config is cached', async () => {
      vi.mocked(storage.loadRemoteConfigState).mockResolvedValue(null);
      const version = await getEffectiveClientVersion();
      expect(version).toBe(DEFAULT_CLIENT_VERSION);
    });

    it('returns custom clientVersion when cached in storage', async () => {
      vi.mocked(storage.loadRemoteConfigState).mockResolvedValue({
        config: { innertube: { clientVersion: '2.20260901.00.00' } },
      });
      const version = await getEffectiveClientVersion();
      expect(version).toBe('2.20260901.00.00');
    });

    it('falls back to default if clientVersion in storage is empty or whitespace', async () => {
      vi.mocked(storage.loadRemoteConfigState).mockResolvedValue({
        config: { innertube: { clientVersion: '   ' } },
      });
      const version = await getEffectiveClientVersion();
      expect(version).toBe(DEFAULT_CLIENT_VERSION);
    });
  });

  describe('fetchRemoteConfig', () => {
    it('skips network request and uses default when API origin is null (devPlus)', async () => {
      vi.stubGlobal('__LATERFEED_API_ORIGIN__', null);
      vi.mocked(storage.loadRemoteConfigState).mockResolvedValue(null);
      const fetchSpy = vi.spyOn(globalThis, 'fetch');

      const result = await fetchRemoteConfig();

      expect(fetchSpy).not.toHaveBeenCalled();
      expect(result.config).toEqual(DEFAULT_REMOTE_CONFIG);
      expect(storage.saveRemoteConfigState).not.toHaveBeenCalled();
    });

    it('fetches from LaterFeed API with browser HTTP caching and invalidates cache when clientVersion changes', async () => {
      const existingState: RemoteConfigState = {
        config: { innertube: { clientVersion: '2.20260801.00.00' } },
      };
      vi.mocked(storage.loadRemoteConfigState).mockResolvedValue(existingState);

      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        Response.json({ innertube: { clientVersion: '2.20260901.00.00' } }),
      );

      const result = await fetchRemoteConfig();

      expect(fetchSpy).toHaveBeenCalledExactlyOnceWith(
        `${API_ORIGIN}/v1/extension/config`,
        expect.objectContaining({
          method: 'GET',
          credentials: 'omit',
          cache: 'default',
          redirect: 'error',
        }),
      );
      expect(result.config.innertube?.clientVersion).toBe('2.20260901.00.00');
      expect(storage.saveRemoteConfigState).toHaveBeenCalledWith({
        config: { innertube: { clientVersion: '2.20260901.00.00' } },
      });
      expect(innertubeCache.clearInnertubeContextCache).toHaveBeenCalledTimes(1);
    });

    it('requests conditional browser revalidation with cache: no-cache when revalidate is set', async () => {
      vi.mocked(storage.loadRemoteConfigState).mockResolvedValue(null);
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        Response.json({ innertube: { clientVersion: null } }),
      );

      await fetchRemoteConfig({ revalidate: true });

      expect(fetchSpy).toHaveBeenCalledExactlyOnceWith(
        `${API_ORIGIN}/v1/extension/config`,
        expect.objectContaining({
          method: 'GET',
          credentials: 'omit',
          cache: 'no-cache',
          redirect: 'error',
        }),
      );
    });

    it('does not write storage or invalidate cache if fetched clientVersion is identical', async () => {
      const existingState: RemoteConfigState = {
        config: { innertube: { clientVersion: '2.20260901.00.00' } },
      };
      vi.mocked(storage.loadRemoteConfigState).mockResolvedValue(existingState);

      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        Response.json({ innertube: { clientVersion: '2.20260901.00.00' } }),
      );

      const result = await fetchRemoteConfig();

      expect(result).toEqual(existingState);
      expect(innertubeCache.clearInnertubeContextCache).not.toHaveBeenCalled();
      expect(storage.saveRemoteConfigState).not.toHaveBeenCalled();
      expect(storage.clearRemoteConfigState).not.toHaveBeenCalled();
    });

    it('clears stored override and invalidates cache when server clears clientVersion to null', async () => {
      const existingState: RemoteConfigState = {
        config: { innertube: { clientVersion: '2.20260901.00.00' } },
      };
      vi.mocked(storage.loadRemoteConfigState).mockResolvedValue(existingState);

      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        Response.json({ innertube: { clientVersion: null } }),
      );

      const result = await fetchRemoteConfig();

      expect(result.config).toEqual(DEFAULT_REMOTE_CONFIG);
      expect(innertubeCache.clearInnertubeContextCache).toHaveBeenCalledTimes(1);
      expect(storage.clearRemoteConfigState).toHaveBeenCalledTimes(1);
      expect(storage.saveRemoteConfigState).not.toHaveBeenCalled();
    });

    it('does not touch storage or cache when server returns null and no override was cached', async () => {
      vi.mocked(storage.loadRemoteConfigState).mockResolvedValue(null);

      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        Response.json({ innertube: { clientVersion: null } }),
      );

      const result = await fetchRemoteConfig();

      expect(result.config).toEqual(DEFAULT_REMOTE_CONFIG);
      expect(innertubeCache.clearInnertubeContextCache).not.toHaveBeenCalled();
      expect(storage.clearRemoteConfigState).not.toHaveBeenCalled();
      expect(storage.saveRemoteConfigState).not.toHaveBeenCalled();
    });

    it('retains existing state when response JSON is invalid or missing clientVersion', async () => {
      const existingState: RemoteConfigState = {
        config: { innertube: { clientVersion: '2.20260801.00.00' } },
      };
      vi.mocked(storage.loadRemoteConfigState).mockResolvedValue(existingState);

      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        Response.json({}),
      );

      const result = await fetchRemoteConfig();

      expect(result).toBe(existingState);
      expect(storage.saveRemoteConfigState).not.toHaveBeenCalled();
      expect(storage.clearRemoteConfigState).not.toHaveBeenCalled();
    });

    it('gracefully falls back to existing state on HTTP 503 error', async () => {
      const existingState: RemoteConfigState = {
        config: { innertube: { clientVersion: '2.20260801.00.00' } },
      };
      vi.mocked(storage.loadRemoteConfigState).mockResolvedValue(existingState);

      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        new Response(null, { status: 503 }),
      );

      const result = await fetchRemoteConfig();
      expect(result).toBe(existingState);
      expect(storage.saveRemoteConfigState).not.toHaveBeenCalled();
    });

    it('gracefully falls back to bundled default on network exception when storage is empty', async () => {
      vi.mocked(storage.loadRemoteConfigState).mockResolvedValue(null);

      vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Network offline'));

      const result = await fetchRemoteConfig();
      expect(result.config).toEqual(DEFAULT_REMOTE_CONFIG);
      expect(storage.saveRemoteConfigState).not.toHaveBeenCalled();
    });

    it('recovers and proceeds with fetch when loadRemoteConfigState rejects', async () => {
      vi.mocked(storage.loadRemoteConfigState).mockRejectedValue(new Error('Storage failure'));

      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        Response.json({ innertube: { clientVersion: '2.20260901.00.00' } }),
      );

      const result = await fetchRemoteConfig();
      expect(result.config.innertube?.clientVersion).toBe('2.20260901.00.00');
      expect(storage.saveRemoteConfigState).toHaveBeenCalled();
    });
  });
});
