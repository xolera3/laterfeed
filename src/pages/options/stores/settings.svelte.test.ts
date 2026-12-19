import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { parse } from 'valibot';
import {
  SettingsStore, createSettingsStore, getSettingsContext, setSettingsContext,
} from './settings.svelte';
import * as storage from '../../../shared/storage';
import { logger } from '../../../shared/logger';
import { AccountSettingsSchema, DEFAULT_SETTINGS, type AccountSettings } from '../../../shared/schemas';
import { requestStorageReady, requestStorageReset, StorageAccessError } from '../../../shared/storageAccess';
import type { SyncResult } from '../../../shared/types';

vi.mock('../../../shared/storage', async () => {
  const actual = await vi.importActual<typeof storage>('../../../shared/storage');
  return {
    ...actual,
    loadAccountSettings: vi.fn(), loadSyncMeta: vi.fn(),
    loadSessionInfo: vi.fn(), loadSyncProgress: vi.fn(),
  };
});
vi.mock('../../../shared/storageAccess', async () => ({
  ...await vi.importActual<typeof import('../../../shared/storageAccess')>('../../../shared/storageAccess'),
  requestStorageReady: vi.fn().mockResolvedValue(undefined),
  requestStorageReset: vi.fn().mockResolvedValue(undefined),
  withStorageVersion: <T extends { type: string }>(message: T) => ({ ...message, storageSchemaVersion: 1 }),
}));

const ACCOUNT_A = 'account-a||';
const ACCOUNT_B = 'account-b||';
let accountSettings: AccountSettings;
let sendMessage: ReturnType<typeof vi.fn>;

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(finish => { resolve = finish; });
  return { promise, resolve };
}

function senderTab(id = 12): chrome.tabs.Tab {
  return { id, active: true, index: 0, pinned: false, highlighted: true, windowId: 1,
    incognito: false, selected: true, discarded: false, frozen: false, autoDiscardable: true, groupId: -1, lastAccessed: 0 };
}

function tabApi(url: string, reply: unknown = { sessionIndex: 1, dataSyncId: ACCOUNT_B, accountName: 'Work' }) {
  return {
    query: vi.fn().mockResolvedValue([{ id: 12, url }]),
    sendMessage: vi.fn().mockResolvedValue(reply),
    onActivated: { addListener: vi.fn(), removeListener: vi.fn() },
    onUpdated: { addListener: vi.fn(), removeListener: vi.fn() },
  };
}

