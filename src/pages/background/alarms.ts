/** Alarm scheduling for periodic quick and full Watch Later sync and bounded transient retries. */

import { loadSettings, loadSyncMeta } from '../../shared/storage';
import type { AppSettings, SyncMeta } from '../../shared/types';
import { bgLogger } from './backgroundLogger';

export const QUICK_ALARM_NAME = 'yt-wl-quick-sync';
// WHY: Periodic full sync (24h) and transient recovery retries (5m/15m/30m) use separate alarms.
// Modifying the periodic alarm's period on failure causes schedule inflation or infinite loops.
export const FULL_ALARM_NAME = 'yt-wl-full-sync';
export const FULL_SYNC_RETRY_ALARM_NAME = 'yt-wl-full-sync-retry';

export const TRANSIENT_RETRY_DELAYS_MINUTES = [5, 15, 30] as const;
export const MAX_TRANSIENT_RETRIES = TRANSIENT_RETRY_DELAYS_MINUTES.length;

/** Minimum alarm delay to avoid collisions with the immediate quick sync on startup. */
const MIN_FULL_SYNC_DELAY_MINUTES = 1;

/**
 * Schedules a bounded, one-shot retry alarm for transient full sync failures.
 * Delays: retry 1 -> 5 min, retry 2 -> 15 min, retry 3 -> 30 min.
 * Returns false if the failure count is out of range.
 */
export async function scheduleFullSyncRetry(failureCount: number): Promise<boolean> {
  if (failureCount < 1 || failureCount > MAX_TRANSIENT_RETRIES) {
    return false;
  }
  const delay = TRANSIENT_RETRY_DELAYS_MINUTES[failureCount - 1];
  await chrome.alarms.create(FULL_SYNC_RETRY_ALARM_NAME, { delayInMinutes: delay });
  bgLogger.info('Alarms', `Full sync retry #${failureCount} scheduled in ${delay} min`);
  return true;
}

/**
 * Cancels any active transient retry alarm for full sync.
 */
export async function clearFullSyncRetryAlarm(): Promise<void> {
  try {
    await chrome.alarms.clear(FULL_SYNC_RETRY_ALARM_NAME);
  } catch (error) {
    bgLogger.error('Alarms', 'clearFullSyncRetryAlarm failed', error);
  }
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

export async function setupFullSyncAlarm(
  settings?: AppSettings,
  preloadedMeta?: SyncMeta,
  options: { preserveRetry?: boolean } = {},
): Promise<void> {
  try {
    const resolvedSettings = settings ?? (await loadSettings());
    await chrome.alarms.clear(FULL_ALARM_NAME);
    if (!options.preserveRetry) await clearFullSyncRetryAlarm();

    if (!resolvedSettings.enabled) return;

    const basePeriod = parseInt(resolvedSettings.fullSyncInterval, 10);
    const meta = preloadedMeta ?? (await loadSyncMeta());
    const delayInMinutes = computeInitialDelay(basePeriod, meta.lastFullSyncTime);

    await chrome.alarms.create(FULL_ALARM_NAME, {
      delayInMinutes,
      periodInMinutes: basePeriod,
    });

    bgLogger.info('Alarms', `Full alarm set: every ${basePeriod} min (delay ${Math.round(delayInMinutes)} min)`);
  } catch (error) {
    bgLogger.error('Alarms', 'setupFullSyncAlarm failed', error);
  }
}

export async function setupAlarms(options: { immediateQuick?: boolean; preserveExisting?: boolean } = {}): Promise<void> {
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
    const fullSyncOverdue = computeInitialDelay(basePeriod, meta.lastFullSyncTime) <= MIN_FULL_SYNC_DELAY_MINUTES;
    const shouldImmediateQuick = options.immediateQuick && !fullSyncOverdue;

    if (fullSyncOverdue && options.immediateQuick) {
      bgLogger.info('Alarms', 'Skipped immediate quick sync — full sync is overdue and will fire shortly.');
    }

    // Worker reactivation must not postpone existing deadlines or cancel recovery retries.
    const [quickAlarm, fullAlarm] = options.preserveExisting
      ? await Promise.all([chrome.alarms.get(QUICK_ALARM_NAME), chrome.alarms.get(FULL_ALARM_NAME)])
      : [undefined, undefined];
    const work: Promise<void>[] = [];
    if (options.immediateQuick || quickAlarm?.periodInMinutes !== parseInt(settings.syncInterval, 10)) {
      work.push(setupQuickSyncAlarm({ immediate: shouldImmediateQuick }, settings));
    }
    if (fullAlarm?.periodInMinutes !== basePeriod) {
      work.push(setupFullSyncAlarm(settings, meta, { preserveRetry: options.preserveExisting }));
    }
    await Promise.all(work);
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
 * settings (enabled, playlistId, syncInterval, fullSyncInterval) are modified.
 */
export async function syncAlarmsOnSettingsChange(
  oldSettings?: AppSettings,
  newSettings?: AppSettings,
): Promise<void> {
  try {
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

    if (oldSettings.playlistId !== newSettings.playlistId) {
      bgLogger.info('Alarms', `Playlist ID changed to ${newSettings.playlistId}. Rescheduling full sync alarm.`);
      await setupFullSyncAlarm(newSettings);
    }

    if (oldSettings.syncInterval !== newSettings.syncInterval) {
      bgLogger.info('Alarms', `Quick sync interval changed to ${newSettings.syncInterval}m`);
      await setupQuickSyncAlarm({}, newSettings);
    }

    if (oldSettings.fullSyncInterval !== newSettings.fullSyncInterval) {
      bgLogger.info('Alarms', `Full sync interval changed to ${newSettings.fullSyncInterval}m`);
      await setupFullSyncAlarm(newSettings);
    }
  } catch (error) {
    bgLogger.error('Alarms', 'syncAlarmsOnSettingsChange failed', error);
  }
}
