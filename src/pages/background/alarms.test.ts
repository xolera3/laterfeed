import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  computeBackoffPeriod,
  computeInitialDelay,
  setupFullSyncAlarm,
  FULL_ALARM_NAME,
  QUICK_ALARM_NAME,
  syncAlarmsOnSettingsChange,
} from './alarms';
import * as storage from '../../shared/storage';

vi.mock('../../shared/storage', () => ({
  loadSettings: vi.fn(),
  loadSyncMeta: vi.fn(),
}));

vi.mock('./backgroundLogger', () => ({
  bgLogger: {
    error: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
  },
}));

describe('computeBackoffPeriod', () => {
  const BASE_PERIOD = 1440;

  it('returns base period when failureCount is 0', () => {
    expect(computeBackoffPeriod(BASE_PERIOD, 0)).toBe(1440);
  });

  it('returns base period when failureCount is 1', () => {
    expect(computeBackoffPeriod(BASE_PERIOD, 1)).toBe(1440);
  });

  it('doubles base period at failureCount 2', () => {
    expect(computeBackoffPeriod(BASE_PERIOD, 2)).toBe(2880);
  });

  it('quadruples base period at failureCount 3', () => {
    expect(computeBackoffPeriod(BASE_PERIOD, 3)).toBe(5760);
  });

  it('caps at MAX_BACKOFF_MINUTES (10080) for high failure counts', () => {
    expect(computeBackoffPeriod(BASE_PERIOD, 10)).toBe(10_080);
  });
});

describe('computeInitialDelay', () => {
  const FULL_PERIOD = 1440; // 24 hours in minutes
  const NOW = 1_700_000_000_000;

  it('returns full period when lastFullSyncTime is undefined', () => {
    expect(computeInitialDelay(FULL_PERIOD, undefined, NOW)).toBe(1440);
  });

  it('returns remaining time when sync is not yet due', () => {
    // Last sync was 23 hours (1380 min) ago → 60 min remaining
    const lastSync = NOW - 1380 * 60_000;
    expect(computeInitialDelay(FULL_PERIOD, lastSync, NOW)).toBe(60);
  });

  it('returns minimum delay when sync is overdue', () => {
    // Last sync was 25 hours (1500 min) ago → overdue by 60 min
    const lastSync = NOW - 1500 * 60_000;
    expect(computeInitialDelay(FULL_PERIOD, lastSync, NOW)).toBe(1);
  });

  it('returns minimum delay when sync is exactly due', () => {
    // Last sync was exactly 24 hours ago → remaining = 0 → clamp to min
    const lastSync = NOW - 1440 * 60_000;
    expect(computeInitialDelay(FULL_PERIOD, lastSync, NOW)).toBe(1);
  });

  it('returns full period when last sync was just now', () => {
    expect(computeInitialDelay(FULL_PERIOD, NOW, NOW)).toBe(1440);
  });

  it('returns minimum delay when sync is massively overdue', () => {
    // Last sync was 7 days ago
    const lastSync = NOW - 7 * 24 * 60 * 60_000;
    expect(computeInitialDelay(FULL_PERIOD, lastSync, NOW)).toBe(1);
  });
});

