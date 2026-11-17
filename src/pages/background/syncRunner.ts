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
import type { SyncProgress, SyncResult, SyncType } from '../../shared/types';
import { getSessionSyncBlockReason } from '../../shared/session';
import { bgLogger } from './backgroundLogger';
import {
  clearFullSyncRetryAlarm,
  MAX_TRANSIENT_RETRIES,
  scheduleFullSyncRetry,
  setupFullSyncAlarm,
  setupQuickSyncAlarm,
} from './alarms';
import { isTransientSyncError } from './syncErrorClassifier';
import { runAccountOperation } from './accountOperations';
import { logger } from '../../shared/logger';

const log = logger.withContext('Sync');

let syncInFlight: Promise<SyncResult> | null = null;
let activeSyncController: AbortController | null = null;
let activeSyncType: SyncType | null = null;

/** Cancels the active sync and waits for its cleanup before an account reset. */
export async function cancelActiveSync(): Promise<void> {
  const runningSync = syncInFlight;
  activeSyncController?.abort();
  if (runningSync) {
    await runningSync;
  }
}

function errorToMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function logSyncOutcome(trigger: string, syncType: SyncType, videoCount: number): void {
  bgLogger.info('Sync', `${trigger}: ${syncType} synced ${videoCount} videos`);
}

