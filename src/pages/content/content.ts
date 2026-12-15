import { loadAccountSnapshot } from '../../shared/storage';
import { profileSyncMetaKey, profileVideosKey } from '../../shared/storageSchemas/v2';
import * as v from 'valibot';
import { DataSyncIdSchema, DEFAULT_PLAYLIST_ID, SearchPanelVisibilitySchema } from '../../shared/schemas';
import { PageSessionInfoSchema, type PageSessionInfo } from '../../shared/pageSession';
import {
  SESSION_INFO_EVENT,
  SESSION_INFO_REQUEST_EVENT,
  LOG_EVENT,
  CONFIGURE_LOGGING_EVENT,
  MAIN_WORLD_READY_EVENT,
  REMOVE_CACHED_VIDEO_EVENT,
  MOVE_PLAYLIST_VIDEO_EVENT,
  MOVE_PLAYLIST_VIDEO_RESULT_EVENT,
  SET_SEARCH_PANEL_VISIBILITY_EVENT,
  dispatchDataViaPostMessage,
  emit,
  on,
} from '../../shared/bridge';
import type { BridgePayload, CacheStatus, SessionInfo, SessionReportResult, SyncMeta } from '../../shared/types';
import { logger, setConsoleDebugEnabled } from '../../shared/logger';
import { StorageAccessError, withStorageVersion } from '../../shared/storageAccess';
import { createLogEntry } from '../../shared/logFormatter';
import { resolvePageType } from '../../shared/pageRouter';
import type { TabDiagnosticsReply } from '../../shared/tabDiagnostics';
import { MOVE_ERROR_TOAST_ID, SYNC_DONE_TOAST_ID, SYNC_TOAST_ID, type ShowToastMessage } from '../../shared/toastMessage';
import { parseLogEventDetail, requestPageDiagnostics } from './tabDiagnostics';
import { initSupportLogging } from '../../shared/supportLogging';
import { createToastNotifier } from './toast';

setConsoleDebugEnabled(import.meta.env.MODE !== 'production');
const log = logger.withContext('Bridge');
const support = initSupportLogging('isolated', undefined, captureId => {
  emit(CONFIGURE_LOGGING_EVENT, { captureId });
});
const notifier = createToastNotifier();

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
let notificationsEnabled = false;