function stubChrome(tabs?: ReturnType<typeof tabApi>, lastError?: chrome.runtime.LastError | null) {
  vi.stubGlobal('chrome', {
    runtime: { sendMessage, lastError, onMessage: { addListener: vi.fn(), removeListener: vi.fn() } }, tabs,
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
    vi.mocked(storage.loadSyncMeta).mockImplementation(async id => id === ACCOUNT_A
      ? { cachedVideoCount: 42, lastQuickSyncTime: 1000, syncedPlaylistId: 'WL' }
      : { cachedVideoCount: 7, lastQuickSyncTime: 2000, syncedPlaylistId: 'WL' });
    vi.mocked(storage.loadSessionInfo).mockResolvedValue({ sessionIndex: 0, dataSyncId: ACCOUNT_A });
    vi.mocked(storage.loadSyncProgress).mockResolvedValue(null);
    sendMessage = vi.fn().mockResolvedValue({ ok: true });
    stubChrome();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('ignores non-tab IDs such as Firefox TAB_ID_NONE (-1) without messaging', async () => {
    const tabs = tabApi('https://www.youtube.com/');
    tabs.query.mockResolvedValue([{ id: -1, url: 'https://www.youtube.com/', status: 'complete' }]);
    stubChrome(tabs);
    const store = new SettingsStore();
    await store.loadAll();
    expect(tabs.sendMessage).not.toHaveBeenCalled();
    expect(store.selectedAccountId).toBeNull();
    expect(store.accountNotice).toBe('unavailable');
    store.destroy();
  });

  it('keeps loading state for a Firefox loading tab without pendingUrl', async () => {
    const tabs = tabApi('https://www.youtube.com/');
    tabs.query.mockResolvedValue([{ id: 12, url: 'https://www.youtube.com/', status: 'loading' }]);
    tabs.sendMessage.mockRejectedValue(new Error('Could not establish connection. Receiving end does not exist.'));
    stubChrome(tabs);
    const store = new SettingsStore();
    await store.loadAll();
    expect(store.selectedAccountId).toBeNull();
    expect(store.accountNotice).toBeNull();
    store.destroy();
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

  it('shows the last saved profile as a read-only preview while YouTube identity is pending', async () => {
    const tabs = tabApi('https://www.youtube.com/');
    const reply = deferred<unknown>();
    tabs.sendMessage.mockReturnValue(reply.promise);
    stubChrome(tabs);
    const store = new SettingsStore();
    const loading = store.loadAll();

    await vi.waitFor(() => expect(store.displayedAccountId).toBe(ACCOUNT_A));
    expect(store.selectedAccountId).toBeNull();
    expect(store.hasSettings).toBe(true);
    expect(store.settings.maxVideos).toBe(200);
    expect(store.canEdit).toBe(false);
    expect(store.canSync).toBe(false);

    store.updateSetting('enabled', false);
    await store.save();
    store.triggerSync('MANUAL_SYNC');
    expect(store.settings.enabled).toBe(true);
    expect(sendMessage).not.toHaveBeenCalled();

    reply.resolve({ sessionIndex: 0, dataSyncId: ACCOUNT_A });
    await loading;
    expect(store.selectedAccountId).toBe(ACCOUNT_A);
    expect(store.displayedAccountId).toBe(ACCOUNT_A);
    expect(store.settings.maxVideos).toBe(200);
    store.destroy();
  });

  it.each([ACCOUNT_A, ACCOUNT_B])('confirms the preview as profile %s without retaining another profile’s settings', async accountId => {
    const tabs = tabApi('https://www.youtube.com/', {
      sessionIndex: accountId === ACCOUNT_A ? 0 : 1, dataSyncId: accountId,
    });
    stubChrome(tabs);
    const store = new SettingsStore();
    await store.loadAll();

    expect(store.selectedAccountId).toBe(accountId);
    expect(store.displayedAccountId).toBe(accountId);
    expect(store.settings.maxVideos).toBe(accountId === ACCOUNT_A ? 200 : 500);
    store.destroy();
  });

  it('uses standard defaults for an unrecognized confirmed profile instead of copying the preview', async () => {
    const tabs = tabApi('https://www.youtube.com/', { sessionIndex: 2, dataSyncId: 'account-c||' });
    stubChrome(tabs);
    const store = new SettingsStore();
    await store.loadAll();
    expect(store.selectedAccountId).toBe('account-c||');
    expect(store.displayedAccountId).toBe('account-c||');
    expect(store.settings).toEqual(DEFAULT_SETTINGS);
    expect(accountSettings.profiles).not.toHaveProperty(storage.accountSettingsKey('account-c||'));
    store.destroy();
  });

  it('keeps the existing preview when a concurrent load observes a different global last session', async () => {
    const tabs = tabApi('https://www.youtube.com/');
    const firstReply = deferred<unknown>();
    tabs.sendMessage.mockReturnValueOnce(firstReply.promise).mockResolvedValue({
      sessionIndex: 0, dataSyncId: ACCOUNT_A,
    });
    stubChrome(tabs);
    const store = new SettingsStore();
    const initialLoad = store.loadAll();
    await vi.waitFor(() => expect(store.displayedAccountId).toBe(ACCOUNT_A));

    vi.mocked(storage.loadSessionInfo).mockResolvedValue({ sessionIndex: 1, dataSyncId: ACCOUNT_B });
    await store.loadAll();
    expect(store.displayedAccountId).toBe(ACCOUNT_A);
    expect(store.settings.maxVideos).toBe(200);

    firstReply.resolve({ sessionIndex: 1, dataSyncId: ACCOUNT_B });
    await initialLoad;
    expect(store.displayedAccountId).toBe(ACCOUNT_A);
    expect(store.selectedAccountId).toBe(ACCOUNT_A);
    expect(store.settings.maxVideos).toBe(200);
    store.destroy();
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
    expect(workStore.syncMeta.cachedVideoCount).toBe(7);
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
    expect(store.syncMeta.cachedVideoCount).toBe(7);
  });

  it('does not edit the stored account when the active YouTube tab identity is unavailable', async () => {
    const tabs = tabApi('https://www.youtube.com/');
    tabs.sendMessage.mockRejectedValue(new Error('No receiver'));
    stubChrome(tabs);
    const store = new SettingsStore();
    await store.loadAll();
    expect(store.selectedAccountId).toBeNull();
    expect(store.canEdit).toBe(false);
    expect(store.accountNotice).toBe('unavailable');
  });

  it.each(['no-receiver', 'no-session', 'unidentified', 'timeout'])(
    'does not ask to open YouTube while its tab is loading (%s)', async failure => {
      const tabs = tabApi('https://www.youtube.com/');
      tabs.query.mockResolvedValue([{ id: 12, url: 'https://www.youtube.com/', status: 'loading' }]);
      if (failure === 'no-receiver') tabs.sendMessage.mockRejectedValue(new Error('No receiver'));
      else if (failure === 'no-session') tabs.sendMessage.mockResolvedValue(null);
      else if (failure === 'unidentified') tabs.sendMessage.mockResolvedValue({ sessionIndex: 0 });
      else tabs.sendMessage.mockReturnValue(new Promise(() => {}));
      stubChrome(tabs);
      const store = new SettingsStore();
      const loading = store.loadAll();
      await vi.advanceTimersByTimeAsync(500);
      await loading;
      expect(store.loaded).toBe(true);
      expect(store.accountNotice).toBeNull();
      expect(store.selectedAccountId).toBeNull();
      expect(store.canEdit).toBe(false);
      store.destroy();
    },
  );

  it('shows recovery guidance if the loaded YouTube tab still cannot identify its account', async () => {
    const tabs = tabApi('https://www.youtube.com/', null);
    tabs.query.mockResolvedValue([{ id: 12, url: 'https://www.youtube.com/', status: 'loading' }]);
    stubChrome(tabs);
    const store = new SettingsStore();
    store.setupListeners();
    await store.loadAll();
    expect(store.accountNotice).toBeNull();
    tabs.query.mockResolvedValue([{ id: 12, url: 'https://www.youtube.com/', status: 'complete' }]);
    tabs.onUpdated.addListener.mock.calls[0][0](12, { status: 'complete' }, { id: 12, active: true });
    await vi.waitFor(() => expect(store.accountNotice).toBe('unavailable'));
    expect(store.canEdit).toBe(false);
    store.destroy();
  });

  it('accepts a readable account before YouTube finishes loading', async () => {
    const tabs = tabApi('https://www.youtube.com/');
    tabs.query.mockResolvedValue([{ id: 12, url: 'https://www.youtube.com/', status: 'loading' }]);
    stubChrome(tabs);
    const store = new SettingsStore();
    await store.loadAll();
    expect(store.selectedAccountId).toBe(ACCOUNT_B);
    expect(store.canEdit).toBe(true);
    expect(store.accountNotice).toBeNull();
    store.destroy();
  });

  it('waits for a pending YouTube navigation without binding to the outgoing document or stored account', async () => {
    const tabs = tabApi('https://example.com/');
    tabs.query.mockResolvedValue([{ id: 12, url: 'https://example.com/',
      pendingUrl: 'https://www.youtube.com/', status: 'loading' }]);
    stubChrome(tabs);
    const store = new SettingsStore();
    await store.loadAll();
    expect(store.selectedAccountId).toBeNull();
    expect(store.accountNotice).toBeNull();
    expect(tabs.sendMessage).not.toHaveBeenCalled();
    store.destroy();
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
    expect(store.accountNotice).toBe('unavailable');
  });

  it('recovers after a timed-out lookup when the same account reports readiness without a storage change', async () => {
    const tabs = tabApi('https://www.youtube.com/');
    tabs.sendMessage.mockReturnValueOnce(new Promise(() => {}));
    stubChrome(tabs);
    const store = new SettingsStore();
    store.setupListeners();
    const loading = store.loadAll();
    await vi.advanceTimersByTimeAsync(500);
    await loading;
    expect(store.accountNotice).toBe('unavailable');
    expect(store.canEdit).toBe(false);

    tabs.sendMessage.mockResolvedValue({ sessionIndex: 0, dataSyncId: ACCOUNT_A });
    const onMessage = vi.mocked(chrome.runtime.onMessage.addListener).mock.calls[0][0];
    const reply = vi.fn();
    expect(onMessage({ type: 'REPORT_SESSION', payload: { sessionIndex: 0, dataSyncId: ACCOUNT_A } },
      { tab: senderTab() }, reply)).toBe(false);
    await vi.waitFor(() => expect(store.canEdit).toBe(true));
    expect(store.selectedAccountId).toBe(ACCOUNT_A);
    expect(store.settings.maxVideos).toBe(200);
    expect(store.accountNotice).toBeNull();
    expect(reply).not.toHaveBeenCalled();
    store.destroy();
  });

  it('uses reports only as wake-up signals and never selects the reporting tab payload', async () => {
    const tabs = tabApi('https://www.youtube.com/', null);
    stubChrome(tabs);
    const store = new SettingsStore();
    store.setupListeners();
    await store.loadAll();
    const onMessage = vi.mocked(chrome.runtime.onMessage.addListener).mock.calls[0][0];
    onMessage({ type: 'REPORT_SESSION', payload: { sessionIndex: 1, dataSyncId: ACCOUNT_B } },
      { tab: senderTab(99) }, vi.fn());
    await vi.waitFor(() => expect(tabs.sendMessage).toHaveBeenCalledTimes(2));
    expect(tabs.sendMessage).toHaveBeenLastCalledWith(12, { type: 'GET_ACCOUNT_SESSION' });
    expect(store.selectedAccountId).toBeNull();
    expect(store.canEdit).toBe(false);
    store.destroy();
  });

  it('resolves onboarding when a ready YouTube tab is activated', async () => {
    vi.mocked(storage.loadSessionInfo).mockResolvedValue({});
    const tabs = tabApi('https://example.com/');
    stubChrome(tabs);
    const store = new SettingsStore();
    store.setupListeners();
    await store.loadAll();
    expect(store.accountNotice).toBe('visit-needed');
    tabs.query.mockResolvedValue([{ id: 12, url: 'https://www.youtube.com/' }]);
    const onActivated = tabs.onActivated.addListener.mock.calls[0][0];
    onActivated({ tabId: 12, windowId: 1 });
    await vi.waitFor(() => expect(store.selectedAccountId).toBe(ACCOUNT_B));
    expect(store.accountNotice).toBeNull();
    store.destroy();
  });

  it('recovers from a missing receiver on active-tab completion without requiring a storage change', async () => {
    const tabs = tabApi('https://www.youtube.com/', { sessionIndex: 0, dataSyncId: ACCOUNT_A });
    tabs.sendMessage.mockRejectedValueOnce(new Error('No receiver'));
    stubChrome(tabs);
    const store = new SettingsStore();
    store.setupListeners();
    await store.loadAll();
    expect(store.accountNotice).toBe('unavailable');
    const onUpdated = tabs.onUpdated.addListener.mock.calls[0][0];
    onUpdated(12, { status: 'complete' }, { id: 12, active: true });
    await vi.waitFor(() => expect(store.selectedAccountId).toBe(ACCOUNT_A));
    expect(store.accountNotice).toBeNull();
    store.destroy();
  });

  it('ignores a late identity response after activation starts a newer lookup', async () => {
    const oldSession = deferred<unknown>();
    const tabs = tabApi('https://www.youtube.com/');
    tabs.sendMessage.mockReturnValueOnce(oldSession.promise);
    stubChrome(tabs);
    const store = new SettingsStore();
    store.setupListeners();
    const loading = store.loadAll();
    await vi.waitFor(() => expect(tabs.sendMessage).toHaveBeenCalledTimes(1));
    tabs.onActivated.addListener.mock.calls[0][0]({ tabId: 12, windowId: 1 });
    await vi.waitFor(() => expect(store.selectedAccountId).toBe(ACCOUNT_B));
    oldSession.resolve({});
    await loading;
    expect(store.selectedAccountId).toBe(ACCOUNT_B);
    expect(store.accountNotice).toBeNull();
    store.destroy();
  });

  it('keeps an already selected profile and its draft across tab activation, reload and session reports', async () => {
    const tabs = tabApi('https://example.com/');
    stubChrome(tabs);
    const store = new SettingsStore();
    store.setupListeners();
    await store.loadAll();
    store.updateSetting('filterAds', true);
    tabs.query.mockResolvedValue([{ id: 12, url: 'https://www.youtube.com/' }]);
    const load = vi.spyOn(store, 'loadAll');
    tabs.onActivated.addListener.mock.calls[0][0]({ tabId: 12, windowId: 1 });
    tabs.onUpdated.addListener.mock.calls[0][0](12, { status: 'loading' }, { id: 12, active: true });
    tabs.onUpdated.addListener.mock.calls[0][0](12, { status: 'complete' }, { id: 12, active: true });
    vi.mocked(chrome.runtime.onMessage.addListener).mock.calls[0][0](
      { type: 'REPORT_SESSION' }, { tab: senderTab() }, vi.fn());
    expect(load).not.toHaveBeenCalled();
    expect(store.selectedAccountId).toBe(ACCOUNT_A);
    expect(store.settings.filterAds).toBe(true);
    expect(store.canEdit).toBe(true);
    expect(store.accountNotice).toBeNull();
    store.destroy();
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
    expect(store.syncMeta.cachedVideoCount).toBe(42);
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
    [{ sessionIndex: null }, 'signed-out'],
    [{}, 'visit-needed'],
    [{ sessionIndex: 0 }, 'visit-needed'],
  ] as const)('keeps unresolved session state visible without allowing edits', async (session, notice) => {
    vi.mocked(storage.loadSessionInfo).mockResolvedValue(session);
    const store = new SettingsStore();
    await store.loadAll();
    expect(store.accountNotice).toBe(notice);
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

  it('reloads profile state on storage changes and removes all listeners on destroy', async () => {
    const tabs = tabApi('https://example.com/');
    stubChrome(tabs);
    const store = new SettingsStore();
    await store.loadAll();
    store.setupListeners();
    const localListener = vi.mocked(chrome.storage.local.onChanged.addListener).mock.calls[0][0];
    const sessionListener = vi.mocked(chrome.storage.session.onChanged.addListener).mock.calls[0][0];
    const load = vi.spyOn(store, 'loadAll');
    localListener({ sessionInfo: { newValue: { sessionIndex: 1, dataSyncId: ACCOUNT_B } } });
    sessionListener({ syncProgress: { newValue: null } });
    expect(load).toHaveBeenCalledTimes(2);
    store.destroy();
    expect(chrome.storage.local.onChanged.removeListener).toHaveBeenCalledWith(localListener);
    expect(chrome.storage.session.onChanged.removeListener).toHaveBeenCalledWith(sessionListener);
    expect(tabs.onActivated.removeListener).toHaveBeenCalledWith(tabs.onActivated.addListener.mock.calls[0][0]);
    expect(tabs.onUpdated.removeListener).toHaveBeenCalledWith(tabs.onUpdated.addListener.mock.calls[0][0]);
    const messageListener = vi.mocked(chrome.runtime.onMessage.addListener).mock.calls[0][0];
    expect(chrome.runtime.onMessage.removeListener).toHaveBeenCalledWith(messageListener);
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
  const logError = vi.fn();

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
    stubChrome(undefined, null); // Firefox uses null when there is no transport error.
    logError.mockClear();
    vi.spyOn(logger, 'error').mockImplementation(logError);
  });

  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); vi.restoreAllMocks(); });

  it.each<[SyncResult, string, number]>([
    [{ ok: true, syncType: 'quick', freshCount: 20, totalCached: 42 }, 'Quick sync complete', 3500],
    [{ ok: true, syncType: 'full', videoCount: 120 }, 'Full sync complete', 3500],
    [{ ok: false, syncType: 'quick', error: 'Network error' }, 'Sync failed', 5000],
    [{ ok: false, syncType: 'full', error: 'Sync cancelled', cancelled: true }, 'Sync cancelled', 3500],
  ])('scopes sync commands and resets the visible result', async (result, label, delay) => {
    sendMessage.mockImplementation((_message: unknown, callback: (response: SyncResult) => void) => callback(result));
    const store = new SettingsStore();
    await store.loadAll();
    store.triggerSync(result.syncType === 'full' ? 'FULL_SYNC' : 'MANUAL_SYNC');
    expect(sendMessage.mock.calls[0][0].dataSyncId).toBe(ACCOUNT_A);
    expect(store.syncStatusPrimary).toBe(label);
    if (!result.ok && !result.cancelled) {
      expect(store.syncStatusSecondary).toBe(result.error);
      expect(logError).toHaveBeenCalledExactlyOnceWith(result.error);
    } else {
      expect(logError).not.toHaveBeenCalled();
    }
    vi.advanceTimersByTime(delay);
    expect(store.syncStatus).toBe('idle');
    store.destroy();
  });

  it('can retry a sync after sending the request throws synchronously', async () => {
    stubChrome();
    sendMessage
      .mockImplementationOnce(() => { throw new Error('Could not send sync request'); })
      .mockImplementationOnce((_message: unknown, callback: (response: SyncResult) => void) => {
        callback({ ok: true, syncType: 'quick', freshCount: 20, totalCached: 42 });
      });
    const store = new SettingsStore();
    await store.loadAll();

    store.triggerSync('MANUAL_SYNC');
    expect(store.isSyncing).toBe(false);
    expect(store.syncStatusPrimary).toBe('Sync failed');
    expect(store.syncStatusSecondary).toBe('Could not send sync request');
    expect(logError).toHaveBeenCalledExactlyOnceWith('Could not send sync request');

    store.triggerSync('MANUAL_SYNC');
    expect(sendMessage).toHaveBeenCalledTimes(2);
    expect(store.syncStatusPrimary).toBe('Quick sync complete');
    store.destroy();
  });

  it.each([
    ['a browser error', { message: 'Could not establish connection. Receiving end does not exist.' }],
    ['an empty response', null],
  ])('shows a single failure heading for %s and uses any existing error message', async (_label, error) => {
    stubChrome(undefined, error);
    sendMessage.mockImplementation((_message: unknown, callback: () => void) => callback());
    const store = new SettingsStore();
    await store.loadAll();

    store.triggerSync('FULL_SYNC');

    expect(store.syncStatusPrimary).toBe('Sync failed');
    expect(store.syncStatusSecondary).toBe(error?.message ?? '');
    expect(logError.mock.calls).toEqual(error ? [[error.message]] : []);
    store.destroy();
  });

  it('can cancel a full sync started by the worker after opening the popup', async () => {
    const runId = crypto.randomUUID();
    vi.mocked(storage.loadSyncProgress).mockResolvedValueOnce({
      dataSyncId: ACCOUNT_A, runId, type: 'full', phase: 'fetching', fetched: 0, total: 500, page: 1, startedAt: 1000,
    });
    sendMessage.mockResolvedValue({ ok: true, cancelled: true });
    const store = new SettingsStore();
    await store.loadAll();
    expect(store.canCancelSync).toBe(true);
    await store.cancelSync();
    expect(sendMessage).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ type: 'CANCEL_SYNC', dataSyncId: ACCOUNT_A, runId }));
    expect(store.isSyncing).toBe(false);
    expect(store.syncStatusPrimary).toBe('Sync cancelled');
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

  it('caches user playlists in memory per page session and supports forced refresh', async () => {
    const firstBatch = [
      { id: 'WL', title: 'Watch Later', kind: 'playlist' as const },
      { id: 'PL_ONE', title: 'First', kind: 'playlist' as const },
    ];
    const refreshedBatch = [
      ...firstBatch,
      { id: 'PL_TWO', title: 'Second', kind: 'playlist' as const },
    ];
    sendMessage
      .mockResolvedValueOnce({ ok: true, playlists: firstBatch })
      .mockResolvedValueOnce({ ok: true, playlists: refreshedBatch });

    const store = new SettingsStore();
    await store.loadAll();

    await Promise.all([store.loadUserPlaylists(), store.loadUserPlaylists()]);
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(sendMessage).toHaveBeenCalledWith(expect.objectContaining({
      type: 'FETCH_USER_PLAYLISTS',
      dataSyncId: ACCOUNT_A,
    }));
    expect(store.userPlaylistsStatus).toBe('loaded');
    expect(store.getKnownPlaylistTitle('PL_ONE')).toBe('First');

    // Second call uses the in-memory cache.
    await store.loadUserPlaylists();
    expect(sendMessage).toHaveBeenCalledTimes(1);

    // Force refresh bypasses the cache.
    await store.loadUserPlaylists({ force: true });
    expect(sendMessage).toHaveBeenCalledTimes(2);
    expect(store.getKnownPlaylistTitle('PL_TWO')).toBe('Second');
    store.destroy();
  });

  it('skips network requests when loading playlists for an inactive account', async () => {
    stubChrome(tabApi('https://www.youtube.com/'));
    const store = new SettingsStore();
    await store.loadAll();
    expect(store.selectedAccountId).toBe(ACCOUNT_B);
    expect(store.selectedAccountIsActive).toBe(false);

    await store.loadUserPlaylists();
    expect(sendMessage).not.toHaveBeenCalled();
    expect(store.userPlaylistsStatus).toBe('error');
    expect(store.userPlaylistsError).toContain('Open this account on YouTube');
    store.destroy();
  });

  it('resets extension storage cleanly via resetStorage() and clears storageError', async () => {
    vi.mocked(storage.loadAccountSettings)
      .mockRejectedValueOnce(new StorageAccessError('unsupported-version', 'Newer version'))
      .mockResolvedValueOnce({ version: 1, profiles: {} });
    vi.mocked(storage.loadSessionInfo).mockResolvedValue({});

    const store = new SettingsStore();
    await store.loadAll();
    expect(store.storageError).toBe('unsupported-version');

    const ok = await store.resetStorage();
    expect(ok).toBe(true);
    expect(requestStorageReset).toHaveBeenCalledOnce();
    expect(store.storageError).toBeNull();
    expect(store.loaded).toBe(true);
    expect(store.toastMessage).toBe('Extension data reset');
    store.destroy();
  });

  it('surfaces client-version-mismatch from save() into storageError', async () => {
    sendMessage.mockResolvedValueOnce({ ok: false, code: 'client-version-mismatch', error: 'Reload page' });
    const store = new SettingsStore();
    await store.loadAll();
    store.updateSetting('filterAds', true);
    await store.save();
    expect(store.storageError).toBe('client-version-mismatch');
    expect(store.loaded).toBe(false);
    store.destroy();
  });

  it('preserves known playlist title when VERIFY_ARCHIVE_PLAYLIST skips or returns an empty title, and prefers verified titles', async () => {
    const store = new SettingsStore();
    await store.loadAll();

    sendMessage
      .mockResolvedValueOnce({ ok: true, playlists: [{ id: 'PL_ONE', title: 'Known Picker Title', kind: 'playlist' }] })
      .mockResolvedValueOnce({ status: 'skipped' })
      .mockResolvedValueOnce({ ok: true })
      .mockResolvedValueOnce({ status: 'verified', title: '' })
      .mockResolvedValueOnce({ ok: true })
      .mockResolvedValueOnce({ status: 'verified', title: 'Verified Title' })
      .mockResolvedValueOnce({ ok: true });

    await store.loadUserPlaylists();

    await store.saveArchivePlaylistId('PL_ONE');
    expect(store.settings.archivePlaylistId).toBe('PL_ONE');
    expect(store.settings.archivePlaylistTitle).toBe('Known Picker Title');

    await store.saveArchivePlaylistId('PL_ONE');
    expect(store.settings.archivePlaylistTitle).toBe('Known Picker Title');

    await store.saveArchivePlaylistId('PL_ONE');
    expect(store.settings.archivePlaylistTitle).toBe('Verified Title');
    store.destroy();
  });

  it('preserves an existing title when re-saving offline and clears both when emptied', async () => {
    stubChrome(tabApi('https://www.youtube.com/'));
    vi.mocked(storage.loadAccountSettings).mockResolvedValueOnce({
      version: 1,
      profiles: {
        [storage.accountSettingsKey(ACCOUNT_A)]: { settings: { ...DEFAULT_SETTINGS } },
        [storage.accountSettingsKey(ACCOUNT_B)]: {
          settings: {
            ...DEFAULT_SETTINGS,
            archivePlaylistId: 'PL_EXISTING',
            archivePlaylistTitle: 'Saved Title',
          },
        },
      },
    });
    const store = new SettingsStore();
    await store.loadAll();

    sendMessage.mockResolvedValue({ ok: true });
    await store.saveArchivePlaylistId('PL_EXISTING');
    expect(store.settings.archivePlaylistTitle).toBe('Saved Title');

    await store.saveArchivePlaylistId('');
    expect(store.settings.archivePlaylistId).toBe('');
    expect(store.settings.archivePlaylistTitle).toBe('');

    store.destroy();
  });

  it('shows an error toast without saving when VERIFY_ARCHIVE_PLAYLIST rejects the destination', async () => {
    const store = new SettingsStore();
    await store.loadAll();

    sendMessage.mockResolvedValueOnce({ status: 'invalid', error: 'You do not have permission to edit this playlist' });
    await store.saveArchivePlaylistId('PL_READONLY');

    expect(store.settings.archivePlaylistId).toBe('');
    expect(store.toastMessage).toBe('You do not have permission to edit this playlist');
    expect(store.toastIsError).toBe(true);
    expect(sendMessage).toHaveBeenCalledTimes(1);
    store.destroy();
  });
});
