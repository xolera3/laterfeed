import { loadAccountSnapshot } from '../../shared/storage';
import * as v from 'valibot';
import { DataSyncIdSchema } from '../../shared/schemas';
import { PageSessionInfoSchema, type PageSessionInfo } from '../../shared/pageSession';
import {
  SESSION_INFO_EVENT,
  LOG_EVENT,
  CONFIGURE_LOGGING_EVENT,
  TOAST_EVENT,
  CLOSE_TOAST_EVENT,
  MAIN_WORLD_READY_EVENT,
  REMOVE_CACHED_VIDEO_EVENT,
  dispatchDataViaPostMessage,
  emit,
  on,
} from '../../shared/bridge';
import type { BridgePayload, CacheStatus, SessionInfo, SessionReportResult, SyncMeta } from '../../shared/types';
import { logger } from '../../shared/logger';
import { StorageAccessError, withStorageVersion } from '../../shared/storageAccess';
import { createLogEntry } from '../../shared/logFormatter';
import { resolvePageType } from '../../shared/pageRouter';
import type { TabDiagnosticsReply } from '../../shared/tabDiagnostics';
import { parseLogEventDetail, requestPageDiagnostics } from './tabDiagnostics';
import { initSupportLogging } from '../../shared/supportLogging';

const log = logger.withContext('Bridge');
const support = initSupportLogging('isolated', undefined, captureId => {
  emit(CONFIGURE_LOGGING_EVENT, { captureId });
});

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
let pendingBridgePayload: { data: BridgePayload; dispatch: number } | null = null;
let mainWorldReady = false;
let pageSession: PageSessionInfo | null = null;
let pageSettingsEnabled = false;

document.addEventListener(MAIN_WORLD_READY_EVENT, () => {
  support.configurePage();
  mainWorldReady = true;
  if (pendingBridgePayload) {
    dispatchDataViaPostMessage(pendingBridgePayload.data);
    log.event('bridge-posted', { dispatch: pendingBridgePayload.dispatch, offeredCount: pendingBridgePayload.data.videos.length });
    pendingBridgePayload = null;
  }
}, { once: true });

async function dispatchBridgeData(): Promise<void> {
  const dispatchId = ++currentDispatchId;
  try {
    const { videos, settings, sessionInfo, syncMeta } = await loadAccountSnapshot(pageSession?.dataSyncId ?? null);

    if (dispatchId !== currentDispatchId) {
      log.event('bridge-superseded', { dispatch: dispatchId });
      return;
    }

    const matchesOwner = !!pageSession?.dataSyncId && pageSession.dataSyncId === sessionInfo.dataSyncId;
    const matchesSource = matchesOwner && settings.playlistId === syncMeta.syncedPlaylistId;
    const ownVideos = matchesSource ? videos : [];
    const cacheStatus = !pageSession?.dataSyncId ? 'awaiting-session'
      : matchesSource ? deriveCacheStatus(pageSession.sessionIndex, syncMeta, ownVideos.length) : 'pending-sync';
    pageSettingsEnabled = !!pageSession?.dataSyncId && settings.enabled;
    const payload: BridgePayload = {
      videos: ownVideos,
      settings,
      cacheStatus,
      settingsAccountId: pageSession?.dataSyncId,
      cacheOwnerDataSyncId: sessionInfo.dataSyncId,
      cacheOwnerSessionIndex: sessionInfo.sessionIndex,
      cacheOwnerDelegatedSessionId: sessionInfo.delegatedSessionId,
      diagnosticDispatch: dispatchId,
    };

    if (pageSettingsEnabled && lastKnownCacheStatus === 'pending-sync' && cacheStatus === 'ready') {
      emitCloseToast('ytwl-sync');
      emitToast('LaterFeed: Watch Later synced. Refresh to view.', {
        duration: 6000,
        id: 'ytwl-sync-done',
        showOnce: true,
      });
    } else if (!pageSettingsEnabled || lastKnownCacheStatus === 'pending-sync' && cacheStatus === 'synced-empty') {
      emitCloseToast('ytwl-sync');
    }
    lastKnownCacheStatus = cacheStatus;

    const isDatasetReady = document.documentElement.dataset.ytwlMainReady === 'true';
    log.event('bridge-prepared', { dispatch: dispatchId, storedCount: videos.length, offeredCount: ownVideos.length,
      ownerMatch: matchesOwner, sourceMatch: matchesSource, cacheStatus, datasetReady: isDatasetReady, eventReady: mainWorldReady });
    if (isDatasetReady || mainWorldReady) {
      mainWorldReady = true;
      dispatchDataViaPostMessage(payload);
      log.event('bridge-posted', { dispatch: dispatchId, offeredCount: ownVideos.length });
    } else {
      pendingBridgePayload = { data: payload, dispatch: dispatchId };
      log.event('bridge-queued', { dispatch: dispatchId, offeredCount: ownVideos.length });
    }
  } catch (err) {
    if (dispatchId !== currentDispatchId) return;
    logger.error('Failed to load cache or dispatch bridge data:', err);
    if (err instanceof StorageAccessError) return;
    chrome.runtime.sendMessage(withStorageVersion({
      type: 'APPEND_LOG',
      payload: createLogEntry('ContentScript', 'error', 'Bridge dispatch failed:', err),
    })).catch(() => { /* The bridge failure is already reported locally. */ });
  }
}

