import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  loadSettings,
  loadAccountSettings,
  loadAccountSnapshot,
  accountSettingsKey,
  saveSettings,
  loadCachedVideos,
  saveSyncResult,
  removeCachedVideo,
  loadSyncLogs,
  appendSyncLog,
  clearSyncLogs,
  saveSessionInfo,
  loadSessionInfo,
  loadSyncMeta,
  saveSyncMeta,
  saveSyncProgress,
  clearSyncProgress,
  loadSyncProgress,
  resetAccountSession,
  resetFullSyncFailureCount,
  loadLastOpportunisticAttemptTime,
  saveLastOpportunisticAttemptTime,
  loadRemoteConfigState,
  saveRemoteConfigState,
} from './storage';
import * as v from 'valibot';
import { DEFAULT_SETTINGS } from './types';
import { AppSettingsSchema } from './schemas';
import { configureStorageAccess } from './storageAccess';
import { logger } from './logger';
import type { AppSettings, CachedVideo, LogEntry, SyncMeta, SyncProgress } from './types';

let store: Record<string, unknown>;
let sessionStore: Record<string, unknown>;

beforeEach(() => {
  configureStorageAccess(() => Promise.resolve());
  store = {};
  sessionStore = {};

  const localMock = {
    get: vi.fn((keys: string[]) => {
      const result: Record<string, unknown> = {};
      for (const key of keys) {
        if (key in store) result[key] = store[key];
      }
      return Promise.resolve(result);
    }),
    set: vi.fn((data: Record<string, unknown>) => {
      Object.assign(store, data);
      return Promise.resolve();
    }),
    remove: vi.fn((keys: string | string[]) => {
      const keysToRemove = Array.isArray(keys) ? keys : [keys];
      for (const key of keysToRemove) {
        delete store[key];
      }
      return Promise.resolve();
    }),
  };

  const sessionMock = {
    get: vi.fn((keys: string | string[]) => {
      const result: Record<string, unknown> = {};
      const keyList = Array.isArray(keys) ? keys : [keys];
      for (const key of keyList) {
        if (key in sessionStore) result[key] = sessionStore[key];
      }
      return Promise.resolve(result);
    }),
    set: vi.fn((data: Record<string, unknown>) => {
      Object.assign(sessionStore, data);
      return Promise.resolve();
    }),
    remove: vi.fn((key: string) => {
      delete sessionStore[key];
      return Promise.resolve();
    }),
  };

  vi.stubGlobal('chrome', { storage: { local: localMock, session: sessionMock } });
});

