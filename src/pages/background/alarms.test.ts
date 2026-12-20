import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../../shared/schemas';
import {
  FULL_ALARM_NAME, FULL_SYNC_RETRY_ALARM_NAME, profileSyncAlarmName, QUICK_ALARM_NAME,
} from '../../shared/syncAlarms';
import * as storage from '../../shared/storage';
import type { SyncMeta } from '../../shared/types';
import { clearAllAlarms, scheduleFullSyncRetry, setupAlarms, syncAlarmsOnSettingsChange } from './alarms';

vi.mock('../../shared/storage', () => ({
  loadSessionInfo: vi.fn(),
  loadSettings: vi.fn(),
  loadSyncMeta: vi.fn(),
}));
vi.mock('./backgroundLogger', () => ({ bgLogger: { info: vi.fn() } }));

const profileA = 'profile-a||';
const profileB = 'profile-b||';
const personalQuick = profileSyncAlarmName(QUICK_ALARM_NAME, profileA);
const personalFull = profileSyncAlarmName(FULL_ALARM_NAME, profileA);
const personalRetry = profileSyncAlarmName(FULL_SYNC_RETRY_ALARM_NAME, profileA);
const now = 1_800_000_000_000;
const minute = 60_000;
const baseMeta: SyncMeta = { cachedVideoCount: 0, syncedPlaylistId: 'WL' };

let scheduled: Map<string, chrome.alarms.Alarm>;

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(Date, 'now').mockReturnValue(now);
  scheduled = new Map();
  vi.mocked(storage.loadSessionInfo).mockResolvedValue({ sessionIndex: 0, dataSyncId: profileA });
  vi.mocked(storage.loadSettings).mockResolvedValue(DEFAULT_SETTINGS);
  vi.mocked(storage.loadSyncMeta).mockResolvedValue(baseMeta);
  vi.stubGlobal('chrome', { alarms: {
    getAll: vi.fn(async () => [...scheduled.values()]),
    clear: vi.fn(async (name: string) => scheduled.delete(name)),
    create: vi.fn(async (name: string, info: chrome.alarms.AlarmCreateInfo) => {
      scheduled.set(name, {
        name,
        scheduledTime: Date.now() + (info.delayInMinutes ?? 0) * minute,
        periodInMinutes: info.periodInMinutes,
        persistAcrossSessions: info.persistAcrossSessions ?? true,
      });
    }),
  } });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function existing(name: string, delay: number, periodInMinutes?: number): void {
  scheduled.set(name, { name, scheduledTime: now + delay * minute, periodInMinutes, persistAcrossSessions: true });
}

describe('active profile alarms', () => {
  it('rebuilds Quick and Full deadlines from the active profile and clears the old profile alarms', async () => {
    existing(profileSyncAlarmName(QUICK_ALARM_NAME, profileB), 5, 30);
    existing(profileSyncAlarmName(FULL_ALARM_NAME, profileB), 5, 1440);
    existing(profileSyncAlarmName(FULL_SYNC_RETRY_ALARM_NAME, profileB), 5);
    existing(QUICK_ALARM_NAME, 10, 30);
    existing('yt-wl-install-full-sync', 0.5);
    existing('laterfeed-plus-expiry', 90);
    vi.mocked(storage.loadSyncMeta).mockResolvedValue({ ...baseMeta,
      lastQuickSyncTime: now - 20 * minute, lastFullSyncTime: now - 1380 * minute, fullSyncFailureCount: 2,
    });

    await setupAlarms();

    expect(storage.loadSyncMeta).toHaveBeenCalledWith(profileA, 'WL');
    expect([...scheduled.keys()]).toEqual(['laterfeed-plus-expiry', personalQuick, personalFull]);
    expect(scheduled.get(personalQuick)).toMatchObject({ scheduledTime: now + 10 * minute, periodInMinutes: 30 });
    expect(scheduled.get(personalFull)).toMatchObject({ scheduledTime: now + 60 * minute, periodInMinutes: 1440 });
  });

  it.each([
    { name: 'a profile without a full sync', meta: { ...baseMeta, lastQuickSyncTime: now } },
    { name: 'a different selected playlist', meta: { ...baseMeta, syncedPlaylistId: 'PL_old', lastFullSyncTime: now } },
  ])('schedules the first Full Sync soon for $name', async ({ meta }) => {
    vi.mocked(storage.loadSyncMeta).mockResolvedValue(meta);
    await setupAlarms();
    expect(scheduled.get(personalFull)).toMatchObject({ scheduledTime: now + 30_000, periodInMinutes: 1440 });
  });

  it('uses the normal Quick interval and a bounded Full delay when overdue', async () => {
    vi.mocked(storage.loadSyncMeta).mockResolvedValue({ ...baseMeta, lastFullSyncTime: now - 1500 * minute });
    await setupAlarms({ immediateQuick: true });
    expect(scheduled.get(personalQuick)?.scheduledTime).toBe(now + 30 * minute);
    expect(scheduled.get(personalFull)?.scheduledTime).toBe(now + minute);
  });

  it('preserves matching deadlines and repairs a missing timer without consuming a retry', async () => {
    existing(personalQuick, 12, 30);
    existing(personalRetry, 3);

    await setupAlarms({ preserveExisting: true });

    expect(scheduled.get(personalQuick)?.scheduledTime).toBe(now + 12 * minute);
    expect(scheduled.get(personalRetry)?.scheduledTime).toBe(now + 3 * minute);
    expect(chrome.alarms.create).toHaveBeenCalledExactlyOnceWith(personalFull, { delayInMinutes: 0.5, periodInMinutes: 1440 });
  });

  it('schedules an early startup Quick Sync when Full Sync is recent', async () => {
    vi.mocked(storage.loadSyncMeta).mockResolvedValue({ ...baseMeta, lastFullSyncTime: now });
    await setupAlarms({ immediateQuick: true });
    expect(scheduled.get(personalQuick)?.scheduledTime).toBe(now + 6_000);
  });

  it.each([
    { session: {}, enabled: true },
    { session: { sessionIndex: null }, enabled: true },
    { session: { sessionIndex: 0, dataSyncId: profileA }, enabled: false },
  ])('clears playlist alarms when there is no enabled owner ($session)', async ({ session, enabled }) => {
    vi.mocked(storage.loadSessionInfo).mockResolvedValue(session);
    vi.mocked(storage.loadSettings).mockResolvedValue({ ...DEFAULT_SETTINGS, enabled });
    existing(personalQuick, 15, 30);
    existing('laterfeed-session-renewal', 10);
    await setupAlarms();
    expect([...scheduled.keys()]).toEqual(['laterfeed-session-renewal']);
    expect(storage.loadSyncMeta).not.toHaveBeenCalled();
  });

  it('propagates an alarm API failure so reconciliation can retry', async () => {
    vi.mocked(chrome.alarms.create).mockRejectedValueOnce(new Error('Cannot create alarm'));
    await expect(setupAlarms()).rejects.toThrow('Cannot create alarm');
    await expect(setupAlarms()).resolves.toBeUndefined();
    expect([...scheduled.keys()]).toEqual([personalQuick, personalFull]);
  });

  it.each(['settings', 'metadata', 'alarm lookup'])('propagates a failed %s read to the reconciliation owner', async source => {
    const failure = new Error(`Could not read ${source}`);
    const reader = source === 'settings' ? storage.loadSettings
      : source === 'metadata' ? storage.loadSyncMeta : chrome.alarms.getAll;
    vi.mocked(reader).mockRejectedValueOnce(failure);
    await expect(setupAlarms({ preserveExisting: true })).rejects.toBe(failure);
    expect(chrome.alarms.create).not.toHaveBeenCalled();
  });

  it('clears legacy playlist alarms while retaining authentication alarms', async () => {
    existing(FULL_ALARM_NAME, 20, 1440);
    existing('yt-wl-install-full-sync', 0.5);
    existing('laterfeed-plus-expiry', 20);
    await clearAllAlarms();
    expect([...scheduled.keys()]).toEqual(['laterfeed-plus-expiry']);
  });
});

