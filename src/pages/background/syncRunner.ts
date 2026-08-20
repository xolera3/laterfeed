/** Sync execution pipeline: guard checks, quick/full performers, in-flight lock. */

import { syncWatchLaterFull, syncWatchLaterQuick } from './sync';
import {
  clearSyncProgress,
  loadSessionInfo,
  loadSettings,
  loadSyncMeta,
  saveSyncMeta,
  saveSyncProgress,
} from '../../shared/storage';
import type { SyncResult, SyncType } from '../../shared/types';
import { bgLogger } from './backgroundLogger';
import { setupFullSyncAlarm, setupQuickSyncAlarm } from './alarms';

let syncInFlight: Promise<SyncResult> | null = null;
let currentSyncEpoch = 0;
let currentAbortController: AbortController | null = null;

export function bumpSyncEpoch(): { epoch: number; signal: AbortSignal } {
  if (currentAbortController) {
    currentAbortController.abort();
  }
  currentAbortController = new AbortController();
  currentSyncEpoch++;
  return { epoch: currentSyncEpoch, signal: currentAbortController.signal };
}

function errorToMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function logSyncOutcome(trigger: string, syncType: SyncType, videoCount: number): void {
  if (videoCount === 0) {
    bgLogger.warn('Sync', `${trigger}: ${syncType} sync returned 0 videos — possible parse failure or empty playlist`);
  } else {
    bgLogger.info('Sync', `${trigger}: ${syncType} synced ${videoCount} videos`);
  }
}

/** Pure guard: returns a reason string if sync cannot proceed, null if it can. No side effects. */
async function canRunSync(trigger: string): Promise<string | null> {
  const settings = await loadSettings();
  if (!settings.enabled) return 'Extension is disabled';

  const sessionInfo = await loadSessionInfo();

  if (sessionInfo.sessionIndex === undefined) {
    return 'Sync aborted: You are not logged into YouTube.';
  }

  // Periodic Sync Filter: Skip background quick-syncs if the user isn't actively using YouTube.
  // We read native tab metadata instead of sending messages to avoid waking up sleeping Service Workers
  // or hanging promises on frozen tabs (Chrome 132+ queues messages to frozen tabs).
  if (trigger === 'alarm-quick') {
    const STALE_THRESHOLD_MS = 60 * 60 * 1000; // 1 hour
    const ytTabs = await chrome.tabs.query({ url: 'https://www.youtube.com/*' });
    const now = Date.now();

    const hasEngagedTab = ytTabs.some((tab) => {
      if (tab.discarded) return false;
      if ('frozen' in tab && tab.frozen) return false;
      if (tab.active || tab.audible) return true;
      if (tab.lastAccessed !== undefined && now - tab.lastAccessed < STALE_THRESHOLD_MS) {
        return true;
      }
      return false;
    });

    if (!hasEngagedTab) {
      return 'Sync skipped: All YouTube tabs are closed or inactive';
    }
  }

  return null;
}

async function performQuickSync(trigger: string, signal?: AbortSignal, epoch?: number): Promise<SyncResult> {
  try {
    if (signal?.aborted || (epoch !== undefined && epoch !== currentSyncEpoch)) {
      return { ok: false, syncType: 'quick', error: 'Sync superseded' };
    }
    const outcome = await syncWatchLaterQuick(saveSyncProgress, { signal, epoch });
    if (signal?.aborted || (epoch !== undefined && epoch !== currentSyncEpoch)) {
      return { ok: false, syncType: 'quick', error: 'Sync superseded' };
    }
    logSyncOutcome(trigger, 'quick', outcome.totalCached);
    return { ok: true, syncType: 'quick', freshCount: outcome.freshCount, totalCached: outcome.totalCached };
  } catch (error) {
    if (signal?.aborted) {
      return { ok: false, syncType: 'quick', error: 'Sync aborted' };
    }
    bgLogger.error('Sync', `${trigger}: quick sync FAILED`, error);
    return { ok: false, syncType: 'quick', error: errorToMessage(error) };
  }
}

async function recordFullSyncFailure(): Promise<void> {
  const meta = await loadSyncMeta();
  await saveSyncMeta({
    ...meta,
    fullSyncFailureCount: (meta.fullSyncFailureCount ?? 0) + 1,
  });
  await setupFullSyncAlarm();
}

async function performFullSync(trigger: string, signal?: AbortSignal, epoch?: number): Promise<SyncResult> {
  try {
    if (signal?.aborted || (epoch !== undefined && epoch !== currentSyncEpoch)) {
      return { ok: false, syncType: 'full', error: 'Sync superseded' };
    }
    const settings = await loadSettings();
    const outcome = await syncWatchLaterFull(settings.maxVideos, saveSyncProgress, { signal, epoch });
    if (signal?.aborted || (epoch !== undefined && epoch !== currentSyncEpoch)) {
      return { ok: false, syncType: 'full', error: 'Sync superseded' };
    }
    await setupFullSyncAlarm();
    await setupQuickSyncAlarm({ immediate: false });
    logSyncOutcome(trigger, 'full', outcome.videoCount);
    return { ok: true, syncType: 'full', videoCount: outcome.videoCount };
  } catch (error) {
    if (signal?.aborted) {
      return { ok: false, syncType: 'full', error: 'Sync aborted' };
    }
    await recordFullSyncFailure().catch((err) =>
      bgLogger.error('Sync', 'Failed to record full sync failure', err),
    );
    bgLogger.error('Sync', `${trigger}: full sync FAILED`, error);
    return { ok: false, syncType: 'full', error: errorToMessage(error) };
  }
}

export function runSingleSync(
  syncType: SyncType,
  trigger: string,
  options?: { signal?: AbortSignal; epoch?: number },
): Promise<SyncResult> {
  const epoch = options?.epoch ?? currentSyncEpoch;
  const signal = options?.signal ?? currentAbortController?.signal;

  if (signal?.aborted || (options?.epoch !== undefined && options.epoch !== currentSyncEpoch)) {
    return Promise.resolve({ ok: false, syncType, error: 'Sync superseded before execution' });
  }

  if (syncInFlight) {
    return Promise.resolve({ ok: false, syncType, error: 'Another sync is already running' });
  }

  const runningSync = (async (): Promise<SyncResult> => {
    const blockedReason = await canRunSync(trigger);
    if (blockedReason) {
      bgLogger.info('Sync', `Sync aborted (${trigger}): ${blockedReason}`);
      return { ok: false, syncType, error: blockedReason };
    }

    if (signal?.aborted || epoch !== currentSyncEpoch) {
      return { ok: false, syncType, error: 'Sync superseded' };
    }

    return syncType === 'quick' ? performQuickSync(trigger, signal, epoch) : performFullSync(trigger, signal, epoch);
  })().finally(() => {
    if (syncInFlight === runningSync) {
      syncInFlight = null;
    }
    clearSyncProgress().catch((error) =>
      bgLogger.error('Sync', 'Failed to clear sync progress', error),
    );
  });

  syncInFlight = runningSync;
  return runningSync;
}
