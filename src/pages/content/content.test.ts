import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type AppSettings, type BridgePayload, type SessionInfo } from '../../shared/types';
import { SYNC_TOAST_ID, type ShowToastMessage } from '../../shared/toastMessage';
import { SET_SEARCH_PANEL_VISIBILITY_EVENT } from '../../shared/bridge';
import * as storage from '../../shared/storage';

const boundary = vi.hoisted(() => ({
  events: new Map<string, (payload: unknown) => void | Promise<void>>(),
  dispatch: vi.fn<(payload: BridgePayload) => void>(),
  emit: vi.fn(),
  messages: vi.fn<(message: Record<string, unknown>) => Promise<unknown>>(),
  toast: { show: vi.fn(), close: vi.fn() },
}));
vi.mock('../../shared/bridge', async importOriginal => ({
  ...await importOriginal<typeof import('../../shared/bridge')>(),
  on: (name: string, callback: (payload: unknown) => void | Promise<void>) => {
    boundary.events.set(name, callback);
    return () => boundary.events.delete(name);
  },
  dispatchDataViaPostMessage: boundary.dispatch,
  emit: boundary.emit,
}));
vi.mock('../../shared/storage', () => ({
  loadAccountSnapshot: vi.fn(),
}));
vi.mock('../../shared/supportStorage', () => ({ loadSupportCapture: vi.fn(async () => null) }));
vi.mock('./toast', () => ({ createToastNotifier: () => boundary.toast }));

let settings: Map<string, AppSettings>;
let syncedPlaylistId: string;
let searchPanelVisible: boolean;
let tabMessage: (message: { type: string }, sender: unknown, reply: (value: unknown) => void) => boolean;

beforeEach(async () => {
  vi.resetModules();
  vi.clearAllMocks();
  boundary.events.clear();
  settings = new Map([['profile-a||', { ...DEFAULT_SETTINGS, displayMode: 'mixed' }],
    ['profile-b||', { ...DEFAULT_SETTINGS, enabled: false }]]);
  syncedPlaylistId = 'WL';
  searchPanelVisible = true;
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
  document.documentElement.dataset.ytwlMainReady = 'true';
  vi.mocked(storage.loadAccountSnapshot).mockImplementation(async id => ({
    searchPanelVisible,
    settings: id ? settings.get(id) ?? DEFAULT_SETTINGS : { ...DEFAULT_SETTINGS, enabled: false },
    sessionInfo: { sessionIndex: 0, dataSyncId: 'profile-a||' },
    syncMeta: { syncedPlaylistId, cachedVideoCount: 1, lastQuickSyncTime: 1000 },
    videos: !id ? [] : id === 'profile-a||'
      ? [{ id: 'saved-a', title: 'Saved A', thumbnailUrl: 'https://example.com/a.jpg' }]
      : [{ id: 'saved-b', title: 'Saved B', thumbnailUrl: 'https://example.com/b.jpg' }],
  }));
  boundary.messages.mockResolvedValue({ status: 'unchanged' });
  vi.stubGlobal('chrome', {
    storage: { onChanged: { addListener: vi.fn() } },
    runtime: {
      sendMessage: boundary.messages,
      onMessage: { addListener: (listener: typeof tabMessage) => { tabMessage = listener; } },
    },
  });
  await import('./content');
  await vi.waitFor(() => expect(boundary.dispatch).toHaveBeenCalled());
});
afterEach(() => vi.unstubAllGlobals());

async function report(session: SessionInfo): Promise<void> {
  await boundary.events.get('YTWL_SESSION_READY')?.({ ...session, routingReady: true });
}

function latestBridge(): BridgePayload {
  const result = boundary.dispatch.mock.calls.at(-1)?.[0];
  if (!result) throw new Error('Expected a bridge delivery');
  return result;
}

