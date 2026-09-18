import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, it, expect, vi } from 'vitest';
import SyncSection from './SyncSection.svelte';
import type { SettingsStore } from '../stores/settings.svelte';
import { DEFAULT_PLAYLIST_ID } from '../../../shared/types';

describe('SyncSection', () => {
  function createMockStore(overrides?: Partial<SettingsStore>): SettingsStore {
    const defaultSettings = {
      enabled: true,
      syncInterval: '30',
      fullSyncInterval: '1440',
      maxVideos: 500,
      displayMode: 'first-row' as const,
      previousDisplayMode: 'first-row' as const,
      videoOrder: 'default' as const,
      filterAds: false,
      filterWatched: false,
      filterWatchedThreshold: 80,
      playlistId: DEFAULT_PLAYLIST_ID,
    };

    const defaultSyncMeta = {
      cachedVideoCount: 42,
      syncedPlaylistId: DEFAULT_PLAYLIST_ID,
      lastQuickSyncTime: Date.now() - 60000,
      lastFullSyncTime: Date.now() - 3600000,
    };

    return {
      settings: {
        ...defaultSettings,
        ...(overrides?.settings ?? {}),
      },
      syncMeta: {
        ...defaultSyncMeta,
        ...(overrides?.syncMeta ?? {}),
      },
      syncProgress: null,
      syncStatus: 'idle',
      syncStatusPrimary: '',
      syncStatusSecondary: '',
      isSyncing: false,
      syncingType: null,
      updateSetting: vi.fn(),
      save: vi.fn(() => Promise.resolve()),
      triggerSync: vi.fn(),
      ...overrides,
    } as unknown as SettingsStore;
  }

  it('renders default Watch Later state correctly', () => {
    const store = createMockStore();
    render(SyncSection, { store });

    expect(screen.getByText('Watch Later')).toBeDefined();
    const input = screen.getByRole('textbox') as HTMLInputElement;
    expect(input.value).toBe('');
    expect(input.placeholder).toBe(DEFAULT_PLAYLIST_ID);

    const link = screen.getByTitle('Open playlist on YouTube') as HTMLAnchorElement;
    expect(link.href).toBe('https://www.youtube.com/playlist?list=WL');

    const quickSyncBtn = screen.getByRole('button', { name: /quick sync/i }) as HTMLButtonElement;
    expect(quickSyncBtn.disabled).toBe(false);

    const fullSyncBtn = screen.getByRole('button', { name: /full sync/i }) as HTMLButtonElement;
    expect(fullSyncBtn.classList.contains('btn-primary')).toBe(false);
    expect(fullSyncBtn.classList.contains('btn-secondary')).toBe(true);
  });

  it('renders custom playlist when synced', () => {
    const store = createMockStore({
      settings: {
        playlistId: 'PL4_custom_123',
      } as any,
      syncMeta: {
        cachedVideoCount: 100,
        syncedPlaylistId: 'PL4_custom_123',
      },
    });
    render(SyncSection, { store });

    expect(screen.getByText('Custom Playlist')).toBeDefined();
    const input = screen.getByRole('textbox') as HTMLInputElement;
    expect(input.value).toBe('PL4_custom_123');

    const link = screen.getByTitle('Open playlist on YouTube') as HTMLAnchorElement;
    expect(link.href).toBe('https://www.youtube.com/playlist?list=PL4_custom_123');

    const quickSyncBtn = screen.getByRole('button', { name: /quick sync/i }) as HTMLButtonElement;
    expect(quickSyncBtn.disabled).toBe(false);
  });

  it('renders syncedPlaylistTitle in the prefix label when available', () => {
    const store = createMockStore({
      settings: {
        playlistId: 'PL4_custom_123',
      } as any,
      syncMeta: {
        cachedVideoCount: 100,
        syncedPlaylistId: 'PL4_custom_123',
        syncedPlaylistTitle: 'Synthwave Mix',
      },
    });
    render(SyncSection, { store });

    expect(screen.getByText('Synthwave Mix')).toBeDefined();
    const prefix = screen.getByText('Synthwave Mix');
    expect(prefix.getAttribute('title')).toBe('Synthwave Mix');
  });

  it('detects playlist change when input differs from synced target', async () => {
    const store = createMockStore({
      settings: {
        playlistId: DEFAULT_PLAYLIST_ID,
      } as any,
      syncMeta: {
        cachedVideoCount: 100,
        syncedPlaylistId: DEFAULT_PLAYLIST_ID,
      },
    });
    render(SyncSection, { store });

    const input = screen.getByRole('textbox') as HTMLInputElement;
    input.focus();
    input.value = 'PL_new_list';
    await fireEvent.input(input);

    // Status bar shows playlist changed
    expect(screen.getByText('Playlist changed')).toBeDefined();
    expect(screen.getByText('Run Full Sync to load videos')).toBeDefined();

    // Quick sync is disabled
    const quickSyncBtn = screen.getByRole('button', { name: /quick sync/i }) as HTMLButtonElement;
    expect(quickSyncBtn.disabled).toBe(true);

    // Full sync switches to btn-primary
    const fullSyncBtn = screen.getByRole('button', { name: /full sync/i }) as HTMLButtonElement;
    expect(fullSyncBtn.classList.contains('btn-primary')).toBe(true);

    // External link points to the new playlist (not malformed)
    const link = screen.getByTitle('Open playlist on YouTube') as HTMLAnchorElement;
    expect(link.href).toBe('https://www.youtube.com/playlist?list=PL_new_list');
  });

  it('correctly handles pasting a full YouTube URL without URL duplication', async () => {
    const store = createMockStore();
    render(SyncSection, { store });

    const input = screen.getByRole('textbox') as HTMLInputElement;
    input.focus();
    const pasteEvent = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(pasteEvent, 'clipboardData', {
      value: {
        getData: vi.fn(() => 'https://www.youtube.com/playlist?list=PLpasted_id_999'),
      },
    });

    await fireEvent(input, pasteEvent);

    await vi.waitFor(() => {
      expect(store.updateSetting).toHaveBeenCalledWith('playlistId', 'PLpasted_id_999');
    });
    expect(store.save).toHaveBeenCalled();

    const link = screen.getByTitle('Open playlist on YouTube') as HTMLAnchorElement;
    expect(link.href).toBe('https://www.youtube.com/playlist?list=PLpasted_id_999');
  });
});
