import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../../shared/schemas';
import type { AppSettings } from '../../shared/types';
import { IDENTITY_STORAGE_KEY } from './identityStore';

vi.mock('./syncRunner', () => ({
  cancelActiveSync: vi.fn(() => Promise.resolve()),
  runSingleSync: vi.fn(() => Promise.resolve({ ok: true, syncType: 'quick', freshCount: 0, totalCached: 0 })),
}));
vi.mock('./playlistActions', () => ({
  moveVideoToArchivePlaylist: vi.fn(async () => ({ ok: true })),
  verifyArchivePlaylist: vi.fn(async () => ({ status: 'verified', title: 'Archive' })),
}));
vi.mock('./userPlaylists', () => ({
  fetchUserPlaylists: vi.fn(async () => ({ ok: true, playlists: [] })),
}));
vi.mock('./remoteConfig', () => ({ fetchRemoteConfig: vi.fn(() => Promise.resolve()) }));
vi.mock('./sessionCoordinator', () => ({
  handleSessionReport: vi.fn(() => Promise.resolve({ status: 'unchanged' })),
  saveAccountSettings: vi.fn(() => Promise.resolve()),
}));
vi.mock('./innertubeCache', () => ({ clearInnertubeContextCache: vi.fn(() => Promise.resolve()) }));
vi.mock('./commands', () => ({ initCommands: vi.fn() }));
vi.mock('./backgroundLogger', () => ({
  bgLogger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

type AlarmRecord = {
  name: string;
  scheduledTime: number;
  periodInMinutes?: number;
};

describe('background storage and alarm lifecycle integration', () => {
  let stored: Record<string, unknown>;
  let alarms: Map<string, AlarmRecord>;
  let startupListeners: Array<() => void>;
  let messageListener: (message: unknown, sender: chrome.runtime.MessageSender, respond: (value?: unknown) => void) => boolean | void;
  const initialTime = 1_800_000_000_000;

  async function createAlarm(name: string, info: chrome.alarms.AlarmCreateInfo): Promise<void> {
    alarms.set(name, {
      name,
      scheduledTime: info.when ?? Date.now() + (info.delayInMinutes ?? info.periodInMinutes ?? 0) * 60_000,
      ...(info.periodInMinutes === undefined ? {} : { periodInMinutes: info.periodInMinutes }),
    });
  }

  function chromeStub(): object {
    return {
      action: { setBadgeText: vi.fn(async () => {}) },
      storage: {
        local: {
          get: vi.fn(async (keys: string[]) => Object.fromEntries(keys
            .filter((key) => stored[key] !== undefined)
            .map((key) => [key, stored[key]]))),
          set: vi.fn(async (values: Record<string, unknown>) => { Object.assign(stored, values); }),
          remove: vi.fn(async (keys: string | string[]) => {
            for (const key of typeof keys === 'string' ? [keys] : keys) delete stored[key];
          }),
          clear: vi.fn(async () => { stored = {}; }),
        },
        session: {
          remove: vi.fn(async () => undefined),
          set: vi.fn(async () => undefined),
          clear: vi.fn(async () => undefined),
        },
        onChanged: { addListener: vi.fn() },
      },
      alarms: {
        create: vi.fn(createAlarm),
        clear: vi.fn(async (name: string) => alarms.delete(name)),
        clearAll: vi.fn(async () => { alarms.clear(); }),
        get: vi.fn(async (name: string) => alarms.get(name)),
        getAll: vi.fn(async () => [...alarms.values()]),
        onAlarm: { addListener: vi.fn() },
      },
      runtime: {
        id: 'test',
        onMessage: { addListener: (listener: typeof messageListener) => { messageListener = listener; } },
        onInstalled: { addListener: vi.fn() },
        onStartup: { addListener: (listener: () => void) => startupListeners.push(listener) },
        getURL: vi.fn((path: string) => `chrome-extension://test/${path}`),
      },
      commands: { onCommand: { addListener: vi.fn() } },
      identity: {},
    };
  }

  async function activateWorker() {
    const alarmModule = await import('./alarms');
    const setupAlarmsSpy = vi.spyOn(alarmModule, 'setupAlarms');
    await import('./background');
    await vi.waitFor(() => expect(setupAlarmsSpy).toHaveBeenCalled());
    const result = setupAlarmsSpy.mock.results.at(-1);
    if (result?.type !== 'return') throw new Error('Alarm reconciliation did not return its setup promise.');
    await result.value;
    return setupAlarmsSpy;
  }

  async function awaitNextSetup(setupAlarmsSpy: Awaited<ReturnType<typeof activateWorker>>, previousCalls: number): Promise<void> {
    await vi.waitFor(() => expect(setupAlarmsSpy).toHaveBeenCalledTimes(previousCalls + 1));
    const result = setupAlarmsSpy.mock.results[previousCalls];
    if (result?.type !== 'return') throw new Error('Alarm reconciliation did not return its setup promise.');
    await result.value;
  }

  function createPeriodic(name: string, scheduledTime: number, periodInMinutes: number): AlarmRecord {
    return { name, scheduledTime, periodInMinutes };
  }

  function createRetry(scheduledTime: number): AlarmRecord {
    return { name: 'yt-wl-full-sync-retry:profile-a||', scheduledTime };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    vi.spyOn(Date, 'now').mockReturnValue(initialTime);
    stored = {
      storageSchemaVersion: 1,
      settings: { ...DEFAULT_SETTINGS, enabled: true } satisfies AppSettings,
      accountSettings: { version: 1, profiles: {} },
      sessionInfo: { sessionIndex: 0, dataSyncId: 'profile-a||' },
      'syncMeta:yt:profile-a||': { cachedVideoCount: 0, syncedPlaylistId: 'WL', lastFullSyncTime: initialTime },
    };
    alarms = new Map();
    startupListeners = [];
    vi.stubGlobal('chrome', chromeStub());
  });

  it('replaces the saved announcement ID only for the options page', async () => {
    await activateWorker();
    stored.lastDismissedAnnouncementId = 'old-incident';
    const event = { type: 'DISMISS_ANNOUNCEMENT', id: 'new-incident', storageSchemaVersion: 1 };
    const reject = await new Promise<unknown>(resolve => {
      messageListener(event, { id: 'test', url: 'https://www.youtube.com/' }, resolve);
    });
    expect(reject).toEqual({ ok: false, error: 'forbidden' });
    expect(stored.lastDismissedAnnouncementId).toBe('old-incident');

    const reply = await new Promise<unknown>(resolve => {
      messageListener(event, { id: 'test', url: 'chrome-extension://test/src/pages/options/index.html' }, resolve);
    });
    expect(reply).toEqual({ ok: true });
    expect(stored.lastDismissedAnnouncementId).toBe('new-incident');
  });

  it('persists toolbar visibility from the top YouTube frame as a standalone preference', async () => {
    await activateWorker();
    const initial = structuredClone(stored);
    const sender = { id: 'test', frameId: 0, url: 'https://www.youtube.com/' };
    const message = { type: 'SET_SEARCH_PANEL_VISIBILITY', storageSchemaVersion: 1, payload: { visible: false } };
    const invalidReply = vi.fn();
    expect(messageListener({ ...message, payload: { visible: 'false' } }, sender, invalidReply)).toBe(false);
    expect(invalidReply).not.toHaveBeenCalled();

    const reject = await new Promise<unknown>(resolve => {
      messageListener(message, { ...sender, frameId: 1 }, resolve);
    });
    expect(reject).toEqual({ ok: false });
    expect(stored).toEqual(initial);

    const response = await new Promise<unknown>(resolve => {
      messageListener(message, sender, resolve);
    });
    expect(response).toEqual({ ok: true });
    expect(stored).toEqual({ ...initial, searchPanelVisible: false });
  });

  it('updates the tab profile cache after another profile becomes active', async () => {
    const video = { id: 'shared-video', title: 'Shared video', thumbnailUrl: 'https://example.com/thumb.jpg' };
    const meta = { cachedVideoCount: 1, syncedPlaylistId: 'WL', lastFullSyncTime: initialTime };
    stored['cachedVideos:yt:profile-a||'] = [video];
    stored['syncMeta:yt:profile-a||'] = meta;
    stored['cachedVideos:yt:profile-b||'] = [video];
    stored['syncMeta:yt:profile-b||'] = meta;
    stored.accountSettings = { version: 1, profiles: {
      'yt:profile-a||': { settings: DEFAULT_SETTINGS },
      'yt:profile-b||': { settings: DEFAULT_SETTINGS },
    } };
    stored.sessionInfo = { sessionIndex: 1, dataSyncId: 'profile-b||' };
    await activateWorker();

    const response = await new Promise<unknown>(resolve => {
      messageListener({ type: 'REMOVE_CACHED_VIDEO', storageSchemaVersion: 1,
        dataSyncId: 'profile-a||', playlistId: 'WL', videoId: video.id,
      }, { id: 'test', frameId: 0, url: 'https://www.youtube.com/' }, resolve);
    });

    expect(response).toEqual({ ok: true });
    expect(stored['cachedVideos:yt:profile-a||']).toEqual([]);
    expect(stored['syncMeta:yt:profile-a||']).toEqual({ ...meta, cachedVideoCount: 0 });
    expect(stored['cachedVideos:yt:profile-b||']).toEqual([video]);
    expect(stored['syncMeta:yt:profile-b||']).toEqual(meta);
    expect(stored.sessionInfo).toEqual({ sessionIndex: 1, dataSyncId: 'profile-b||' });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('shows a badge only after I/O retries are exhausted and clears it after explicit recovery', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const get = vi.mocked(chrome.storage.local.get);
    const originalGet = get.getMockImplementation();
    if (!originalGet) throw new Error('Expected storage I/O fixture');
    const original = structuredClone(stored);
    get.mockRejectedValue(new Error('Persistent disk failure'));
    await import('./background');
    const migrationModule = await import('./storageMigrations');
    const outcome = migrationModule.getStorageStatus();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(chrome.action.setBadgeText).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(await outcome).toMatchObject({ status: 'error', code: 'storage-io-failed' });
    expect(chrome.action.setBadgeText).toHaveBeenLastCalledWith({ text: '!' });
    expect(stored).toEqual(original);

    get.mockImplementation(originalGet);
    const reply = await new Promise<unknown>(resolve => {
      messageListener({ type: 'RETRY_STORAGE_INITIALIZATION', storageSchemaVersion: 1 }, {}, resolve);
    });
    expect(reply).toEqual({ status: 'ready', version: 1 });
    expect(chrome.action.setBadgeText).toHaveBeenLastCalledWith({ text: '' });
    expect(stored).toEqual(original);
  });

  it('does not show an error badge for an I/O failure that automatically recovers', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.mocked(chrome.storage.local.get).mockRejectedValueOnce(new Error('Transient disk failure'));
    await import('./background');
    const migrationModule = await import('./storageMigrations');
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await migrationModule.getStorageStatus()).toEqual({ status: 'ready', version: 1 });
    expect(chrome.action.setBadgeText).toHaveBeenCalledWith({ text: '' });
    expect(chrome.action.setBadgeText).not.toHaveBeenCalledWith({ text: '!' });
  });

  it('shows a badge for structurally corrupt data without scheduling automatic retries and recovers via RESET_STORAGE_DATA', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    stored.accountSettings = { version: 2, profiles: 'broken' };
    const original = structuredClone(stored);
    await import('./background');
    const migrationModule = await import('./storageMigrations');
    expect(await migrationModule.getStorageStatus()).toMatchObject({
      status: 'error',
      code: 'invalid-storage',
      stage: 'preferences',
    });
    expect(chrome.action.setBadgeText).toHaveBeenLastCalledWith({ text: '!' });
    expect(vi.getTimerCount()).toBe(0);
    expect(stored).toEqual(original);

    const resetReply = await new Promise<unknown>(resolve => {
      messageListener(
        { type: 'RESET_STORAGE_DATA', storageSchemaVersion: 1 },
        { id: 'test', url: 'chrome-extension://test/src/pages/options/index.html' },
        resolve,
      );
    });
    expect(resetReply).toEqual({ status: 'ready', version: 1 });
    expect(chrome.action.setBadgeText).toHaveBeenLastCalledWith({ text: '' });
    expect(stored.storageSchemaVersion).toBe(1);
    expect(stored.accountSettings).toEqual({ version: 1, profiles: {} });
  });

  it('keeps storage ready if updating the badge itself fails', async () => {
    vi.mocked(chrome.action.setBadgeText).mockRejectedValue(new Error('Toolbar unavailable'));
    await activateWorker();
    const migrationModule = await import('./storageMigrations');
    expect(await migrationModule.getStorageStatus()).toEqual({ status: 'ready', version: 1 });
  });

  it('preserves current periodic deadlines and a pending retry on normal activation', async () => {
    const quick = createPeriodic('yt-wl-quick-sync:profile-a||', Date.now() + 7_000_000, Number(DEFAULT_SETTINGS.syncInterval));
    const full = createPeriodic('yt-wl-full-sync:profile-a||', Date.now() + 19_000_000, Number(DEFAULT_SETTINGS.fullSyncInterval));
    const retry = createRetry(Date.now() + 120_000);
    alarms.set(quick.name, quick);
    alarms.set(full.name, full);
    alarms.set(retry.name, retry);

    await activateWorker();

    expect(alarms.get(quick.name)).toEqual(quick);
    expect(alarms.get(full.name)).toEqual(full);
    expect(alarms.get(retry.name)).toEqual(retry);
  });

  it('restores a missing LaterFeed renewal alarm and preserves it across the next worker activation', async () => {
    const origin = 'https://api.example.test';
    const name = 'laterfeed-session-renewal';
    const retryAt = initialTime + 37_500;
    vi.stubGlobal('__LATERFEED_API_ORIGIN__', origin);
    stored[IDENTITY_STORAGE_KEY] = { version: 1, origin, session: {
      accessToken: 'test-bearer', subjectId: '253a0f76-ae95-4c19-b903-02b2463e5a11',
      expiresAt: new Date(initialTime + 150_000).toISOString(), renewAfter: 3, account: { email: null },
    } };
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(new Response(null, { status: 503 }));
    vi.stubGlobal('fetch', fetch);
    await activateWorker();
    await vi.waitFor(() => expect(alarms.get(name)?.scheduledTime).toBe(retryAt));
    expect(fetch).toHaveBeenCalledExactlyOnceWith(`${origin}/v1/auth/session/renew`, expect.objectContaining({ method: 'POST' }));

    vi.mocked(Date.now).mockReturnValue(initialTime + 10_000);
    vi.mocked(chrome.alarms.get).mockClear();
    vi.resetModules();
    await activateWorker();
    await vi.waitFor(() => expect(chrome.alarms.get).toHaveBeenCalledWith(name));
    expect(alarms.get(name)?.scheduledTime).toBe(retryAt);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('repairs a missing periodic full alarm without disturbing the retry deadline', async () => {
    const quick = createPeriodic('yt-wl-quick-sync:profile-a||', Date.now() + 7_000_000, Number(DEFAULT_SETTINGS.syncInterval));
    const retry = createRetry(Date.now() + 120_000);
    alarms.set(quick.name, quick);
    alarms.set(retry.name, retry);

    await activateWorker();

    expect(alarms.get(quick.name)).toEqual(quick);
    expect(alarms.get('yt-wl-full-sync:profile-a||')).toMatchObject({
      name: 'yt-wl-full-sync:profile-a||', periodInMinutes: Number(DEFAULT_SETTINGS.fullSyncInterval),
    });
    expect(alarms.get(retry.name)).toEqual(retry);
  });

  it('repairs a missing quick alarm while preserving the correct full deadline and retry', async () => {
    const full = createPeriodic('yt-wl-full-sync:profile-a||', Date.now() + 19_000_000, Number(DEFAULT_SETTINGS.fullSyncInterval));
    const retry = createRetry(Date.now() + 120_000);
    alarms.set(full.name, full);
    alarms.set(retry.name, retry);

    await activateWorker();

    expect(alarms.get('yt-wl-quick-sync:profile-a||')).toMatchObject({
      name: 'yt-wl-quick-sync:profile-a||', periodInMinutes: Number(DEFAULT_SETTINGS.syncInterval),
    });
    expect(alarms.get(full.name)).toEqual(full);
    expect(alarms.get(retry.name)).toEqual(retry);
  });

  it('repairs mismatched periodic periods without changing a correct deadline or pending retry', async () => {
    const quick = createPeriodic('yt-wl-quick-sync:profile-a||', Date.now() + 7_000_000, Number(DEFAULT_SETTINGS.syncInterval) + 1);
    const full = createPeriodic('yt-wl-full-sync:profile-a||', Date.now() + 19_000_000, Number(DEFAULT_SETTINGS.fullSyncInterval));
    const retry = createRetry(Date.now() + 120_000);
    alarms.set(quick.name, quick);
    alarms.set(full.name, full);
    alarms.set(retry.name, retry);

    await activateWorker();

    expect(alarms.get(quick.name)).toMatchObject({
      name: quick.name, periodInMinutes: Number(DEFAULT_SETTINGS.syncInterval),
    });
    expect(alarms.get(quick.name)?.scheduledTime).not.toBe(quick.scheduledTime);
    expect(alarms.get(full.name)).toEqual(full);
    expect(alarms.get(retry.name)).toEqual(retry);
  });

  it('repairs a mismatched full period while preserving the correct quick deadline and pending retry', async () => {
    const quick = createPeriodic('yt-wl-quick-sync:profile-a||', Date.now() + 7_000_000, Number(DEFAULT_SETTINGS.syncInterval));
    const full = createPeriodic('yt-wl-full-sync:profile-a||', Date.now() + 19_000_000, Number(DEFAULT_SETTINGS.fullSyncInterval) + 1);
    const retry = createRetry(Date.now() + 120_000);
    alarms.set(quick.name, quick);
    alarms.set(full.name, full);
    alarms.set(retry.name, retry);

    await activateWorker();

    expect(alarms.get(quick.name)).toEqual(quick);
    expect(alarms.get(full.name)).toMatchObject({
      name: full.name, periodInMinutes: Number(DEFAULT_SETTINGS.fullSyncInterval),
    });
    expect(alarms.get(full.name)?.scheduledTime).not.toBe(full.scheduledTime);
    expect(alarms.get(retry.name)).toEqual(retry);
  });

  it('does not push the quick deadline out across repeated worker activations', async () => {
    await activateWorker();
    const firstDeadline = alarms.get('yt-wl-quick-sync:profile-a||')?.scheduledTime;

    vi.mocked(Date.now).mockReturnValue(initialTime + 60_000);
    vi.resetModules();
    await activateWorker();

    expect(alarms.get('yt-wl-quick-sync:profile-a||')?.scheduledTime).toBe(firstDeadline);
  });

  it('keeps the immediate quick alarm behavior for a browser startup event', async () => {
    const setupAlarmsSpy = await activateWorker();
    const beforeStartup = Date.now();
    const previousSetupCalls = setupAlarmsSpy.mock.calls.length;
    for (const listener of startupListeners) listener();
    await awaitNextSetup(setupAlarmsSpy, previousSetupCalls);
    expect(alarms.get('yt-wl-quick-sync:profile-a||')?.scheduledTime).toBe(beforeStartup + 6_000);
  });

  it.each(['yt-wl-quick-sync:profile-a||', 'yt-wl-full-sync:profile-a||'])('repairs %s after startup creation fails without moving the surviving deadline', async failedAlarm => {
    await activateWorker();
    const create = vi.mocked(chrome.alarms.create);
    const failure = new Error('Chrome alarm creation failed');
    let failOnce = true;
    create.mockImplementation(async (name, info) => {
      if (name === undefined) throw new Error('Expected a named sync alarm');
      if (name === failedAlarm && failOnce) {
        failOnce = false;
        alarms.delete(name);
        throw failure;
      }
      await createAlarm(name, info);
    });
    const { bgLogger } = await import('./backgroundLogger');
    for (const listener of startupListeners) listener();
    await vi.waitFor(() => expect(bgLogger.error).toHaveBeenCalledWith('Alarms', 'Startup alarm setup failed', failure));
    expect(alarms.has(failedAlarm)).toBe(false);
    const survivingAlarm = failedAlarm === 'yt-wl-quick-sync:profile-a||' ? 'yt-wl-full-sync:profile-a||' : 'yt-wl-quick-sync:profile-a||';
    const survivingDeadline = alarms.get(survivingAlarm)?.scheduledTime;

    const reply = await new Promise<unknown>(resolve => {
      messageListener({ type: 'RETRY_STORAGE_INITIALIZATION', storageSchemaVersion: 1 }, {}, resolve);
    });
    expect(reply).toEqual({ status: 'ready', version: 1 });
    expect(alarms.has(failedAlarm)).toBe(true);
    expect(alarms.get(survivingAlarm)?.scheduledTime).toBe(survivingDeadline);
  });

  it('preserves startup immediate scheduling during a later normal reconciliation', async () => {
    const setup = await activateWorker();
    const previousCalls = setup.mock.calls.length;
    for (const listener of startupListeners) listener();
    await awaitNextSetup(setup, previousCalls);
    const immediateDeadline = alarms.get('yt-wl-quick-sync:profile-a||')?.scheduledTime;
    expect(immediateDeadline).toBe(initialTime + 6_000);
    vi.mocked(Date.now).mockReturnValue(initialTime + 1_000);
    await new Promise<unknown>(resolve => {
      messageListener({ type: 'RETRY_STORAGE_INITIALIZATION', storageSchemaVersion: 1 }, {}, resolve);
    });
    expect(alarms.get('yt-wl-quick-sync:profile-a||')?.scheduledTime).toBe(immediateDeadline);
  });
});
