import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  SettingsStore,
  createSettingsStore,
  getSettingsContext,
  setSettingsContext,
} from './settings.svelte';
import * as storage from '../../../shared/storage';
import { DEFAULT_SETTINGS } from '../../../shared/schemas';

vi.mock('../../../shared/storage', () => ({
  loadSettings: vi.fn(),
  saveSettings: vi.fn(),
  loadSyncMeta: vi.fn(),
  loadSessionInfo: vi.fn(),
  loadSyncProgress: vi.fn(),
  DEFAULT_SYNC_META: { cachedVideoCount: 0, syncedPlaylistId: 'WL' },
}));

describe('SettingsStore', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();

    vi.mocked(storage.loadSettings).mockResolvedValue({ ...DEFAULT_SETTINGS, maxVideos: 200 });
    vi.mocked(storage.loadSyncMeta).mockResolvedValue({ cachedVideoCount: 42, lastQuickSyncTime: 1000, syncedPlaylistId: 'WL' });
    vi.mocked(storage.loadSessionInfo).mockResolvedValue({ sessionIndex: 0 });
    vi.mocked(storage.loadSyncProgress).mockResolvedValue(null);
    vi.mocked(storage.saveSettings).mockResolvedValue();
  });

  afterEach(() => {
    delete (globalThis as any).chrome;
    vi.useRealTimers();
  });

  it('initializes with default state', () => {
    const store = new SettingsStore();
    expect(store.settings).toEqual(DEFAULT_SETTINGS);
    expect(store.syncMeta).toEqual({ cachedVideoCount: 0, syncedPlaylistId: 'WL' });
    expect(store.syncStatus).toBe('idle');
    expect(store.isSyncing).toBe(false);
    expect(store.toastMessage).toBeNull();
  });

  it('createSettingsStore factory returns a SettingsStore instance', () => {
    const store = createSettingsStore();
    expect(store).toBeInstanceOf(SettingsStore);
  });

  it('updates a specific setting reactively', () => {
    const store = new SettingsStore();
    store.updateSetting('filterAds', false);
    expect(store.settings.filterAds).toBe(false);
    store.updateSetting('displayMode', 'full-feed');
    expect(store.settings.displayMode).toBe('full-feed');
  });

  it('shows and automatically dismisses toast message', () => {
    const store = new SettingsStore();
    store.showToast('Test Message', false);
    expect(store.toastMessage).toBe('Test Message');
    expect(store.toastIsError).toBe(false);

    vi.advanceTimersByTime(2200);
    expect(store.toastMessage).toBeNull();
  });

  it('saves validated settings and shows toast on success', async () => {
    const store = new SettingsStore();
    await store.save();

    expect(storage.saveSettings).toHaveBeenCalledWith(store.settings);
    expect(store.toastMessage).toBe('Settings saved');
    expect(store.toastIsError).toBe(false);
  });

  it('loads all storage data on loadAll', async () => {
    const store = new SettingsStore();
    await store.loadAll();

    expect(store.settings.maxVideos).toBe(200);
    expect(store.syncMeta.cachedVideoCount).toBe(42);
    expect(store.isLoggedOut).toBe(false);
    expect(store.isSyncing).toBe(false);
  });

  it('sets needsYouTubeVisit to true and isLoggedOut to false if sessionIndex is undefined', async () => {
    vi.mocked(storage.loadSessionInfo).mockResolvedValue({});
    const store = new SettingsStore();
    await store.loadAll();

    expect(store.needsYouTubeVisit).toBe(true);
    expect(store.isLoggedOut).toBe(false);
  });

  it('sets isLoggedOut to true and needsYouTubeVisit to false if sessionIndex is null', async () => {
    vi.mocked(storage.loadSessionInfo).mockResolvedValue({ sessionIndex: null });
    const store = new SettingsStore();
    await store.loadAll();

    expect(store.needsYouTubeVisit).toBe(false);
    expect(store.isLoggedOut).toBe(true);
  });

  it('updates needsYouTubeVisit and isLoggedOut via storage listener', async () => {
    const store = new SettingsStore();
    let localChangeListener: ((changes: Record<string, chrome.storage.StorageChange>) => void) | undefined;
    (globalThis as any).chrome = {
      storage: {
        session: { onChanged: { addListener: vi.fn(), removeListener: vi.fn() } },
        local: {
          onChanged: {
            addListener: vi.fn((cb) => {
              localChangeListener = cb;
            }),
            removeListener: vi.fn(),
          },
        },
      },
    };

    store.setupStorageListeners();
    expect(typeof localChangeListener).toBe('function');

    // Transition to anonymous (null)
    localChangeListener!({ sessionIndex: { oldValue: undefined, newValue: null } });
    expect(store.needsYouTubeVisit).toBe(false);
    expect(store.isLoggedOut).toBe(true);

    // Transition to authenticated (0)
    localChangeListener!({ sessionIndex: { oldValue: null, newValue: 0 } });
    expect(store.needsYouTubeVisit).toBe(false);
    expect(store.isLoggedOut).toBe(false);

    // Transition back to undefined (uninitialized)
    localChangeListener!({ sessionIndex: { oldValue: 0, newValue: undefined } });
    expect(store.needsYouTubeVisit).toBe(true);
    expect(store.isLoggedOut).toBe(false);
  });

  it('sets isSyncing to true if active sync progress is returned', async () => {
    vi.mocked(storage.loadSyncProgress).mockResolvedValue({
      type: 'quick',
      phase: 'fetching',
      fetched: 10,
      total: 20,
      page: 1,
      startedAt: 1000,
    });
    const store = new SettingsStore();
    await store.loadAll();

    expect(store.isSyncing).toBe(true);
    expect(store.syncingType).toBe('quick');
    expect(store.syncProgress?.fetched).toBe(10);
  });

  it('cleans up timers and storage listeners on destroy', () => {
    const store = new SettingsStore();
    store.showToast('Will be destroyed');
    expect(store.toastMessage).toBe('Will be destroyed');

    expect(() => store.destroy()).not.toThrow();
  });

  it('resets sync status after 3500ms on success', () => {
    (globalThis as any).chrome = {
      runtime: {
        sendMessage: vi.fn((_msg: unknown, cb: (res: unknown) => void) =>
          cb({ ok: true, syncType: 'quick', freshCount: 20, totalCached: 42 }),
        ),
      },
    };
    const store = new SettingsStore();
    store.triggerSync('MANUAL_SYNC');
    expect(store.syncStatus).toBe('success');

    vi.advanceTimersByTime(3499);
    expect(store.syncStatus).toBe('success');

    vi.advanceTimersByTime(1);
    expect(store.syncStatus).toBe('idle');
  });

  it('resets sync status after 5000ms on error', () => {
    (globalThis as any).chrome = {
      runtime: {
        sendMessage: vi.fn((_msg: unknown, cb: (res: unknown) => void) =>
          cb({ ok: false, error: 'Network error' }),
        ),
      },
    };
    const store = new SettingsStore();
    store.triggerSync('MANUAL_SYNC');
    expect(store.syncStatus).toBe('error');

    vi.advanceTimersByTime(3500);
    expect(store.syncStatus).toBe('error');

    vi.advanceTimersByTime(1499);
    expect(store.syncStatus).toBe('error');

    vi.advanceTimersByTime(1);
    expect(store.syncStatus).toBe('idle');
  });

  it('sets partial sync status when full sync returns isTruncated: true', () => {
    (globalThis as any).chrome = {
      runtime: {
        sendMessage: vi.fn((_msg: unknown, cb: (res: unknown) => void) =>
          cb({ ok: true, syncType: 'full', videoCount: 88, isTruncated: true }),
        ),
      },
    };
    const store = new SettingsStore();
    store.triggerSync('FULL_SYNC');
    expect(store.syncStatus).toBe('success');
    expect(store.syncStatusPrimary).toBe('Partial sync complete');
    expect(store.syncStatusSecondary).toBe('88 videos preserved (YouTube limited output)');
  });

  it('sets regular full sync complete status when isTruncated is false or omitted', () => {
    (globalThis as any).chrome = {
      runtime: {
        sendMessage: vi.fn((_msg: unknown, cb: (res: unknown) => void) =>
          cb({ ok: true, syncType: 'full', videoCount: 120 }),
        ),
      },
    };
    const store = new SettingsStore();
    store.triggerSync('FULL_SYNC');
    expect(store.syncStatus).toBe('success');
    expect(store.syncStatusPrimary).toBe('Full sync complete');
    expect(store.syncStatusSecondary).toBe('120 videos cached');
  });

  it('exports valid context helpers', () => {
    expect(typeof getSettingsContext).toBe('function');
    expect(typeof setSettingsContext).toBe('function');
  });
});