describe('setupFullSyncAlarm', () => {
  const enabledSettings = {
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
    playlistId: 'WL',
  };

  let mockAlarmCreate: ReturnType<typeof vi.fn>;
  let mockAlarmClear: ReturnType<typeof vi.fn>;
  let mockAlarmClearAll: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    mockAlarmCreate = vi.fn().mockResolvedValue(true);
    mockAlarmClear = vi.fn().mockResolvedValue(true);
    mockAlarmClearAll = vi.fn().mockResolvedValue(true);

    globalThis.chrome = {
      alarms: {
        create: mockAlarmCreate,
        clear: mockAlarmClear,
        clearAll: mockAlarmClearAll,
      },
    } as unknown as typeof chrome;
  });

  it('uses remaining time as delay when last sync was recent', async () => {
    const now = Date.now();
    // Last full sync was 20 hours ago → 4 hours remaining
    const lastFullSyncTime = now - 20 * 60 * 60_000;

    vi.mocked(storage.loadSyncMeta).mockResolvedValue({
      cachedVideoCount: 100,
      syncedPlaylistId: 'WL',
      lastFullSyncTime,
    });

    await setupFullSyncAlarm(enabledSettings);

    const createCall = mockAlarmCreate.mock.calls[0];
    expect(createCall[0]).toBe(FULL_ALARM_NAME);

    const alarmInfo = createCall[1]!;
    // delay should be ~240 min (4 hours), not 1440
    expect(alarmInfo.delayInMinutes).toBeGreaterThan(200);
    expect(alarmInfo.delayInMinutes).toBeLessThan(280);
    expect(alarmInfo.periodInMinutes).toBe(1440);
  });

  it('fires with minimum delay when last sync is overdue', async () => {
    const now = Date.now();
    // Last full sync was 25 hours ago → overdue
    const lastFullSyncTime = now - 25 * 60 * 60_000;

    vi.mocked(storage.loadSyncMeta).mockResolvedValue({
      cachedVideoCount: 100,
      syncedPlaylistId: 'WL',
      lastFullSyncTime,
    });

    await setupFullSyncAlarm(enabledSettings);

    const alarmInfo = mockAlarmCreate.mock.calls[0][1]!;
    expect(alarmInfo.delayInMinutes).toBe(1); // MIN_FULL_SYNC_DELAY_MINUTES
    expect(alarmInfo.periodInMinutes).toBe(1440);
  });

  it('uses full period as delay when never synced before', async () => {
    vi.mocked(storage.loadSyncMeta).mockResolvedValue({
      cachedVideoCount: 0,
      syncedPlaylistId: 'WL',
    });

    await setupFullSyncAlarm(enabledSettings);

    const alarmInfo = mockAlarmCreate.mock.calls[0][1]!;
    expect(alarmInfo.delayInMinutes).toBe(1440);
    expect(alarmInfo.periodInMinutes).toBe(1440);
  });

  it('does not create alarm when extension is disabled', async () => {
    await setupFullSyncAlarm({ ...enabledSettings, enabled: false });
    expect(mockAlarmCreate).not.toHaveBeenCalled();
  });

  it('applies backoff period when failures are recorded', async () => {
    const now = Date.now();
    // Last full sync was 25 hours ago, failureCount = 2 → period = 2880
    const lastFullSyncTime = now - 25 * 60 * 60_000;

    vi.mocked(storage.loadSyncMeta).mockResolvedValue({
      cachedVideoCount: 100,
      syncedPlaylistId: 'WL',
      lastFullSyncTime,
      fullSyncFailureCount: 2,
    });

    await setupFullSyncAlarm(enabledSettings);

    const alarmInfo = mockAlarmCreate.mock.calls[0][1]!;
    // period = 2880 (backoff), elapsed = 1500, remaining = 1380
    expect(alarmInfo.periodInMinutes).toBe(2880);
    expect(alarmInfo.delayInMinutes).toBeGreaterThan(1300);
    expect(alarmInfo.delayInMinutes).toBeLessThan(1400);
  });
});

