import { describe, it, expect, vi, beforeEach } from 'vitest';
import { handleSessionReport, saveAccountSettings, SESSION_CHANGE_FULL_SYNC_ALARM_NAME, SESSION_CHANGE_FULL_SYNC_DELAY_MINUTES } from './sessionCoordinator';
import { hasPlusAccess } from './plusAccount';
vi.mock('./plusAccount', () => ({ hasPlusAccess: vi.fn(async () => true) }));
import * as storage from '../../shared/storage';
import * as syncRunner from './syncRunner';
import * as alarms from './alarms';

import * as innertubeCache from './innertubeCache';
import { DEFAULT_SETTINGS } from '../../shared/schemas';

vi.mock('../../shared/storage', async () => {
  const actual = await vi.importActual<typeof storage>('../../shared/storage');
  return {
    ...actual,
    loadSessionInfo: vi.fn(),
    loadSettings: vi.fn(),
    saveSettings: vi.fn(() => Promise.resolve()),
    resetFullSyncFailureCount: vi.fn(() => Promise.resolve()),
    resetAccountSession: vi.fn(),
  };
});

vi.mock('./innertubeCache', () => ({
  clearInnertubeContextCache: vi.fn(() => Promise.resolve()),
}));

vi.mock('./syncRunner', () => ({
  cancelActiveSync: vi.fn(() => Promise.resolve()),
  startSync: vi.fn(async () => ({ result: Promise.resolve({ ok: true, syncType: 'full', videoCount: 20 }) })),
  runSingleSync: vi.fn(() => Promise.resolve({ ok: true, syncType: 'quick', videoCount: 20 })),
}));

vi.mock('./alarms', () => ({
  SESSION_CHANGE_FULL_SYNC_ALARM_NAME: 'yt-wl-install-full-sync',
  setupAlarms: vi.fn(() => Promise.resolve()),
  clearAllAlarms: vi.fn(() => Promise.resolve()),
  syncAlarmsOnSettingsChange: vi.fn(() => Promise.resolve()),
}));

