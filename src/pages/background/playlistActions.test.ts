import { describe, it, expect, vi, beforeEach } from 'vitest';
import { DEFAULT_SETTINGS, type CachedVideo, type SessionInfo } from '../../shared/types';
import * as storage from '../../shared/storage';
import { moveVideoToArchivePlaylist, verifyArchivePlaylist } from './playlistActions';
import { buildSapisidCookie, createWatchLaterClient } from './innertubeClient';
import { bgLogger } from './backgroundLogger';
import { cancelActiveSync } from './syncRunner';
import { runAccountOperation } from './accountOperations';

const executeMock = vi.fn();
const getPlaylistMock = vi.fn();

vi.mock('../../shared/storage', () => ({
  loadSettings: vi.fn(),
  loadSyncMeta: vi.fn(),
  loadSessionInfo: vi.fn(),
  loadCachedVideos: vi.fn(),
  removeCachedVideo: vi.fn(() => Promise.resolve(true)),
}));

vi.mock('./innertubeClient', () => ({
  buildSapisidCookie: vi.fn(() => Promise.resolve('SAPISID=test')),
  createWatchLaterClient: vi.fn(async () => ({
    actions: { execute: executeMock },
    getPlaylist: getPlaylistMock,
  })),
}));

vi.mock('./syncRunner', () => ({
  cancelActiveSync: vi.fn(() => Promise.resolve()),
}));

vi.mock('./accountOperations', () => ({
  runAccountOperation: vi.fn((op: () => Promise<unknown>) => op()),
}));

vi.mock('./backgroundLogger', () => ({
  bgLogger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  },
}));

function fakeNode<T extends object>(type: string, data: T) {
  return {
    type,
    ...data,
    is: (...types: { type: string }[]) => types.some((t) => t.type === type),
  };
}

