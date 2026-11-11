import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { PlusPreviewStore } from './preview.svelte';
import {
  createPreviewState, downgradePreviewState, PREVIEW_ACCOUNTS, PREVIEW_STORAGE_KEY,
  readPreviewState, writePreviewState,
} from './previewState';
import { DEFAULT_SETTINGS } from '../../../shared/schemas';
import { accountSettingsKey } from '../../../shared/storage';

beforeEach(() => localStorage.clear());
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('Plus UI preview account and access transitions', () => {
  it('downgrades paid settings in active and inactive profiles while preserving cache metadata across reopen', () => {
    const state = createPreviewState('trial');
    state.accountSettings.profiles[accountSettingsKey(PREVIEW_ACCOUNTS[0].id)].settings.enabled = false;
    state.accountSettings.profiles[accountSettingsKey(PREVIEW_ACCOUNTS[1].id)].settings.filterWatched = true;
    const cacheBefore = { ...state.syncMeta };
    writePreviewState(state);

    const active = new PlusPreviewStore();
    expect(active.canEdit).toBe(true);
    expect(active.canSync).toBe(false); // The trial fixture deliberately has syncing disabled on this profile.
    const downgraded = downgradePreviewState(readPreviewState());
    expect(writePreviewState(downgraded)).toBe(true);
    active.destroy();

    const reopened = new PlusPreviewStore();
    const result = readPreviewState();
    expect(result.access).toBe('free');
    expect(result.phase).toBe('ended');
    expect(result.syncMeta).toEqual(cacheBefore);
    expect(result.accountSettings.version).toBe(1);
    expect(result.accountSettings.profiles[accountSettingsKey(PREVIEW_ACCOUNTS[0].id)]).toMatchObject({
      name: 'Personal',
      settings: { ...DEFAULT_SETTINGS, enabled: false },
    });
    expect(result.accountSettings.profiles[accountSettingsKey(PREVIEW_ACCOUNTS[1].id)]).toMatchObject({
      name: 'Work',
      settings: { ...DEFAULT_SETTINGS, filterWatched: true },
    });
    expect(reopened.syncMeta).toEqual(cacheBefore);
    expect(reopened.settings.playlistId).toBe(DEFAULT_SETTINGS.playlistId);
    expect(reopened.settings.maxVideos).toBe(DEFAULT_SETTINGS.maxVideos);
    expect(reopened.canUseFullFeed).toBe(false);
    expect(reopened.canUsePlaylist).toBe(false);
    expect(reopened.canUseLargeSync).toBe(false);
    reopened.destroy();
  });

  it('preserves already-free feature values when resetting paid access', () => {
    const state = createPreviewState('purchased');
    const freeSettings = state.accountSettings.profiles[accountSettingsKey(PREVIEW_ACCOUNTS[0].id)].settings;
    freeSettings.displayMode = 'mixed';
    freeSettings.playlistId = DEFAULT_SETTINGS.playlistId;
    freeSettings.maxVideos = 300;
    freeSettings.horizontalTopRow = false;
    const result = downgradePreviewState(state);

    expect(result.accountSettings.profiles[accountSettingsKey(PREVIEW_ACCOUNTS[0].id)].settings).toEqual(freeSettings);
  });

  it('rejects a stale settings save after another view downgrades access', async () => {
    const state = createPreviewState('trial');
    writePreviewState(state);
    const preview = new PlusPreviewStore();
    preview.updateSetting('filterAds', true);

    const externalDowngrade = downgradePreviewState(readPreviewState());
    writePreviewState(externalDowngrade);
    await preview.save();

    expect(readPreviewState().access).toBe('free');
    expect(readPreviewState().accountSettings.profiles[accountSettingsKey(PREVIEW_ACCOUNTS[0].id)].settings.filterAds)
      .toBe(false);
    expect(preview.error).toContain('profile or access changed');
    preview.destroy();
  });

  it('receives preview state updates from another view and removes the listener on teardown', () => {
    const popup = new PlusPreviewStore();
    popup.setupListeners();
    const fullView = new PlusPreviewStore();
    fullView.simulateAccess('purchased');
    window.dispatchEvent(new StorageEvent('storage', { key: PREVIEW_STORAGE_KEY }));
    expect(popup.hasAccess).toBe(true);
    popup.destroy();

    const downgraded = downgradePreviewState(readPreviewState());
    writePreviewState(downgraded);
    window.dispatchEvent(new StorageEvent('storage', { key: PREVIEW_STORAGE_KEY }));
    expect(popup.hasAccess).toBe(true);
    fullView.destroy();
  });

  it('does not grant preview access when persistence fails', () => {
    const preview = new PlusPreviewStore();
    const unavailableStorage: Storage = {
      length: 0, clear() {}, key: () => null, getItem: () => null, removeItem() {},
      setItem() { throw new Error('Quota exceeded'); },
    };
    vi.stubGlobal('localStorage', unavailableStorage);
    preview.simulateAccess('purchased');
    expect(preview.hasAccess).toBe(false);
    expect(preview.error).toContain('could not be saved');
    preview.destroy();
  });

  it('opens a reusable full view without a setting draft and exposes blocked-window errors', async () => {
    const preview = new PlusPreviewStore();
    preview.onRequest = vi.fn();
    preview.request();
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    await preview.checkout('popup');
    expect(open).toHaveBeenCalledWith(expect.stringContaining('surface=full#plus'), 'laterfeed-plus-preview');
    expect(readPreviewState().phase).toBe('checkout');
    expect(preview.error).toContain('blocked');
    preview.destroy();
  });
});
