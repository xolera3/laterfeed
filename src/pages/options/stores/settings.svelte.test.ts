import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { parse } from 'valibot';
import {
  SettingsStore, createSettingsStore, getSettingsContext, setSettingsContext,
} from './settings.svelte';
import * as storage from '../../../shared/storage';
import { AccountSettingsSchema, DEFAULT_SETTINGS, type AccountSettings } from '../../../shared/schemas';
import { requestStorageReady, StorageAccessError } from '../../../shared/storageAccess';
import type { SyncResult } from '../../../shared/types';

vi.mock('../../../shared/storage', async () => {
  const actual = await vi.importActual<typeof storage>('../../../shared/storage');
  return {
    ...actual,
    loadAccountSettings: vi.fn(), loadAccountSnapshot: vi.fn(), loadSyncMeta: vi.fn(),
    loadSessionInfo: vi.fn(), loadSyncProgress: vi.fn(),
  };
});
vi.mock('../../../shared/storageAccess', async () => ({
  ...await vi.importActual<typeof import('../../../shared/storageAccess')>('../../../shared/storageAccess'),
  requestStorageReady: vi.fn().mockResolvedValue(undefined),
  withStorageVersion: <T extends { type: string }>(message: T) => ({ ...message, storageSchemaVersion: 1 }),
}));

const ACCOUNT_A = 'account-a||';
const ACCOUNT_B = 'account-b||';
let accountSettings: AccountSettings;
let sendMessage: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.mocked(storage.loadAccountSnapshot).mockImplementation(async () => ({
    sessionInfo: await storage.loadSessionInfo(), syncMeta: await storage.loadSyncMeta(),
    settings: { ...DEFAULT_SETTINGS }, videos: [],
  }));
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(finish => { resolve = finish; });
  return { promise, resolve };
}

function tabApi(url: string, reply: unknown = { sessionIndex: 1, dataSyncId: ACCOUNT_B, accountName: 'Work' }) {
  return {
    query: vi.fn().mockResolvedValue([{ id: 12, url }]),
    sendMessage: vi.fn().mockResolvedValue(reply),
  };
}

function stubChrome(tabs?: ReturnType<typeof tabApi>) {
  vi.stubGlobal('chrome', {
    runtime: { sendMessage }, tabs,
    storage: {
      session: { onChanged: { addListener: vi.fn(), removeListener: vi.fn() } },
      local: { onChanged: { addListener: vi.fn(), removeListener: vi.fn() } },
    },
  });
}