describe('loadSettings / saveSettings', () => {
  it('does not seed a missing account document from the active settings projection', async () => {
    store.settings = { ...DEFAULT_SETTINGS, playlistId: 'PL_dev_only', enabled: false };
    expect(await loadAccountSettings()).toEqual({ version: 1, profiles: {} });
    expect(await loadSettings('first-profile')).toEqual(DEFAULT_SETTINGS);
    await resetAccountSession({ sessionIndex: 0, dataSyncId: 'first-profile' });
    expect(await loadSettings()).toEqual(DEFAULT_SETTINGS);
    expect(await loadAccountSettings()).toEqual({
      version: 1,
      profiles: { 'yt:first-profile': { settings: DEFAULT_SETTINGS } },
    });
  });
  it('returns defaults when storage is empty', async () => {
    const settings = await loadSettings();
    expect(settings).toEqual(DEFAULT_SETTINGS);
  });

  it('persists and loads custom settings', async () => {
    const custom: AppSettings = {
      enabled: false,
      syncInterval: '60',
      fullSyncInterval: '720',
      maxVideos: 500,
      displayMode: 'full-feed',
      previousDisplayMode: 'first-row',
      horizontalTopRow: false,
      scrollTopRowWithWheel: false,
      showNotifications: true,
      videoOrder: 'shuffle',
      filterAds: true,
      filterWatched: true,
      filterWatchedThreshold: 80,
      playlistId: 'WL',
      archivePlaylistId: 'PL_ARCHIVE',
      archivePlaylistTitle: 'My Archive',
    };
    await saveSettings(custom);
    const loaded = await loadSettings();
    expect(loaded).toEqual(custom);
  });

  it('applies defaults for missing new fields in stored settings', async () => {
    // Simulate upgrading from an old version without new fields
    store.settings = { enabled: true, syncInterval: '15', displayMode: 'first-row', filterAds: false };
    const loaded = await loadSettings();
    expect(loaded.maxVideos).toBe(500);
    expect(loaded.fullSyncInterval).toBe('1440');
    expect(loaded.filterAds).toBe(false);
    expect(loaded.previousDisplayMode).toBe('first-row');
    expect(loaded.horizontalTopRow).toBe(false);
    expect(loaded.scrollTopRowWithWheel).toBe(true);
  });

  it('persists the horizontal toggle, defaults invalid persisted fields with a warning, and rejects invalid writes', async () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {});
    await saveSettings({ ...DEFAULT_SETTINGS, horizontalTopRow: true });
    expect((await loadSettings()).horizontalTopRow).toBe(true);
    // Single-field conflict or future enum degrades only that field while preserving others.
    store.settings = { ...DEFAULT_SETTINGS, filterAds: true, horizontalTopRow: 'true', displayMode: 'future-mode' };
    const recovered = await loadSettings();
    expect(recovered.horizontalTopRow).toBe(false);
    expect(recovered.displayMode).toBe('first-row');
    expect(recovered.filterAds).toBe(true);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('horizontalTopRow'));
    // Writes remain strictly validated.
    await expect(saveSettings({ ...DEFAULT_SETTINGS, horizontalTopRow: 'true' as unknown as boolean })).rejects.toThrow();
    // Structural root corruption still fails.
    store.settings = 'not-an-object';
    await expect(loadSettings()).rejects.toThrow();
  });

  it('normalizes playlistId with defaults and trimming via AppSettingsSchema', () => {
    expect(v.parse(AppSettingsSchema, {}).playlistId).toBe('WL');
    expect(v.parse(AppSettingsSchema, { playlistId: '' }).playlistId).toBe('WL');
    expect(v.parse(AppSettingsSchema, { playlistId: '   ' }).playlistId).toBe('WL');
    expect(v.parse(AppSettingsSchema, { playlistId: '  PLcustom  ' }).playlistId).toBe('PLcustom');
  });

  it('normalizes archivePlaylistId and archivePlaylistTitle via AppSettingsSchema', () => {
    expect(v.parse(AppSettingsSchema, {}).archivePlaylistId).toBe('');
    expect(v.parse(AppSettingsSchema, {}).archivePlaylistTitle).toBe('');
    expect(v.parse(AppSettingsSchema, { archivePlaylistId: '   ' }).archivePlaylistId).toBe('');
    expect(v.parse(AppSettingsSchema, { archivePlaylistId: 'LL' }).archivePlaylistId).toBe('');
    expect(v.parse(AppSettingsSchema, { archivePlaylistId: ' lm ' }).archivePlaylistId).toBe('');
    expect(v.parse(AppSettingsSchema, { archivePlaylistId: 'wl' }).archivePlaylistId).toBe('WL');
    expect(v.parse(AppSettingsSchema, { archivePlaylistId: '  PLarchive123  ' }).archivePlaylistId).toBe('PLarchive123');
    expect(v.parse(AppSettingsSchema, { archivePlaylistTitle: '  Watched Archive  ' }).archivePlaylistTitle).toBe('Watched Archive');
  });
});

const cacheProfile = 'account-a||';

