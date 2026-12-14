import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, it, expect, vi } from 'vitest';
import SyncSection from './SyncSection.svelte';
import { SettingsStore } from '../stores/settings.svelte';
import { DEFAULT_PLAYLIST_ID } from '../../../shared/types';

describe('SyncSection', () => {
  function createMockStore(overrides?: Partial<Pick<SettingsStore, 'settings' | 'syncMeta' | 'syncProgress' | 'activeAccountId'>>): SettingsStore {
    const defaultSettings = {
      enabled: true,
      syncInterval: '30',
      fullSyncInterval: '1440',
      maxVideos: 500,
      displayMode: 'first-row' as const,
      previousDisplayMode: 'first-row' as const,
      horizontalTopRow: false,
      scrollTopRowWithWheel: true,
      showNotifications: true,
      videoOrder: 'default' as const,
      filterAds: false,
      filterWatched: false,
      filterWatchedThreshold: 80,
      playlistId: DEFAULT_PLAYLIST_ID,
      archivePlaylistId: '',
      archivePlaylistTitle: '',
    };

    const defaultSyncMeta = {
      cachedVideoCount: 42,
      syncedPlaylistId: DEFAULT_PLAYLIST_ID,
      lastQuickSyncTime: Date.now() - 60000,
      lastFullSyncTime: Date.now() - 3600000,
    };

    const store = new SettingsStore();
    store.settings = {
      ...defaultSettings,
      ...(overrides?.settings ?? {}),
    };

    store.loaded = true;
    store.selectedAccountId = 'account-a';
    store.activeAccountId = overrides?.activeAccountId === undefined ? 'account-a' : overrides.activeAccountId;
    store.syncMeta = { ...defaultSyncMeta, ...overrides?.syncMeta };
    store.syncProgress = overrides?.syncProgress ?? null;
    vi.spyOn(store, 'savePlaylistId').mockImplementation(async id => { store.updateSetting('playlistId', id); });
    vi.spyOn(store, 'updateSetting');
    vi.spyOn(store, 'triggerSync').mockImplementation(() => {});
    vi.spyOn(store, 'cancelSync').mockImplementation(async () => {});
    return store;
  }

  it('renders default Watch Later state correctly in View Mode', () => {
    const store = createMockStore();
    render(SyncSection, { store });

    expect(screen.getByText('Watch Later')).toBeInTheDocument();
    expect(screen.getByText('|')).toBeInTheDocument();
    expect(screen.getByText('WL')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();

    const link = screen.getByTitle('Open playlist on YouTube') as HTMLAnchorElement;
    expect(link).toBeInTheDocument();
    expect(link).toHaveAttribute('href', 'https://www.youtube.com/playlist?list=WL');

    const editBtn = screen.getByTitle('Edit playlist') as HTMLButtonElement;
    expect(editBtn).toBeInTheDocument();

    const quickSyncBtn = screen.getByRole('button', { name: /quick sync/i }) as HTMLButtonElement;
    expect(quickSyncBtn).toBeEnabled();

    const fullSyncBtn = screen.getByRole('button', { name: /full sync/i }) as HTMLButtonElement;
    expect(fullSyncBtn).not.toHaveClass('btn-primary');
    expect(fullSyncBtn).toHaveClass('btn-secondary');
  });

  it('does not offer sync or show another account cache while editing an inactive profile', () => {
    render(SyncSection, { store: createMockStore({ activeAccountId: 'account-b' }) });
    expect(screen.getByText('Open this account on YouTube to sync its playlist.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /quick sync/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /full sync/i })).toBeDisabled();
    expect(screen.queryByText('42')).not.toBeInTheDocument();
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

    expect(screen.getByText('Custom Playlist')).toBeInTheDocument();
    expect(screen.getByText('|')).toBeInTheDocument();
    expect(screen.getByText('PL4_custom_123')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();

    const link = screen.getByTitle('Open playlist on YouTube') as HTMLAnchorElement;
    expect(link).toBeInTheDocument();
    expect(link).toHaveAttribute('href', 'https://www.youtube.com/playlist?list=PL4_custom_123');

    const quickSyncBtn = screen.getByRole('button', { name: /quick sync/i }) as HTMLButtonElement;
    expect(quickSyncBtn).toBeEnabled();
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

    const prefix = screen.getByText('Synthwave Mix');
    expect(prefix).toBeInTheDocument();
    expect(prefix).toHaveAttribute('title', 'Synthwave Mix');
    expect(screen.getByText('|')).toBeInTheDocument();
    expect(screen.getByText('PL4_custom_123')).toBeInTheDocument();
  });

  it('enters edit mode, allows cancelling with Escape, and leaves settings unchanged', async () => {
    const store = createMockStore({
      settings: {
        playlistId: DEFAULT_PLAYLIST_ID,
      } as any,
    });
    render(SyncSection, { store });

    const editBtn = screen.getByTitle('Edit playlist');
    expect(editBtn).toBeInTheDocument();
    await fireEvent.click(editBtn);

    const input = screen.getByRole('textbox') as HTMLInputElement;
    expect(input).toBeInTheDocument();
    expect(input).toHaveAttribute('placeholder', DEFAULT_PLAYLIST_ID);

    await fireEvent.input(input, { target: { value: 'PL_temporary_test' } });
    await fireEvent.keyDown(input, { key: 'Escape' });

    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.getByText('Watch Later')).toBeInTheDocument();
    expect(store.updateSetting).not.toHaveBeenCalled();
  });

  it('detects playlist change when new ID is saved on Enter', async () => {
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

    const editBtn = screen.getByTitle('Edit playlist');
    expect(editBtn).toBeInTheDocument();
    await fireEvent.click(editBtn);

    const input = screen.getByRole('textbox') as HTMLInputElement;
    expect(input).toBeInTheDocument();
    await fireEvent.input(input, { target: { value: 'PL_new_list' } });
    await fireEvent.keyDown(input, { key: 'Enter' });

    expect(store.updateSetting).toHaveBeenCalledWith('playlistId', 'PL_new_list');
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();

    // Status bar shows playlist changed
    expect(screen.getByText('Playlist changed')).toBeInTheDocument();
    expect(screen.getByText('Run Full Sync to load videos')).toBeInTheDocument();

    // Quick sync is disabled
    const quickSyncBtn = screen.getByRole('button', { name: /quick sync/i }) as HTMLButtonElement;
    expect(quickSyncBtn).toBeDisabled();

    // Full sync switches to btn-primary
    const fullSyncBtn = screen.getByRole('button', { name: /full sync/i }) as HTMLButtonElement;
    expect(fullSyncBtn).toHaveClass('btn-primary');

    // External link points to the new playlist
    const link = screen.getByTitle('Open playlist on YouTube') as HTMLAnchorElement;
    expect(link).toBeInTheDocument();
    expect(link).toHaveAttribute('href', 'https://www.youtube.com/playlist?list=PL_new_list');
  });

  it('saves changes automatically on blur', async () => {
    const store = createMockStore();
    render(SyncSection, { store });

    const card = screen.getByRole('button', { name: /watch later/i });
    expect(card).toBeInTheDocument();
    await fireEvent.click(card);

    const input = screen.getByRole('textbox') as HTMLInputElement;
    expect(input).toBeInTheDocument();
    await fireEvent.input(input, { target: { value: 'PL_blur_saved' } });
    await fireEvent.blur(input);

    expect(store.updateSetting).toHaveBeenCalledWith('playlistId', 'PL_blur_saved');
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('correctly handles pasting a full YouTube URL in edit mode', async () => {
    const store = createMockStore();
    render(SyncSection, { store });

    const editBtn = screen.getByTitle('Edit playlist');
    expect(editBtn).toBeInTheDocument();
    await fireEvent.click(editBtn);

    const input = screen.getByRole('textbox') as HTMLInputElement;
    expect(input).toBeInTheDocument();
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

    const link = screen.getByTitle('Open playlist on YouTube') as HTMLAnchorElement;
    expect(link).toBeInTheDocument();
    expect(link).toHaveAttribute('href', 'https://www.youtube.com/playlist?list=PLpasted_id_999');
  });

  it.each(['quick', 'full'] as const)('uses the running %s button to cancel', async syncingType => {
    const store = createMockStore({ syncProgress: { runId: 'test-run', type: syncingType, phase: 'fetching', fetched: 20, total: 500, page: 1, startedAt: 1000 } });
    render(SyncSection, { store });
    const button = screen.getByRole('button', { name: 'Cancel Sync' });
    expect(button).toHaveAttribute('id', syncingType === 'quick' ? 'sync-btn' : 'full-sync-btn');
    expect(button).toBeEnabled();
    await fireEvent.click(button);
    expect(store.cancelSync).toHaveBeenCalledOnce();
    expect(store.triggerSync).not.toHaveBeenCalled();
  });

  it('shows saving in the status row and makes the Full Sync button unavailable', async () => {
    const store = createMockStore({ syncProgress: { runId: 'test-run', type: 'full', phase: 'saving', fetched: 20, total: 500, page: 1, startedAt: 1000 } });
    render(SyncSection, { store });
    const button = screen.getByRole('button', { name: 'Full Sync' });
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByText('Saving 20 videos…')).toBeVisible();
    await fireEvent.click(button);
    expect(store.cancelSync).not.toHaveBeenCalled();
    expect(store.triggerSync).not.toHaveBeenCalled();
  });

  it('saves and displays the canonical ID for lowercase ll', async () => {
    const store = createMockStore();
    render(SyncSection, { store });
    await fireEvent.click(screen.getByTitle('Edit playlist'));
    const input = screen.getByRole('textbox');
    await fireEvent.input(input, { target: { value: 'll' } });
    await fireEvent.keyDown(input, { key: 'Enter' });
    expect(store.updateSetting).toHaveBeenCalledExactlyOnceWith('playlistId', 'LL');
    expect(screen.getByText('Liked Videos')).toBeInTheDocument();
    expect(screen.getByTitle('Open playlist on YouTube')).toHaveAttribute('href', 'https://www.youtube.com/playlist?list=LL');
  });

  it('opens the playlist picker, disables unsupported entries, selects a playlist, and resolves its title immediately', async () => {
    const store = createMockStore();
    store.userPlaylists = [
      { id: 'WL', title: 'Watch Later', videoCountText: '12 videos', subtitle: 'Private', kind: 'playlist' },
      { id: 'PL_PICKS', title: 'Weekend Picks', videoCountText: '8 videos', subtitle: 'Unlisted', kind: 'playlist' },
      { id: 'RD_MIX', title: 'Mix – Demo', subtitle: 'Artist', kind: 'mix' },
      { id: 'YS', title: 'Saved Shorts', videoCountText: '3 videos', subtitle: 'Private', kind: 'shorts' },
    ];
    store.userPlaylistsStatus = 'loaded';
    const loadSpy = vi.spyOn(store, 'loadUserPlaylists').mockImplementation(async (options) => {
      if (options?.force) {
        store.userPlaylistsStatus = 'loading';
      }
    });

    render(SyncSection, { store });
    await fireEvent.click(screen.getByTitle('Edit playlist'));

    expect(loadSpy).toHaveBeenCalledOnce();
    const mixOption = screen.getByRole('option', { name: /Mix – Demo/i });
    const shortsOption = screen.getByRole('option', { name: /Saved Shorts/i });
    expect(mixOption).toHaveAttribute('aria-disabled', 'true');
    expect(shortsOption).toHaveAttribute('aria-disabled', 'true');

    await fireEvent.click(mixOption);
    expect(store.savePlaylistId).not.toHaveBeenCalled();

    const refreshBtn = screen.getByTitle('Refresh playlists');
    refreshBtn.focus();
    await fireEvent.click(refreshBtn);
    expect(loadSpy).toHaveBeenCalledWith({ force: true });
    expect(refreshBtn).toHaveAttribute('aria-disabled', 'true');
    expect(refreshBtn).not.toBeDisabled();
    expect(screen.getByRole('listbox', { name: 'Your YouTube playlists' })).toBeInTheDocument();
    store.userPlaylistsStatus = 'loaded';

    await fireEvent.click(screen.getByRole('option', { name: /Weekend Picks/i }));
    expect(store.savePlaylistId).toHaveBeenCalledExactlyOnceWith('PL_PICKS');
    expect(screen.getByText('Weekend Picks')).toBeInTheDocument();
    expect(screen.getByText('PL_PICKS')).toBeInTheDocument();
  });
});