describe('moveVideoToArchivePlaylist', () => {
  const activeSession: SessionInfo = { sessionIndex: 0, dataSyncId: 'account-a||' };
  const baseSettings = { ...DEFAULT_SETTINGS, playlistId: 'WL', archivePlaylistId: 'PL_ARCHIVE' };
  const baseMeta = { cachedVideoCount: 1, syncedPlaylistId: 'WL', lastQuickSyncTime: 1, lastFullSyncTime: 1 };
  const cachedWithSetId: CachedVideo[] = [
    { id: 'vid-1', setVideoId: 'set-abc', title: 'Video 1', thumbnailUrl: 'https://i.ytimg.com/vi/vid-1/hqdefault.jpg' },
    { id: 'vid-2', title: 'Video 2', thumbnailUrl: 'https://i.ytimg.com/vi/vid-2/hqdefault.jpg' },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(storage.loadSettings).mockResolvedValue(baseSettings);
    vi.mocked(storage.loadSyncMeta).mockResolvedValue(baseMeta);
    vi.mocked(storage.loadSessionInfo).mockResolvedValue(activeSession);
    vi.mocked(storage.loadCachedVideos).mockResolvedValue(cachedWithSetId);
    executeMock.mockResolvedValue({ success: true, status_code: 200, data: { status: 'STATUS_SUCCEEDED' } });
  });

  it('adds to archive playlist first outside account queue, removes with setVideoId, and updates cache inside queue', async () => {
    const result = await moveVideoToArchivePlaylist({
      dataSyncId: 'account-a||',
      playlistId: 'WL',
      videoId: 'vid-1',
    });

    expect(result).toEqual({ ok: true });
    expect(buildSapisidCookie).toHaveBeenCalledTimes(1);
    expect(createWatchLaterClient).toHaveBeenCalledTimes(1);
    expect(executeMock).toHaveBeenNthCalledWith(1, 'browse/edit_playlist', {
      playlistId: 'PL_ARCHIVE',
      actions: [{ action: 'ACTION_ADD_VIDEO', addedVideoId: 'vid-1' }],
    });
    expect(executeMock).toHaveBeenNthCalledWith(2, 'browse/edit_playlist', {
      playlistId: 'WL',
      actions: [{ action: 'ACTION_REMOVE_VIDEO', setVideoId: 'set-abc' }],
    });
    expect(runAccountOperation).toHaveBeenCalledTimes(1);
    expect(executeMock.mock.invocationCallOrder[1]).toBeLessThan(
      vi.mocked(runAccountOperation).mock.invocationCallOrder[0],
    );
    expect(cancelActiveSync).toHaveBeenCalledWith('account-a||');
    expect(storage.removeCachedVideo).toHaveBeenCalledWith('vid-1', 'account-a||');
    expect(JSON.stringify(vi.mocked(bgLogger.info).mock.calls)).not.toContain('vid-1');
    expect(JSON.stringify(vi.mocked(bgLogger.info).mock.calls)).not.toContain('PL_ARCHIVE');
  });

  it('falls back to ACTION_REMOVE_VIDEO_BY_VIDEO_ID when cached video has no setVideoId', async () => {
    vi.mocked(storage.loadSettings).mockResolvedValue({
      ...DEFAULT_SETTINGS,
      playlistId: 'PL_SOURCE',
      archivePlaylistId: 'PL_ARCHIVE',
    });
    vi.mocked(storage.loadSyncMeta).mockResolvedValue({
      ...baseMeta,
      syncedPlaylistId: 'PL_SOURCE',
    });

    const result = await moveVideoToArchivePlaylist({
      dataSyncId: 'account-a||',
      playlistId: 'PL_SOURCE',
      videoId: 'vid-2',
    });

    expect(result).toEqual({ ok: true });
    expect(executeMock).toHaveBeenNthCalledWith(2, 'browse/edit_playlist', {
      playlistId: 'PL_SOURCE',
      actions: [{ action: 'ACTION_REMOVE_VIDEO_BY_VIDEO_ID', removedVideoId: 'vid-2' }],
    });
  });

  it('aborts before removing from source if add response fails or omits STATUS_SUCCEEDED', async () => {
    executeMock.mockResolvedValueOnce({ success: true, status_code: 200, data: {} });

    const result = await moveVideoToArchivePlaylist({
      dataSyncId: 'account-a||',
      playlistId: 'WL',
      videoId: 'vid-1',
    });

    expect(result).toEqual({ ok: false, error: 'Could not add video to archive playlist' });
    expect(executeMock).toHaveBeenCalledTimes(1);
    expect(storage.removeCachedVideo).not.toHaveBeenCalled();
    expect(cancelActiveSync).not.toHaveBeenCalled();
    expect(JSON.stringify(vi.mocked(bgLogger.error).mock.calls)).not.toContain('vid-1');
    expect(JSON.stringify(vi.mocked(bgLogger.error).mock.calls)).not.toContain('PL_ARCHIVE');
  });

  it('surfaces permission error on HTTP 403 when adding to archive playlist', async () => {
    executeMock.mockResolvedValueOnce({ success: false, status_code: 403, data: {} });

    const result = await moveVideoToArchivePlaylist({
      dataSyncId: 'account-a||',
      playlistId: 'WL',
      videoId: 'vid-1',
    });

    expect(result).toEqual({ ok: false, error: 'No permission to edit archive playlist' });
    expect(executeMock).toHaveBeenCalledTimes(1);
  });

  it('does not remove from local cache if removing from source playlist fails after add succeeds', async () => {
    executeMock
      .mockResolvedValueOnce({ success: true, status_code: 200, data: { status: 'STATUS_SUCCEEDED' } })
      .mockRejectedValueOnce(new Error('HTTP 403'));

    const result = await moveVideoToArchivePlaylist({
      dataSyncId: 'account-a||',
      playlistId: 'WL',
      videoId: 'vid-1',
    });

    expect(result).toEqual({ ok: false, error: 'Added to archive, but failed to remove from source' });
    expect(executeMock).toHaveBeenCalledTimes(2);
    expect(storage.removeCachedVideo).not.toHaveBeenCalled();
    expect(JSON.stringify(vi.mocked(bgLogger.error).mock.calls)).not.toContain('vid-1');
  });

  it('rejects when archive playlist is unset, matches source, or account session is inactive', async () => {
    vi.mocked(storage.loadSettings).mockResolvedValueOnce({ ...baseSettings, archivePlaylistId: '' });
    expect(await moveVideoToArchivePlaylist({ dataSyncId: 'account-a||', playlistId: 'WL', videoId: 'vid-1' })).toEqual({
      ok: false,
      error: 'Archive playlist is not configured',
    });

    vi.mocked(storage.loadSessionInfo).mockResolvedValueOnce({ sessionIndex: 1, dataSyncId: 'account-b||' });
    expect(await moveVideoToArchivePlaylist({ dataSyncId: 'account-a||', playlistId: 'WL', videoId: 'vid-1' })).toEqual({
      ok: false,
      error: 'Open this account on YouTube to move videos',
    });
    expect(executeMock).not.toHaveBeenCalled();
  });
});