describe('SettingsStore account ownership', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    accountSettings = {
      version: 1,
      profiles: {
        [storage.accountSettingsKey(ACCOUNT_A)]: { name: 'Personal', settings: { ...DEFAULT_SETTINGS, maxVideos: 200 } },
        [storage.accountSettingsKey(ACCOUNT_B)]: { name: 'Work', settings: { ...DEFAULT_SETTINGS } },
      },
    };
    vi.mocked(storage.loadAccountSettings).mockImplementation(async () => accountSettings);
    vi.mocked(storage.loadSyncMeta).mockResolvedValue({ cachedVideoCount: 42, lastQuickSyncTime: 1000, syncedPlaylistId: 'WL' });
    vi.mocked(storage.loadSessionInfo).mockResolvedValue({ sessionIndex: 0, dataSyncId: ACCOUNT_A });
    vi.mocked(storage.loadSyncProgress).mockResolvedValue(null);
    sendMessage = vi.fn().mockResolvedValue({ ok: true });
    stubChrome();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('does not edit, save or sync before an account is resolved', async () => {
    const store = createSettingsStore();
    store.updateSetting('enabled', false);
    await store.save();
    store.triggerSync('MANUAL_SYNC');
    expect(store).toBeInstanceOf(SettingsStore);
    expect(store.settings).toEqual(DEFAULT_SETTINGS);
    expect(store.canEdit).toBe(false);
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('loads the selected profile and only its current cache metadata', async () => {
    const store = new SettingsStore();
    await store.loadAll();
    expect(store.selectedAccountId).toBe(ACCOUNT_A);
    expect(store.settings.maxVideos).toBe(200);
    expect(store.canEdit).toBe(true);
    expect(store.canSync).toBe(true);
    expect(store.syncMeta.cachedVideoCount).toBe(42);
  });

  it('saves the On / Off switch for one account and restores independent preferences', async () => {
    sendMessage.mockImplementation(async (message: { dataSyncId: string; settings: typeof DEFAULT_SETTINGS }) => {
      accountSettings.profiles[storage.accountSettingsKey(message.dataSyncId)].settings = message.settings;
      return { ok: true };
    });
    const store = new SettingsStore();
    await store.loadAll();
    store.updateSetting('enabled', false);
    await store.save();
    expect(sendMessage).toHaveBeenCalledWith({
      type: 'SAVE_ACCOUNT_SETTINGS', dataSyncId: ACCOUNT_A,
      settings: { ...DEFAULT_SETTINGS, maxVideos: 200, enabled: false },
      storageSchemaVersion: 1,
    });
    expect(store.canSync).toBe(false);
    store.destroy();
    stubChrome(tabApi('https://www.youtube.com/'));
    const workStore = new SettingsStore();
    await workStore.loadAll();
    expect(workStore.settings.enabled).toBe(true);
    expect(workStore.settings.maxVideos).toBe(500);
    expect(workStore.syncMeta.cachedVideoCount).toBe(0);
    workStore.destroy();
    stubChrome(tabApi('https://www.youtube.com/', { sessionIndex: 0, dataSyncId: ACCOUNT_A }));
    const reopenedStore = new SettingsStore();
    await reopenedStore.loadAll();
    expect(reopenedStore.settings.enabled).toBe(false);
    expect(reopenedStore.settings.maxVideos).toBe(200);
    reopenedStore.destroy();
  });

  it('binds initial selection to the active YouTube tab rather than the last reported account', async () => {
    const tabs = tabApi('https://www.youtube.com/');
    stubChrome(tabs);
    const store = new SettingsStore();
    await store.loadAll();
    expect(tabs.sendMessage).toHaveBeenCalledWith(12, { type: 'GET_ACCOUNT_SESSION' });
    expect(store.selectedAccountId).toBe(ACCOUNT_B);
    expect(store.settings.maxVideos).toBe(500);
    expect(store.canSync).toBe(false);
    expect(store.syncMeta.cachedVideoCount).toBe(0);
  });

  it('does not edit the stored account when the active YouTube tab identity is unavailable', async () => {
    const tabs = tabApi('https://www.youtube.com/');
    tabs.sendMessage.mockRejectedValue(new Error('No receiver'));
    stubChrome(tabs);
    const store = new SettingsStore();
    await store.loadAll();
    expect(store.selectedAccountId).toBeNull();
    expect(store.canEdit).toBe(false);
    expect(store.needsYouTubeVisit).toBe(true);
  });

  it('bounds identity lookup for a nonresponsive tab without falling back to another account', async () => {
    const tabs = tabApi('https://www.youtube.com/');
    tabs.sendMessage.mockReturnValue(new Promise(() => {}));
    stubChrome(tabs);
    const store = new SettingsStore();
    const loading = store.loadAll();
    await vi.advanceTimersByTimeAsync(500);
    await loading;
    expect(store.selectedAccountId).toBeNull();
    expect(store.canEdit).toBe(false);
  });

  it('uses the stored selection when opened outside YouTube', async () => {
    const tabs = tabApi('chrome-extension://extension/src/pages/options/index.html');
    stubChrome(tabs);
    const store = new SettingsStore();
    await store.loadAll();
    expect(store.selectedAccountId).toBe(ACCOUNT_A);
    expect(tabs.sendMessage).not.toHaveBeenCalled();
  });

  it('does not redirect settings edits when another tab reports a different account', async () => {
    const store = new SettingsStore();
    await store.loadAll();
    vi.mocked(storage.loadSessionInfo).mockResolvedValue({ sessionIndex: 1, dataSyncId: ACCOUNT_B });
    vi.mocked(storage.loadSyncProgress).mockResolvedValue({ type: 'full', phase: 'fetching', fetched: 20, total: 500, page: 1, startedAt: 1000 });
    await store.loadAll();
    expect(store.selectedAccountId).toBe(ACCOUNT_A);
    expect(store.settings.maxVideos).toBe(200);
    expect(store.canSync).toBe(false);
    expect(store.isSyncing).toBe(false);
    expect(store.syncProgress).toBeNull();
    expect(store.syncMeta.cachedVideoCount).toBe(0);
  });

  it('rejects progress owned by another account even if the local owner snapshot predates its switch', async () => {
    const store = new SettingsStore();
    vi.mocked(storage.loadSyncProgress).mockResolvedValue({ dataSyncId: ACCOUNT_B,
      type: 'full', phase: 'fetching', fetched: 20, total: 500, page: 1, startedAt: 1000 });
    await store.loadAll();
    expect(store.selectedAccountIsActive).toBe(true);
    expect(store.syncProgress).toBeNull();
    vi.mocked(storage.loadSyncProgress).mockResolvedValue({ dataSyncId: ACCOUNT_A,
      type: 'full', phase: 'fetching', fetched: 20, total: 500, page: 1, startedAt: 1000 });
    await store.loadAll();
    expect(store.isSyncing).toBe(true);
  });

  it('does not overwrite a newer edit with a delayed storage read', async () => {
    const store = new SettingsStore();
    await store.loadAll();
    const read = deferred<AccountSettings>();
    vi.mocked(storage.loadAccountSettings).mockReturnValueOnce(read.promise);
    const loading = store.loadAll();
    store.updateSetting('filterAds', true);
    read.resolve(accountSettings);
    await loading;
    expect(store.settings.filterAds).toBe(true);
  });

  it('does not overwrite pending settings with an intermediate persisted snapshot', async () => {
    const store = new SettingsStore();
    await store.loadAll();
    const saved = deferred<{ ok: boolean }>();
    sendMessage.mockReturnValueOnce(saved.promise);
    store.updateSetting('enabled', false);
    const saving = store.save();
    await store.loadAll();
    expect(store.settings.enabled).toBe(false);
    saved.resolve({ ok: true });
    await saving;
  });

  it('keeps an in-flight save bound when another tab reports a different account', async () => {
    const store = new SettingsStore();
    await store.loadAll();
    const saved = deferred<{ ok: boolean }>();
    sendMessage.mockReturnValueOnce(saved.promise);
    store.updateSetting('enabled', false);
    const saving = store.save();
    vi.mocked(storage.loadSessionInfo).mockResolvedValue({ sessionIndex: 1, dataSyncId: ACCOUNT_B });
    await store.loadAll();
    saved.resolve({ ok: true });
    await saving;
    expect(sendMessage.mock.calls[0][0].dataSyncId).toBe(ACCOUNT_A);
    expect(store.selectedAccountId).toBe(ACCOUNT_A);
    expect(store.settings.enabled).toBe(false);
  });

  it('does not apply a delayed settings reload after the popup is destroyed', async () => {
    const store = new SettingsStore();
    await store.loadAll();
    const read = deferred<AccountSettings>();
    vi.mocked(storage.loadAccountSettings).mockReturnValueOnce(read.promise);
    const loading = store.loadAll();
    store.destroy();
    read.resolve({ version: 1, profiles: {} });
    await loading;
    expect(store.selectedAccountId).toBe(ACCOUNT_A);
    expect(store.settings.maxVideos).toBe(200);
  });

  it.each([
    [{ sessionIndex: null }, false, true],
    [{}, true, false],
    [{ sessionIndex: 0 }, true, false],
  ])('keeps unresolved session state visible without allowing edits', async (session, needsVisit, loggedOut) => {
    vi.mocked(storage.loadSessionInfo).mockResolvedValue(session);
    const store = new SettingsStore();
    await store.loadAll();
    expect(store.needsYouTubeVisit).toBe(needsVisit);
    expect(store.isLoggedOut).toBe(loggedOut);
    expect(store.canEdit).toBe(false);
  });

  it('uses standard enabled defaults for an identified account not yet in the profile map', async () => {
    const tabs = tabApi('https://www.youtube.com/', { sessionIndex: 2, dataSyncId: 'new-account||', accountName: 'New account' });
    stubChrome(tabs);
    const store = new SettingsStore();
    await store.loadAll();
    expect(store.settings).toEqual(DEFAULT_SETTINGS);
    expect(store.selectedAccountId).toBe('new-account||');
    store.updateSetting('maxVideos', 300);
    await store.save();
    expect(sendMessage).toHaveBeenCalledWith(expect.objectContaining({
      type: 'SAVE_ACCOUNT_SETTINGS', dataSyncId: 'new-account||',
      settings: { ...DEFAULT_SETTINGS, maxVideos: 300 },
    }));
    store.destroy();
  });

  it('maps unexpected load failures to a stable migration error without retry', async () => {
    vi.mocked(storage.loadAccountSettings).mockRejectedValueOnce(new Error('private migration detail'));
    const store = new SettingsStore();
    await store.loadAll();
    expect(store.loaded).toBe(false);
    expect(store.canEdit).toBe(false);
    expect(store.storageError).toBe('migration-failed');

    await store.recoverStorage();
    expect(requestStorageReady).not.toHaveBeenCalled();
    expect(store.storageError).toBe('migration-failed');
    store.destroy();
  });

  it('classifies invalid persisted preferences separately from a migration code failure', async () => {
    vi.mocked(storage.loadAccountSettings).mockImplementationOnce(async () => {
      return parse(AccountSettingsSchema, { version: 1, profiles: { 'yt:broken': { settings: { enabled: 'invalid' } } } });
    });
    const store = new SettingsStore();
    await store.loadAll();
    expect(store.storageError).toBe('invalid-storage');
    expect(store.canEdit).toBe(false);
    await store.recoverStorage();
    expect(requestStorageReady).not.toHaveBeenCalled();
    store.destroy();
  });

  it.each([
    ['storage-io-failed', true],
    ['readiness-timeout', false],
  ] as const)('uses the correct readiness request for %s', async (code, retry) => {
    vi.mocked(storage.loadAccountSettings).mockRejectedValueOnce(new StorageAccessError(code, 'private raw detail'));
    const store = new SettingsStore();
    await store.loadAll();
    expect(store.storageError).toBe(code);
    await store.recoverStorage();
    expect(requestStorageReady).toHaveBeenCalledWith(retry);
    expect(store.loaded).toBe(true);
    expect(store.storageError).toBeNull();
    store.destroy();
  });

  it('does not change recovery state after the store is destroyed', async () => {
    const readiness = deferred<void>();
    vi.mocked(requestStorageReady).mockReturnValueOnce(readiness.promise);
    const store = new SettingsStore();
    store.storageError = 'storage-io-failed';
    const recovery = store.recoverStorage();
    store.destroy();
    readiness.resolve();
    await recovery;
    expect(store.loaded).toBe(false);
    expect(store.storageError).toBe('storage-io-failed');
  });

  it('clears storage errors after a successful readiness recovery', async () => {
    vi.mocked(storage.loadAccountSettings).mockRejectedValueOnce(new StorageAccessError('storage-io-failed', 'raw message'));
    const store = new SettingsStore();
    await store.loadAll();
    await store.recoverStorage();
    expect(requestStorageReady).toHaveBeenCalledWith(true);
    expect(store.loaded).toBe(true);
    expect(store.storageError).toBeNull();
    store.destroy();
  });

  it('owns failed save errors and shows feedback for the selected account', async () => {
    const store = new SettingsStore();
    await store.loadAll();
    sendMessage.mockResolvedValueOnce({ ok: false, error: 'Storage failure' });
    await store.save();
    expect(store.toastMessage).toBe('Error saving settings');
    expect(store.toastIsError).toBe(true);
  });

  it('reloads profile state on storage changes and removes both listeners on destroy', async () => {
    const store = new SettingsStore();
    await store.loadAll();
    store.setupStorageListeners();
    const localListener = vi.mocked(chrome.storage.local.onChanged.addListener).mock.calls[0][0];
    const sessionListener = vi.mocked(chrome.storage.session.onChanged.addListener).mock.calls[0][0];
    const load = vi.spyOn(store, 'loadAll');
    localListener({ sessionInfo: { newValue: { sessionIndex: 1, dataSyncId: ACCOUNT_B } } });
    sessionListener({ syncProgress: { newValue: null } });
    expect(load).toHaveBeenCalledTimes(2);
    store.destroy();
    expect(chrome.storage.local.onChanged.removeListener).toHaveBeenCalledWith(localListener);
    expect(chrome.storage.session.onChanged.removeListener).toHaveBeenCalledWith(sessionListener);
  });

  it('automatically dismisses feedback and exposes the context helpers', () => {
    const store = new SettingsStore();
    store.showToast('Saved');
    vi.advanceTimersByTime(2200);
    expect(store.toastMessage).toBeNull();
    expect(typeof getSettingsContext).toBe('function');
    expect(typeof setSettingsContext).toBe('function');
    store.destroy();
  });
});

describe('SettingsStore scoped sync results', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(storage.loadAccountSettings).mockResolvedValue({ version: 1, profiles: {
      [storage.accountSettingsKey(ACCOUNT_A)]: { settings: { ...DEFAULT_SETTINGS } },
      [storage.accountSettingsKey(ACCOUNT_B)]: { settings: { ...DEFAULT_SETTINGS } },
    } });
    vi.mocked(storage.loadSessionInfo).mockResolvedValue({ sessionIndex: 0, dataSyncId: ACCOUNT_A });
    vi.mocked(storage.loadSyncMeta).mockResolvedValue({ cachedVideoCount: 0, syncedPlaylistId: 'WL' });
    vi.mocked(storage.loadSyncProgress).mockResolvedValue(null);
    sendMessage = vi.fn();
    stubChrome();
  });

  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

  it.each<[SyncResult, string, number]>([
    [{ ok: true, syncType: 'quick', freshCount: 20, totalCached: 42 }, 'Quick sync complete', 3500],
    [{ ok: true, syncType: 'full', videoCount: 88, isTruncated: true }, 'Partial sync complete', 3500],
    [{ ok: true, syncType: 'full', videoCount: 120 }, 'Full sync complete', 3500],
    [{ ok: false, syncType: 'quick', error: 'Network error' }, 'Sync failed', 5000],
  ])('scopes sync commands and resets the visible result', async (result, label, delay) => {
    sendMessage.mockImplementation((_message: unknown, callback: (response: SyncResult) => void) => callback(result));
    const store = new SettingsStore();
    await store.loadAll();
    store.triggerSync(result.syncType === 'full' ? 'FULL_SYNC' : 'MANUAL_SYNC');
    expect(sendMessage.mock.calls[0][0].dataSyncId).toBe(ACCOUNT_A);
    expect(store.syncStatusPrimary).toBe(label);
    vi.advanceTimersByTime(delay);
    expect(store.syncStatus).toBe('idle');
    store.destroy();
  });

  it('ignores late sync feedback after reopening the popup on another account', async () => {
    let callback!: (response: SyncResult) => void;
    sendMessage.mockImplementation((_message: unknown, respond: typeof callback) => { callback = respond; });
    const store = new SettingsStore();
    await store.loadAll();
    store.triggerSync('MANUAL_SYNC');
    store.destroy();
    stubChrome(tabApi('https://www.youtube.com/'));
    const reopenedStore = new SettingsStore();
    await reopenedStore.loadAll();
    callback({ ok: false, syncType: 'quick', error: 'Old failure' });
    expect(reopenedStore.selectedAccountId).toBe(ACCOUNT_B);
    expect(reopenedStore.syncStatus).toBe('idle');
    expect(reopenedStore.syncStatusPrimary).toBe('');
    expect(reopenedStore.canSync).toBe(false);
    reopenedStore.destroy();
  });
});