function showNotification(text: string, options?: ShowToastMessage['options']): void {
  if (notificationsEnabled) notifier?.show(text, options);
}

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
    const { videos, settings, searchPanelVisible, syncMeta, sessionInfo } = await loadAccountSnapshot(pageSession?.dataSyncId ?? null);

    if (dispatchId !== currentDispatchId) {
      log.event('bridge-superseded', { dispatch: dispatchId });
      return;
    }

    const matchingStoredRoute = pageSession?.dataSyncId && pageSession.dataSyncId === sessionInfo.dataSyncId
      && pageSession.sessionIndex === sessionInfo.sessionIndex;
    const session = getRoutedPageSession() ?? (matchingStoredRoute ? sessionInfo : null);
    const matchesOwner = !!session?.dataSyncId && session.sessionIndex != null;
    const matchesSource = matchesOwner && settings.playlistId === syncMeta.syncedPlaylistId;
    // Returning to Watch Later can keep showing this profile's previous playlist until Full Sync.
    const canOfferCache = matchesSource
      || (matchesOwner && settings.playlistId === DEFAULT_PLAYLIST_ID && videos.length > 0);
    const ownVideos = canOfferCache ? videos : [];
    const cacheStatus = !pageSession?.dataSyncId ? 'awaiting-session'
      : matchesSource ? deriveCacheStatus(session?.sessionIndex, syncMeta, ownVideos.length) : 'pending-sync';
    pageSettingsEnabled = !!pageSession?.dataSyncId && settings.enabled;
    notificationsEnabled = pageSettingsEnabled && settings.showNotifications;
    const payload: BridgePayload = {
      videos: ownVideos,
      settings,
      searchPanelVisible,
      cachePlaylistId: canOfferCache ? syncMeta.syncedPlaylistId : null,
      cachePlaylistEditable: canOfferCache ? syncMeta.syncedPlaylistEditable : undefined,
      cacheStatus,
      settingsAccountId: pageSession?.dataSyncId,
      cacheOwnerDataSyncId: session?.dataSyncId,
      cacheOwnerSessionIndex: session?.sessionIndex,
      cacheOwnerDelegatedSessionId: session?.delegatedSessionId,
      diagnosticDispatch: dispatchId,
    };

    if (lastKnownCacheStatus === 'pending-sync' && cacheStatus === 'ready') {
      notifier?.close(SYNC_TOAST_ID);
      showNotification('Watch Later synced. Refresh to view.', {
        duration: 6000,
        id: SYNC_DONE_TOAST_ID,
        showOnce: true,
      });
    } else if (!pageSettingsEnabled || lastKnownCacheStatus === 'pending-sync' && cacheStatus === 'synced-empty') {
      notifier?.close(SYNC_TOAST_ID);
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
  if (response?.status !== 'unchanged') {
    await dispatchBridgeData();
    if (pageSession !== observed) return;
  }
  const started = await requestOpportunisticSync();
  if (started && pageSession === observed && response?.status === 'transitioned' && lastKnownCacheStatus === 'pending-sync') {
    showNotification('Syncing Watch Later…', { duration: 15000, id: SYNC_TOAST_ID });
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
    notificationsEnabled = false;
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

const PlaylistVideoEventSchema = v.object({
  videoId: v.pipe(v.string(), v.minLength(1), v.maxLength(128)),
  dataSyncId: DataSyncIdSchema,
  playlistId: v.pipe(v.string(), v.minLength(1), v.maxLength(256)),
});

function listenForVideoRemovals(): void {
  on(REMOVE_CACHED_VIDEO_EVENT, async (rawData) => {
    const result = v.safeParse(PlaylistVideoEventSchema, rawData);
    const session = getRoutedPageSession();
    if (!result.success || session?.sessionIndex == null || result.output.dataSyncId !== session.dataSyncId) return;
    try {
      await chrome.runtime.sendMessage(withStorageVersion({ type: 'REMOVE_CACHED_VIDEO', ...result.output }));
    } catch (err) {
      logger.error('Failed to remove video from profile cache:', err);
    }
  });
}

function listenForPlaylistVideoMoves(): void {
  on(MOVE_PLAYLIST_VIDEO_EVENT, async (rawData) => {
    const result = v.safeParse(PlaylistVideoEventSchema, rawData);
    if (!result.success) {
      logger.warn('Ignored invalid move-to-archive event payload from page');
      return;
    }

    const { videoId, dataSyncId, playlistId } = result.output;
    const session = getRoutedPageSession();
    if (session?.sessionIndex == null || dataSyncId !== session.dataSyncId) {
      logger.warn('Rejected move-to-archive request due to YouTube session mismatch');
      notifier?.show('Could not move video: active account changed', { id: MOVE_ERROR_TOAST_ID });
      emit(MOVE_PLAYLIST_VIDEO_RESULT_EVENT, { videoId, ok: false });
      return;
    }

    try {
      const response: unknown = await chrome.runtime.sendMessage(
        withStorageVersion({ type: 'MOVE_PLAYLIST_VIDEO', videoId, dataSyncId, playlistId })
      );
      const ok = typeof response === 'object' && response !== null && 'ok' in response && response.ok === true;
      if (!ok) {
        const message = typeof response === 'object'
          && response !== null
          && 'error' in response
          && typeof response.error === 'string'
          && response.error
          ? response.error
          : 'Could not move video to playlist';
        logger.error('Failed to move video to playlist:', message);
        notifier?.show(message, { id: MOVE_ERROR_TOAST_ID });
      }
      emit(MOVE_PLAYLIST_VIDEO_RESULT_EVENT, { videoId, ok });
    } catch (err) {
      logger.error('Failed to move video to playlist:', err);
      notifier?.show('Could not move video to playlist', { id: MOVE_ERROR_TOAST_ID });
      emit(MOVE_PLAYLIST_VIDEO_RESULT_EVENT, { videoId, ok: false });
    }
  });
}

function listenForSearchPanelVisibility(): void {
  on(SET_SEARCH_PANEL_VISIBILITY_EVENT, async (rawData) => {
    const result = v.safeParse(SearchPanelVisibilitySchema, rawData);
    if (!result.success) return;
    try {
      await chrome.runtime.sendMessage(withStorageVersion({ type: 'SET_SEARCH_PANEL_VISIBILITY', payload: result.output }));
    } catch (err) {
      logger.error('Failed to save search panel visibility:', err);
    }
  });
}

// Opportunistic Sync: Signals the background script when the user actually looks at the tab.
// This compensates for missed background periodic syncs (e.g. if the tab was suspended).
async function requestOpportunisticSync(): Promise<boolean> {
  if (document.visibilityState !== 'visible' || !pageSettingsEnabled || !pageSession?.routingReady || !pageSession.dataSyncId) return false;
  try {
    const response: unknown = await chrome.runtime.sendMessage(withStorageVersion({
      type: 'OPPORTUNISTIC_SYNC', dataSyncId: pageSession.dataSyncId,
    }));
    return !!response && typeof response === 'object' && 'started' in response && response.started === true;
  } catch (error) {
    logger.debug('Opportunistic sync message failed (likely background suspended or disconnected)', error);
    return false;
  }
}

function initStorageBridgeSync(): void {
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local') return;

    const dataSyncId = pageSession?.dataSyncId;
    const cacheChanged = dataSyncId && (changes[profileVideosKey(dataSyncId)] || changes[profileSyncMetaKey(dataSyncId)]);
    if (changes.storageSchemaVersion || changes.storageMigration || changes.accountSettings || cacheChanged) {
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
      const { text, options }: ShowToastMessage = message;
      showNotification(text, options);
      sendResponse({ ok: notifier !== null });
      return false;
    }

    return false;
  });
}

listenForSessionInfo();
listenForLogs();
listenForVideoRemovals();
listenForPlaylistVideoMoves();
listenForSearchPanelVisibility();
initStorageBridgeSync();
listenForTabMessages();
// MAIN may have published before the isolated script could subscribe.
document.dispatchEvent(new CustomEvent(SESSION_INFO_REQUEST_EVENT));
if (!pageSession) void dispatchBridgeData();
