import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../../shared/schemas';
import type { AppSettings } from '../../shared/types';

vi.mock('./syncRunner', () => ({
  cancelActiveSync: vi.fn(() => Promise.resolve()),
  runSingleSync: vi.fn(() => Promise.resolve({ ok: true, syncType: 'quick', freshCount: 0, totalCached: 0 })),
}));
vi.mock('./remoteConfig', () => ({ fetchRemoteConfig: vi.fn(() => Promise.resolve()) }));
vi.mock('./sessionCoordinator', () => ({
  handleSessionReport: vi.fn(() => Promise.resolve({ status: 'unchanged' })),
  saveAccountSettings: vi.fn(() => Promise.resolve()),
  SESSION_CHANGE_FULL_SYNC_ALARM_NAME: 'yt-wl-session-change-full-sync',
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
        },
        session: { remove: vi.fn(async () => undefined) },
        onChanged: { addListener: vi.fn() },
      },
      alarms: {
        create: vi.fn(async (name: string, info: { delayInMinutes?: number; periodInMinutes?: number }) => {
          alarms.set(name, {
            name,
            scheduledTime: Date.now() + (info.delayInMinutes ?? info.periodInMinutes ?? 0) * 60_000,
            ...(info.periodInMinutes === undefined ? {} : { periodInMinutes: info.periodInMinutes }),
          });
        }),
        clear: vi.fn(async (name: string) => alarms.delete(name)),
        clearAll: vi.fn(async () => { alarms.clear(); }),
        get: vi.fn(async (name: string) => alarms.get(name)),
        getAll: vi.fn(async () => [...alarms.values()]),
        onAlarm: { addListener: vi.fn() },
      },
      runtime: {
        onMessage: { addListener: (listener: typeof messageListener) => { messageListener = listener; } },
        onInstalled: { addListener: vi.fn() },
        onStartup: { addListener: (listener: () => void) => startupListeners.push(listener) },
        getURL: vi.fn(() => 'chrome-extension://test/'),
      },
      commands: { onCommand: { addListener: vi.fn() } },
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
    return { name: 'yt-wl-full-sync-retry', scheduledTime };
  }

  beforeEach(() => {
    vi.resetModules();
    vi.spyOn(Date, 'now').mockReturnValue(initialTime);
    stored = {
      storageSchemaVersion: 1,
      settings: { ...DEFAULT_SETTINGS, enabled: true } satisfies AppSettings,
      accountSettings: { version: 1, profiles: {} },
      sessionInfo: {},
      syncMeta: { cachedVideoCount: 0, syncedPlaylistId: 'WL' },
    };
    alarms = new Map();
    startupListeners = [];
    vi.stubGlobal('chrome', chromeStub());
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

  it('shows a badge for invalid data without scheduling automatic retries', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    stored.accountSettings = { version: 1, profiles: { 'yt:invalid': { settings: { enabled: 'broken' } } } };
    const original = structuredClone(stored);
    await import('./background');
    const migrationModule = await import('./storageMigrations');
    expect(await migrationModule.getStorageStatus()).toMatchObject({ status: 'error', code: 'invalid-storage' });
    expect(chrome.action.setBadgeText).toHaveBeenLastCalledWith({ text: '!' });
    expect(vi.getTimerCount()).toBe(0);
    expect(stored).toEqual(original);
  });

  it('keeps storage ready if updating the badge itself fails', async () => {
    vi.mocked(chrome.action.setBadgeText).mockRejectedValue(new Error('Toolbar unavailable'));
    await activateWorker();
    const migrationModule = await import('./storageMigrations');
    expect(await migrationModule.getStorageStatus()).toEqual({ status: 'ready', version: 1 });
  });

  it('preserves current periodic deadlines and a pending retry on normal activation', async () => {
    const quick = createPeriodic('yt-wl-quick-sync', Date.now() + 7_000_000, Number(DEFAULT_SETTINGS.syncInterval));
    const full = createPeriodic('yt-wl-full-sync', Date.now() + 19_000_000, Number(DEFAULT_SETTINGS.fullSyncInterval));
    const retry = createRetry(Date.now() + 120_000);
    alarms.set(quick.name, quick);
    alarms.set(full.name, full);
    alarms.set(retry.name, retry);

    await activateWorker();

    expect(alarms.get(quick.name)).toEqual(quick);
    expect(alarms.get(full.name)).toEqual(full);
    expect(alarms.get(retry.name)).toEqual(retry);
  });

  it('repairs a missing periodic full alarm without disturbing the retry deadline', async () => {
    const quick = createPeriodic('yt-wl-quick-sync', Date.now() + 7_000_000, Number(DEFAULT_SETTINGS.syncInterval));
    const retry = createRetry(Date.now() + 120_000);
    alarms.set(quick.name, quick);
    alarms.set(retry.name, retry);

    await activateWorker();

    expect(alarms.get(quick.name)).toEqual(quick);
    expect(alarms.get('yt-wl-full-sync')).toMatchObject({
      name: 'yt-wl-full-sync', periodInMinutes: Number(DEFAULT_SETTINGS.fullSyncInterval),
    });
    expect(alarms.get(retry.name)).toEqual(retry);
  });

  it('repairs a missing quick alarm while preserving the correct full deadline and retry', async () => {
    const full = createPeriodic('yt-wl-full-sync', Date.now() + 19_000_000, Number(DEFAULT_SETTINGS.fullSyncInterval));
    const retry = createRetry(Date.now() + 120_000);
    alarms.set(full.name, full);
    alarms.set(retry.name, retry);

    await activateWorker();

    expect(alarms.get('yt-wl-quick-sync')).toMatchObject({
      name: 'yt-wl-quick-sync', periodInMinutes: Number(DEFAULT_SETTINGS.syncInterval),
    });
    expect(alarms.get(full.name)).toEqual(full);
    expect(alarms.get(retry.name)).toEqual(retry);
  });

  it('repairs mismatched periodic periods without changing a correct deadline or pending retry', async () => {
    const quick = createPeriodic('yt-wl-quick-sync', Date.now() + 7_000_000, Number(DEFAULT_SETTINGS.syncInterval) + 1);
    const full = createPeriodic('yt-wl-full-sync', Date.now() + 19_000_000, Number(DEFAULT_SETTINGS.fullSyncInterval));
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
    const quick = createPeriodic('yt-wl-quick-sync', Date.now() + 7_000_000, Number(DEFAULT_SETTINGS.syncInterval));
    const full = createPeriodic('yt-wl-full-sync', Date.now() + 19_000_000, Number(DEFAULT_SETTINGS.fullSyncInterval) + 1);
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
    const firstDeadline = alarms.get('yt-wl-quick-sync')?.scheduledTime;

    vi.mocked(Date.now).mockReturnValue(initialTime + 60_000);
    vi.resetModules();
    await activateWorker();

    expect(alarms.get('yt-wl-quick-sync')?.scheduledTime).toBe(firstDeadline);
  });

  it('keeps the immediate quick alarm behavior for a browser startup event', async () => {
    const setupAlarmsSpy = await activateWorker();
    const beforeStartup = Date.now();
    const previousSetupCalls = setupAlarmsSpy.mock.calls.length;
    for (const listener of startupListeners) listener();
    await awaitNextSetup(setupAlarmsSpy, previousSetupCalls);
    expect(alarms.get('yt-wl-quick-sync')?.scheduledTime).toBe(beforeStartup + 6_000);
  });
});
