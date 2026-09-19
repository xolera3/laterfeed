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
import { getSessionSyncBlockReason } from '../../shared/session';
import { bgLogger } from './backgroundLogger';
import { setupFullSyncAlarm, setupQuickSyncAlarm } from './alarms';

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
async function canRunSync(syncType: SyncType, trigger: string): Promise<string | null> {
  const settings = await loadSettings();
  if (!settings.enabled) return 'Extension is disabled';

  const sessionInfo = await loadSessionInfo();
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

async function performQuickSync(trigger: string, signal: AbortSignal): Promise<SyncResult> {
  try {
    if (signal.aborted) {
      return { ok: false, syncType: 'quick', error: 'Sync superseded' };
    }
    const outcome = await syncWatchLaterQuick(saveSyncProgress, { signal });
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

async function recordFullSyncFailure(): Promise<void> {
  const meta = await loadSyncMeta();
  await saveSyncMeta({
    ...meta,
    fullSyncFailureCount: (meta.fullSyncFailureCount ?? 0) + 1,
  });
  await setupFullSyncAlarm();
}

async function performFullSync(trigger: string, signal: AbortSignal): Promise<SyncResult> {
  try {
    if (signal.aborted) {
      return { ok: false, syncType: 'full', error: 'Sync superseded' };
    }
    const settings = await loadSettings();
    const outcome = await syncWatchLaterFull(settings.maxVideos, saveSyncProgress, { signal });
    if (signal.aborted) {
      return { ok: false, syncType: 'full', error: 'Sync superseded' };
    }
    await setupFullSyncAlarm();
    await setupQuickSyncAlarm({ immediate: false });
    logSyncOutcome(trigger, 'full', outcome.videoCount);
    return { ok: true, syncType: 'full', videoCount: outcome.videoCount };
  } catch (error) {
    if (signal.aborted) {
      return { ok: false, syncType: 'full', error: 'Sync aborted' };
    }
    await recordFullSyncFailure().catch((err) =>
      bgLogger.error('Sync', 'Failed to record full sync failure', err),
    );
    bgLogger.error('Sync', `${trigger}: full sync FAILED`, error);
    return { ok: false, syncType: 'full', error: errorToMessage(error) };
  }
}

export async function runSingleSync(
  syncType: SyncType,
  trigger: string,
): Promise<SyncResult> {
  if (syncInFlight) {
    // Full sync is a superset of quick sync — preempt the in-flight quick sync
    // instead of silently dropping the full sync due to the execution lock.
    if (syncType === 'full' && activeSyncType === 'quick') {
      bgLogger.info('Sync', `Full sync (${trigger}) preempting in-flight quick sync`);
      activeSyncController?.abort();
      await syncInFlight.catch(() => {});
    } else {
      return { ok: false, syncType, error: 'Another sync is already running' };
    }
  }

  const controller = new AbortController();
  activeSyncController = controller;
  activeSyncType = syncType;

  const runningSync = (async (): Promise<SyncResult> => {
    const blockedReason = await canRunSync(syncType, trigger);
    if (blockedReason) {
      bgLogger.info('Sync', `Sync aborted (${trigger}): ${blockedReason}`);
      return { ok: false, syncType, error: blockedReason };
    }

    if (controller.signal.aborted) {
      return { ok: false, syncType, error: 'Sync superseded' };
    }

    return syncType === 'quick'
      ? performQuickSync(trigger, controller.signal)
      : performFullSync(trigger, controller.signal);
  })().finally(() => {
    if (syncInFlight === runningSync) {
      syncInFlight = null;
      activeSyncType = null;
    }
    if (activeSyncController === controller) {
      activeSyncController = null;
    }
    clearSyncProgress().catch((error) =>
      bgLogger.error('Sync', 'Failed to clear sync progress', error),
    );
  });

  syncInFlight = runningSync;
  return runningSync;
}
