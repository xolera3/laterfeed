import { describe, it, expect, vi, beforeEach } from 'vitest';
import { handleSessionReport, SESSION_CHANGE_FULL_SYNC_ALARM_NAME, SESSION_CHANGE_FULL_SYNC_DELAY_MINUTES } from './sessionCoordinator';
import * as storage from '../../shared/storage';
import * as syncRunner from './syncRunner';
import * as alarms from './alarms';

import * as innertubeCache from './innertubeCache';

vi.mock('../../shared/storage', async () => {
  const actual = await vi.importActual<typeof storage>('../../shared/storage');
  return {
    ...actual,
    loadSessionInfo: vi.fn(),
    resetAccountSession: vi.fn(),
  };
});

vi.mock('./innertubeCache', () => ({
  clearInnertubeContextCache: vi.fn(() => Promise.resolve()),
}));

vi.mock('./syncRunner', () => ({
  cancelActiveSync: vi.fn(() => Promise.resolve()),
  runSingleSync: vi.fn(() => Promise.resolve({ ok: true, syncType: 'quick', videoCount: 20 })),
}));

vi.mock('./alarms', () => ({
  setupAlarms: vi.fn(() => Promise.resolve()),
  clearAllAlarms: vi.fn(() => Promise.resolve()),
}));

describe('sessionCoordinator', () => {
  let mockAlarmCreate: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    mockAlarmCreate = vi.fn().mockResolvedValue(true);

    globalThis.chrome = {
      alarms: {
        create: mockAlarmCreate,
      },
    } as unknown as typeof chrome;
  });

  it('returns unchanged when reporting the identical session', async () => {
    vi.mocked(storage.loadSessionInfo).mockResolvedValue({ sessionIndex: 0, delegatedSessionId: 'brand1' });

    const result = await handleSessionReport({ sessionIndex: 0, delegatedSessionId: 'brand1' });

    expect(result).toEqual({ status: 'unchanged' });
    expect(syncRunner.cancelActiveSync).not.toHaveBeenCalled();
    expect(storage.resetAccountSession).not.toHaveBeenCalled();
    expect(syncRunner.runSingleSync).not.toHaveBeenCalled();
  });

  it('handles first login / session discovery (undefined -> valid)', async () => {
    vi.mocked(storage.loadSessionInfo).mockResolvedValue({ sessionIndex: undefined, delegatedSessionId: undefined });

    const result = await handleSessionReport({ sessionIndex: 0 });

    expect(result).toEqual({ status: 'transitioned', session: { sessionIndex: 0 } });
    expect(syncRunner.cancelActiveSync).toHaveBeenCalled();
    expect(storage.resetAccountSession).toHaveBeenCalledWith({ sessionIndex: 0 });
    expect(innertubeCache.clearInnertubeContextCache).toHaveBeenCalled();
    expect(alarms.setupAlarms).toHaveBeenCalled();
    expect(mockAlarmCreate).toHaveBeenCalledWith(SESSION_CHANGE_FULL_SYNC_ALARM_NAME, {
      delayInMinutes: SESSION_CHANGE_FULL_SYNC_DELAY_MINUTES,
    });
    expect(syncRunner.runSingleSync).toHaveBeenCalledWith('quick', 'session-switch');
  });

  it('handles account switch (0 -> 1)', async () => {
    vi.mocked(storage.loadSessionInfo).mockResolvedValue({ sessionIndex: 0 });

    const result = await handleSessionReport({ sessionIndex: 1, delegatedSessionId: 'brand2' });

    expect(result).toEqual({ status: 'transitioned', session: { sessionIndex: 1, delegatedSessionId: 'brand2' } });
    expect(syncRunner.cancelActiveSync).toHaveBeenCalled();
    expect(storage.resetAccountSession).toHaveBeenCalledWith({ sessionIndex: 1, delegatedSessionId: 'brand2' });
    expect(innertubeCache.clearInnertubeContextCache).toHaveBeenCalled();
    expect(alarms.setupAlarms).toHaveBeenCalled();
    expect(syncRunner.runSingleSync).toHaveBeenCalledWith('quick', 'session-switch');
  });

  it('handles logout (0 -> null) cleanly without sync', async () => {
    vi.mocked(storage.loadSessionInfo).mockResolvedValue({ sessionIndex: 0 });

    const result = await handleSessionReport({ sessionIndex: null });

    expect(result).toEqual({ status: 'logged_out' });
    expect(syncRunner.cancelActiveSync).toHaveBeenCalled();
    expect(storage.resetAccountSession).toHaveBeenCalledWith({ sessionIndex: null });
    expect(innertubeCache.clearInnertubeContextCache).toHaveBeenCalled();
    expect(alarms.clearAllAlarms).toHaveBeenCalled();
    expect(syncRunner.runSingleSync).not.toHaveBeenCalled();
  });

  it('handles initial anonymous visit (undefined -> null) as logged_out', async () => {
    vi.mocked(storage.loadSessionInfo).mockResolvedValue({ sessionIndex: undefined });

    const result = await handleSessionReport({ sessionIndex: null });

    expect(result).toEqual({ status: 'logged_out' });
    expect(syncRunner.cancelActiveSync).toHaveBeenCalled();
    expect(storage.resetAccountSession).toHaveBeenCalledWith({ sessionIndex: null });
    expect(innertubeCache.clearInnertubeContextCache).toHaveBeenCalled();
    expect(alarms.clearAllAlarms).toHaveBeenCalled();
    expect(syncRunner.runSingleSync).not.toHaveBeenCalled();
  });
});