describe('sessionCoordinator', () => {
  it('rejects a stale paid preference after access has ended', async () => {
    vi.mocked(hasPlusAccess).mockResolvedValueOnce(false);
    await expect(saveAccountSettings('account-a||', { ...DEFAULT_SETTINGS, displayMode: 'full-feed' })).rejects.toThrow('Plus access is required');
    expect(storage.saveSettings).not.toHaveBeenCalled();
  });
  let mockAlarmCreate: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(storage.loadSettings).mockResolvedValue({ ...DEFAULT_SETTINGS });
    mockAlarmCreate = vi.fn().mockResolvedValue(true);

    globalThis.chrome = {
      alarms: {
        create: mockAlarmCreate,
      },
    } as unknown as typeof chrome;
  });

  it('returns unchanged when reporting the identical session', async () => {
    vi.mocked(storage.loadSessionInfo).mockResolvedValue({ sessionIndex: 0, delegatedSessionId: 'brand1', dataSyncId: 'brand1||user' });

    const result = await handleSessionReport({ sessionIndex: 0, delegatedSessionId: 'brand1', dataSyncId: 'brand1||user' });

    expect(result).toEqual({ status: 'unchanged' });
    expect(syncRunner.cancelActiveSync).not.toHaveBeenCalled();
    expect(storage.resetAccountSession).not.toHaveBeenCalled();
    expect(syncRunner.runSingleSync).not.toHaveBeenCalled();
  });

  it('handles first login / session discovery (undefined -> valid)', async () => {
    vi.mocked(storage.loadSessionInfo).mockResolvedValue({ sessionIndex: undefined, delegatedSessionId: undefined });

    const result = await handleSessionReport({ sessionIndex: 0, dataSyncId: 'account-a||' });

    expect(result).toEqual({ status: 'transitioned', session: { sessionIndex: 0, dataSyncId: 'account-a||' } });
    expect(syncRunner.cancelActiveSync).toHaveBeenCalled();
    expect(storage.resetAccountSession).toHaveBeenCalledWith({ sessionIndex: 0, dataSyncId: 'account-a||' }, { preserveCache: false });
    expect(innertubeCache.clearInnertubeContextCache).toHaveBeenCalled();
    expect(alarms.setupAlarms).toHaveBeenCalled();
    expect(mockAlarmCreate).toHaveBeenCalledWith(SESSION_CHANGE_FULL_SYNC_ALARM_NAME, {
      delayInMinutes: SESSION_CHANGE_FULL_SYNC_DELAY_MINUTES,
    });
    expect(syncRunner.runSingleSync).toHaveBeenCalledWith('quick', 'session-switch', expect.any(String));
  });

  it('handles account switch (0 -> 1)', async () => {
    vi.mocked(storage.loadSessionInfo).mockResolvedValue({ sessionIndex: 0, dataSyncId: 'account-a||' });

    const result = await handleSessionReport({ sessionIndex: 1, delegatedSessionId: 'brand2', dataSyncId: 'brand2||user' });

    expect(result).toEqual({ status: 'transitioned', session: { sessionIndex: 1, delegatedSessionId: 'brand2', dataSyncId: 'brand2||user' } });
    expect(syncRunner.cancelActiveSync).toHaveBeenCalled();
    expect(storage.resetAccountSession).toHaveBeenCalledWith({ sessionIndex: 1, delegatedSessionId: 'brand2', dataSyncId: 'brand2||user' }, { preserveCache: false });
    expect(innertubeCache.clearInnertubeContextCache).toHaveBeenCalled();
    expect(alarms.setupAlarms).toHaveBeenCalled();
    expect(syncRunner.runSingleSync).toHaveBeenCalledWith('quick', 'session-switch', expect.any(String));
  });

  it('reports a committed account transition and starts quick sync when alarm setup fails', async () => {
    vi.mocked(storage.loadSessionInfo).mockResolvedValue({ sessionIndex: 0, dataSyncId: 'account-a||' });
    vi.mocked(alarms.setupAlarms).mockRejectedValueOnce(new Error('Periodic alarm failed'));
    mockAlarmCreate.mockRejectedValueOnce(new Error('Session alarm failed'));

    const nextSession = { sessionIndex: 1, dataSyncId: 'account-b||' };
    const result = await handleSessionReport(nextSession);

    expect(result).toEqual({ status: 'transitioned', session: nextSession });
    expect(storage.resetAccountSession).toHaveBeenCalledWith(nextSession, { preserveCache: false });
    expect(syncRunner.runSingleSync).toHaveBeenCalledWith('quick', 'session-switch', expect.any(String));
  });

  it('handles logout (0 -> null) cleanly without sync', async () => {
    vi.mocked(storage.loadSessionInfo).mockResolvedValue({ sessionIndex: 0, dataSyncId: 'account-a||' });

    const result = await handleSessionReport({ sessionIndex: null });

    expect(result).toEqual({ status: 'logged_out' });
    expect(syncRunner.cancelActiveSync).toHaveBeenCalled();
    expect(storage.resetAccountSession).toHaveBeenCalledWith({ sessionIndex: null }, { preserveCache: false });
    expect(innertubeCache.clearInnertubeContextCache).toHaveBeenCalled();
    expect(alarms.clearAllAlarms).toHaveBeenCalled();
    expect(syncRunner.runSingleSync).not.toHaveBeenCalled();
  });

  it('handles initial anonymous visit (undefined -> null) as logged_out', async () => {
    vi.mocked(storage.loadSessionInfo).mockResolvedValue({ sessionIndex: undefined });

    const result = await handleSessionReport({ sessionIndex: null });

    expect(result).toEqual({ status: 'logged_out' });
    expect(syncRunner.cancelActiveSync).toHaveBeenCalled();
    expect(storage.resetAccountSession).toHaveBeenCalledWith({ sessionIndex: null }, { preserveCache: false });
    expect(innertubeCache.clearInnertubeContextCache).toHaveBeenCalled();
    expect(alarms.clearAllAlarms).toHaveBeenCalled();
    expect(syncRunner.runSingleSync).not.toHaveBeenCalled();
  });

  it('reports logout after session commit even when clearing alarms fails', async () => {
    vi.mocked(storage.loadSessionInfo).mockResolvedValue({ sessionIndex: 0, dataSyncId: 'account-a||' });
    vi.mocked(alarms.clearAllAlarms).mockRejectedValueOnce(new Error('Could not clear alarms'));

    await expect(handleSessionReport({ sessionIndex: null })).resolves.toEqual({ status: 'logged_out' });
    expect(storage.resetAccountSession).toHaveBeenCalledWith({ sessionIndex: null }, { preserveCache: false });
    expect(syncRunner.runSingleSync).not.toHaveBeenCalled();
  });

  it('keeps the video cache when the same profile receives a new authentication index', async () => {
    vi.mocked(storage.loadSessionInfo).mockResolvedValue({ sessionIndex: 0, dataSyncId: 'account-a||' });
    const result = await handleSessionReport({ sessionIndex: 2, dataSyncId: 'account-a||' });
    expect(result).toEqual({ status: 'unchanged' });
    expect(storage.resetAccountSession).toHaveBeenCalledWith(
      { sessionIndex: 2, dataSyncId: 'account-a||' }, { preserveCache: true },
    );
    expect(syncRunner.runSingleSync).not.toHaveBeenCalled();
  });

  it('does not schedule synchronization or a syncing notification for a disabled profile', async () => {
    vi.mocked(storage.loadSessionInfo).mockResolvedValue({ sessionIndex: 0, dataSyncId: 'account-a||' });
    vi.mocked(storage.loadSettings).mockResolvedValue({ ...DEFAULT_SETTINGS, enabled: false });
    expect(await handleSessionReport({ sessionIndex: 1, dataSyncId: 'account-b||' })).toEqual({ status: 'unchanged' });
    expect(alarms.clearAllAlarms).toHaveBeenCalled();
    expect(mockAlarmCreate).not.toHaveBeenCalled();
    expect(syncRunner.runSingleSync).not.toHaveBeenCalled();
  });

  it.each([{}, { sessionIndex: 1 }, { sessionIndex: 0 }])('ignores unresolved reports without changing session/cache or sync: %j', async session => {
    vi.mocked(storage.loadSessionInfo).mockResolvedValue({ sessionIndex: 0, dataSyncId: 'account-a||' });
    expect(await handleSessionReport(session)).toEqual({ status: 'unchanged' });
    expect(storage.resetAccountSession).not.toHaveBeenCalled();
    expect(syncRunner.cancelActiveSync).not.toHaveBeenCalled();
    expect(innertubeCache.clearInnertubeContextCache).not.toHaveBeenCalled();
    expect(alarms.clearAllAlarms).not.toHaveBeenCalled();
    expect(syncRunner.runSingleSync).not.toHaveBeenCalled();
  });

  it('never preserves a logged-out cache even when a report retains the old identifier', async () => {
    vi.mocked(storage.loadSessionInfo).mockResolvedValue({ sessionIndex: 0, dataSyncId: 'account-a||' });
    await handleSessionReport({ sessionIndex: null, dataSyncId: 'account-a||' });
    expect(storage.resetAccountSession).toHaveBeenCalledWith(
      { sessionIndex: null, dataSyncId: 'account-a||' }, { preserveCache: false },
    );
  });

  it('serializes competing transitions before reading and replacing their state', async () => {
    let release: () => void = () => {};
    const cancelled = new Promise<void>(resolve => { release = resolve; });
    vi.mocked(storage.loadSessionInfo).mockResolvedValue({ sessionIndex: 0, dataSyncId: 'account-a||' });
    vi.mocked(syncRunner.cancelActiveSync).mockReturnValueOnce(cancelled);
    const first = handleSessionReport({ sessionIndex: 1, dataSyncId: 'account-b||' });
    const second = handleSessionReport({ sessionIndex: 2, dataSyncId: 'account-c||' });
    await vi.waitFor(() => expect(syncRunner.cancelActiveSync).toHaveBeenCalledOnce());
    expect(storage.loadSessionInfo).toHaveBeenCalledOnce();
    expect(storage.resetAccountSession).not.toHaveBeenCalled();
    release();
    await Promise.all([first, second]);
    expect(storage.resetAccountSession).toHaveBeenNthCalledWith(1,
      { sessionIndex: 1, dataSyncId: 'account-b||' }, { preserveCache: false });
    expect(storage.resetAccountSession).toHaveBeenNthCalledWith(2,
      { sessionIndex: 2, dataSyncId: 'account-c||' }, { preserveCache: false });
  });

  it('keeps subsequent transitions usable after a storage failure', async () => {
    vi.mocked(storage.loadSessionInfo).mockResolvedValue({});
    vi.mocked(storage.resetAccountSession).mockRejectedValueOnce(new Error('Storage unavailable'));
    await expect(handleSessionReport({ sessionIndex: 0, dataSyncId: 'account-a||' })).rejects.toThrow('Storage unavailable');
    await expect(handleSessionReport({ sessionIndex: 1, dataSyncId: 'account-b||' })).resolves.toHaveProperty('status', 'transitioned');
  });

  it('cancels current work before disabling its profile but leaves inactive profile saves independent', async () => {
    vi.mocked(storage.loadSessionInfo).mockResolvedValue({ sessionIndex: 0, dataSyncId: 'account-a||' });
    await saveAccountSettings('account-b||', { ...DEFAULT_SETTINGS, enabled: false });
    expect(syncRunner.cancelActiveSync).not.toHaveBeenCalled();
    await saveAccountSettings('account-a||', { ...DEFAULT_SETTINGS, enabled: false });
    expect(syncRunner.cancelActiveSync).toHaveBeenCalledOnce();
    expect(storage.saveSettings).toHaveBeenLastCalledWith({ ...DEFAULT_SETTINGS, enabled: false }, 'account-a||');
  });

  it('keeps an account settings save successful when alarm reconciliation fails after persistence', async () => {
    vi.mocked(storage.loadSessionInfo).mockResolvedValue({ sessionIndex: 0, dataSyncId: 'account-a||' });
    vi.mocked(alarms.syncAlarmsOnSettingsChange).mockRejectedValueOnce(new Error('Alarm update failed'));
    const nextSettings = { ...DEFAULT_SETTINGS, displayMode: 'mixed' as const };

    await expect(saveAccountSettings('account-a||', nextSettings)).resolves.toBeUndefined();

    expect(storage.saveSettings).toHaveBeenCalledWith(nextSettings, 'account-a||');
    expect(alarms.syncAlarmsOnSettingsChange).toHaveBeenCalledWith(DEFAULT_SETTINGS, nextSettings);
  });

  it('starts full sync only after an active profile saves a different playlist', async () => {
    vi.mocked(storage.loadSessionInfo).mockResolvedValue({ sessionIndex: 0, dataSyncId: 'account-a||' });
    const settings = { ...DEFAULT_SETTINGS, playlistId: 'PL_new' };
    await saveAccountSettings('account-b||', settings, true);
    await saveAccountSettings('account-a||', DEFAULT_SETTINGS, true);
    const previous = { ...settings, playlistId: 'PL_other' };
    await saveAccountSettings('account-a||', previous);
    expect(syncRunner.startSync).not.toHaveBeenCalled();

    vi.mocked(storage.loadSettings).mockResolvedValue(previous);
    await saveAccountSettings('account-a||', settings, true);
    expect(syncRunner.startSync).toHaveBeenCalledExactlyOnceWith('full', 'playlist-change', 'account-a||');
    expect(storage.saveSettings).toHaveBeenCalledBefore(vi.mocked(syncRunner.startSync));
  });

  it('does not auto-sync a failed playlist save', async () => {
    vi.mocked(storage.loadSessionInfo).mockResolvedValue({ sessionIndex: 0, dataSyncId: 'account-a||' });
    vi.mocked(storage.saveSettings).mockRejectedValueOnce(new Error('Write failed'));
    await expect(saveAccountSettings('account-a||', { ...DEFAULT_SETTINGS, playlistId: 'PL_new' }, true)).rejects.toThrow('Write failed');
    expect(syncRunner.startSync).not.toHaveBeenCalled();
  });
});