describe('per-account settings', () => {
  const accountA = { sessionIndex: 0, dataSyncId: 'account-a||', accountName: 'Personal' };
  const accountB = { sessionIndex: 1, dataSyncId: 'account-b||', accountName: 'Work' };

  it('keeps a disabled profile and its playlist separate when switching away and back', async () => {
    await resetAccountSession(accountA);
    const custom = { ...DEFAULT_SETTINGS, enabled: false, playlistId: 'PL_PRIVATE', displayMode: 'mixed' as const };
    await saveSettings(custom, accountA.dataSyncId);
    await resetAccountSession(accountB);
    expect(await loadSettings()).toEqual(DEFAULT_SETTINGS);
    expect(await loadSettings(accountA.dataSyncId)).toEqual(custom);
    await resetAccountSession(accountA);
    expect(await loadSettings()).toEqual(custom);
    const profiles = (await loadAccountSettings()).profiles;
    expect(profiles[accountSettingsKey(accountA.dataSyncId)].name).toBe('Personal');
    expect(profiles[accountSettingsKey(accountB.dataSyncId)].name).toBe('Work');
  });

  it('does not copy the active projection to newly identified profiles', async () => {
    store.settings = { ...DEFAULT_SETTINGS, playlistId: 'PL_dev_only', enabled: false };
    await resetAccountSession({ sessionIndex: null });
    expect((await loadSettings()).enabled).toBe(false);
    await resetAccountSession({ sessionIndex: 0 });
    expect(await loadSettings()).toMatchObject({ ...DEFAULT_SETTINGS, enabled: false });
    await resetAccountSession(accountA);
    expect(await loadSettings()).toEqual(DEFAULT_SETTINGS);
    expect((await loadAccountSettings()).profiles[accountSettingsKey(accountA.dataSyncId)].settings).toEqual(DEFAULT_SETTINGS);
    await resetAccountSession(accountB);
    expect(await loadSettings()).toEqual(DEFAULT_SETTINGS);
  });

  it('does not replace active preferences when another profile is edited', async () => {
    await resetAccountSession(accountA);
    await saveSettings({ ...DEFAULT_SETTINGS, enabled: false }, accountB.dataSyncId);
    expect(await loadSettings()).toEqual(DEFAULT_SETTINGS);
    expect((await loadSettings(accountB.dataSyncId)).enabled).toBe(false);
  });

  it('preserves preferences on logout and leaves unresolved profile settings disabled', async () => {
    await resetAccountSession(accountA);
    await saveSettings({ ...DEFAULT_SETTINGS, videoOrder: 'shuffle' }, accountA.dataSyncId);
    await resetAccountSession({ sessionIndex: null });
    expect((await loadSettings()).enabled).toBe(false);
    expect((await loadSettings(accountA.dataSyncId)).videoOrder).toBe('shuffle');
    expect((await loadSettings(null)).enabled).toBe(false);
  });

  it('rebinds the same profile to a new selector in one write without clearing its cache', async () => {
    await resetAccountSession(accountA);
    const videos = [{ id: 'v1', title: 'Video', thumbnailUrl: 'https://img/1' }];
    await saveSyncResult(videos, { cachedVideoCount: 1, syncedPlaylistId: 'WL', lastQuickSyncTime: 10 }, cacheProfile);
    vi.mocked(chrome.storage.local.set).mockClear();
    vi.mocked(chrome.storage.local.remove).mockClear();
    await resetAccountSession({ ...accountA, sessionIndex: 3 });
    expect((await loadSessionInfo()).sessionIndex).toBe(3);
    expect(await loadCachedVideos(cacheProfile)).toEqual(videos);
    expect((await loadSyncMeta(cacheProfile)).lastQuickSyncTime).toBe(10);
    expect(chrome.storage.local.set).toHaveBeenCalledTimes(1);
    expect(chrome.storage.local.remove).not.toHaveBeenCalled();
  });

  it('does not reinterpret old top-level session fields as canonical state', async () => {
    store.sessionIndex = 2;
    store.delegatedSessionId = 'old-brand';
    expect(await loadSessionInfo()).toEqual({});
    store.sessionInfo = null;
    await expect(loadSessionInfo()).rejects.toThrow();
    await resetAccountSession({ sessionIndex: null });
    expect((await loadSessionInfo()).sessionIndex).toBeNull();
    expect((await loadSessionInfo()).delegatedSessionId).toBeUndefined();
  });

  it('retains a profile cache across switch and logout without offering it to guests', async () => {
    const videos = [{ id: 'v1', title: 'Video', thumbnailUrl: 'https://img/1' }];
    const meta = { cachedVideoCount: 1, syncedPlaylistId: 'WL', lastQuickSyncTime: 10 };
    await resetAccountSession(accountA);
    await saveSyncResult(videos, meta, cacheProfile);
    await resetAccountSession(accountB);
    expect(await loadCachedVideos(accountB.dataSyncId)).toEqual([]);
    await resetAccountSession({ sessionIndex: null, dataSyncId: cacheProfile });

    expect(await loadSessionInfo()).toEqual({ sessionIndex: null });
    expect((await loadAccountSnapshot(null)).videos).toEqual([]);
    await resetAccountSession(accountA);
    expect(await loadCachedVideos(cacheProfile)).toEqual(videos);
    expect(await loadSyncMeta(cacheProfile)).toEqual(meta);
  });

  it('rejects unsupported account versions or structural corruption while defaulting individual invalid fields', async () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {});
    store.accountSettings = { version: 2, profiles: {} };
    await expect(loadAccountSettings()).rejects.toThrow();
    store.accountSettings = { version: 1, profiles: { 'yt:a': { settings: 'not-an-object' } } };
    await expect(loadAccountSettings()).rejects.toThrow();
    store.accountSettings = { version: 1, profiles: { unprefixed: { settings: DEFAULT_SETTINGS } } };
    await expect(loadAccountSettings()).rejects.toThrow();
    store.accountSettings = { version: 1, profiles: { 'yt:a': { settings: { enabled: 'yes', filterAds: true } } } };
    const recovered = await loadAccountSettings();
    expect(recovered.profiles['yt:a'].settings.enabled).toBe(true);
    expect(recovered.profiles['yt:a'].settings.filterAds).toBe(true);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('enabled'));
    // Prototype names cannot be generated by the prefixed key helper.
    expect(accountSettingsKey('__proto__')).toBe('yt:__proto__');
    store.accountSettings = { version: 1, profiles: {} };
    expect(await loadSettings('missing||')).toEqual(DEFAULT_SETTINGS);
  });

  it('rejects an invalid profile report before changing storage', async () => {
    await resetAccountSession(accountA);
    vi.mocked(chrome.storage.local.set).mockClear();
    await expect(resetAccountSession({ sessionIndex: 1, dataSyncId: ' ' })).rejects.toThrow();
    await expect(resetAccountSession({ sessionIndex: 1, dataSyncId: 'x'.repeat(257) })).rejects.toThrow();
    expect(chrome.storage.local.set).not.toHaveBeenCalled();
    expect((await loadSessionInfo()).dataSyncId).toBe(accountA.dataSyncId);
  });

  it('fetches profile settings together with an explicit account snapshot', async () => {
    await loadAccountSnapshot('account-a||');

    expect(chrome.storage.local.get).toHaveBeenCalledWith([
      'accountSettings', 'sessionInfo', 'cachedVideos:yt:account-a||', 'syncMeta:yt:account-a||',
      'searchPanelVisible',
    ]);
  });

  it('uses disabled native defaults for an unresolved profile without reading settings', async () => {
    const snapshot = await loadAccountSnapshot(null);

    expect(chrome.storage.local.get).toHaveBeenCalledExactlyOnceWith(['searchPanelVisible']);
    expect(snapshot.settings).toEqual({ ...DEFAULT_SETTINGS, enabled: false });
    expect(snapshot.videos).toEqual([]);
  });

  it('defaults the toolbar to visible and reads an explicit choice regardless of profile', async () => {
    expect((await loadAccountSnapshot(null)).searchPanelVisible).toBe(true);
    store.searchPanelVisible = 'false';
    expect((await loadAccountSnapshot(accountA.dataSyncId)).searchPanelVisible).toBe(true);
    store.searchPanelVisible = false;
    expect((await loadAccountSnapshot(accountB.dataSyncId)).searchPanelVisible).toBe(false);
    expect((await loadAccountSnapshot(null)).searchPanelVisible).toBe(false);
  });

  it('keeps the cache and its owner together when storage changes before a read settles', async () => {
    await resetAccountSession(accountA);
    await saveSettings({ ...DEFAULT_SETTINGS, videoOrder: 'shuffle' }, accountA.dataSyncId);
    const videosA = [{ id: 'a', title: 'Video A', thumbnailUrl: 'https://img/a' }];
    await saveSyncResult(videosA, { cachedVideoCount: 1, syncedPlaylistId: 'WL', lastQuickSyncTime: 10 }, cacheProfile);
    const captured = await chrome.storage.local.get([
      'accountSettings', 'sessionInfo', 'cachedVideos:yt:account-a||', 'syncMeta:yt:account-a||',
    ]);
    await resetAccountSession(accountB);
    await saveSyncResult([{ id: 'b', title: 'Video B', thumbnailUrl: 'https://img/b' }], {
      cachedVideoCount: 1, syncedPlaylistId: 'WL', lastQuickSyncTime: 20,
    }, accountB.dataSyncId);
    vi.mocked(chrome.storage.local.get).mockImplementationOnce(async () => captured);
    const snapshot = await loadAccountSnapshot(accountA.dataSyncId);
    expect(snapshot.sessionInfo.dataSyncId).toBe(accountA.dataSyncId);
    expect(snapshot.settings.videoOrder).toBe('shuffle');
    expect(snapshot.videos).toEqual(videosA);
    expect(snapshot.syncMeta.lastQuickSyncTime).toBe(10);
    const current = await loadAccountSnapshot(accountA.dataSyncId);
    expect(current.sessionInfo.dataSyncId).toBe(accountB.dataSyncId);
    expect(current.settings.videoOrder).toBe('shuffle');
    expect(current.videos).toEqual(videosA);
    expect((await loadAccountSnapshot(accountB.dataSyncId)).syncMeta.lastQuickSyncTime).toBe(20);
  });
});

