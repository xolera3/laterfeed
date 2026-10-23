import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  DEFAULT_CLIENT_VERSION,
  DEFAULT_REMOTE_CONFIG,
  REMOTE_CONFIG_URL,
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
    appendSyncLog: vi.fn().mockResolvedValue(undefined),
  };
});

vi.mock('./innertubeCache', () => ({
  clearInnertubeContextCache: vi.fn(async () => {}),
}));

describe('remoteConfig', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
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
    it('sends If-None-Match header when etag exists in storage', async () => {
      const existingState: RemoteConfigState = {
        config: { innertube: { clientVersion: '2.20260801.00.00' } },
        etag: '"tag1"',
      };
      vi.mocked(storage.loadRemoteConfigState).mockResolvedValue(existingState);

      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        new Response(null, { status: 304 }),
      );

      const result = await fetchRemoteConfig();

      expect(fetchSpy).toHaveBeenCalledWith(
        REMOTE_CONFIG_URL,
        expect.objectContaining({
          headers: expect.any(Headers),
        }),
      );
      expect(result).toBe(existingState);
      expect(storage.saveRemoteConfigState).not.toHaveBeenCalled();
      expect(innertubeCache.clearInnertubeContextCache).not.toHaveBeenCalled();
    });

    it('updates config, etag, and triggers cache invalidation when clientVersion changes', async () => {
      const existingState: RemoteConfigState = {
        config: { innertube: { clientVersion: '2.20260801.00.00' } },
        etag: '"tag1"',
      };
      vi.mocked(storage.loadRemoteConfigState).mockResolvedValue(existingState);

      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        new Response(
          JSON.stringify({ innertube: { clientVersion: '2.20260901.00.00' } }),
          {
            status: 200,
            headers: { etag: '"tag2"' },
          },
        ),
      );

      const result = await fetchRemoteConfig();

      expect(result.config.innertube?.clientVersion).toBe('2.20260901.00.00');
      expect(result.etag).toBe('"tag2"');
      expect(storage.saveRemoteConfigState).toHaveBeenCalledWith({
        config: { innertube: { clientVersion: '2.20260901.00.00' } },
        etag: '"tag2"',
      });
      expect(innertubeCache.clearInnertubeContextCache).toHaveBeenCalledTimes(1);
    });

    it('does not trigger cache invalidation if fetched clientVersion is identical', async () => {
      const existingState: RemoteConfigState = {
        config: { innertube: { clientVersion: '2.20260901.00.00' } },
        etag: '"tag1"',
      };
      vi.mocked(storage.loadRemoteConfigState).mockResolvedValue(existingState);

      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        new Response(
          JSON.stringify({ innertube: { clientVersion: '2.20260901.00.00' } }),
          {
            status: 200,
            headers: { etag: '"tag2"' },
          },
        ),
      );

      await fetchRemoteConfig();

      expect(innertubeCache.clearInnertubeContextCache).not.toHaveBeenCalled();
      expect(storage.saveRemoteConfigState).toHaveBeenCalled();
    });

    it('retains existing state when response JSON is invalid or missing clientVersion', async () => {
      const existingState: RemoteConfigState = {
        config: { innertube: { clientVersion: '2.20260801.00.00' } },
        etag: '"tag1"',
      };
      vi.mocked(storage.loadRemoteConfigState).mockResolvedValue(existingState);

      // Malformed/empty payload
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        new Response(JSON.stringify({}), { status: 200 }),
      );

      const result = await fetchRemoteConfig();

      expect(result).toBe(existingState);
      expect(storage.saveRemoteConfigState).not.toHaveBeenCalled();
    });

    it('gracefully falls back to existing state on HTTP 500 error', async () => {
      const existingState: RemoteConfigState = {
        config: { innertube: { clientVersion: '2.20260801.00.00' } },
      };
      vi.mocked(storage.loadRemoteConfigState).mockResolvedValue(existingState);

      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        new Response('Internal Server Error', { status: 500 }),
      );

      const result = await fetchRemoteConfig();
      expect(result).toBe(existingState);
      expect(storage.saveRemoteConfigState).not.toHaveBeenCalled();
    });

    it('gracefully falls back to bundled default on network exception when storage is empty', async () => {
      vi.mocked(storage.loadRemoteConfigState).mockResolvedValue(null);

      vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Network offline'));

      const result = await fetchRemoteConfig();
      expect(result.config).toEqual(DEFAULT_REMOTE_CONFIG);
      expect(storage.saveRemoteConfigState).not.toHaveBeenCalled();
    });

    it('recovers and proceeds with fetch when loadRemoteConfigState rejects', async () => {
      vi.mocked(storage.loadRemoteConfigState).mockRejectedValue(new Error('Storage failure'));

      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        new Response(
          JSON.stringify({ innertube: { clientVersion: '2.20260901.00.00' } }),
          { status: 200 },
        ),
      );

      const result = await fetchRemoteConfig();
      expect(result.config.innertube?.clientVersion).toBe('2.20260901.00.00');
      expect(storage.saveRemoteConfigState).toHaveBeenCalled();
    });
  });
});
