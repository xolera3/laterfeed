import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/svelte';
import ArchiveSection from './ArchiveSection.svelte';
import { SettingsStore } from '../stores/settings.svelte';
import { DEFAULT_SETTINGS } from '../../../shared/types';

describe('ArchiveSection Component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  function createMockStore(overrides?: { playlistId?: string; archivePlaylistId?: string; archivePlaylistTitle?: string }) {
    const store = new SettingsStore();
    store.settings = {
      ...DEFAULT_SETTINGS,
      playlistId: overrides?.playlistId ?? DEFAULT_SETTINGS.playlistId,
      archivePlaylistId: overrides?.archivePlaylistId ?? '',
      archivePlaylistTitle: overrides?.archivePlaylistTitle ?? '',
    };
    store.loaded = true;
    store.selectedAccountId = 'account-a';
    store.activeAccountId = 'account-a';
    vi.spyOn(store, 'saveArchivePlaylistId').mockImplementation(async (id) => {
      store.updateSetting('archivePlaylistId', id);
    });
    vi.spyOn(store, 'showToast').mockImplementation(() => {});
    return store;
  }

  it('renders unconfigured state when archivePlaylistId is empty', () => {
    const store = createMockStore();
    render(ArchiveSection, { store });

    expect(screen.getByText('Video Actions')).toBeInTheDocument();
    expect(screen.getByText('Add a destination playlist')).toBeInTheDocument();
    expect(screen.queryByTitle('Open playlist on YouTube')).not.toBeInTheDocument();
  });

  it('saves a custom archive playlist URL on Enter and clears it when emptied', async () => {
    const store = createMockStore();
    render(ArchiveSection, { store });

    await fireEvent.click(screen.getByTitle('Edit destination playlist'));
    const input = screen.getByRole('textbox') as HTMLInputElement;
    await fireEvent.input(input, { target: { value: 'https://www.youtube.com/playlist?list=PL_archive_99' } });
    await fireEvent.keyDown(input, { key: 'Enter' });

    expect(store.saveArchivePlaylistId).toHaveBeenCalledWith('PL_archive_99');
    expect(screen.getByText('PL_archive_99')).toBeInTheDocument();
    expect(screen.getByTitle('Open playlist on YouTube')).toHaveAttribute(
      'href',
      'https://www.youtube.com/playlist?list=PL_archive_99'
    );

    await fireEvent.click(screen.getByTitle('Edit destination playlist'));
    const editInput = screen.getByRole('textbox') as HTMLInputElement;
    await fireEvent.input(editInput, { target: { value: '' } });
    await fireEvent.keyDown(editInput, { key: 'Enter' });
    expect(store.saveArchivePlaylistId).toHaveBeenCalledWith('');
    expect(screen.getByText('Add a destination playlist')).toBeInTheDocument();
  });

  it('rejects Liked playlists and matching source playlist', async () => {
    const store = createMockStore({ playlistId: 'PL_source' });
    render(ArchiveSection, { store });

    await fireEvent.click(screen.getByTitle('Edit destination playlist'));
    let input = screen.getByRole('textbox') as HTMLInputElement;
    await fireEvent.input(input, { target: { value: 'LL' } });
    await fireEvent.keyDown(input, { key: 'Enter' });

    expect(store.saveArchivePlaylistId).not.toHaveBeenCalled();
    expect(store.showToast).toHaveBeenCalledWith('Liked playlists cannot be used as a destination', true);

    await fireEvent.click(screen.getByTitle('Edit destination playlist'));
    input = screen.getByRole('textbox') as HTMLInputElement;
    await fireEvent.input(input, { target: { value: 'PL_source' } });
    await fireEvent.keyDown(input, { key: 'Enter' });

    expect(store.saveArchivePlaylistId).not.toHaveBeenCalled();
    expect(store.showToast).toHaveBeenCalledWith('Destination playlist must differ from your synced playlist', true);

    await fireEvent.click(screen.getByTitle('Edit destination playlist'));
    input = screen.getByRole('textbox') as HTMLInputElement;
    await fireEvent.input(input, { target: { value: 'https://www.youtube.com/watch?v=abc123' } });
    await fireEvent.keyDown(input, { key: 'Enter' });

    expect(store.saveArchivePlaylistId).not.toHaveBeenCalled();
    expect(store.showToast).toHaveBeenCalledWith('Paste a YouTube playlist URL or ID', true);
  });

  it('displays the verified archive playlist title when available', () => {
    const store = createMockStore({ archivePlaylistId: 'PL_ARCHIVE', archivePlaylistTitle: 'Watched Archive' });
    render(ArchiveSection, { store });

    expect(screen.getByText('Watched Archive')).toBeInTheDocument();
    expect(screen.getByText('PL_ARCHIVE')).toBeInTheDocument();
  });

  it('shows notice when synced playlist is LL/LM or known read-only', () => {
    const likedStore = createMockStore({ playlistId: 'LL' });
    const { unmount } = render(ArchiveSection, { store: likedStore });
    expect(screen.getByText('Moving videos is unavailable while syncing a Liked playlist.')).toBeInTheDocument();
    unmount();

    const readOnlyStore = createMockStore({ playlistId: 'PL_PUBLIC' });
    readOnlyStore.syncMeta = {
      cachedVideoCount: 5,
      syncedPlaylistId: 'PL_PUBLIC',
      syncedPlaylistEditable: false,
    };
    render(ArchiveSection, { store: readOnlyStore });
    expect(screen.getByText('Moving videos is unavailable for a read-only playlist.')).toBeInTheDocument();
  });

  it('disables only guaranteed-ineligible destination playlists and delegates other choices to stage-2 verification', async () => {
    const store = createMockStore({ playlistId: 'WL' });
    store.userPlaylists = [
      { id: 'WL', title: 'Watch Later', videoCountText: '12 videos', subtitle: 'Private', kind: 'playlist' },
      { id: 'PL_ARCHIVE', title: 'Archive', videoCountText: '4 videos', subtitle: 'Private', kind: 'playlist' },
      { id: 'LL', title: 'Liked Videos', videoCountText: '50 videos', subtitle: 'Private', kind: 'playlist' },
      { id: 'PL_COLLAB', title: 'Shared Playlist', videoCountText: '10 videos', subtitle: 'Creator', kind: 'playlist' },
      { id: 'RD_MIX', title: 'Mix – Demo', subtitle: 'Artist', kind: 'mix' },
      { id: 'YS', title: 'Saved Shorts', videoCountText: '3 videos', subtitle: 'Private', kind: 'shorts' },
    ];
    store.userPlaylistsStatus = 'loaded';
    vi.spyOn(store, 'loadUserPlaylists').mockResolvedValue();

    render(ArchiveSection, { store });
    await fireEvent.click(screen.getByTitle('Edit destination playlist'));

    expect(screen.getByRole('option', { name: /Watch Later/i })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('option', { name: /Liked Videos/i })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('option', { name: /Mix – Demo/i })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('option', { name: /Saved Shorts/i })).toHaveAttribute('aria-disabled', 'true');

    await fireEvent.click(screen.getByRole('option', { name: /Liked Videos/i }));
    expect(store.saveArchivePlaylistId).not.toHaveBeenCalled();

    // Shared / third-party playlists stay selectable so stage-2 VERIFY_ARCHIVE_PLAYLIST checks real editability.
    const sharedOption = screen.getByRole('option', { name: /Shared Playlist/i });
    expect(sharedOption).toHaveAttribute('aria-disabled', 'false');
    await fireEvent.click(sharedOption);
    expect(store.saveArchivePlaylistId).toHaveBeenCalledExactlyOnceWith('PL_COLLAB');
    expect(screen.getByText('Shared Playlist')).toBeInTheDocument();
  });
});