describe('loadCachedVideos', () => {
  it('returns empty array when storage is empty', async () => {
    expect(await loadCachedVideos(cacheProfile)).toEqual([]);
  });
});

describe('saveSyncResult', () => {
  it('preserves quota diagnostics through the I/O error wrapper', async () => {
    const failure = new Error('QUOTA_BYTES quota exceeded');
    vi.mocked(chrome.storage.local.set).mockRejectedValueOnce(failure);
    const log = vi.spyOn(logger, 'error').mockImplementation(() => {});
    try {
      const pending = saveSyncResult([], { cachedVideoCount: 0, syncedPlaylistId: 'WL' }, cacheProfile);
      await expect(pending).rejects.toMatchObject({ code: 'storage-io-failed', cause: failure });
      expect(log).toHaveBeenCalledWith(expect.stringContaining('Storage quota exceeded'));
    } finally { log.mockRestore(); }
  });

  it('atomically persists videos and syncMeta in a single operation', async () => {
    const videos: CachedVideo[] = [
      {
        id: 'abc123',
        title: 'Test Video',
        thumbnailUrl: 'https://i.ytimg.com/vi/abc123/hqdefault.jpg',
        thumbnailWidth: 360,
        thumbnailHeight: 202,
        durationText: '12:34',
        authorName: 'Test Channel',
        authorUrl: '/channel/UC123',
        viewCountText: '1.2M views',
        publishedTimeText: '2 days ago',
      },
    ];
    const meta: SyncMeta = {
      lastQuickSyncTime: 1000,
      cachedVideoCount: 1,
      syncedPlaylistId: 'WL',
    };

    await saveSyncResult(videos, meta, cacheProfile);
    expect(chrome.storage.local.set).toHaveBeenCalledExactlyOnceWith({
      [`cachedVideos:yt:${cacheProfile}`]: videos, [`syncMeta:yt:${cacheProfile}`]: meta,
    });

    expect(await loadCachedVideos(cacheProfile)).toEqual(videos);
    expect(await loadSyncMeta(cacheProfile)).toEqual(meta);
  });
});