describe('profile-bound isolated content bridge', () => {
  it('starts native until page identity is available, then loads that profile explicitly', async () => {
    expect(latestBridge().settings.enabled).toBe(false);
    expect(latestBridge().videos).toEqual([]);
    boundary.dispatch.mockClear();
    await report({ sessionIndex: 0, dataSyncId: 'profile-a||' });
    expect(storage.loadAccountSnapshot).toHaveBeenLastCalledWith('profile-a||');
    // Unchanged session report does not re-read/re-post the full video cache a second time.
    expect(boundary.dispatch).toHaveBeenCalledTimes(1);
    expect(latestBridge()).toMatchObject({ settingsAccountId: 'profile-a||', cacheOwnerDataSyncId: 'profile-a||', settings: { displayMode: 'mixed' } });
    expect(latestBridge().videos.map(video => video.id)).toEqual(['saved-a']);
  });

  it('includes the saved toolbar visibility when offering the row', async () => {
    searchPanelVisible = false;
    await report({ sessionIndex: 0, dataSyncId: 'profile-a||' });
    expect(latestBridge().searchPanelVisible).toBe(false);
  });

  it('relays only boolean toolbar visibility requests and leaves the bridge payload alone', async () => {
    const changeVisibility = boundary.events.get(SET_SEARCH_PANEL_VISIBILITY_EVENT);
    expect(changeVisibility).toBeTypeOf('function');
    boundary.dispatch.mockClear();
    await changeVisibility?.({ visible: 'false' });
    expect(boundary.messages).not.toHaveBeenCalled();
    await changeVisibility?.({ visible: false });
    expect(boundary.messages).toHaveBeenCalledExactlyOnceWith({
      type: 'SET_SEARCH_PANEL_VISIBILITY', storageSchemaVersion: 1, payload: { visible: false },
    });
    expect(boundary.dispatch).not.toHaveBeenCalled();
  });

  it('does not pair another profile cache with this tab settings or sync a disabled profile', async () => {
    boundary.messages.mockClear();
    boundary.messages.mockResolvedValue({ status: 'transitioned' });
    await report({ sessionIndex: 0, dataSyncId: 'profile-b||' });
    expect(latestBridge()).toMatchObject({ settingsAccountId: 'profile-b||', settings: { enabled: false } });
    expect(latestBridge().videos.map(video => video.id)).toEqual(['saved-b']);
    expect(boundary.messages).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'OPPORTUNISTIC_SYNC' }));
    expect(boundary.toast.show).not.toHaveBeenCalled();
  });

  it('offers an identified cache while routing is unresolved without committing or synchronizing the account', async () => {
    boundary.messages.mockClear();
    await boundary.events.get('YTWL_SESSION_READY')?.({
      sessionIndex: 0, dataSyncId: 'profile-a||', routingReady: false,
    });
    expect(latestBridge().videos.map(video => video.id)).toEqual(['saved-a']);
    expect(boundary.messages).not.toHaveBeenCalled();
    const reply = vi.fn();
    tabMessage({ type: 'GET_ACCOUNT_SESSION' }, {}, reply);
    expect(reply).toHaveBeenCalledWith(null);
    await report({ sessionIndex: 0, dataSyncId: 'profile-a||' });
    expect(boundary.messages).toHaveBeenCalledWith({
      type: 'REPORT_SESSION', storageSchemaVersion: 1, payload: { sessionIndex: 0, dataSyncId: 'profile-a||' },
    });
  });

  it('marks a newly selected playlist pending instead of reporting it as a synced empty playlist', async () => {
    settings.set('profile-a||', { ...DEFAULT_SETTINGS, playlistId: 'PLnew' });
    await report({ sessionIndex: 0, dataSyncId: 'profile-a||' });
    expect(latestBridge().videos).toEqual([]);
    expect(latestBridge().cacheStatus).toBe('pending-sync');
  });

  it('skips the syncing toast when the custom playlist is already ready as the session report returns', async () => {
    const session = { sessionIndex: 0, dataSyncId: 'profile-a||' };
    const customSettings = { ...DEFAULT_SETTINGS, playlistId: 'PLcustom' };
    settings.set(session.dataSyncId, customSettings);
    vi.mocked(storage.loadAccountSnapshot).mockResolvedValueOnce({
      searchPanelVisible,
      settings: customSettings, sessionInfo: session,
      syncMeta: { syncedPlaylistId: 'PLcustom', cachedVideoCount: 0 },
      videos: [],
    });
    syncedPlaylistId = 'PLcustom';
    boundary.messages.mockResolvedValueOnce({ status: 'transitioned', session });

    await report(session);

    expect(latestBridge().cacheStatus).toBe('ready');
    expect(boundary.toast.show).toHaveBeenCalledOnce();
    expect(boundary.toast.show).toHaveBeenCalledWith('Watch Later synced. Refresh to view.', expect.anything());
  });

  it('offers the previous playlist for Watch Later until Full Sync supplies its own cache', async () => {
    syncedPlaylistId = 'PLprevious';
    const session = { sessionIndex: 0, dataSyncId: 'profile-a||' };
    await report(session);
    expect(latestBridge()).toMatchObject({
      settings: { playlistId: 'WL' }, cachePlaylistId: 'PLprevious', cacheStatus: 'pending-sync',
      videos: [{ id: 'saved-a' }],
    });

    vi.mocked(storage.loadAccountSnapshot).mockResolvedValue({
      searchPanelVisible,
      settings: DEFAULT_SETTINGS, sessionInfo: session,
      syncMeta: { syncedPlaylistId: 'WL', cachedVideoCount: 1, lastFullSyncTime: 2000 },
      videos: [{ id: 'watch-later', title: 'Watch Later', thumbnailUrl: 'https://example.com/wl.jpg' }],
    });
    await report(session);
    expect(latestBridge()).toMatchObject({
      cachePlaylistId: 'WL', cacheStatus: 'ready', videos: [{ id: 'watch-later' }],
    });
    expect(boundary.toast.show).toHaveBeenCalledWith('Watch Later synced. Refresh to view.', expect.anything());
  });

  it('lets hidden tabs resolve their own settings without replacing the active background account', async () => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    boundary.messages.mockClear();
    await report({ sessionIndex: 1, dataSyncId: 'profile-b||' });
    expect(latestBridge().settingsAccountId).toBe('profile-b||');
    expect(latestBridge().videos.map(video => video.id)).toEqual(['saved-b']);
    expect(boundary.messages).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'REPORT_SESSION' }));
  });

  it('returns the tab identity rather than the current global cache owner', async () => {
    await report({ sessionIndex: 1, dataSyncId: 'profile-b||' });
    const reply = vi.fn();
    tabMessage({ type: 'GET_ACCOUNT_SESSION' }, {}, reply);
    expect(reply).toHaveBeenCalledWith({ sessionIndex: 1, dataSyncId: 'profile-b||' });
  });

  it('forwards removals only for the tab profile while another profile is active', async () => {
    settings.set('profile-b||', DEFAULT_SETTINGS);
    await report({ sessionIndex: 1, dataSyncId: 'profile-b||' });
    boundary.messages.mockClear();
    const remove = boundary.events.get('YTWL_REMOVE_CACHED_VIDEO');
    await remove?.({ videoId: 'saved-a', dataSyncId: 'profile-a||', playlistId: 'WL' });
    expect(boundary.messages).not.toHaveBeenCalled();
    await remove?.({ videoId: 'saved-b', dataSyncId: 'profile-b||', playlistId: 'WL' });
    expect(boundary.messages).toHaveBeenCalledWith({ type: 'REMOVE_CACHED_VIDEO', storageSchemaVersion: 1, videoId: 'saved-b', dataSyncId: 'profile-b||', playlistId: 'WL' });
  });

  it('ignores a delayed report completion after the tab has selected another profile', async () => {
    let complete: (value: unknown) => void = () => {};
    boundary.messages.mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }));
    const first = report({ sessionIndex: 0, dataSyncId: 'profile-a||' });
    await vi.waitFor(() => expect(boundary.messages).toHaveBeenCalledWith({
      type: 'REPORT_SESSION', storageSchemaVersion: 1, payload: { sessionIndex: 0, dataSyncId: 'profile-a||' },
    }));
    // Existing preferences/cache reach MAIN while the worker's transition is pending.
    expect(latestBridge().settingsAccountId).toBe('profile-a||');
    expect(latestBridge().videos).toHaveLength(1);
    await report({ sessionIndex: 1, dataSyncId: 'profile-b||' });
    complete({ status: 'transitioned' });
    await first;
    expect(latestBridge().settingsAccountId).toBe('profile-b||');
    expect(boundary.toast.show).not.toHaveBeenCalled();
  });
});

