import {
  loadCachedVideos,
  loadSessionInfo,
  loadSettings,
  loadSyncMeta,
  removeCachedVideo,
} from '../../shared/storage';
import * as v from 'valibot';
import { SessionInfoSchema } from '../../shared/schemas';
import {
  SESSION_INFO_EVENT,
  LOG_EVENT,
  TOAST_EVENT,
  CLOSE_TOAST_EVENT,
  MAIN_WORLD_READY_EVENT,
  REMOVE_CACHED_VIDEO_EVENT,
  dispatchDataViaPostMessage,
  emit,
  on,
} from '../../shared/bridge';
import type { BridgePayload, CacheStatus, SessionReportResult, SyncMeta } from '../../shared/types';
import { logger } from '../../shared/logger';
import { createLogEntry } from '../../shared/logFormatter';
import { resolvePageType } from '../../shared/pageRouter';
import type { TabDiagnosticsReply } from '../../shared/tabDiagnostics';
import { parseLogEventDetail, requestPageDiagnostics } from './tabDiagnostics';

// ---------------------------------------------------------------------------
// Toast helper for isolated world callers
// ---------------------------------------------------------------------------

/**
 * Triggers a YouTube-native Toast from the isolated content script context.
 *
 * Because ytd-app.resolveCommand is only accessible in the MAIN world,
 * this emits a TOAST_EVENT that mainWorld.iife.ts listens for and relays.
 *
 * @example
 * emitToast('Watch Later is syncing your playlist…', { duration: 8000 });
 */
export function emitToast(text: string, options?: { duration?: number; replace?: boolean; id?: string; showOnce?: boolean }): void {
  emit(TOAST_EVENT, { text, options });
}

/**
 * Closes a toast by its unique ID from the isolated content script context.
 *
 * @example
 * emitCloseToast('my-long-running-sync');
 */
export function emitCloseToast(id?: string): void {
  emit(CLOSE_TOAST_EVENT, { id });
}

// ---------------------------------------------------------------------------
// CacheStatus derivation
// ---------------------------------------------------------------------------

/**
 * Derives the current cache readiness state from authoritative storage data.
 * This value is recomputed on every page load — it is never stored directly.
 *
 * Rules (evaluated in order):
 * 1. No session → awaiting first YouTube visit to extract credentials.
 * 2. Session exists but no sync timestamp → sync is pending (fresh install or post-switch).
 * 3. Sync has run, but cache is empty → WL playlist is genuinely empty.
 * 4. Cache has videos → ready to inject.
 */
function deriveCacheStatus(
  sessionIndex: number | null | undefined,
  syncMeta: SyncMeta,
  videoCount: number,
): CacheStatus {
  if (sessionIndex == null) return 'awaiting-session';
  const everSynced = !!(syncMeta.lastQuickSyncTime ?? syncMeta.lastFullSyncTime);
  if (!everSynced) return 'pending-sync';
  return videoCount > 0 ? 'ready' : 'synced-empty';
}

// ---------------------------------------------------------------------------
// Bridge dispatch
// ---------------------------------------------------------------------------

let lastKnownCacheStatus: CacheStatus | 'unknown' = 'unknown';
let currentDispatchId = 0;
let pendingBridgePayload: BridgePayload | null = null;
let mainWorldReady = false;

document.addEventListener(MAIN_WORLD_READY_EVENT, () => {
  logger.debug('[Bridge] MAIN_WORLD_READY_EVENT received in isolated world.');
  mainWorldReady = true;
  if (pendingBridgePayload) {
    logger.debug('[Bridge] Flushing pending bridge payload via postMessage.');
    dispatchDataViaPostMessage(pendingBridgePayload);
    pendingBridgePayload = null;
  }
}, { once: true });

async function dispatchBridgeData(): Promise<void> {
  const dispatchId = ++currentDispatchId;
  try {
    const [videos, settings, sessionInfo, syncMeta] = await Promise.all([
      loadCachedVideos(),
      loadSettings(),
      loadSessionInfo(),
      loadSyncMeta(),
    ]);

    if (dispatchId !== currentDispatchId) return;

    const cacheStatus = deriveCacheStatus(sessionInfo.sessionIndex, syncMeta, videos.length);
    const payload: BridgePayload = {
      videos,
      settings,
      cacheStatus,
      cacheOwnerSessionIndex: sessionInfo.sessionIndex,
      cacheOwnerDelegatedSessionId: sessionInfo.delegatedSessionId,
    };

    if (lastKnownCacheStatus === 'pending-sync' && cacheStatus === 'ready') {
      emitCloseToast('ytwl-sync');
      emitToast('LaterFeed: Watch Later synced. Refresh to view.', {
        duration: 6000,
        id: 'ytwl-sync-done',
        showOnce: true,
      });
    } else if (lastKnownCacheStatus === 'pending-sync' && cacheStatus === 'synced-empty') {
      emitCloseToast('ytwl-sync');
    }
    lastKnownCacheStatus = cacheStatus;

    // TODO(debug): Re-evaluate this diagnostic logging once the root cause of 
    // the bridge timeout is confirmed (DOM wiping vs MV3 proxying).
    const isDatasetReady = document.documentElement.dataset.ytwlMainReady === 'true';
    if (isDatasetReady || mainWorldReady) {
      logger.debug(`[Bridge] Dispatching payload immediately. datasetReady=${isDatasetReady}, mainWorldReady=${mainWorldReady}`);
      mainWorldReady = true;
      dispatchDataViaPostMessage(payload);
    } else {
      logger.debug(`[Bridge] mainWorld not ready. Queueing payload... dataset:`, JSON.stringify(document.documentElement.dataset));
      pendingBridgePayload = payload;
    }

    logger.log(`Bridge dispatched: ${videos.length} videos, cacheStatus=${cacheStatus}`);
  } catch (err) {
    if (dispatchId !== currentDispatchId) return;
    logger.error('Failed to load cache or dispatch bridge data:', err);
    chrome.runtime.sendMessage({
      type: 'APPEND_LOG',
      payload: createLogEntry('ContentScript', 'error', 'Bridge dispatch failed:', err),
    }).catch(() => { });
  }
}