describe('removeCachedVideo', () => {
  it('removes a video and updates syncMeta cachedVideoCount', async () => {
    const v1: CachedVideo = { id: 'v1', title: 'Video 1', thumbnailUrl: 'https://img/1' };
    const v2: CachedVideo = { id: 'v2', title: 'Video 2', thumbnailUrl: 'https://img/2' };
    await saveSyncResult([v1, v2], { cachedVideoCount: 2, lastQuickSyncTime: 5000, syncedPlaylistId: 'WL' }, cacheProfile);

    const result = await removeCachedVideo('v1', cacheProfile);
    expect(result).toBe(true);

    const remaining = await loadCachedVideos(cacheProfile);
    expect(remaining).toEqual([v2]);
    const meta = await loadSyncMeta(cacheProfile);
    expect(meta.cachedVideoCount).toBe(1);
    expect(meta.lastQuickSyncTime).toBe(5000);
  });

  it('returns false and does not mutate storage if video is not found', async () => {
    const v1: CachedVideo = { id: 'v1', title: 'Video 1', thumbnailUrl: 'https://img/1' };
    await saveSyncResult([v1], { cachedVideoCount: 1, syncedPlaylistId: 'WL' }, cacheProfile);

    const result = await removeCachedVideo('non-existent', cacheProfile);
    expect(result).toBe(false);

    expect(await loadCachedVideos(cacheProfile)).toEqual([v1]);
    expect((await loadSyncMeta(cacheProfile)).cachedVideoCount).toBe(1);
  });
});