// ---------------------------------------------------------------------------
// Session info — passive sensor reporting to background coordinator
// ---------------------------------------------------------------------------

function getRoutedPageSession(): SessionInfo | null {
  if (!pageSession) return null;
  const { routingReady, ...session } = pageSession;
  return routingReady ? session : null;
}

async function reportPageSession(): Promise<void> {
  const observed = pageSession;
  const session = getRoutedPageSession();
  if (!session || document.visibilityState !== 'visible') return;
  const response = (await chrome.runtime.sendMessage(withStorageVersion({
    type: 'REPORT_SESSION',
    payload: session,
  })).catch((err) => {
    logger.warn('Failed to report session to background:', err);
    return null;
  })) as SessionReportResult | null;
  if (pageSession !== observed) return;
  await dispatchBridgeData();
  checkOpportunisticSync();
  if (response?.status === 'transitioned' && pageSettingsEnabled) {
    emitToast('LaterFeed: Syncing Watch Later…', { duration: 15000, id: 'ytwl-sync' });
  }
}

function listenForSessionInfo(): void {
  on(SESSION_INFO_EVENT, async (rawData) => {
    if (typeof chrome !== 'undefined' && chrome.extension?.inIncognitoContext) return;
    const result = v.safeParse(PageSessionInfoSchema, rawData);
    if (!result.success) {
      logger.warn('Received invalid session info from page:', result.issues);
      return;
    }
    pageSession = result.output;
    pageSettingsEnabled = false;
    // Invalidates pending reads before any report awaits a privileged transition.
    currentDispatchId += 1;
    pendingBridgePayload = null;
    // Known profile preferences/cache can reach bootstrap before the worker replies.
    // A first migration has no identified cache owner, so it still stays native.
    const session = pageSession;
    await dispatchBridgeData();
    if (pageSession === session && document.visibilityState === 'visible') await reportPageSession();
  });
}

function listenForLogs(): void {
  document.addEventListener(LOG_EVENT, (event) => {
    const detail: unknown = (event as CustomEvent<unknown>).detail;
    const payload = parseLogEventDetail(detail);
    if (!payload) {
      logger.warn('Dropped invalid or oversized page log event.');
      return;
    }

    if ('kind' in payload) {
      support.forwardPage(payload.entry, payload.captureId);
      return;
    }

    chrome.runtime.sendMessage(withStorageVersion({ type: 'APPEND_LOG', payload })).catch((err) => {
      logger.debug('Failed to forward log event to background', err);
    });
  });
}

const CachedRemovalSchema = v.object({
  videoId: v.pipe(v.string(), v.minLength(1), v.maxLength(128)),
  dataSyncId: DataSyncIdSchema,
  playlistId: v.pipe(v.string(), v.minLength(1), v.maxLength(256)),
});

function listenForVideoRemovals(): void {
  on(REMOVE_CACHED_VIDEO_EVENT, async (rawData) => {
    const result = v.safeParse(CachedRemovalSchema, rawData);
    if (!result.success || result.output.dataSyncId !== pageSession?.dataSyncId) return;
    try {
      await chrome.runtime.sendMessage(withStorageVersion({ type: 'REMOVE_CACHED_VIDEO', ...result.output }));
    } catch (err) {
      logger.error('Failed to remove video from profile cache:', err);
    }
  });
}

// Opportunistic Sync: Signals the background script when the user actually looks at the tab.
// This compensates for missed background periodic syncs (e.g. if the tab was suspended).
function checkOpportunisticSync(): void {
  if (document.visibilityState === 'visible' && pageSettingsEnabled && pageSession?.routingReady && pageSession.dataSyncId) {
    chrome.runtime.sendMessage(withStorageVersion({ type: 'OPPORTUNISTIC_SYNC', dataSyncId: pageSession.dataSyncId })).catch((err) => {
      logger.debug('Opportunistic sync message failed (likely background suspended or disconnected)', err);
    });
  }
}

function initStorageBridgeSync(): void {
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local') return;

    if (changes.storageSchemaVersion || changes.storageMigration || changes.settings || changes.accountSettings || changes.sessionInfo || changes.cachedVideos || changes.syncMeta) {
      void dispatchBridgeData();
    }
  });
}

function listenForTabMessages(): void {
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === 'GET_ACCOUNT_SESSION') {
      sendResponse(getRoutedPageSession());
      return false;
    }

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
listenForTabMessages();
void dispatchBridgeData();
