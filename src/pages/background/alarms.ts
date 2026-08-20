/** Alarm scheduling for periodic quick and full Watch Later sync. */

import { loadSettings, loadSyncMeta } from '../../shared/storage';
import type { AppSettings } from '../../shared/types';
import { bgLogger } from './backgroundLogger';

export const QUICK_ALARM_NAME = 'yt-wl-quick-sync';
export const FULL_ALARM_NAME = 'yt-wl-full-sync';

const MAX_BACKOFF_MINUTES = 10_080;

async function computeFullSyncPeriodMinutes(basePeriod: number): Promise<number> {
  const meta = await loadSyncMeta();
  const failureCount = meta.fullSyncFailureCount ?? 0;
  if (failureCount < 2) return basePeriod;
  return Math.min(basePeriod * 2 ** (failureCount - 1), MAX_BACKOFF_MINUTES);
}

export async function setupQuickSyncAlarm(
  options: { immediate?: boolean } = {},
  settings?: AppSettings,
): Promise<void> {
  try {
    const resolvedSettings = settings ?? (await loadSettings());
    await chrome.alarms.clear(QUICK_ALARM_NAME);

    if (!resolvedSettings.enabled) return;

    const quickPeriod = parseInt(resolvedSettings.syncInterval, 10) || 30;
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

export async function setupFullSyncAlarm(settings?: AppSettings): Promise<void> {
  try {
    const resolvedSettings = settings ?? (await loadSettings());
    await chrome.alarms.clear(FULL_ALARM_NAME);

    if (!resolvedSettings.enabled) return;

    const basePeriod = parseInt(resolvedSettings.fullSyncInterval, 10) || 1440;
    const fullPeriod = await computeFullSyncPeriodMinutes(basePeriod);

    await chrome.alarms.create(FULL_ALARM_NAME, {
      delayInMinutes: fullPeriod,
      periodInMinutes: fullPeriod,
    });

    bgLogger.info('Alarms', `Full alarm set: every ${fullPeriod} min`);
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

    await Promise.all([
      setupQuickSyncAlarm({ immediate: options.immediateQuick }, settings),
      setupFullSyncAlarm(settings),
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