describe('full sync retry', () => {
  it.each([[1, 5], [2, 15], [3, 30]])('schedules attempt %s for the owning profile', async (count, delay) => {
    await expect(scheduleFullSyncRetry(profileA, count)).resolves.toBe(true);
    expect(chrome.alarms.create).toHaveBeenCalledExactlyOnceWith(personalRetry, { delayInMinutes: delay });
  });

  it('rejects attempts outside the retry budget', async () => {
    await expect(scheduleFullSyncRetry(profileA, 0)).resolves.toBe(false);
    await expect(scheduleFullSyncRetry(profileA, 4)).resolves.toBe(false);
    expect(chrome.alarms.create).not.toHaveBeenCalled();
  });
});

describe('scheduling settings', () => {
  it('only updates relevant deadlines and leaves a retry intact on Quick Sync interval changes', async () => {
    existing(personalFull, 12, 1440);
    existing(personalRetry, 3);
    await syncAlarmsOnSettingsChange(profileA, DEFAULT_SETTINGS, { ...DEFAULT_SETTINGS, syncInterval: '5' });
    expect(chrome.alarms.create).toHaveBeenCalledExactlyOnceWith(personalQuick, { delayInMinutes: 5, periodInMinutes: 5 });
    expect(scheduled.get(personalFull)?.scheduledTime).toBe(now + 12 * minute);
    expect(scheduled.has(personalRetry)).toBe(true);
  });

  it('does not reschedule on presentation changes', async () => {
    await syncAlarmsOnSettingsChange(profileA, DEFAULT_SETTINGS, { ...DEFAULT_SETTINGS, displayMode: 'mixed' });
    expect(chrome.alarms.create).not.toHaveBeenCalled();
    expect(storage.loadSyncMeta).not.toHaveBeenCalled();
  });

  it('updates both periods when both intervals change', async () => {
    await syncAlarmsOnSettingsChange(profileA, DEFAULT_SETTINGS, {
      ...DEFAULT_SETTINGS, syncInterval: '5', fullSyncInterval: '720',
    });
    expect(scheduled.get(personalQuick)?.periodInMinutes).toBe(5);
    expect(scheduled.get(personalFull)?.periodInMinutes).toBe(720);
  });

  it('skips scheduling changes while disabled and rebuilds deadlines on enable', async () => {
    const disabled = { ...DEFAULT_SETTINGS, enabled: false };
    await syncAlarmsOnSettingsChange(profileA, disabled, { ...disabled, syncInterval: '5' });
    expect(chrome.alarms.create).not.toHaveBeenCalled();
    await syncAlarmsOnSettingsChange(profileA, disabled, DEFAULT_SETTINGS);
    expect(scheduled.has(personalQuick)).toBe(true);
    expect(scheduled.has(personalFull)).toBe(true);
  });

  it('clears the old retry and schedules Full Sync for a newly selected playlist', async () => {
    existing(personalRetry, 3);
    await syncAlarmsOnSettingsChange(profileA, DEFAULT_SETTINGS, { ...DEFAULT_SETTINGS, playlistId: 'PL_new' });
    expect(scheduled.has(personalRetry)).toBe(false);
    expect(scheduled.get(personalFull)?.scheduledTime).toBe(now + 30_000);
  });
});