describe('loadSyncLogs / appendSyncLog', () => {
  it('preserves optional support data when ordinary logs are appended or cleared', async () => {
    const capture = { status: 'recording', id: '58dc656b-2b0c-41c8-9365-123456789abc', startedAt: 1 };
    const support = [{ event: 'keep-support-history' }];
    store.supportCapture = capture;
    store.supportLogs = support;
    await appendSyncLog({ timestamp: new Date().toISOString(), level: 'error', context: 'Sync', message: 'failure' });
    await clearSyncLogs();
    expect(store.supportCapture).toEqual(capture);
    expect(store.supportLogs).toEqual(support);
  });
  const createLog = (message: string): LogEntry => ({
    timestamp: '2026-01-01T00:00:00.000Z',
    level: 'info',
    context: 'Test',
    message,
  });

  it('returns empty array when storage is empty', async () => {
    expect(await loadSyncLogs()).toEqual([]);
  });

  it('normalizes legacy logs and drops malformed entries and unknown fields', async () => {
    store.syncLogs = [
      { timestamp: '2026-01-01T00:00:00.000Z', level: 'warn', context: 'Legacy', message: 'kept', data: { private: 'ignored' } },
      { message: 'missing required fields' },
      null,
      'not a log',
    ];

    expect(await loadSyncLogs()).toEqual([{
      timestamp: '2026-01-01T00:00:00.000Z',
      level: 'warn',
      context: 'Legacy',
      message: 'kept',
    }]);

    store.syncLogs = { message: 'not an array' };
    expect(await loadSyncLogs()).toEqual([]);
  });

  it('bounds pending append writes and recovers after the burst drains', async () => {
    const writes = Array.from({ length: 50 }, (_, index) => appendSyncLog(createLog(`burst-${index}`)));
    await expect(appendSyncLog(createLog('overflow'))).rejects.toThrow('queue is full');
    await Promise.all(writes);
    await expect(appendSyncLog(createLog('after-drain'))).resolves.toBeUndefined();
    expect(await loadSyncLogs()).toHaveLength(50);
  });

  it('normalizes only the newest 50 persisted entries', async () => {
    store.syncLogs = Array.from({ length: 200 }, (_, index) => ({
      timestamp: '2026-01-01T00:00:00.000Z',
      level: 'info',
      context: 'Test',
      message: `entry-${index}`,
      legacyData: { unbounded: true },
    }));

    const logs = await loadSyncLogs();

    expect(logs).toHaveLength(50);
    expect(logs[0].message).toBe('entry-150');
    expect(logs[49].message).toBe('entry-199');
    expect(logs[0]).not.toHaveProperty('legacyData');
  });

  it('appends log entries', async () => {
    const entry1 = createLog('first');
    const entry2 = createLog('second');
    await appendSyncLog(entry1);
    await appendSyncLog(entry2);
    expect(await loadSyncLogs()).toEqual([entry1, entry2]);
  });

  it('caps logs at 50 entries', async () => {
    for (let i = 0; i < 60; i++) {
      await appendSyncLog(createLog(`entry-${i}`));
    }
    const logs = await loadSyncLogs();
    expect(logs).toHaveLength(50);
    expect(logs[0].message).toBe('entry-10');
    expect(logs[49].message).toBe('entry-59');
  });

  it('clears all log entries', async () => {
    await appendSyncLog(createLog('first'));
    await appendSyncLog(createLog('second'));
    expect(await loadSyncLogs()).toHaveLength(2);

    await clearSyncLogs();
    expect(await loadSyncLogs()).toEqual([]);
  });

  it('increments count and updates timestamp on deduplication', async () => {
    const entry: LogEntry = {
      timestamp: '2026-01-01T00:00:00.000Z',
      level: 'error',
      context: 'Sync',
      message: 'Network failed',
    };
    await appendSyncLog(entry);

    let logs = await loadSyncLogs();
    expect(logs).toHaveLength(1);
    expect(logs[0].message).toBe('Network failed');
    expect(logs[0].count).toBeUndefined();

    // Append duplicate entry with updated timestamp
    const duplicateEntry: LogEntry = {
      timestamp: '2026-01-01T00:01:00.000Z',
      level: 'error',
      context: 'Sync',
      message: 'Network failed',
    };
    await appendSyncLog(duplicateEntry);

    logs = await loadSyncLogs();
    expect(logs).toHaveLength(1);
    expect(logs[0].count).toBe(2);
    expect(logs[0].timestamp).toBe('2026-01-01T00:01:00.000Z');
  });
});