// ---------------------------------------------------------------------------
// Session info — passive sensor reporting to background coordinator
// ---------------------------------------------------------------------------

function listenForSessionInfo(): void {
  on(
    SESSION_INFO_EVENT,
    async (rawData) => {
      if (typeof chrome !== 'undefined' && chrome.extension?.inIncognitoContext) {
        return;
      }

      const sessionResult = v.safeParse(SessionInfoSchema, rawData);
      if (!sessionResult.success) {
        logger.warn('Received invalid session info from page:', sessionResult.issues);
        return;
      }

      const response = (await chrome.runtime.sendMessage({
        type: 'REPORT_SESSION',
        payload: sessionResult.output,
      }).catch((err) => {
        logger.warn('Failed to report session to background:', err);
        return null;
      })) as SessionReportResult | null;

      if (response?.status === 'transitioned') {
        emitToast('LaterFeed: Syncing Watch Later…', { duration: 15000, id: 'ytwl-sync' });
      }
    },
    { once: true },
  );
}

function listenForLogs(): void {
  document.addEventListener(LOG_EVENT, (event) => {
    const detail: unknown = (event as CustomEvent<unknown>).detail;
    const payload = parseLogEventDetail(detail);
    if (!payload) {
      logger.warn('Dropped invalid or oversized page log event.');
      return;
    }

    chrome.runtime.sendMessage({ type: 'APPEND_LOG', payload }).catch((err) => {
      logger.debug('Failed to forward log event to background', err);
    });
  });
}

function listenForVideoRemovals(): void {
  on<{ videoId: string }>(REMOVE_CACHED_VIDEO_EVENT, async ({ videoId }) => {
    if (!videoId || typeof videoId !== 'string') return;
    try {
      const removed = await removeCachedVideo(videoId);
      if (removed) {
        logger.info(`[ContentScript] Removed video ${videoId} from persistent storage.`);
      }
    } catch (err) {
      logger.error(`[ContentScript] Failed to remove video ${videoId} from storage:`, err);
    }
  });
}

// Opportunistic Sync: Signals the background script when the user actually looks at the tab.
// This compensates for missed background periodic syncs (e.g. if the tab was suspended).
function checkOpportunisticSync(): void {
  if (document.visibilityState === 'visible') {
    chrome.runtime.sendMessage({ type: 'OPPORTUNISTIC_SYNC' }).catch((err) => {
      logger.debug('Opportunistic sync message failed (likely background suspended or disconnected)', err);
    });
  }
}

function initOpportunisticSync(): void {
  checkOpportunisticSync();
  document.addEventListener('visibilitychange', checkOpportunisticSync);
}

function initStorageBridgeSync(): void {
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local') return;

    if (changes.settings || changes.cachedVideos || changes.sessionIndex || changes.delegatedSessionId || changes.syncMeta) {
      void dispatchBridgeData();
    }
  });
}

function listenForTabMessages(): void {
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === 'GET_TAB_DIAGNOSTICS') {
      void (async () => {
        try {
          const page = await requestPageDiagnostics();
          const payload: TabDiagnosticsReply = {
            pageType: resolvePageType(window.location.pathname),
            viewport: `${window.innerWidth}x${window.innerHeight}`,
            mainWorldReady: document.documentElement.dataset.ytwlMainReady === 'true',
            hasGridRenderer: !!document.querySelector('ytd-rich-grid-renderer'),
            page,
          };
          sendResponse(payload);
        } catch (error) {
          logger.error('Failed to collect tab diagnostics:', error);
          sendResponse({
            pageType: resolvePageType(window.location.pathname),
            viewport: `${window.innerWidth}x${window.innerHeight}`,
            mainWorldReady: document.documentElement.dataset.ytwlMainReady === 'true',
            hasGridRenderer: !!document.querySelector('ytd-rich-grid-renderer'),
            page: { status: 'error' },
          } satisfies TabDiagnosticsReply);
        }
      })().catch(error => {
        // Also owns failures from response delivery or the recovery snapshot itself.
        logger.error('Failed to respond to tab diagnostics:', error);
      });
      return true;
    }

    if (message?.type === 'SHOW_TOAST' && typeof message.text === 'string') {
      emitToast(message.text, message.options);
      sendResponse?.({ ok: true });
      return false;
    }

    if (message?.type === 'CLOSE_TOAST' && typeof message.id === 'string') {
      emitCloseToast(message.id);
      sendResponse?.({ ok: true });
      return false;
    }

    return false;
  });
}

listenForSessionInfo();
listenForLogs();
listenForVideoRemovals();
initStorageBridgeSync();
initOpportunisticSync();
listenForTabMessages();
void dispatchBridgeData();