it('renders background shortcut feedback directly in the isolated script', async () => {
  await report({ sessionIndex: 0, dataSyncId: 'profile-a||' });
  const message = {
    type: 'SHOW_TOAST', text: 'Watch Later synced.',
    options: { id: SYNC_TOAST_ID, duration: 4000 },
  } satisfies ShowToastMessage;
  const reply = vi.fn();
  boundary.emit.mockClear();

  tabMessage(message, {}, reply);

  expect(boundary.toast.show).toHaveBeenCalledWith(message.text, message.options);
  expect(reply).toHaveBeenCalledWith({ ok: true });
  expect(boundary.emit).not.toHaveBeenCalled();
});

it('relays valid move events, handles failure toasts, and reports results back to MAIN world', async () => {
  settings.set('profile-a||', { ...DEFAULT_SETTINGS, archivePlaylistId: 'PL_ARCHIVE' });
  await report({ sessionIndex: 0, dataSyncId: 'profile-a||' });
  boundary.messages.mockClear();
  boundary.emit.mockClear();
  boundary.toast.show.mockClear();

  const moveHandler = boundary.events.get('YTWL_MOVE_PLAYLIST_VIDEO');
  expect(moveHandler).toBeDefined();

  // Session mismatch: rejects without messaging worker, shows toast, emits ok: false
  await moveHandler?.({ videoId: 'vid-1', dataSyncId: 'profile-b||', playlistId: 'WL' });
  expect(boundary.messages).not.toHaveBeenCalled();
  expect(boundary.toast.show).toHaveBeenCalledTimes(1);
  expect(boundary.emit).toHaveBeenCalledWith('YTWL_MOVE_PLAYLIST_VIDEO_RESULT', { videoId: 'vid-1', ok: false });

  // Success: sends MOVE_PLAYLIST_VIDEO, emits ok: true, does NOT show toast
  boundary.toast.show.mockClear();
  boundary.emit.mockClear();
  boundary.messages.mockResolvedValueOnce({ ok: true });
  await moveHandler?.({ videoId: 'vid-2', dataSyncId: 'profile-a||', playlistId: 'WL' });
  expect(boundary.messages).toHaveBeenCalledWith({
    type: 'MOVE_PLAYLIST_VIDEO',
    storageSchemaVersion: 1,
    videoId: 'vid-2',
    dataSyncId: 'profile-a||',
    playlistId: 'WL',
  });
  expect(boundary.toast.show).not.toHaveBeenCalled();
  expect(boundary.emit).toHaveBeenCalledWith('YTWL_MOVE_PLAYLIST_VIDEO_RESULT', { videoId: 'vid-2', ok: true });

  // Failure response from background: shows short toast and emits ok: false
  boundary.emit.mockClear();
  boundary.messages.mockResolvedValueOnce({ ok: false, error: 'Archive playlist is not editable' });
  await moveHandler?.({ videoId: 'vid-3', dataSyncId: 'profile-a||', playlistId: 'WL' });
  expect(boundary.toast.show).toHaveBeenCalledWith('Archive playlist is not editable', { id: 'ytwl-move-error' });
  expect(boundary.emit).toHaveBeenCalledWith('YTWL_MOVE_PLAYLIST_VIDEO_RESULT', { videoId: 'vid-3', ok: false });
});
