import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  scheduleFullSyncRetry,
  clearFullSyncRetryAlarm,
  computeInitialDelay,
  setupFullSyncAlarm,
  setupQuickSyncAlarm,
  setupAlarms,
  clearAllAlarms,
  FULL_ALARM_NAME,
  FULL_SYNC_RETRY_ALARM_NAME,
  QUICK_ALARM_NAME,
  syncAlarmsOnSettingsChange,
  TRANSIENT_RETRY_DELAYS_MINUTES,
} from './alarms';
import { bgLogger } from './backgroundLogger';
import * as storage from '../../shared/storage';

vi.mock('../../shared/storage', () => ({
  loadSettings: vi.fn(),
  loadSyncMeta: vi.fn(),
  saveSyncMeta: vi.fn(),
}));

vi.mock('./backgroundLogger', () => ({
  bgLogger: {
    error: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
  },
}));

describe('scheduleFullSyncRetry and clearFullSyncRetryAlarm', () => {
  let mockAlarmCreate: ReturnType<typeof vi.fn>;
  let mockAlarmClear: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    mockAlarmCreate = vi.fn().mockResolvedValue(true);
    mockAlarmClear = vi.fn().mockResolvedValue(true);

    globalThis.chrome = {
      alarms: {
        create: mockAlarmCreate,
        clear: mockAlarmClear,
      },
    } as unknown as typeof chrome;
  });

  it('schedules retry #1 with 5 min delay', async () => {
    const scheduled = await scheduleFullSyncRetry(1);
    expect(scheduled).toBe(true);
    expect(mockAlarmCreate).toHaveBeenCalledWith(FULL_SYNC_RETRY_ALARM_NAME, {
      delayInMinutes: TRANSIENT_RETRY_DELAYS_MINUTES[0],
    });
  });

  it('schedules retry #2 with 15 min delay', async () => {
    const scheduled = await scheduleFullSyncRetry(2);
    expect(scheduled).toBe(true);
    expect(mockAlarmCreate).toHaveBeenCalledWith(FULL_SYNC_RETRY_ALARM_NAME, {
      delayInMinutes: TRANSIENT_RETRY_DELAYS_MINUTES[1],
    });
  });

  it('schedules retry #3 with 30 min delay', async () => {
    const scheduled = await scheduleFullSyncRetry(3);
    expect(scheduled).toBe(true);
    expect(mockAlarmCreate).toHaveBeenCalledWith(FULL_SYNC_RETRY_ALARM_NAME, {
      delayInMinutes: TRANSIENT_RETRY_DELAYS_MINUTES[2],
    });
  });

  it('rejects scheduling when failureCount is 0 or exceeds max retries', async () => {
    expect(await scheduleFullSyncRetry(0)).toBe(false);
    expect(await scheduleFullSyncRetry(4)).toBe(false);
    expect(mockAlarmCreate).not.toHaveBeenCalled();
  });

  it('clears active retry alarm cleanly', async () => {
    await clearFullSyncRetryAlarm();
    expect(mockAlarmClear).toHaveBeenCalledWith(FULL_SYNC_RETRY_ALARM_NAME);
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
    horizontalTopRow: false,
    scrollTopRowWithWheel: true,
    showNotifications: true,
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

    expect(mockAlarmClear).toHaveBeenCalledWith(FULL_ALARM_NAME);
    expect(mockAlarmClear).toHaveBeenCalledWith(FULL_SYNC_RETRY_ALARM_NAME);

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

  it('maintains constant basePeriod (no inflation) even when failureCount exists', async () => {
    const now = Date.now();
    const lastFullSyncTime = now - 20 * 60 * 60_000;

    vi.mocked(storage.loadSyncMeta).mockResolvedValue({
      cachedVideoCount: 100,
      syncedPlaylistId: 'WL',
      lastFullSyncTime,
      fullSyncFailureCount: 2,
    });

    await setupFullSyncAlarm(enabledSettings);

    const alarmInfo = mockAlarmCreate.mock.calls[0][1]!;
    // periodInMinutes is permanently basePeriod (1440), never doubled to 2880!
    expect(alarmInfo.periodInMinutes).toBe(1440);
    // Pure scheduling function: does NOT mutate storage
    expect(storage.saveSyncMeta).not.toHaveBeenCalled();
  });
});

