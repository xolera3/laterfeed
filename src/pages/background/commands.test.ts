import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as storage from '../../shared/storage';
import * as syncRunner from './syncRunner';
import * as storageAccess from '../../shared/storageAccess';
import { saveAccountSettings } from './sessionCoordinator';
import { COMMAND_QUICK_SYNC, COMMAND_TOGGLE_MODE, handleQuickSync, handleToggleMode, initCommands } from './commands';
import { DEFAULT_SETTINGS } from '../../shared/schemas';
import { hasVerifiedPlusAccess } from '../../shared/plusAccess';
import type { SessionInfo } from '../../shared/types';

vi.mock('../../shared/storage', () => ({ loadSettings: vi.fn(), loadSessionInfo: vi.fn() }));
vi.mock('./syncRunner', () => ({ runSingleSync: vi.fn() }));
vi.mock('./sessionCoordinator', () => ({ saveAccountSettings: vi.fn(() => Promise.resolve()) }));
vi.mock('./backgroundLogger', () => ({ bgLogger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));
vi.mock('../../shared/storageAccess', () => ({ ensureStorageAccess: vi.fn(() => Promise.resolve()) }));
vi.mock('../../shared/plusAccess', () => ({ hasVerifiedPlusAccess: vi.fn() }));

const session: SessionInfo = { sessionIndex: 0, dataSyncId: 'account-a||' };
let tabSession: SessionInfo | null;
let tabs: chrome.tabs.Tab[];
let sendMessage: ReturnType<typeof vi.fn>;
let reload: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(hasVerifiedPlusAccess).mockReturnValue(true);
  tabSession = session;
  tabs = [{ id: 101, url: 'https://www.youtube.com/', active: true, index: 0, pinned: false, highlighted: true, windowId: 1, incognito: false, selected: true, discarded: false, frozen: false, autoDiscardable: true, groupId: -1 }];
  sendMessage = vi.fn((_tabId: number, message: { type: string }) => Promise.resolve(message.type === 'GET_ACCOUNT_SESSION' ? tabSession : undefined));
  reload = vi.fn(() => Promise.resolve());
  vi.mocked(storage.loadSettings).mockResolvedValue({ ...DEFAULT_SETTINGS });
  vi.mocked(storage.loadSessionInfo).mockResolvedValue(session);
  vi.mocked(syncRunner.runSingleSync).mockResolvedValue({ ok: true, syncType: 'quick', freshCount: 3, totalCached: 15 });
  vi.stubGlobal('chrome', {
    tabs: { query: vi.fn(async () => tabs), sendMessage, reload },
    commands: { onCommand: { addListener: vi.fn() } },
  });
});

function toasts() {
  return sendMessage.mock.calls.filter(([, message]) => message.type === 'SHOW_TOAST').map(([, message]) => message);
}