describe('loadSessionInfo / saveSessionInfo', () => {
  it('returns undefined values when storage is empty', async () => {
    const info = await loadSessionInfo();
    expect(info.sessionIndex).toBeUndefined();
    expect(info.delegatedSessionId).toBeUndefined();
  });

  it('persists and loads session config values', async () => {
    await saveSessionInfo(2, 'brand_123_abc');
    const info = await loadSessionInfo();
    expect(info.sessionIndex).toBe(2);
    expect(info.delegatedSessionId).toBe('brand_123_abc');
  });

  it('handles optional/undefined parameters', async () => {
    await saveSessionInfo(undefined, undefined);
    const info = await loadSessionInfo();
    expect(info.sessionIndex).toBeUndefined();
    expect(info.delegatedSessionId).toBeUndefined();
  });

  it('persists null sessionIndex for anonymous evaluated sessions', async () => {
    await saveSessionInfo(null, undefined);
    const info = await loadSessionInfo();
    expect(info.sessionIndex).toBeNull();
    expect(info.delegatedSessionId).toBeUndefined();
  });
});

describe('loadSyncMeta / saveSyncMeta', () => {
  it('returns default meta when storage is empty', async () => {
    const meta = await loadSyncMeta(cacheProfile);
    expect(meta).toEqual({ cachedVideoCount: 0, syncedPlaylistId: 'WL' });
  });

  it('persists and loads sync metadata', async () => {
    const meta: SyncMeta = {
      lastQuickSyncTime: 1000,
      lastFullSyncTime: 2000,
      cachedVideoCount: 200,
      syncedPlaylistId: 'WL',
    };
    await saveSyncMeta(meta, cacheProfile);
    expect(await loadSyncMeta(cacheProfile)).toEqual(meta);
  });
});