describe('setupAlarms', () => {
  const enabledSettings = {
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

    vi.mocked(storage.loadSettings).mockResolvedValue(enabledSettings);
    vi.mocked(storage.loadSyncMeta).mockResolvedValue({
      cachedVideoCount: 100,
      syncedPlaylistId: 'WL',
      lastFullSyncTime: Date.now() - 2 * 60 * 60_000, // 2 hours ago (not overdue)
    });
  });

  it('basic call without options schedules quick sync with immediate: false and full sync', async () => {
    await setupAlarms();

    // Clears existing alarms
    expect(mockAlarmClear).toHaveBeenCalledWith(QUICK_ALARM_NAME);
    expect(mockAlarmClear).toHaveBeenCalledWith(FULL_ALARM_NAME);
    expect(mockAlarmClear).toHaveBeenCalledWith(FULL_SYNC_RETRY_ALARM_NAME);

    // Creates quick sync alarm with normal interval delay (immediate: false)
    expect(mockAlarmCreate).toHaveBeenCalledWith(
      QUICK_ALARM_NAME,
      expect.objectContaining({
        delayInMinutes: 30,
        periodInMinutes: 30,
      }),
    );

    // Creates full sync alarm
    expect(mockAlarmCreate).toHaveBeenCalledWith(
      FULL_ALARM_NAME,
      expect.objectContaining({
        periodInMinutes: 1440,
      }),
    );
  });

  it('call with { immediateQuick: true } schedules quick sync with immediate: true when fullSyncOverdue is false', async () => {
    // 2 hours ago with 1440 min interval -> remaining 1320 min -> fullSyncOverdue is false
    const now = Date.now();
    vi.mocked(storage.loadSyncMeta).mockResolvedValue({
      cachedVideoCount: 100,
      syncedPlaylistId: 'WL',
      lastFullSyncTime: now - 2 * 60 * 60_000,
    });

    await setupAlarms({ immediateQuick: true });

    // Creates quick sync alarm with 0.1 min delay (immediate: true)
    expect(mockAlarmCreate).toHaveBeenCalledWith(
      QUICK_ALARM_NAME,
      expect.objectContaining({
        delayInMinutes: 0.1,
        periodInMinutes: 30,
      }),
    );

    // Also sets up full sync alarm
    expect(mockAlarmCreate).toHaveBeenCalledWith(
      FULL_ALARM_NAME,
      expect.objectContaining({
        periodInMinutes: 1440,
      }),
    );
  });

  it('call with { immediateQuick: true } suppresses immediate quick sync (immediate: false) when fullSyncOverdue is true', async () => {
    // 25 hours ago with 1440 min interval -> overdue -> initial delay clamped to MIN_FULL_SYNC_DELAY_MINUTES (1 min)
    const now = Date.now();
    vi.mocked(storage.loadSyncMeta).mockResolvedValue({
      cachedVideoCount: 100,
      syncedPlaylistId: 'WL',
      lastFullSyncTime: now - 25 * 60 * 60_000,
    });

    await setupAlarms({ immediateQuick: true });

    // Immediate quick sync should be suppressed: delayInMinutes should be 30 (not 0.1)
    expect(mockAlarmCreate).toHaveBeenCalledWith(
      QUICK_ALARM_NAME,
      expect.objectContaining({
        delayInMinutes: 30,
        periodInMinutes: 30,
      }),
    );

    // Full sync alarm should be scheduled with 1 min delay (due to being overdue)
    expect(mockAlarmCreate).toHaveBeenCalledWith(
      FULL_ALARM_NAME,
      expect.objectContaining({
        delayInMinutes: 1,
        periodInMinutes: 1440,
      }),
    );

    // Logs info explaining that immediate quick sync was skipped
    expect(bgLogger.info).toHaveBeenCalledWith(
      'Alarms',
      'Skipped immediate quick sync — full sync is overdue and will fire shortly.',
    );
  });

  it('propagates settings read errors to the reconciliation owner', async () => {
    const error = new Error('Database read failure');
    vi.mocked(storage.loadSettings).mockRejectedValueOnce(error);

    await expect(setupAlarms()).rejects.toBe(error);
  });

  it('propagates sync metadata read errors to the reconciliation owner', async () => {
    const error = new Error('Alarms internal error');
    vi.mocked(storage.loadSyncMeta).mockRejectedValueOnce(error);

    await expect(setupAlarms()).rejects.toBe(error);
  });

  it.each(['clear', 'create'] as const)('propagates Chrome alarm %s failures', async method => {
    const error = new Error(`Alarm ${method} failed`);
    const target = method === 'clear' ? mockAlarmClear : mockAlarmCreate;
    target.mockRejectedValueOnce(error);
    await expect(setupAlarms()).rejects.toBe(error);
  });

  it('propagates Chrome alarm lookup failures when preserving deadlines', async () => {
    const error = new Error('Alarm lookup failed');
    chrome.alarms.get = vi.fn().mockRejectedValue(error);
    await expect(setupAlarms({ preserveExisting: true })).rejects.toBe(error);
  });

  it.each(['quick', 'full', 'retry-clear', 'clear-all'] as const)('does not swallow a failure in %s helper', async operation => {
    const error = new Error('Browser alarm operation failed');
    mockAlarmClear.mockRejectedValue(error);
    mockAlarmClearAll.mockRejectedValue(error);
    const pending = operation === 'quick' ? setupQuickSyncAlarm()
      : operation === 'full' ? setupFullSyncAlarm()
        : operation === 'retry-clear' ? clearFullSyncRetryAlarm() : clearAllAlarms();
    await expect(pending).rejects.toBe(error);
  });

  it('clears all alarms when extension is disabled', async () => {
    vi.mocked(storage.loadSettings).mockResolvedValue({ ...enabledSettings, enabled: false });

    await setupAlarms();

    expect(mockAlarmClearAll).not.toHaveBeenCalled();
    expect(mockAlarmClear).toHaveBeenCalledWith('yt-wl-quick-sync');
    expect(mockAlarmClear).not.toHaveBeenCalledWith('laterfeed-plus-expiry');
    expect(mockAlarmCreate).not.toHaveBeenCalled();
    expect(bgLogger.info).toHaveBeenCalledWith('Alarms', 'Extension is disabled, sync alarms cleared.');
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
    horizontalTopRow: false,
    scrollTopRowWithWheel: true,
    showNotifications: true,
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
    expect(mockAlarmClearAll).not.toHaveBeenCalled();
    expect(mockAlarmClear).toHaveBeenCalledWith('yt-wl-quick-sync');
    expect(mockAlarmClear).not.toHaveBeenCalledWith('laterfeed-plus-expiry');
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

  it('reschedules full sync at normal cadence and clears retry alarm when playlistId changes', async () => {
    vi.mocked(storage.loadSyncMeta).mockResolvedValue({
      cachedVideoCount: 50,
      syncedPlaylistId: 'WL',
      fullSyncFailureCount: 2,
    });

    const updated = { ...baseSettings, playlistId: 'PL_custom_id' };
    await syncAlarmsOnSettingsChange(baseSettings, updated);

    // Clears retry alarm
    expect(mockAlarmClear).toHaveBeenCalledWith(FULL_SYNC_RETRY_ALARM_NAME);
    // Sets up full sync alarm at normal schedule (does not force 1 min delay)
    expect(mockAlarmCreate).toHaveBeenCalledWith(
      FULL_ALARM_NAME,
      expect.objectContaining({ periodInMinutes: 1440 }),
    );
    // Pure scheduling function: does NOT mutate storage
    expect(storage.saveSyncMeta).not.toHaveBeenCalled();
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
