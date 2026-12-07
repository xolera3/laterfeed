/** Schedule playlist sync for the active YouTube profile. */
import { loadSessionInfo, loadSettings, loadSyncMeta } from '../../shared/storage';
import {
  FULL_ALARM_NAME, FULL_SYNC_RETRY_ALARM_NAME, QUICK_ALARM_NAME,
  parseProfileSyncAlarm, profileSyncAlarmName, syncAlarmLabel,
} from '../../shared/syncAlarms';
import type { AppSettings, SyncMeta } from '../../shared/types';
import { bgLogger } from './backgroundLogger';

const TRANSIENT_RETRY_DELAYS_MINUTES = [5, 15, 30] as const;
export const MAX_TRANSIENT_RETRIES = TRANSIENT_RETRY_DELAYS_MINUTES.length;
const FIRST_FULL_SYNC_DELAY_MINUTES = 0.5;
const MIN_FULL_SYNC_DELAY_MINUTES = 1;

export async function scheduleFullSyncRetry(dataSyncId: string, failureCount: number): Promise<boolean> {
  if (failureCount < 1 || failureCount > MAX_TRANSIENT_RETRIES) return false;
  const delayInMinutes = TRANSIENT_RETRY_DELAYS_MINUTES[failureCount - 1];
  await chrome.alarms.create(profileSyncAlarmName(FULL_SYNC_RETRY_ALARM_NAME, dataSyncId), { delayInMinutes });
  bgLogger.info('Alarms', `Full sync retry #${failureCount} scheduled in ${delayInMinutes} min`);
  return true;
}

export async function clearFullSyncRetryAlarm(dataSyncId: string): Promise<void> {
  await chrome.alarms.clear(profileSyncAlarmName(FULL_SYNC_RETRY_ALARM_NAME, dataSyncId));
}

/** Rebuild a deadline from the last successful sync when a schedule changes owner. */
function computeInitialDelay(
  period: number,
  lastSyncTime: number | undefined,
  minimum: number,
): number {
  if (!lastSyncTime) return period;
  return Math.max(period - (Date.now() - lastSyncTime) / 60_000, minimum);
}

export async function setupQuickSyncAlarm(
  dataSyncId: string,
  settings: AppSettings,
  meta: SyncMeta,
  immediate = false,
): Promise<void> {
  const periodInMinutes = Number(settings.syncInterval);
  const lastSync = Math.max(meta.lastQuickSyncTime ?? 0, meta.lastFullSyncTime ?? 0);
  // An overdue profile can refresh at activation. Keep its periodic fallback on the regular cadence.
  const recentSync = Date.now() - lastSync < periodInMinutes * 60_000 ? lastSync : undefined;
  const delayInMinutes = immediate ? 0.1 : computeInitialDelay(periodInMinutes, recentSync, 0.5);
  await chrome.alarms.create(profileSyncAlarmName(QUICK_ALARM_NAME, dataSyncId), { delayInMinutes, periodInMinutes });
  bgLogger.info('Alarms', `Quick alarm set: every ${periodInMinutes} min (delay ${Math.round(delayInMinutes)} min)`);
}

export async function setupFullSyncAlarm(
  dataSyncId: string,
  settings: AppSettings,
  meta: SyncMeta,
  preserveRetry = false,
): Promise<void> {
  if (!preserveRetry) await clearFullSyncRetryAlarm(dataSyncId);
  const periodInMinutes = Number(settings.fullSyncInterval);
  const delayInMinutes = meta.lastFullSyncTime && meta.syncedPlaylistId === settings.playlistId
    ? computeInitialDelay(periodInMinutes, meta.lastFullSyncTime, MIN_FULL_SYNC_DELAY_MINUTES)
    : FIRST_FULL_SYNC_DELAY_MINUTES;
  await chrome.alarms.create(profileSyncAlarmName(FULL_ALARM_NAME, dataSyncId), { delayInMinutes, periodInMinutes });
  bgLogger.info('Alarms', `Full alarm set: every ${periodInMinutes} min (delay ${Math.round(delayInMinutes)} min)`);
}

/** Clean up legacy and previously active playlist alarms. Leave LaterFeed auth alarms in place. */
async function retainProfileAlarms(dataSyncId?: string): Promise<chrome.alarms.Alarm[]> {
  const retained: chrome.alarms.Alarm[] = [];
  for (const alarm of await chrome.alarms.getAll()) {
    if (!syncAlarmLabel(alarm.name)) continue;
    if (dataSyncId && parseProfileSyncAlarm(alarm.name)?.dataSyncId === dataSyncId) retained.push(alarm);
    else await chrome.alarms.clear(alarm.name);
  }
  return retained;
}

export async function setupAlarms(options: { immediateQuick?: boolean; preserveExisting?: boolean } = {}): Promise<void> {
  const [session, settings] = await Promise.all([loadSessionInfo(), loadSettings()]);
  if (!session.dataSyncId || session.sessionIndex == null || !settings.enabled) {
    await clearAllAlarms();
    return;
  }

  const dataSyncId = session.dataSyncId;
  const existing = await retainProfileAlarms(dataSyncId);
  const meta = await loadSyncMeta(dataSyncId, settings.playlistId);
  const fullPeriod = Number(settings.fullSyncInterval);
  const fullDue = !meta.lastFullSyncTime || meta.syncedPlaylistId !== settings.playlistId
    || computeInitialDelay(fullPeriod, meta.lastFullSyncTime, MIN_FULL_SYNC_DELAY_MINUTES) === MIN_FULL_SYNC_DELAY_MINUTES;
  const quick = existing.find(alarm => alarm.name === profileSyncAlarmName(QUICK_ALARM_NAME, dataSyncId));
  const full = existing.find(alarm => alarm.name === profileSyncAlarmName(FULL_ALARM_NAME, dataSyncId));

  if (options.immediateQuick || !options.preserveExisting || quick?.periodInMinutes !== Number(settings.syncInterval)) {
    await setupQuickSyncAlarm(dataSyncId, settings, meta, options.immediateQuick && !fullDue);
  }
  if (!options.preserveExisting || full?.periodInMinutes !== fullPeriod) {
    await setupFullSyncAlarm(dataSyncId, settings, meta, options.preserveExisting);
  }
}

export async function clearAllAlarms(): Promise<void> {
  await retainProfileAlarms();
}

export async function syncAlarmsOnSettingsChange(
  dataSyncId: string,
  oldSettings?: AppSettings,
  newSettings?: AppSettings,
): Promise<void> {
  if (!oldSettings || !newSettings) return;
  if (oldSettings.enabled !== newSettings.enabled) {
    await setupAlarms();
    return;
  }
  if (!newSettings.enabled) return;

  const quickChanged = oldSettings.syncInterval !== newSettings.syncInterval;
  const fullChanged = oldSettings.playlistId !== newSettings.playlistId
    || oldSettings.fullSyncInterval !== newSettings.fullSyncInterval;
  if (!quickChanged && !fullChanged) return;
  const meta = await loadSyncMeta(dataSyncId, newSettings.playlistId);
  if (quickChanged) await setupQuickSyncAlarm(dataSyncId, newSettings, meta);
  if (fullChanged) await setupFullSyncAlarm(dataSyncId, newSettings, meta);
}