describe('sync progress (session storage)', () => {
  it('returns null when no progress', async () => {
    expect(await loadSyncProgress()).toBeNull();
  });

  it('saves and loads progress', async () => {
    const progress: SyncProgress = {
      type: 'full',
      phase: 'fetching',
      fetched: 60,
      total: 200,
      page: 3,
      startedAt: Date.now(),
    };
    await saveSyncProgress(progress);
    expect(await loadSyncProgress()).toEqual(progress);
  });

  it('clears progress', async () => {
    await saveSyncProgress({ type: 'quick', phase: 'fetching', fetched: 20, total: 20, page: 1, startedAt: Date.now() });
    await clearSyncProgress();
    expect(await loadSyncProgress()).toBeNull();
  });
});

describe('opportunistic sync attempt timestamp (session storage)', () => {
  it('returns null when no attempt timestamp recorded', async () => {
    expect(await loadLastOpportunisticAttemptTime(cacheProfile)).toBeNull();
  });

  it('saves and loads opportunistic attempt timestamp', async () => {
    const now = 1_700_000_123_456;
    await saveLastOpportunisticAttemptTime(now, cacheProfile);
    expect(await loadLastOpportunisticAttemptTime(cacheProfile)).toBe(now);
    expect(await loadLastOpportunisticAttemptTime('other||')).toBeNull();
  });
});

describe('resetFullSyncFailureCount', () => {
  it('resets failure count to 0 when greater than 0', async () => {
    await saveSyncMeta({ cachedVideoCount: 5, syncedPlaylistId: 'WL', fullSyncFailureCount: 3 }, cacheProfile);
    await resetFullSyncFailureCount(cacheProfile);
    const meta = await loadSyncMeta(cacheProfile);
    expect(meta.fullSyncFailureCount).toBe(0);
    expect(meta.cachedVideoCount).toBe(5);
  });

  it('leaves storage untouched when failure count is already 0 or undefined', async () => {
    // When fullSyncFailureCount is undefined
    await saveSyncMeta({ cachedVideoCount: 5, syncedPlaylistId: 'WL' }, cacheProfile);
    vi.mocked(chrome.storage.local.set).mockClear();
    await resetFullSyncFailureCount(cacheProfile);
    expect(chrome.storage.local.set).not.toHaveBeenCalled();

    // When fullSyncFailureCount is 0
    await saveSyncMeta({ cachedVideoCount: 5, syncedPlaylistId: 'WL', fullSyncFailureCount: 0 }, cacheProfile);
    vi.mocked(chrome.storage.local.set).mockClear();
    await resetFullSyncFailureCount(cacheProfile);
    expect(chrome.storage.local.set).not.toHaveBeenCalled();
  });
});

describe('remote config storage', () => {
  it('loadRemoteConfigState returns null when empty', async () => {
    expect(await loadRemoteConfigState()).toBeNull();
  });

  it('saveRemoteConfigState persists and loadRemoteConfigState retrieves config', async () => {
    const state = {
      config: {
        innertube: { clientVersion: '2.20260821.00.00' },
      },
      etag: '"test-etag"',
    };
    await saveRemoteConfigState(state);
    expect(await loadRemoteConfigState()).toEqual(state);
  });
});
