import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { PlusPreviewStore } from './preview.svelte';
import { createPreviewState, PREVIEW_STORAGE_KEY, readPreviewState, writePreviewState } from './previewState';
import { DEFAULT_PLAYLIST_ID } from '../../../shared/types';

beforeEach(() => localStorage.clear());
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('Plus UI preview access and continuation', () => {
  it('preserves existing active features independently, with ordinary switches to Free', async () => {
    const state = createPreviewState();
    state.settings.displayMode = 'full-feed';
    state.settings.playlistId = 'PL_existing';
    state.settings.maxVideos = 2000;
    writePreviewState(state);
    const preview = new PlusPreviewStore();
    expect(preview.hasAccess).toBe(false);
    expect(preview.canUseFullFeed).toBe(true);

    preview.updateSetting('displayMode', 'mixed');
    await preview.save();
    expect(preview.canUseFullFeed).toBe(false);
    expect(preview.canUsePlaylist).toBe(true);
    expect(preview.canUseLargeSync).toBe(true);
    preview.updateSetting('playlistId', DEFAULT_PLAYLIST_ID);
    preview.updateSetting('maxVideos', 500);
    await preview.save();
    preview.destroy();

    const reopened = new PlusPreviewStore();
    expect(reopened.canUseFullFeed).toBe(false);
    expect(reopened.canUsePlaylist).toBe(false);
    expect(reopened.canUseLargeSync).toBe(false);
    reopened.destroy();
  });

  it('keeps a pending selection across popup closure without applying it before continuation', () => {
    const popup = new PlusPreviewStore();
    popup.onRequest = vi.fn();
    popup.request({ key: 'displayMode', value: 'full-feed', previous: 'first-row' });
    expect(popup.settings.displayMode).toBe('first-row');
    popup.destroy();

    const fullView = new PlusPreviewStore();
    expect(fullView.pending?.key).toBe('displayMode');
    expect(fullView.continueSelection()).toBe(false);
    fullView.simulateAccess('purchased');
    expect(fullView.settings.displayMode).toBe('first-row');
    expect(fullView.continueSelection()).toBe(true);
    expect(readPreviewState().settings.displayMode).toBe('full-feed');
    expect(readPreviewState().pending).toBeNull();
    fullView.destroy();
  });

  it('does not overwrite a selection changed in another view while purchase was open', () => {
    const preview = new PlusPreviewStore();
    preview.onRequest = vi.fn();
    preview.request({ key: 'maxVideos', value: 2000, previous: 500 });
    const newer = readPreviewState();
    newer.settings.maxVideos = 200;
    writePreviewState(newer);
    preview.simulateAccess('purchased');
    expect(preview.continueSelection()).toBe(false);
    expect(readPreviewState().settings.maxVideos).toBe(200);
    expect(preview.error).toContain('settings changed');
    preview.destroy();
  });

  it('applies a custom playlist draft only after access is available', () => {
    const preview = new PlusPreviewStore();
    preview.onRequest = vi.fn();
    preview.request({ key: 'playlistId', value: 'PL_draft', previous: DEFAULT_PLAYLIST_ID });
    preview.simulateAccess('purchased');
    expect(preview.continueSelection()).toBe(true);
    expect(readPreviewState().settings.playlistId).toBe('PL_draft');
    preview.destroy();
  });

  it('keeps service failure separate from confirmed absence of purchase and temporary access', () => {
    const preview = new PlusPreviewStore();
    preview.setPhase('unavailable');
    expect(preview.hasAccess).toBe(false);
    preview.setPhase('not-found');
    expect(preview.hasAccess).toBe(false);
    preview.simulateAccess('temporary');
    expect(preview.access).toBe('temporary');
    expect(preview.canUseFullFeed).toBe(true);
    preview.destroy();
  });

  it('receives access updates from a separate view and removes the listener on teardown', () => {
    const popup = new PlusPreviewStore();
    popup.setupListeners();
    const fullView = new PlusPreviewStore();
    fullView.simulateAccess('purchased');
    window.dispatchEvent(new StorageEvent('storage', { key: PREVIEW_STORAGE_KEY }));
    expect(popup.hasAccess).toBe(true);
    popup.destroy();
    writePreviewState(createPreviewState());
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

  it('opens a reusable full view with context persisted, and exposes blocked-window errors', () => {
    const preview = new PlusPreviewStore();
    preview.onRequest = vi.fn();
    preview.request({ key: 'displayMode', value: 'full-feed', previous: 'first-row' });
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    preview.openFullView('checkout');
    expect(open).toHaveBeenCalledWith(expect.stringContaining('surface=full#plus'), 'laterfeed-plus-preview');
    expect(readPreviewState().phase).toBe('checkout');
    expect(readPreviewState().pending?.key).toBe('displayMode');
    expect(preview.error).toContain('blocked');
    preview.destroy();
  });
});