/** Pure guard: returns a reason string if sync cannot proceed, null if it can. No side effects. */
async function canRunSync(syncType: SyncType, trigger: string, dataSyncId?: string): Promise<string | null> {
  const settings = await loadSettings();
  if (!settings.enabled) return 'Extension is disabled';

  const sessionInfo = await loadSessionInfo();
  if (dataSyncId !== undefined && dataSyncId !== sessionInfo.dataSyncId) {
    return 'Sync skipped: Switch to this YouTube account first';
  }
  const sessionBlockReason = getSessionSyncBlockReason(sessionInfo);
  if (sessionBlockReason) {
    return `Sync aborted: ${sessionBlockReason}`;
  }

  if (syncType === 'quick') {
    const meta = await loadSyncMeta();
    if (settings.playlistId !== meta.syncedPlaylistId) {
      return 'Sync skipped: Playlist changed, full sync required';
    }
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

// WHY: Quick sync intentionally has no failure counter or retries. It fetches only page 1 (20 videos)
// without continuation tokens. Flood prevention is handled by the session cooldown in background.ts.
async function performQuickSync(trigger: string, signal: AbortSignal, reportProgress: (progress: SyncProgress) => Promise<void>): Promise<SyncResult> {
  try {
    if (signal.aborted) {
      return { ok: false, syncType: 'quick', error: 'Sync superseded' };
    }
    const outcome = await syncWatchLaterQuick(reportProgress, { signal });
    if (signal.aborted) {
      return { ok: false, syncType: 'quick', error: 'Sync superseded' };
    }
    logSyncOutcome(trigger, 'quick', outcome.totalCached);
    return { ok: true, syncType: 'quick', freshCount: outcome.freshCount, totalCached: outcome.totalCached };
  } catch (error) {
    if (signal.aborted) {
      return { ok: false, syncType: 'quick', error: 'Sync aborted' };
    }
    bgLogger.error('Sync', `${trigger}: quick sync FAILED`, error);
    return { ok: false, syncType: 'quick', error: errorToMessage(error) };
  }
}

async function recordFullSyncFailure(isTransient: boolean): Promise<void> {
  const meta = await loadSyncMeta();

  if (!isTransient) {
    // Type 3 (Fatal): Abort any pending retry sequence and reset failure count
    if ((meta.fullSyncFailureCount ?? 0) > 0) {
      await saveSyncMeta({
        ...meta,
        fullSyncFailureCount: 0,
      });
    }
    await clearFullSyncRetryAlarm();
    return;
  }

  const newCount = (meta.fullSyncFailureCount ?? 0) + 1;

  if (newCount > MAX_TRANSIENT_RETRIES) {
    // Retry budget exhausted: reset failure count for next 24h cycle, clear retry alarm
    await saveSyncMeta({
      ...meta,
      fullSyncFailureCount: 0,
    });
    await clearFullSyncRetryAlarm();
    bgLogger.info('Sync', 'Transient retry budget exhausted. Waiting for next scheduled full sync cycle.');
    return;
  }

  await saveSyncMeta({
    ...meta,
    fullSyncFailureCount: newCount,
  });
  await scheduleFullSyncRetry(newCount);
}

async function performFullSync(trigger: string, signal: AbortSignal, reportProgress: (progress: SyncProgress) => Promise<void>): Promise<SyncResult> {
  try {
    if (signal.aborted) {
      return { ok: false, syncType: 'full', error: 'Sync superseded' };
    }
    const settings = await loadSettings();
    const outcome = await syncWatchLaterFull(settings.maxVideos, reportProgress, { signal });
    if (signal.aborted) {
      return { ok: false, syncType: 'full', error: 'Sync superseded' };
    }
    try {
      await setupFullSyncAlarm();
    } catch (error) {
      bgLogger.error('Alarms', 'Could not schedule the next full sync after a successful full sync', error);
    }
    try {
      await setupQuickSyncAlarm({ immediate: false });
    } catch (error) {
      bgLogger.error('Alarms', 'Could not schedule the next quick sync after a successful full sync', error);
    }
    logSyncOutcome(trigger, 'full', outcome.videoCount);
    return { ok: true, syncType: 'full', videoCount: outcome.videoCount, isTruncated: outcome.isTruncated };
  } catch (error) {
    if (signal.aborted) {
      return { ok: false, syncType: 'full', error: 'Sync aborted' };
    }
    const isTransient = isTransientSyncError(error);
    await recordFullSyncFailure(isTransient).catch((err) =>
      bgLogger.error('Sync', 'Failed to record full sync failure', err),
    );
    bgLogger.error(
      'Sync',
      `${trigger}: full sync FAILED (${isTransient ? 'transient' : 'fatal'})`,
      error,
    );
    return { ok: false, syncType: 'full', error: errorToMessage(error) };
  }
}

export async function runSingleSync(
  syncType: SyncType,
  trigger: string,
  dataSyncId?: string,
): Promise<SyncResult> {
  const { result } = await runAccountOperation(() => startSync(syncType, trigger, dataSyncId));
  const outcome = await result;
  log.event('sync-finished', { type: syncType, trigger, ok: outcome.ok, ...(outcome.ok ? {} : { reason: outcome.error }) });
  return outcome;
}

/** Return the completion in an object so the account queue owns only startup. */
async function startSync(
  syncType: SyncType,
  trigger: string,
  dataSyncId?: string,
): Promise<{ result: Promise<SyncResult> }> {
  const session = await loadSessionInfo();
  if (dataSyncId !== undefined && dataSyncId !== session.dataSyncId) {
    return { result: Promise.resolve({ ok: false, syncType, error: 'Sync skipped: Switch to this YouTube account first' }) };
  }
  if (syncInFlight) {
    // Full sync is a superset of quick sync — preempt the in-flight quick sync
    // instead of silently dropping the full sync due to the execution lock.
    if (syncType === 'full' && activeSyncType === 'quick') {
      bgLogger.info('Sync', `Full sync (${trigger}) preempting in-flight quick sync`);
      activeSyncController?.abort();
      // RULE EXCEPTION: Preempted quick sync was intentionally aborted; its rejection is handled by its own runner.
      await syncInFlight.catch(() => {});
    } else {
      return { result: Promise.resolve({ ok: false, syncType, error: 'Another sync is already running' }) };
    }
  }

  const controller = new AbortController();
  activeSyncController = controller;
  activeSyncType = syncType;
  const reportProgress = (progress: SyncProgress) => saveSyncProgress({ ...progress, dataSyncId: session.dataSyncId });

  const runningSync = (async (): Promise<SyncResult> => {
    const blockedReason = await canRunSync(syncType, trigger, dataSyncId);
    if (blockedReason) {
      bgLogger.info('Sync', `Sync aborted (${trigger}): ${blockedReason}`);
      return { ok: false, syncType, error: blockedReason };
    }

    if (controller.signal.aborted) {
      return { ok: false, syncType, error: 'Sync superseded' };
    }

    log.event('sync-started', { type: syncType, trigger });
    return syncType === 'quick'
      ? performQuickSync(trigger, controller.signal, reportProgress)
      : performFullSync(trigger, controller.signal, reportProgress);
  })().finally(async () => {
    await clearSyncProgress().catch((error) =>
      bgLogger.error('Sync', 'Failed to clear sync progress', error),
    );
    if (syncInFlight === runningSync) {
      syncInFlight = null;
      activeSyncType = null;
    }
    if (activeSyncController === controller) {
      activeSyncController = null;
    }
  });

  syncInFlight = runningSync;
  return { result: runningSync };
}