describe('syncAlarmsOnSettingsChange', () => {
  const baseSettings = {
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
    playlistId: 'WL',
  };

  let mockAlarmCreate: ReturnType<typeof vi.fn>;
  let mockAlarmClear: ReturnType<typeof vi.fn>;
  let mockAlarmClearAll: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    mockAlarmCreate = vi.fn().mockResolvedValue(true);
    mockAlarmClear = vi.fn().mockResolvedValue(true);
    mockAlarmClearAll = vi.fn().mockResolvedValue(true);

    globalThis.chrome = {
      alarms: {
        create: mockAlarmCreate,
        clear: mockAlarmClear,
        clearAll: mockAlarmClearAll,
      },
    } as unknown as typeof chrome;

    vi.mocked(storage.loadSyncMeta).mockResolvedValue({
      cachedVideoCount: 50,
      syncedPlaylistId: 'WL',
    });
    vi.mocked(storage.loadSettings).mockResolvedValue(baseSettings);
  });

  it('does nothing when oldSettings or newSettings is missing', async () => {
    await syncAlarmsOnSettingsChange(undefined, baseSettings);
    await syncAlarmsOnSettingsChange(baseSettings, undefined);
    expect(mockAlarmClearAll).not.toHaveBeenCalled();
    expect(mockAlarmCreate).not.toHaveBeenCalled();
  });

  it('does nothing when non-scheduling fields change (e.g. displayMode, filterAds)', async () => {
    const updated = {
      ...baseSettings,
      displayMode: 'mixed' as const,
      filterAds: true,
      filterWatched: true,
      videoOrder: 'shuffle' as const,
    };
    await syncAlarmsOnSettingsChange(baseSettings, updated);
    expect(mockAlarmClearAll).not.toHaveBeenCalled();
    expect(mockAlarmCreate).not.toHaveBeenCalled();
    expect(mockAlarmClear).not.toHaveBeenCalled();
  });

  it('clears all alarms when extension is disabled', async () => {
    const updated = { ...baseSettings, enabled: false };
    await syncAlarmsOnSettingsChange(baseSettings, updated);
    expect(mockAlarmClearAll).toHaveBeenCalledTimes(1);
    expect(mockAlarmCreate).not.toHaveBeenCalled();
  });

  it('sets up alarms when extension is re-enabled', async () => {
    const disabledSettings = { ...baseSettings, enabled: false };
    await syncAlarmsOnSettingsChange(disabledSettings, baseSettings);
    expect(mockAlarmCreate).toHaveBeenCalledWith(
      QUICK_ALARM_NAME,
      expect.objectContaining({ periodInMinutes: 30 }),
    );
    expect(mockAlarmCreate).toHaveBeenCalledWith(
      FULL_ALARM_NAME,
      expect.objectContaining({ periodInMinutes: 1440 }),
    );
  });

  it('reschedules only quick sync alarm when syncInterval changes', async () => {
    const updated = { ...baseSettings, syncInterval: '60' };
    await syncAlarmsOnSettingsChange(baseSettings, updated);

    expect(mockAlarmClear).toHaveBeenCalledWith(QUICK_ALARM_NAME);
    expect(mockAlarmClear).not.toHaveBeenCalledWith(FULL_ALARM_NAME);
    expect(mockAlarmCreate).toHaveBeenCalledTimes(1);
    expect(mockAlarmCreate).toHaveBeenCalledWith(
      QUICK_ALARM_NAME,
      expect.objectContaining({ periodInMinutes: 60 }),
    );
  });

  it('reschedules only full sync alarm when fullSyncInterval changes', async () => {
    const updated = { ...baseSettings, fullSyncInterval: '720' };
    await syncAlarmsOnSettingsChange(baseSettings, updated);

    expect(mockAlarmClear).toHaveBeenCalledWith(FULL_ALARM_NAME);
    expect(mockAlarmClear).not.toHaveBeenCalledWith(QUICK_ALARM_NAME);
    expect(mockAlarmCreate).toHaveBeenCalledTimes(1);
    expect(mockAlarmCreate).toHaveBeenCalledWith(
      FULL_ALARM_NAME,
      expect.objectContaining({ periodInMinutes: 720 }),
    );
  });

  it('reschedules both alarms independently when both intervals change', async () => {
    const updated = { ...baseSettings, syncInterval: '15', fullSyncInterval: '2880' };
    await syncAlarmsOnSettingsChange(baseSettings, updated);

    expect(mockAlarmClear).toHaveBeenCalledWith(QUICK_ALARM_NAME);
    expect(mockAlarmClear).toHaveBeenCalledWith(FULL_ALARM_NAME);
    expect(mockAlarmCreate).toHaveBeenCalledWith(
      QUICK_ALARM_NAME,
      expect.objectContaining({ periodInMinutes: 15 }),
    );
    expect(mockAlarmCreate).toHaveBeenCalledWith(
      FULL_ALARM_NAME,
      expect.objectContaining({ periodInMinutes: 2880 }),
    );
  });

  it('does not reschedule alarms on interval change if extension is disabled', async () => {
    const disabledOld = { ...baseSettings, enabled: false, syncInterval: '30' };
    const disabledNew = { ...baseSettings, enabled: false, syncInterval: '60' };
    await syncAlarmsOnSettingsChange(disabledOld, disabledNew);

    expect(mockAlarmCreate).not.toHaveBeenCalled();
    expect(mockAlarmClear).not.toHaveBeenCalled();
    expect(mockAlarmClearAll).not.toHaveBeenCalled();
  });
});
