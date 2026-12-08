/** Sync execution pipeline: guard checks, quick/full performers, in-flight lock. */

import { syncWatchLaterFull, syncWatchLaterQuick, type SyncOptions } from './sync';
import {
  clearSyncProgress,
  loadLastOpportunisticAttemptTime,
  loadSessionInfo,
  loadSettings,
  loadSyncMeta,
  saveLastOpportunisticAttemptTime,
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
import { isNetworkSyncError, isTransientSyncError } from './syncErrorClassifier';
import { runAccountOperation } from './accountOperations';
import { logger } from '../../shared/logger';

const log = logger.withContext('Sync');
const OPPORTUNISTIC_COOLDOWN_MS = 5 * 60_000;

interface ActiveSync {
  id: string;
  type: SyncType;
  dataSyncId: string;
  controller: AbortController;
  finishing: boolean;
  result: Promise<SyncResult>;
}

let activeSync: ActiveSync | null = null;

/** Drain the active run before a mutation, optionally limited to a specific profile. */
export async function cancelActiveSync(dataSyncId?: string): Promise<void> {
  const sync = activeSync;
  if (!sync || (dataSyncId !== undefined && sync.dataSyncId !== dataSyncId)) return;
  if (!sync.finishing) sync.controller.abort();
  await sync.result;
}

/** Only the account and operation shown by the requesting UI may be stopped. */
export function cancelRequestedSync(dataSyncId: string, runId: string): Promise<boolean> {
  return runAccountOperation(async () => {
    const sync = activeSync;
    if (!sync || sync.id !== runId || sync.dataSyncId !== dataSyncId || sync.finishing) return false;
    sync.controller.abort('user');
    const outcome = await sync.result;
    return !outcome.ok && outcome.cancelled === true;
  });
}

function abortedSync(syncType: SyncType, signal: AbortSignal, error: string): SyncResult {
  return signal.reason === 'user'
    ? { ok: false, syncType, error: 'Sync cancelled', cancelled: true }
    : { ok: false, syncType, error };
}

function syncFailureMessage(error: unknown): string {
  if (isNetworkSyncError(error) && navigator.onLine === false) {
    return 'No internet connection.';
  }
  return error instanceof Error ? error.message : String(error);
}

function logSyncOutcome(trigger: string, syncType: SyncType, videoCount: number): void {
  bgLogger.info('Sync', `${trigger}: ${syncType} synced ${videoCount} videos`);
}

/** Check source and freshness under the same queue that claims a run. */
async function checkSyncStart(syncType: SyncType, trigger: string, { session, settings }: SyncOptions): Promise<string | null> {
  if (syncType === 'quick') {
    const meta = await loadSyncMeta(session.dataSyncId, settings.playlistId);
    if (settings.playlistId !== meta.syncedPlaylistId) {
      return 'Sync skipped: Playlist changed, full sync required';
    }
    if (trigger === 'tab-activation') {
      const now = Date.now();
      const lastSuccess = Math.max(meta.lastQuickSyncTime ?? 0, meta.lastFullSyncTime ?? 0);
      if (now - lastSuccess < Number(settings.syncInterval) * 60_000) return 'Sync cache is fresh';
      const lastAttempt = await loadLastOpportunisticAttemptTime(session.dataSyncId);
      if (lastAttempt !== null && now - lastAttempt < OPPORTUNISTIC_COOLDOWN_MS) return 'Sync cooldown is active';
      await saveLastOpportunisticAttemptTime(now, session.dataSyncId);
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

// Quick sync reports failures without scheduling retries.
async function performQuickSync(trigger: string, options: SyncOptions, reportProgress: (progress: SyncProgress) => Promise<void>): Promise<SyncResult> {
  const { signal } = options;
  try {
    if (signal.aborted) {
      return abortedSync('quick', signal, 'Sync superseded');
    }
    const outcome = await syncWatchLaterQuick(reportProgress, options);
    if (signal.aborted) {
      return abortedSync('quick', signal, 'Sync superseded');
    }
    logSyncOutcome(trigger, 'quick', outcome.totalCached);
    return { ok: true, syncType: 'quick', freshCount: outcome.freshCount, totalCached: outcome.totalCached };
  } catch (error) {
    if (signal.aborted) {
      return abortedSync('quick', signal, 'Sync aborted');
    }
    bgLogger.error('Sync', `${trigger}: quick sync FAILED`, error);
    return { ok: false, syncType: 'quick', error: syncFailureMessage(error) };
  }
}

async function recordFullSyncFailure(isTransient: boolean, dataSyncId: string, playlistId: string): Promise<void> {
  const meta = await loadSyncMeta(dataSyncId, playlistId);

  if (!isTransient) {
    // Type 3 (Fatal): Abort any pending retry sequence and reset failure count
    if ((meta.fullSyncFailureCount ?? 0) > 0) {
      await saveSyncMeta({
        ...meta,
        fullSyncFailureCount: 0,
      }, dataSyncId);
    }
    await clearFullSyncRetryAlarm(dataSyncId);
    return;
  }

  const newCount = (meta.fullSyncFailureCount ?? 0) + 1;

  if (newCount > MAX_TRANSIENT_RETRIES) {
    // Retry budget exhausted: reset failure count for next 24h cycle, clear retry alarm
    await saveSyncMeta({
      ...meta,
      fullSyncFailureCount: 0,
    }, dataSyncId);
    await clearFullSyncRetryAlarm(dataSyncId);
    bgLogger.info('Sync', 'Transient retry budget exhausted. Waiting for next scheduled full sync cycle.');
    return;
  }

  await saveSyncMeta({
    ...meta,
    fullSyncFailureCount: newCount,
  }, dataSyncId);
  await scheduleFullSyncRetry(dataSyncId, newCount);
}

async function performFullSync(trigger: string, options: SyncOptions, reportProgress: (progress: SyncProgress) => Promise<void>): Promise<SyncResult> {
  const { signal, settings, session } = options;
  try {
    if (signal.aborted) {
      return abortedSync('full', signal, 'Sync superseded');
    }
    const outcome = await syncWatchLaterFull(settings.maxVideos, reportProgress, options);
    if (signal.aborted) {
      return abortedSync('full', signal, 'Sync superseded');
    }
    await clearFullSyncRetryAlarm(session.dataSyncId).catch(error => {
      bgLogger.error('Alarms', 'Could not clear the retry alarm after a successful full sync', error);
    });
    logSyncOutcome(trigger, 'full', outcome.videoCount);
    return { ok: true, syncType: 'full', videoCount: outcome.videoCount };
  } catch (error) {
    if (signal.aborted) {
      return abortedSync('full', signal, 'Sync aborted');
    }
    const isTransient = isTransientSyncError(error);
    const message = syncFailureMessage(error);
    await recordFullSyncFailure(isTransient, session.dataSyncId, settings.playlistId).catch((err) =>
      bgLogger.error('Sync', 'Failed to record full sync failure', err),
    );
    bgLogger.error(
      'Sync',
      `${trigger}: full sync FAILED (${isTransient ? 'transient' : 'fatal'})`,
      error,
    );
    return { ok: false, syncType: 'full', error: message };
  }
}

async function rescheduleAfterSync(syncType: SyncType, dataSyncId: string, playlistId: string): Promise<void> {
  const session = await loadSessionInfo();
  if (session.dataSyncId !== dataSyncId) return;
  const settings = await loadSettings();
  if (!settings.enabled || settings.playlistId !== playlistId) return;

  const meta = await loadSyncMeta(dataSyncId, playlistId);
  if (syncType === 'full') {
    await setupFullSyncAlarm(dataSyncId, settings, meta, true).catch(error => {
      bgLogger.error('Alarms', 'Could not schedule the next full sync after a successful full sync', error);
    });
  }
  await setupQuickSyncAlarm(dataSyncId, settings, meta);
}

export async function runSingleSync(
  syncType: SyncType,
  trigger: string,
  dataSyncId?: string,
  runId?: string,
): Promise<SyncResult> {
  const { result } = await runAccountOperation(() => startSync(syncType, trigger, dataSyncId, runId));
  return result;
}

/** Return the completion in an object so the account queue owns only startup. */
export async function startSync(
  syncType: SyncType,
  trigger: string,
  dataSyncId?: string,
  runId: string = crypto.randomUUID(),
): Promise<{ result: Promise<SyncResult>; started?: true }> {
  const session = await loadSessionInfo();
  if (dataSyncId !== undefined && dataSyncId !== session.dataSyncId) {
    return { result: Promise.resolve({ ok: false, syncType, error: 'Sync skipped: Switch to this YouTube account first' }) };
  }
  const settings = await loadSettings();
  if (!settings.enabled) {
    return { result: Promise.resolve({ ok: false, syncType, error: 'Extension is disabled' }) };
  }
  const sessionBlockReason = getSessionSyncBlockReason(session);
  if (sessionBlockReason || !session.dataSyncId) {
    const reason = sessionBlockReason ?? 'Please open or refresh YouTube to identify this account.';
    return { result: Promise.resolve({ ok: false, syncType, error: `Sync aborted: ${reason}` }) };
  }
  if (activeSync) {
    // Full sync is a superset of quick sync — preempt the in-flight quick sync
    // instead of silently dropping the full sync due to the execution lock.
    if (syncType === 'full' && activeSync.type === 'quick') {
      bgLogger.info('Sync', `Full sync (${trigger}) preempting in-flight quick sync`);
      // RULE EXCEPTION: Preempted quick sync was intentionally aborted; its rejection is handled by its own runner.
      await cancelActiveSync().catch(() => {});
    } else {
      return { result: Promise.resolve({ ok: false, syncType, error: 'Another sync is already running' }) };
    }
  }

  const controller = new AbortController();
  const options = { signal: controller.signal, session: { ...session, dataSyncId: session.dataSyncId }, settings };
  const blockedReason = await checkSyncStart(syncType, trigger, options);
  if (blockedReason) {
    bgLogger.debug('Sync', `Sync skipped (${trigger}): ${blockedReason}`);
    return { result: Promise.resolve({ ok: false, syncType, error: blockedReason }) };
  }
  const reportProgress = (progress: SyncProgress) => {
    if (progress.phase === 'saving') run.finishing = true;
    return saveSyncProgress({ ...progress, runId, dataSyncId: session.dataSyncId });
  };

  log.event('sync-started', { type: syncType, trigger });
  const runningSync = Promise.resolve().then(() => syncType === 'quick'
    ? performQuickSync(trigger, options, reportProgress)
    : performFullSync(trigger, options, reportProgress)).then(outcome => {
    log.event('sync-finished', { type: syncType, trigger, ok: outcome.ok, ...(outcome.ok ? {} : { reason: outcome.error }) });
    return outcome;
  }).finally(async () => {
    await clearSyncProgress().catch((error) =>
      bgLogger.error('Sync', 'Failed to clear sync progress', error),
    );
    activeSync = null;
  });

  const run: ActiveSync = { id: runId, type: syncType, dataSyncId: session.dataSyncId, controller, finishing: false, result: runningSync };
  activeSync = run;

  // Account operations can await the run itself. Queue alarm updates only from caller-facing completion.
  const result = runningSync.then(async outcome => {
    if (outcome.ok && (syncType === 'full' || trigger === 'tab-activation')) {
      await runAccountOperation(() => rescheduleAfterSync(syncType, run.dataSyncId, settings.playlistId)).catch(error => {
        bgLogger.error('Alarms', 'Could not reconcile periodic alarms after sync', error);
      });
    }
    return outcome;
  });
  return { result, started: true };
}
