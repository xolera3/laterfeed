import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as storage from '../../shared/storage';
import * as syncRunner from './syncRunner';
import {
  COMMAND_QUICK_SYNC,
  COMMAND_TOGGLE_MODE,
  handleQuickSync,
  handleToggleMode,
  initCommands,
} from './commands';
import type { AppSettings, SessionInfo, SyncResult } from '../../shared/types';

vi.mock('../../shared/storage', () => ({
  loadSettings: vi.fn(),
  saveSettings: vi.fn(() => Promise.resolve()),
  loadSessionInfo: vi.fn(),
}));

vi.mock('./syncRunner', () => ({
  runSingleSync: vi.fn(),
}));

vi.mock('./backgroundLogger', () => ({
  bgLogger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  },
}));

describe('handleToggleMode', () => {
  const baseSettings: AppSettings = {
    enabled: true,
    syncInterval: '30',
    fullSyncInterval: '1440',
    maxVideos: 500,
    displayMode: 'first-row',
    previousDisplayMode: 'first-row',
    horizontalTopRow: false,
    videoOrder: 'default',
    filterAds: false,
    filterWatched: false,
    filterWatchedThreshold: 80,
    playlistId: 'WL',
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('toggles from first-row to full-feed and records previousDisplayMode', async () => {
    vi.mocked(storage.loadSettings).mockResolvedValue({ ...baseSettings, displayMode: 'first-row' });

    (globalThis as unknown as { chrome: unknown }).chrome = {
      tabs: {
        query: vi.fn(() => Promise.resolve([])),
        reload: vi.fn(() => Promise.resolve()),
      },
    };

    await handleToggleMode();

    expect(storage.saveSettings).toHaveBeenCalledWith(
      expect.objectContaining({
        displayMode: 'full-feed',
        previousDisplayMode: 'first-row',
        horizontalTopRow: false,
      })
    );
  });

  it('toggles from full-feed back to recorded previousDisplayMode', async () => {
    vi.mocked(storage.loadSettings).mockResolvedValue({
      ...baseSettings,
      displayMode: 'full-feed',
      previousDisplayMode: 'mixed',
      horizontalTopRow: false,
    });

    (globalThis as unknown as { chrome: unknown }).chrome = {
      tabs: {
        query: vi.fn(() => Promise.resolve([])),
        reload: vi.fn(() => Promise.resolve()),
      },
    };

    await handleToggleMode();

    expect(storage.saveSettings).toHaveBeenCalledWith(
      expect.objectContaining({
        displayMode: 'mixed',
        previousDisplayMode: 'mixed',
        horizontalTopRow: false,
      })
    );
  });

  it('reloads active tab if on YouTube homepage', async () => {
    vi.mocked(storage.loadSettings).mockResolvedValue(baseSettings);
    const reloadMock = vi.fn(() => Promise.resolve());

    (globalThis as unknown as { chrome: unknown }).chrome = {
      tabs: {
        query: vi.fn(() => Promise.resolve([{ id: 101, url: 'https://www.youtube.com/' }])),
        reload: reloadMock,
      },
    };

    await handleToggleMode();

    expect(reloadMock).toHaveBeenCalledWith(101);
  });

  it('does NOT reload tab if on a watch page', async () => {
    vi.mocked(storage.loadSettings).mockResolvedValue(baseSettings);
    const reloadMock = vi.fn(() => Promise.resolve());

    (globalThis as unknown as { chrome: unknown }).chrome = {
      tabs: {
        query: vi.fn(() => Promise.resolve([{ id: 102, url: 'https://www.youtube.com/watch?v=xyz' }])),
        reload: reloadMock,
      },
    };

    await handleToggleMode();

    expect(reloadMock).not.toHaveBeenCalled();
  });
});

describe('handleQuickSync', () => {
  const loggedInSession: SessionInfo = { sessionIndex: 0 };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(storage.loadSessionInfo).mockResolvedValue(loggedInSession);
  });

  it('skips sync and notifies to refresh YouTube tab if session is uninitialized (undefined)', async () => {
    vi.mocked(storage.loadSessionInfo).mockResolvedValue({ sessionIndex: undefined });
    const sendMessageMock = vi.fn(() => Promise.resolve());

    (globalThis as unknown as { chrome: unknown }).chrome = {
      tabs: {
        query: vi.fn(() => Promise.resolve([{ id: 201 }])),
        sendMessage: sendMessageMock,
      },
    };

    await handleQuickSync();

    expect(sendMessageMock).toHaveBeenCalledWith(201, expect.objectContaining({
      type: 'SHOW_TOAST',
      text: 'LaterFeed: Sync skipped: Open or refresh YouTube to get started',
    }));
    expect(syncRunner.runSingleSync).not.toHaveBeenCalled();
  });

  it('skips sync and notifies if user is logged out (null)', async () => {
    vi.mocked(storage.loadSessionInfo).mockResolvedValue({ sessionIndex: null });
    const sendMessageMock = vi.fn(() => Promise.resolve());

    (globalThis as unknown as { chrome: unknown }).chrome = {
      tabs: {
        query: vi.fn(() => Promise.resolve([{ id: 201 }])),
        sendMessage: sendMessageMock,
      },
    };

    await handleQuickSync();

    expect(sendMessageMock).toHaveBeenCalledWith(201, expect.objectContaining({
      type: 'SHOW_TOAST',
      text: 'LaterFeed: Sync skipped: Sign in to YouTube required',
    }));
    expect(syncRunner.runSingleSync).not.toHaveBeenCalled();
  });

  it('relays failure message if sync fails during execution', async () => {
    const syncFailure: SyncResult = {
      ok: false,
      syncType: 'quick',
      error: 'Network timeout',
    };
    vi.mocked(syncRunner.runSingleSync).mockResolvedValue(syncFailure);
    const sendMessageMock = vi.fn(() => Promise.resolve());

    (globalThis as unknown as { chrome: unknown }).chrome = {
      tabs: {
        query: vi.fn(() => Promise.resolve([{ id: 201 }])),
        sendMessage: sendMessageMock,
      },
    };

    await handleQuickSync();

    expect(syncRunner.runSingleSync).toHaveBeenCalledWith('quick', 'manual');
    expect(sendMessageMock).toHaveBeenNthCalledWith(1, 201, expect.objectContaining({
      type: 'SHOW_TOAST',
      text: 'LaterFeed: Syncing Watch Later…',
    }));
    expect(sendMessageMock).toHaveBeenNthCalledWith(2, 201, expect.objectContaining({
      type: 'SHOW_TOAST',
      text: 'LaterFeed: Sync failed.',
    }));
  });

  it('runs sync and notifies active tab of success', async () => {
    const syncResult: SyncResult = { ok: true, syncType: 'quick', freshCount: 3, totalCached: 15 };
    vi.mocked(syncRunner.runSingleSync).mockResolvedValue(syncResult);

    const sendMessageMock = vi.fn(() => Promise.resolve());
    (globalThis as unknown as { chrome: unknown }).chrome = {
      tabs: {
        query: vi.fn(() => Promise.resolve([{ id: 202 }])),
        sendMessage: sendMessageMock,
      },
    };

    await handleQuickSync();

    expect(syncRunner.runSingleSync).toHaveBeenCalledWith('quick', 'manual');
    expect(sendMessageMock).toHaveBeenNthCalledWith(1, 202, expect.objectContaining({
      type: 'SHOW_TOAST',
      text: 'LaterFeed: Syncing Watch Later…',
    }));
    expect(sendMessageMock).toHaveBeenNthCalledWith(2, 202, expect.objectContaining({
      type: 'SHOW_TOAST',
      text: 'LaterFeed: Watch Later synced.',
    }));
  });

  it('runs cleanly without errors when no active YouTube tab exists', async () => {
    const syncResult: SyncResult = { ok: true, syncType: 'quick', freshCount: 0, totalCached: 10 };
    vi.mocked(syncRunner.runSingleSync).mockResolvedValue(syncResult);

    (globalThis as unknown as { chrome: unknown }).chrome = {
      tabs: {
        query: vi.fn(() => Promise.resolve([])),
        sendMessage: vi.fn(),
      },
    };

    await handleQuickSync();

    expect(syncRunner.runSingleSync).toHaveBeenCalledWith('quick', 'manual');
  });

  it('does NOT display Sync failed toast if another sync is already running', async () => {
    const syncFailure: SyncResult = {
      ok: false,
      syncType: 'quick',
      error: 'Another sync is already running',
    };
    vi.mocked(syncRunner.runSingleSync).mockResolvedValue(syncFailure);
    const sendMessageMock = vi.fn(() => Promise.resolve());

    (globalThis as unknown as { chrome: unknown }).chrome = {
      tabs: {
        query: vi.fn(() => Promise.resolve([{ id: 203 }])),
        sendMessage: sendMessageMock,
      },
    };

    await handleQuickSync();

    // First call was 'LaterFeed: Syncing Watch Later…'
    expect(sendMessageMock).toHaveBeenCalledTimes(1);
    expect(sendMessageMock).toHaveBeenCalledWith(203, expect.objectContaining({
      text: 'LaterFeed: Syncing Watch Later…',
    }));
  });

  it('gracefully handles sendMessage delivery failure without crashing', async () => {
    const syncResult: SyncResult = { ok: true, syncType: 'quick', freshCount: 1, totalCached: 5 };
    vi.mocked(syncRunner.runSingleSync).mockResolvedValue(syncResult);

    (globalThis as unknown as { chrome: unknown }).chrome = {
      tabs: {
        query: vi.fn(() => Promise.resolve([{ id: 204 }])),
        sendMessage: vi.fn(() => Promise.reject(new Error('Receiving end does not exist'))),
      },
    };

    // Should complete cleanly without unhandled rejection
    await expect(handleQuickSync()).resolves.toBeUndefined();
  });
});

describe('initCommands', () => {
  it('registers listener on chrome.commands.onCommand', () => {
    let listener: ((cmd: string) => void) | undefined;
    const addListenerMock = vi.fn((cb: (cmd: string) => void) => {
      listener = cb;
    });

    (globalThis as unknown as { chrome: unknown }).chrome = {
      commands: {
        onCommand: {
          addListener: addListenerMock,
        },
      },
    };

    initCommands();
    expect(addListenerMock).toHaveBeenCalledTimes(1);
    expect(listener).toBeDefined();
  });
});
