import { describe, it, expect, vi, beforeEach } from 'vitest';
import { generateDiagnosticsPayload, exportDiagnostics, copyDiagnostics } from './diagnostics';
import * as storage from '../../shared/storage';

vi.mock('../../shared/storage', () => ({
  loadSettings: vi.fn(),
  loadSyncLogs: vi.fn(),
  loadCachedVideos: vi.fn(),
  loadSessionInfo: vi.fn(),
  loadSyncMeta: vi.fn(),
  loadRemoteConfigState: vi.fn(),
}));

describe('diagnostics', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(storage.loadRemoteConfigState).mockResolvedValue(null);
    vi.mocked(storage.loadSettings).mockResolvedValue({
      enabled: true,
      syncInterval: '30',
      fullSyncInterval: '1440',
      maxVideos: 500,
      displayMode: 'first-row',
      previousDisplayMode: 'first-row',
      horizontalTopRow: false,
      videoOrder: 'default',
      filterAds: false,
      filterWatched: false,
      filterWatchedThreshold: 80,
      playlistId: 'WL',
    });
    vi.mocked(storage.loadSyncMeta).mockResolvedValue({
      lastQuickSyncTime: 1_700_000_000_000,
      lastFullSyncTime: 1_699_990_000_000,
      cachedVideoCount: 42,
      syncedPlaylistId: 'WL',
    });
    vi.mocked(storage.loadSyncLogs).mockResolvedValue([]);
    vi.mocked(storage.loadCachedVideos).mockResolvedValue([
      { id: '1', title: 'A', thumbnailUrl: '', thumbnailWidth: 0, thumbnailHeight: 0, durationText: '', authorName: '', authorUrl: '', viewCountText: '', publishedTimeText: '', percentDurationWatched: 90 },
      { id: '2', title: 'B', thumbnailUrl: '', thumbnailWidth: 0, thumbnailHeight: 0, durationText: '', authorName: '', authorUrl: '', viewCountText: '', publishedTimeText: '', percentDurationWatched: 10 },
    ]);
    vi.mocked(storage.loadSessionInfo).mockResolvedValue({ sessionIndex: 0 });

    (globalThis as any).chrome = {
      runtime: {
        getManifest: () => ({ version: '1.2.3' }),
      },
      tabs: {
        query: vi.fn((_q, cb) => cb([{ id: 1, active: true, discarded: false }])),
        sendMessage: vi.fn((_id, _msg, cb) => cb({
          url: '/watch',
          pageType: 'watch',
          viewport: '1920x1080',
          mainWorldReady: true,
          raceConditionMarker: false,
          hasGridRenderer: false,
          experiments: {
            kevlar_watch_later: true,
            some_other_flag: false,
          },
        })),
      },
      storage: {
        local: {
          getBytesInUse: vi.fn().mockResolvedValue(1024),
          get: vi.fn().mockResolvedValue({
            innertube_context_cache: { data: 'test', cachedAt: Date.now() - 1000 }
          }),
        },
        session: {
          get: vi.fn().mockResolvedValue({ syncProgress: { phase: 'fetching' } }),
        }
      },
      alarms: {
        getAll: vi.fn().mockResolvedValue([{ name: 'test-alarm', scheduledTime: 123 }])
      },
      cookies: {
        get: vi.fn().mockImplementation(async ({ name }) => {
          if (name === 'SAPISID') return { name: 'SAPISID', value: '123' };
          return null;
        })
      }
    };
  });

  it('generates a valid JSON string with all diagnostic fields', async () => {
    const payloadStr = await generateDiagnosticsPayload();
    const payload = JSON.parse(payloadStr);

    expect(payload.environment.extensionVersion).toBe('1.2.3');
    expect(payload.settings.enabled).toBe(true);
    expect(payload.sync.syncMeta.cachedVideoCount).toBe(42);
    expect(payload.sync.syncMeta.lastQuickSyncTime).toBe(1_700_000_000_000);
    
    // Auth & Storage
    expect(payload.auth.hasSessionIndex).toBe(true);
    expect(payload.auth.hasDelegatedSessionId).toBe(false);
    expect(payload.auth.hasAuthCookies).toBe(true);
    expect(payload.storage.bytesInUse).toBe(1024);

    // Cache Health
    expect(payload.cacheHealth.cachedVideoCount).toBe(2);
    expect(payload.cacheHealth.watchedVideoCount).toBe(1); // One > 80
    expect(payload.cacheHealth.innertubeContextAgeMs).toBeTypeOf('number');

    // Experiments (should filter out non-whitelisted)
    expect(payload.experiments).toEqual({ kevlar_watch_later: true });

    // Tabs
    expect(payload.activeYouTubeTab.status).toBe('ok');
    expect(payload.activeYouTubeTab.viewport).toBe('1920x1080');
    expect(payload.activeYouTubeTab.pageType).toBe('watch');

    // Alarms and Sync Progress
    expect(payload.alarms).toHaveLength(1);
    expect(payload.sync.syncProgress.phase).toBe('fetching');
    expect(payload.remoteConfig).toBeUndefined();
  });

  it('includes remoteConfig details when present in storage', async () => {
    vi.mocked(storage.loadRemoteConfigState).mockResolvedValue({
      config: { innertube: { clientVersion: '2.20260901.00.00' } },
      etag: '"etag-123"',
    });

    const payloadStr = await generateDiagnosticsPayload();
    const payload = JSON.parse(payloadStr);

    expect(payload.remoteConfig).toEqual({
      clientVersion: '2.20260901.00.00',
      etag: '"etag-123"',
    });
  });

  it('exports diagnostics by creating a downloadable blob and trigger click', async () => {
    const showToast = vi.fn();
    const clickSpy = vi.fn();
    const createObjectURL = vi.fn().mockReturnValue('blob:http://localhost/123');
    const revokeObjectURL = vi.fn();

    (globalThis as any).URL = {
      createObjectURL,
      revokeObjectURL,
    };

    (globalThis as any).Blob = class MockBlob {
      content: unknown;
      options: unknown;
      constructor(content: unknown, options: unknown) {
        this.content = content;
        this.options = options;
      }
    };

    (globalThis as any).document = {
      createElement: (tag: string) => {
        if (tag === 'a') {
          return {
            href: '',
            download: '',
            click: clickSpy,
          };
        }
        return {};
      },
    };

    await exportDiagnostics(showToast);

    expect(clickSpy).toHaveBeenCalled();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:http://localhost/123');
    expect(showToast).toHaveBeenCalledWith('Diagnostics exported');
  });

  it('copies diagnostics to clipboard', async () => {
    const showToast = vi.fn();
    const writeText = vi.fn().mockResolvedValue(undefined);

    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText,
      },
      configurable: true,
      writable: true,
    });

    await copyDiagnostics(showToast);

    expect(writeText).toHaveBeenCalled();
    expect(showToast).toHaveBeenCalledWith('Diagnostics copied to clipboard');
  });

  it('caps recentLogs at MAX_DIAGNOSTIC_LOGS (50) entries, keeping the newest', async () => {
    const manyLogs = Array.from({ length: 80 }, (_, i) => ({
      timestamp: String(i),
      level: 'info' as const,
      context: 'test',
      message: `log entry ${i}`,
    }));
    vi.mocked(storage.loadSyncLogs).mockResolvedValue(manyLogs);

    const payloadStr = await generateDiagnosticsPayload();
    const payload = JSON.parse(payloadStr);

    expect(payload.recentLogs).toHaveLength(50);
    // Newest entries are preserved (last 50 of 80 → indices 30–79)
    expect(payload.recentLogs[0].message).toBe('log entry 30');
    expect(payload.recentLogs[49].message).toBe('log entry 79');
  });
});
