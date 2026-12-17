import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../../shared/schemas';

let state: Record<string, unknown>;
let volatile: Record<string, unknown>;
let boundary: number;
let stopAt: number | undefined;
let stopAfter: boolean;
let persistentFailure: boolean;
let migrations: typeof import('./storageMigrations');

function operation<T>(run: () => T): T {
  boundary += 1;
  const fail = stopAt !== undefined && (boundary === stopAt || (persistentFailure && boundary >= stopAt));
  if (fail && !stopAfter) throw new Error('Simulated interruption');
  const result = run();
  if (fail && stopAfter) throw new Error('Simulated lost acknowledgement');
  return result;
}

function releasedV10Store(): Record<string, unknown> {
  const settings = { ...DEFAULT_SETTINGS, playlistId: 'PL_keep', enabled: false };
  return {
    storageSchemaVersion: 1, settings,
    accountSettings: { version: 1, profiles: { 'yt:profile': { name: 'Profile', settings } } },
    sessionInfo: { sessionIndex: 2, delegatedSessionId: 'brand', dataSyncId: 'profile' },
    cachedVideos: [{ id: 'keep', title: 'Cached in 1.0.0', thumbnailUrl: 'https://img/keep', setVideoId: 'entry' }],
    syncMeta: { cachedVideoCount: 1, syncedPlaylistId: 'PL_keep', lastFullSyncTime: 123 },
    remoteConfig: { config: { innertube: { clientVersion: 'keep' } }, etag: 'keep' },
    innertube_context_cache: { opaque: { data: 'AA==', cachedAt: 123 } }, syncLogs: [], unrelated: true,
  };
}

function currentStore(source = releasedV10Store()): Record<string, unknown> {
  const { cachedVideos, syncMeta, ...rest } = source;
  return {
    ...rest,
    storageSchemaVersion: 1,
    'cachedVideos:yt:profile': cachedVideos,
    'syncMeta:yt:profile': syncMeta,
  };
}

beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers();
  state = {};
  volatile = { syncProgress: { phase: 'fetching' }, lastOpportunisticAttemptTime: 123 };
  boundary = 0;
  stopAt = undefined;
  stopAfter = false;
  persistentFailure = false;
  vi.stubGlobal('chrome', { storage: {
    local: {
      get: vi.fn(async (keys: string[]) => operation(() => structuredClone(Object.fromEntries(
        keys.filter(key => key in state).map(key => [key, state[key]]),
      )))),
      set: vi.fn(async (data: Record<string, unknown>) => operation(() => Object.assign(state, structuredClone(data)))),
      remove: vi.fn(async (keys: string | string[]) => operation(() => {
        for (const key of typeof keys === 'string' ? [keys] : keys) delete state[key];
      })),
      clear: vi.fn(async () => operation(() => { state = {}; })),
    },
    session: {
      remove: vi.fn(async (keys: string | string[]) => operation(() => {
        for (const key of typeof keys === 'string' ? [keys] : keys) delete volatile[key];
      })),
      clear: vi.fn(async () => operation(() => { volatile = {}; })),
    },
  } });
  migrations = await import('./storageMigrations');
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('current storage initialization', () => {
  it('creates the current v1 schema directly without a migration journal', async () => {
    state.unrelated = { keep: true };
    await migrations.ensureStorageReady();
    expect(state).toEqual({
      storageSchemaVersion: 1, settings: { ...DEFAULT_SETTINGS, enabled: false },
      accountSettings: { version: 1, profiles: {} }, sessionInfo: {},
      syncLogs: [], unrelated: { keep: true },
    });
    expect(chrome.storage.local.remove).not.toHaveBeenCalled();
    expect(volatile).toEqual({ lastOpportunisticAttemptTime: 123 });
    expect(migrations.isStorageReady()).toBe(true);
  });

  it('does not rewrite accounts, routing, caches or configuration on an ordinary activation', async () => {
    state = currentStore();
    const original = structuredClone(state);
    await migrations.ensureStorageReady();
    expect(state).toEqual(original);
    expect(chrome.storage.local.set).not.toHaveBeenCalled();
    expect(chrome.storage.local.remove).not.toHaveBeenCalled();
    expect(volatile).toEqual({ lastOpportunisticAttemptTime: 123 });
  });

  it('fills only missing installation keys without overwriting present data', async () => {
    state = currentStore();
    delete state.storageSchemaVersion;
    delete state.syncLogs;
    const original = structuredClone(state);
    await migrations.ensureStorageReady();
    expect(state).toEqual({ ...original, storageSchemaVersion: 1, syncLogs: [] });
    expect(chrome.storage.local.remove).not.toHaveBeenCalled();
  });

  it('shares initialization between concurrent callers', async () => {
    const first = migrations.ensureStorageReady();
    expect(migrations.ensureStorageReady()).toBe(first);
    await first;
    expect(await migrations.getStorageStatus()).toEqual({ status: 'ready', version: 1 });
    expect(vi.mocked(chrome.storage.local.set).mock.calls.filter(([data]) => 'storageSchemaVersion' in data)).toHaveLength(1);
  });

  it.each([0, -1, NaN, 1.5, '1', 99])('preserves data and reports stage when the version cannot be supported: %s', async version => {
    state = { ...currentStore(), storageSchemaVersion: version };
    const original = structuredClone(state);
    await expect(migrations.ensureStorageReady()).rejects.toMatchObject({ stage: 'schema-version' });
    expect(state).toEqual(original);
    expect(chrome.storage.local.set).not.toHaveBeenCalled();
    expect(chrome.storage.local.remove).not.toHaveBeenCalled();
    const status = await migrations.getStorageStatus();
    expect(status).toMatchObject({
      status: 'error',
      code: version === 99 ? 'unsupported-version' : 'invalid-storage',
      stage: 'schema-version',
    });
  });

  it('recovers per-field preference conflicts (e.g. future enum values after rollback) without blocking startup', async () => {
    state = {
      ...currentStore(),
      settings: { ...DEFAULT_SETTINGS, displayMode: 'future-mode', maxVideos: 99_999 },
      accountSettings: {
        version: 1,
        profiles: {
          'yt:profile': {
            name: 'Personal',
            settings: { ...DEFAULT_SETTINGS, enabled: 'invalid', displayMode: 'future-mode' },
          },
        },
      },
    };
    await expect(migrations.ensureStorageReady()).resolves.toBeUndefined();
    expect(migrations.isStorageReady()).toBe(true);
  });

  it('blocks structurally corrupt account preferences root without overwriting data and exposes stage', async () => {
    state = { ...currentStore(), accountSettings: { version: 2, profiles: 'corrupt' } };
    const original = structuredClone(state);
    await expect(migrations.ensureStorageReady()).rejects.toMatchObject({ code: 'invalid-storage', stage: 'preferences' });
    expect(state).toEqual(original);
    await expect(migrations.retryStorageInitialization()).rejects.toMatchObject({ code: 'invalid-storage', stage: 'preferences' });
    expect(await migrations.getStorageStatus()).toMatchObject({
      status: 'error',
      code: 'invalid-storage',
      stage: 'preferences',
    });
  });

  it('recovers from corrupt or future storage via explicit resetStorageData()', async () => {
    state = { ...currentStore(), storageSchemaVersion: 99, laterfeedSession: { version: 1 } };
    await expect(migrations.ensureStorageReady()).rejects.toMatchObject({ code: 'unsupported-version' });

    await migrations.resetStorageData();

    expect(migrations.isStorageReady()).toBe(true);
    expect(await migrations.getStorageStatus()).toEqual({ status: 'ready', version: 1 });
    expect(state).toEqual({
      storageSchemaVersion: 1,
      settings: { ...DEFAULT_SETTINGS, enabled: false },
      accountSettings: { version: 1, profiles: {} },
      sessionInfo: {},
      syncLogs: [],
    });
    expect(volatile).toEqual({});
  });

  it('shares concurrent explicit retries after an I/O failure', async () => {
    stopAt = 1;
    persistentFailure = true;
    const failure = expect(migrations.ensureStorageReady()).rejects.toMatchObject({ code: 'storage-io-failed' });
    await vi.runAllTimersAsync();
    await failure;
    expect(chrome.storage.local.get).toHaveBeenCalledTimes(3);
    expect(await migrations.getStorageStatus()).toMatchObject({ status: 'error', code: 'storage-io-failed', stage: 'io' });
    expect(chrome.storage.local.get).toHaveBeenCalledTimes(3);
    stopAt = undefined;
    await Promise.all([migrations.retryStorageInitialization(), migrations.retryStorageInitialization()]);
    expect(vi.mocked(chrome.storage.local.set).mock.calls.filter(([data]) => 'storageSchemaVersion' in data)).toHaveLength(1);
  });

  it('automatically recovers a transient I/O failure while sharing the entire attempt', async () => {
    stopAt = 1;
    const pending = migrations.ensureStorageReady();
    expect(migrations.ensureStorageReady()).toBe(pending);
    await vi.advanceTimersByTimeAsync(999);
    expect(chrome.storage.local.get).toHaveBeenCalledOnce();
    expect(migrations.isStorageReady()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await pending;
    expect(migrations.isStorageReady()).toBe(true);
    expect(state.storageSchemaVersion).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('uses the second backoff only when a second I/O attempt also fails', async () => {
    vi.mocked(chrome.storage.local.get)
      .mockRejectedValueOnce(new Error('First I/O failure'))
      .mockRejectedValueOnce(new Error('Second I/O failure'));
    const pending = migrations.ensureStorageReady();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(chrome.storage.local.get).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(2_999);
    expect(chrome.storage.local.get).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    await pending;
    expect(migrations.isStorageReady()).toBe(true);
  });

  it('does not retry unexpected migration code failures automatically or manually', async () => {
    state = currentStore();
    const original = structuredClone(state);
    const runner = await import('./storageMigrationRunner');
    const run = vi.spyOn(runner, 'runStorageMigrations').mockRejectedValueOnce(new Error('Unexpected migration defect'));
    await expect(migrations.ensureStorageReady()).rejects.toMatchObject({ code: 'migration-failed', stage: 'migration' });
    await expect(migrations.retryStorageInitialization()).rejects.toMatchObject({ code: 'migration-failed', stage: 'migration' });
    expect(run).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
    expect(state).toEqual(original);
  });

  it.each([false, true])('resumes interrupted installation without replacing an existing account (after write: %s)', async after => {
    await migrations.ensureStorageReady();
    const total = boundary;
    for (let fault = 1; fault <= total; fault++) {
      vi.resetModules();
      migrations = await import('./storageMigrations');
      // A previously completed part of an install must survive every retry boundary.
      const accounts = { version: 1, profiles: { 'yt:keep': { settings: { ...DEFAULT_SETTINGS, playlistId: 'PL_keep' } } } };
      state = { accountSettings: structuredClone(accounts) };
      volatile = { syncProgress: { phase: 'fetching' }, lastOpportunisticAttemptTime: 456 };
      boundary = 0;
      stopAt = fault;
      stopAfter = after;
      persistentFailure = true;
      const failure = expect(migrations.ensureStorageReady()).rejects.toMatchObject({ code: 'storage-io-failed' });
      await vi.runAllTimersAsync();
      await failure;
      expect(migrations.isStorageReady()).toBe(false);
      stopAt = undefined;
      vi.resetModules();
      migrations = await import('./storageMigrations');
      await migrations.ensureStorageReady();
      expect(state.storageSchemaVersion).toBe(1);
      expect(state.accountSettings).toEqual(accounts);
      expect(volatile).toEqual({ lastOpportunisticAttemptTime: 456 });
    }
  });
});

describe('best-effort v1.0.x legacy global cache transition (stays on schema version 1)', () => {
  it('moves the active profile cache to profile-scoped keys and removes global keys without bumping schema version', async () => {
    const source = releasedV10Store();
    source.accountSettings = { version: 1, profiles: {
      'yt:profile': { settings: { ...DEFAULT_SETTINGS, playlistId: 'PL_new' } },
      'yt:other': { settings: { ...DEFAULT_SETTINGS, enabled: false } },
    } };
    source.laterfeedSession = { version: 1, origin: 'https://example.test', session: { accessToken: 'keep' } };
    state = structuredClone(source);

    await migrations.ensureStorageReady();

    expect(state).toEqual(currentStore(source));
    expect(state.storageSchemaVersion).toBe(1);
    expect(state).not.toHaveProperty('cachedVideos');
    expect(state).not.toHaveProperty('syncMeta');
    expect(state).not.toHaveProperty('cachedVideos:yt:other');
  });

  it('preserves a successfully synchronized empty playlist', async () => {
    const source = releasedV10Store();
    source.cachedVideos = [];
    source.syncMeta = { cachedVideoCount: 0, syncedPlaylistId: 'WL', lastQuickSyncTime: 123 };
    state = structuredClone(source);
    await migrations.ensureStorageReady();
    expect(state).toEqual(currentStore(source));
  });

  it.each([{}, { sessionIndex: null }])('removes empty global cache keys when there is no signed-in owner (%j)', async sessionInfo => {
    state = { ...releasedV10Store(), sessionInfo, cachedVideos: [], syncMeta: { cachedVideoCount: 0, syncedPlaylistId: 'WL' } };
    await migrations.ensureStorageReady();
    expect(state.storageSchemaVersion).toBe(1);
    expect(state).not.toHaveProperty('cachedVideos:yt:profile');
    expect(state).not.toHaveProperty('cachedVideos');
    expect(state).not.toHaveProperty('syncMeta');
  });

  it('discards an unowned nonempty legacy cache without bricking startup', async () => {
    state = { ...releasedV10Store(), sessionInfo: { sessionIndex: null } };
    await expect(migrations.ensureStorageReady()).resolves.toBeUndefined();
    expect(migrations.isStorageReady()).toBe(true);
    expect(state.storageSchemaVersion).toBe(1);
    expect(state).not.toHaveProperty('cachedVideos');
    expect(state).not.toHaveProperty('syncMeta');
    expect(state).not.toHaveProperty('cachedVideos:yt:profile');
  });

  it('discards a malformed legacy cache without bricking startup and preserves user preferences', async () => {
    const source = releasedV10Store();
    state = { ...source, cachedVideos: [{ id: 123, bad: true }], syncMeta: 'broken' };
    await expect(migrations.ensureStorageReady()).resolves.toBeUndefined();
    expect(migrations.isStorageReady()).toBe(true);
    expect(state.accountSettings).toEqual(source.accountSettings);
    expect(state).not.toHaveProperty('cachedVideos');
    expect(state).not.toHaveProperty('syncMeta');
    expect(state).not.toHaveProperty('cachedVideos:yt:profile');
  });

  it('preserves existing profile-scoped cache if legacy keys reappear (e.g. after rollback to v1.0.1 and re-upgrade)', async () => {
    const existingVideos = [{ id: 'newer', title: 'Newer', thumbnailUrl: 'https://img/newer' }];
    const existingMeta = { cachedVideoCount: 1, syncedPlaylistId: 'WL', lastFullSyncTime: 999 };
    state = {
      ...releasedV10Store(),
      'cachedVideos:yt:profile': existingVideos,
      'syncMeta:yt:profile': existingMeta,
    };
    await migrations.ensureStorageReady();
    expect(state['cachedVideos:yt:profile']).toEqual(existingVideos);
    expect(state['syncMeta:yt:profile']).toEqual(existingMeta);
    expect(state).not.toHaveProperty('cachedVideos');
    expect(state).not.toHaveProperty('syncMeta');
  });

  it.each([false, true])('resumes across every interrupted legacy cache transition boundary (after write: %s)', async after => {
    state = releasedV10Store();
    await migrations.ensureStorageReady();
    const total = boundary;
    const destination = currentStore();
    for (let fault = 1; fault <= total; fault++) {
      vi.resetModules();
      migrations = await import('./storageMigrations');
      state = releasedV10Store();
      boundary = 0;
      stopAt = fault;
      stopAfter = after;
      persistentFailure = true;
      const failure = expect(migrations.ensureStorageReady()).rejects.toMatchObject({ code: 'storage-io-failed' });
      await vi.runAllTimersAsync();
      await failure;

      stopAt = undefined;
      vi.resetModules();
      migrations = await import('./storageMigrations');
      await migrations.ensureStorageReady();
      expect(state).toEqual(destination);
    }
  });
});
