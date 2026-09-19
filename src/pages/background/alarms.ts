/** Alarm scheduling for periodic quick and full Watch Later sync. */

import { loadSettings, loadSyncMeta } from '../../shared/storage';
import type { AppSettings, SyncMeta } from '../../shared/types';
import { bgLogger } from './backgroundLogger';

export const QUICK_ALARM_NAME = 'yt-wl-quick-sync';
export const FULL_ALARM_NAME = 'yt-wl-full-sync';

const MAX_BACKOFF_MINUTES = 10_080;
/** Minimum alarm delay to avoid collisions with the immediate quick sync on startup. */
const MIN_FULL_SYNC_DELAY_MINUTES = 1;

/** Pure computation: applies exponential backoff to the base period based on failure count. */
export function computeBackoffPeriod(basePeriod: number, failureCount: number): number {
  if (failureCount < 2) return basePeriod;
  return Math.min(basePeriod * 2 ** (failureCount - 1), MAX_BACKOFF_MINUTES);
}

/**
 * Computes the initial delay for the full sync alarm based on time elapsed since
 * the last successful full sync. Returns the remaining time until the next sync
 * is due, or `MIN_FULL_SYNC_DELAY_MINUTES` if the sync is already overdue.
 *
 * WHY: Without this, every browser restart or settings save resets the countdown
 * to the full configured period, potentially preventing full sync from ever firing
 * if the browser is restarted daily (e.g. nightly shutdowns).
 */
export function computeInitialDelay(
  fullPeriod: number,
  lastFullSyncTime: number | undefined,
  now: number = Date.now(),
): number {
  if (!lastFullSyncTime) return fullPeriod;
  const elapsedMinutes = (now - lastFullSyncTime) / 60_000;
  const remainingMinutes = fullPeriod - elapsedMinutes;
  return Math.max(remainingMinutes, MIN_FULL_SYNC_DELAY_MINUTES);
}

export async function setupQuickSyncAlarm(
  options: { immediate?: boolean } = {},
  settings?: AppSettings,
): Promise<void> {
  try {
    const resolvedSettings = settings ?? (await loadSettings());
    await chrome.alarms.clear(QUICK_ALARM_NAME);

    if (!resolvedSettings.enabled) return;

    const quickPeriod = parseInt(resolvedSettings.syncInterval, 10);
    const delayInMinutes = options.immediate ? 0.1 : quickPeriod;

    await chrome.alarms.create(QUICK_ALARM_NAME, {
      delayInMinutes,
      periodInMinutes: quickPeriod,
    });

    bgLogger.info('Alarms', `Quick alarm set: every ${quickPeriod} min (delay ${delayInMinutes} min)`);
  } catch (error) {
    bgLogger.error('Alarms', 'setupQuickSyncAlarm failed', error);
  }
}

export async function setupFullSyncAlarm(settings?: AppSettings, preloadedMeta?: SyncMeta): Promise<void> {
  try {
    const resolvedSettings = settings ?? (await loadSettings());
    await chrome.alarms.clear(FULL_ALARM_NAME);

    if (!resolvedSettings.enabled) return;

    const basePeriod = parseInt(resolvedSettings.fullSyncInterval, 10);
    const meta = preloadedMeta ?? (await loadSyncMeta());
    const fullPeriod = computeBackoffPeriod(basePeriod, meta.fullSyncFailureCount ?? 0);
    const delayInMinutes = computeInitialDelay(fullPeriod, meta.lastFullSyncTime);

    await chrome.alarms.create(FULL_ALARM_NAME, {
      delayInMinutes,
      periodInMinutes: fullPeriod,
    });

    bgLogger.info('Alarms', `Full alarm set: every ${fullPeriod} min (delay ${Math.round(delayInMinutes)} min)`);
  } catch (error) {
    bgLogger.error('Alarms', 'setupFullSyncAlarm failed', error);
  }
}

export async function setupAlarms(options: { immediateQuick?: boolean } = {}): Promise<void> {
  try {
    const settings = await loadSettings();

    if (!settings.enabled) {
      await clearAllAlarms();
      bgLogger.info('Alarms', 'Extension is disabled, sync alarms cleared.');
      return;
    }

    const meta = await loadSyncMeta();

    // Suppress immediate quick sync when full sync is overdue — full sync is a
    // superset of quick sync, so running both is redundant work.
    const basePeriod = parseInt(settings.fullSyncInterval, 10);
    const fullPeriod = computeBackoffPeriod(basePeriod, meta.fullSyncFailureCount ?? 0);
    const fullSyncOverdue = computeInitialDelay(fullPeriod, meta.lastFullSyncTime) <= MIN_FULL_SYNC_DELAY_MINUTES;
    const shouldImmediateQuick = options.immediateQuick && !fullSyncOverdue;

    if (fullSyncOverdue && options.immediateQuick) {
      bgLogger.info('Alarms', 'Skipped immediate quick sync — full sync is overdue and will fire shortly.');
    }

    await Promise.all([
      setupQuickSyncAlarm({ immediate: shouldImmediateQuick }, settings),
      setupFullSyncAlarm(settings, meta),
    ]);
  } catch (error) {
    bgLogger.error('Alarms', 'setupAlarms failed', error);
  }
}

export async function clearAllAlarms(): Promise<void> {
  try {
    await chrome.alarms.clearAll();
    bgLogger.info('Alarms', 'All sync alarms cleared.');
  } catch (error) {
    bgLogger.error('Alarms', 'clearAllAlarms failed', error);
  }
}

/**
 * Reacts to settings storage changes, rescheduling alarms only when scheduling-relevant
 * settings (enabled, syncInterval, fullSyncInterval) are modified.
 */
export async function syncAlarmsOnSettingsChange(
  oldSettings?: AppSettings,
  newSettings?: AppSettings,
): Promise<void> {
  if (!oldSettings || !newSettings) {
    return;
  }

  if (oldSettings.enabled !== newSettings.enabled) {
    if (!newSettings.enabled) {
      await clearAllAlarms();
    } else {
      await setupAlarms();
    }
    return;
  }

  if (!newSettings.enabled) {
    return;
  }

  if (oldSettings.syncInterval !== newSettings.syncInterval) {
    bgLogger.info('Alarms', `Quick sync interval changed to ${newSettings.syncInterval}m`);
    await setupQuickSyncAlarm({}, newSettings);
  }

  if (oldSettings.fullSyncInterval !== newSettings.fullSyncInterval) {
    bgLogger.info('Alarms', `Full sync interval changed to ${newSettings.fullSyncInterval}m`);
    await setupFullSyncAlarm(newSettings);
  }
}