describe('verifyArchivePlaylist', () => {
  const activeSession: SessionInfo = { sessionIndex: 0, dataSyncId: 'account-a||' };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(storage.loadSessionInfo).mockResolvedValue(activeSession);
  });

  it('verifies an editable custom playlist and returns its title', async () => {
    getPlaylistMock.mockResolvedValueOnce({
      info: { is_editable: true },
      page: {
        header: {
          item: () => fakeNode('PageHeader', { page_title: 'My Archive' }),
        },
      },
    });

    const result = await verifyArchivePlaylist('account-a||', 'PL_OWN');
    expect(result).toEqual({ status: 'verified', title: 'My Archive' });
  });

  it('verifies an empty own playlist via PageHeader EDIT button when is_editable is absent', async () => {
    getPlaylistMock.mockResolvedValueOnce({
      info: { is_editable: undefined },
      page: {
        header: {
          item: () => fakeNode('PageHeader', {
            page_title: 'Fresh Empty Archive',
            content: {
              actions: {
                actions_rows: [
                  { actions: [fakeNode('ButtonView', { icon_name: 'EDIT' })] },
                ],
              },
            },
          }),
        },
      },
    });

    const result = await verifyArchivePlaylist('account-a||', 'PL_EMPTY');
    expect(result).toEqual({ status: 'verified', title: 'Fresh Empty Archive' });
  });

  it('rejects a read-only playlist by LIBRARY_ADD/LIBRARY_REMOVE toggle or non-empty items without is_editable', async () => {
    getPlaylistMock.mockResolvedValueOnce({
      info: { is_editable: undefined },
      items: [],
      page: {
        header: {
          item: () => fakeNode('PageHeader', {
            page_title: 'Empty Foreign Playlist',
            content: {
              actions: {
                actions_rows: [
                  {
                    actions: [
                      fakeNode('ToggleButtonView', {
                        default_button: { icon_name: 'LIBRARY_ADD' },
                        toggled_button: { icon_name: 'LIBRARY_REMOVE' },
                      }),
                    ],
                  },
                ],
              },
            },
          }),
        },
      },
    });

    expect(await verifyArchivePlaylist('account-a||', 'PL_FOREIGN_EMPTY')).toEqual({
      status: 'invalid',
      error: 'You do not have permission to edit this playlist',
    });

    getPlaylistMock.mockResolvedValueOnce({
      info: { is_editable: undefined },
      items: [{ id: 'vid-1' }],
      page: {
        header: {
          item: () => fakeNode('PageHeader', {
            page_title: 'Public Course',
            content: {
              actions: {
                actions_rows: [
                  { actions: [fakeNode('ButtonView', { icon_name: 'PLAY_ARROW' })] },
                ],
              },
            },
          }),
        },
      },
    });

    expect(await verifyArchivePlaylist('account-a||', 'PL_READONLY')).toEqual({
      status: 'invalid',
      error: 'You do not have permission to edit this playlist',
    });
  });

  it('allows an empty playlist with unrecognized header icons instead of falsely blocking', async () => {
    getPlaylistMock.mockResolvedValueOnce({
      info: { is_editable: undefined },
      items: [],
      page: {
        header: {
          item: () => fakeNode('PageHeader', {
            page_title: 'Future Empty Archive',
            content: {
              actions: {
                actions_rows: [
                  { actions: [fakeNode('ButtonView', { icon_name: 'MORE_VERT' })] },
                ],
              },
            },
          }),
        },
      },
    });

    expect(await verifyArchivePlaylist('account-a||', 'PL_EMPTY_UNKNOWN')).toEqual({
      status: 'verified',
      title: 'Future Empty Archive',
    });
  });

  it('rejects missing playlists (HTTP 400/404) and unavailable playlists (Alert)', async () => {
    getPlaylistMock.mockRejectedValueOnce(new Error('Request failed with status code 400'));
    expect(await verifyArchivePlaylist('account-a||', 'PL_MISSING')).toEqual({
      status: 'invalid',
      error: 'Playlist not found',
    });

    const alertError = Object.assign(new Error('Unavailable'), { info: { type: 'Alert' } });
    getPlaylistMock.mockRejectedValueOnce(alertError);
    expect(await verifyArchivePlaylist('account-a||', 'RD_MIX')).toEqual({
      status: 'invalid',
      error: 'Playlist is unavailable or cannot be edited',
    });
  });

  it('skips verification silently when account is inactive or network fails', async () => {
    vi.mocked(storage.loadSessionInfo).mockResolvedValueOnce({ sessionIndex: 1, dataSyncId: 'account-b||' });
    expect(await verifyArchivePlaylist('account-a||', 'PL_ANY')).toEqual({ status: 'skipped' });
    expect(getPlaylistMock).not.toHaveBeenCalled();

    getPlaylistMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    expect(await verifyArchivePlaylist('account-a||', 'PL_ANY')).toEqual({ status: 'skipped' });
  });
});
