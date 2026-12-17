import * as v from 'valibot';
import { DataSyncIdSchema } from './storageSchemas/current';

export const QUICK_ALARM_NAME = 'yt-wl-quick-sync';
export const FULL_ALARM_NAME = 'yt-wl-full-sync';
export const FULL_SYNC_RETRY_ALARM_NAME = 'yt-wl-full-sync-retry';
const LEGACY_SESSION_CHANGE_ALARM_NAME = 'yt-wl-install-full-sync';

const syncAlarmNames = [QUICK_ALARM_NAME, FULL_ALARM_NAME, FULL_SYNC_RETRY_ALARM_NAME] as const;
type SyncAlarmName = typeof syncAlarmNames[number];

export function profileSyncAlarmName(name: SyncAlarmName, dataSyncId: string): string {
  return `${name}:${dataSyncId}`;
}

export function syncAlarmLabel(name: string): SyncAlarmName | typeof LEGACY_SESSION_CHANGE_ALARM_NAME | undefined {
  if (name === LEGACY_SESSION_CHANGE_ALARM_NAME) return name;
  return syncAlarmNames.find(label => name === label || name.startsWith(`${label}:`));
}

export function parseProfileSyncAlarm(name: string): { label: SyncAlarmName; dataSyncId: string } | null {
  const label = syncAlarmLabel(name);
  if (!label || label === LEGACY_SESSION_CHANGE_ALARM_NAME || name === label) return null;
  const dataSyncId = v.safeParse(DataSyncIdSchema, name.slice(label.length + 1));
  return dataSyncId.success ? { label, dataSyncId: dataSyncId.output } : null;
}