describe('account keyboard commands', () => {
  it.each(['first-row', 'full-feed'] as const)('silently ignores the toggle without Plus from %s', async displayMode => {
    vi.mocked(hasVerifiedPlusAccess).mockReturnValue(false);
    vi.mocked(storage.loadSettings).mockResolvedValue({ ...DEFAULT_SETTINGS, displayMode });
    await handleToggleMode();
    expect(storage.loadSettings).not.toHaveBeenCalled();
    expect(saveAccountSettings).not.toHaveBeenCalled();
    expect(sendMessage).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it('waits for storage readiness before reading or changing profile settings', async () => {
    const ready = new Error('migration pending');
    vi.mocked(storageAccess.ensureStorageAccess).mockRejectedValueOnce(ready);
    await expect(handleToggleMode()).rejects.toBe(ready);
    expect(storage.loadSettings).not.toHaveBeenCalled();
    expect(saveAccountSettings).not.toHaveBeenCalled();
  });

  it('toggles the active tab profile rather than the last stored account', async () => {
    vi.mocked(storage.loadSessionInfo).mockResolvedValue({ sessionIndex: 1, dataSyncId: 'account-b||' });
    await handleToggleMode();
    expect(storage.loadSettings).toHaveBeenCalledWith(session.dataSyncId);
    expect(saveAccountSettings).toHaveBeenCalledWith(session.dataSyncId, expect.objectContaining({ displayMode: 'full-feed', previousDisplayMode: 'first-row' }));
    expect(reload).toHaveBeenCalledWith(101);
  });

  it('restores the recorded previous mode', async () => {
    vi.mocked(storage.loadSettings).mockResolvedValue({ ...DEFAULT_SETTINGS, displayMode: 'full-feed', previousDisplayMode: 'mixed' });
    await handleToggleMode();
    expect(saveAccountSettings).toHaveBeenCalledWith(session.dataSyncId, expect.objectContaining({ displayMode: 'mixed', previousDisplayMode: 'mixed' }));
  });

  it('does not reload a watch page', async () => {
    tabs[0].url = 'https://www.youtube.com/watch?v=xyz';
    await handleToggleMode();
    expect(saveAccountSettings).toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it('does not change settings for an unidentified tab', async () => {
    tabSession = null;
    await handleToggleMode();
    expect(saveAccountSettings).not.toHaveBeenCalled();
  });

  it('skips both shortcuts for a disabled profile', async () => {
    vi.mocked(storage.loadSettings).mockResolvedValue({ ...DEFAULT_SETTINGS, enabled: false });
    await handleToggleMode();
    await handleQuickSync();
    expect(saveAccountSettings).not.toHaveBeenCalled();
    expect(syncRunner.runSingleSync).not.toHaveBeenCalled();
    expect(toasts()).toEqual([]);
  });

  it('reports an anonymous tab without syncing another account', async () => {
    tabSession = { sessionIndex: null };
    await handleQuickSync();
    expect(syncRunner.runSingleSync).not.toHaveBeenCalled();
    expect(toasts()).toEqual([expect.objectContaining({ text: expect.stringContaining('Sign in to YouTube required') })]);
  });

  it('asks to identify the tab when its dataSyncId is missing', async () => {
    tabSession = { sessionIndex: 0 };
    await handleQuickSync();
    expect(syncRunner.runSingleSync).not.toHaveBeenCalled();
    expect(toasts()).toEqual([expect.objectContaining({ text: expect.stringContaining('identify this account') })]);
  });

  it('binds quick sync to the tab profile and notifies on success', async () => {
    await handleQuickSync();
    expect(syncRunner.runSingleSync).toHaveBeenCalledWith('quick', 'manual', session.dataSyncId);
    expect(toasts()).toEqual([
      expect.objectContaining({ text: 'LaterFeed: Syncing Watch Later…' }),
      expect.objectContaining({ text: 'LaterFeed: Watch Later synced.' }),
    ]);
  });

  it('reports a failed sync', async () => {
    vi.mocked(syncRunner.runSingleSync).mockResolvedValue({ ok: false, syncType: 'quick', error: 'Network timeout' });
    await handleQuickSync();
    expect(toasts().at(-1)).toEqual(expect.objectContaining({ text: 'LaterFeed: Sync failed.' }));
  });

  it('does not report an already-running sync as failed', async () => {
    vi.mocked(syncRunner.runSingleSync).mockResolvedValue({ ok: false, syncType: 'quick', error: 'Another sync is already running' });
    await handleQuickSync();
    expect(toasts()).toHaveLength(1);
  });

  it('uses the stored profile when no YouTube tab is active', async () => {
    tabs = [];
    await handleQuickSync();
    expect(syncRunner.runSingleSync).toHaveBeenCalledWith('quick', 'manual', session.dataSyncId);
    expect(toasts()).toEqual([]);
  });

  it('handles disconnected tabs without falling back to another profile', async () => {
    sendMessage.mockRejectedValue(new Error('Receiving end does not exist'));
    await expect(handleQuickSync()).resolves.toBeUndefined();
    expect(syncRunner.runSingleSync).not.toHaveBeenCalled();
  });

  it('registers both command handlers', () => {
    initCommands();
    expect(chrome.commands.onCommand.addListener).toHaveBeenCalledOnce();
    expect(COMMAND_TOGGLE_MODE).toBe('toggle-mode');
    expect(COMMAND_QUICK_SYNC).toBe('quick-sync');
  });
});
