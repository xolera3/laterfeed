/**
 * MAIN world content script — intercepts YouTube's feed data to inject Watch Later videos.
 *
 * Three-tier interception strategy (all operate via in-place mutation):
 *   1. ytInitialData getter/setter  — advisory early patch on cold load (best-effort)
 *   2. onYtPageDataFetched hook     — authoritative gate: defers Polymer rendering on cold load
 *                                     until bridgeData arrives (up to BRIDGE_WAIT_TIMEOUT_MS)
 *   3. onYtActionBoundListener_ hook — infinite scroll continuations
 *
 * Page-aware: injection only runs on pages listed in pageRouter (currently homepage only).
 */

import { LOG_EVENT, EXPERIMENTS_REQUEST_EVENT, EXPERIMENTS_RESPONSE_EVENT, TOAST_EVENT, CLOSE_TOAST_EVENT, REMOVE_CACHED_VIDEO_EVENT, on, emit, listenForDataViaPostMessage, MAIN_WORLD_READY_EVENT } from '../../shared/bridge';

import { resolvePageType, isActivePage } from '../../shared/pageRouter';
import type { BridgePayload, YtWindow, YtdAppElement, PageDataDetail, YtActionEvent, YtPageType, YtFeedItem } from '../../shared/types';
import { toast, closeToast } from '../../adapters/youtube/notifier';
import type { ToastOptions } from '../../adapters/youtube/notifier';
import { logger } from '../../shared/logger';
import { initSessionTracking } from './dispatchSessionInfo';
import { initYtEventDebugger } from './eventDebugger';
import { initYtExperimentDebugger } from './experimentDebugger';
import { modifyResponseData, modifyFeedItemsFromContinuation, populateSyntheticFullFeedContinuation } from './feedModifier';
import { FeedSessionManager } from './FeedSessionManager';
import { benchmarkBridgeData, startFeedBenchmark } from './feedBenchmark';
import { CustomHorizontalRow } from './CustomHorizontalRow';
import { acceptPageBridgeData } from './pageBridgeData';

import { createLogEntry } from '../../shared/logFormatter';

function logAndBridge(level: 'warn' | 'error', message: string, detail?: unknown): void {
  if (detail !== undefined) {
    logger[level](message, detail);
  } else {
    logger[level](message);
  }
  emit(LOG_EVENT, createLogEntry('MainWorld', level, message, ...(detail !== undefined ? [detail] : [])));
}

// ---------------------------------------------------------------------------
// Module State
// ---------------------------------------------------------------------------

const win = window as unknown as YtWindow;

let currentPage: YtPageType = resolvePageType(window.location.pathname);
let bridgeData: BridgePayload | null = null;
let rawInitialData: unknown = null;
let patchedInitialData: unknown = null;

// Deferral gate state — used by hookPageDataFetched on cold load.
const BRIDGE_WAIT_TIMEOUT_MS = 100;
let bridgeDataResolve: (() => void) | null = null;
let bridgeDataPromise: Promise<void> | null = null;

const sessionManager = new FeedSessionManager();
const benchmark = __DEV__ ? startFeedBenchmark(() => ({
  configuredEnabled: bridgeData?.settings.enabled ?? null,
  displayMode: bridgeData?.settings.displayMode ?? null,
  cachedVideos: bridgeData?.videos.length ?? null,
})) : null;
const getModifyContext = () => ({
  bridgeData: __DEV__ ? benchmarkBridgeData(bridgeData, benchmark) : bridgeData,
  currentPage,
  feedSession: sessionManager,
  captureFirstRow: (items: YtFeedItem[]) => customRow.captureFeed(items),
});
const customRow = new CustomHorizontalRow(getModifyContext);

// ---------------------------------------------------------------------------
// On-demand Diagnostics Handler
// ---------------------------------------------------------------------------

function initDiagnosticsHandler(): void {
  on(EXPERIMENTS_REQUEST_EVENT, () => {
    try {
      const rawFlags = win?.ytcfg?.get?.('EXPERIMENT_FLAGS');
      const filtered: Record<string, boolean | number | string> = {};
      if (rawFlags && typeof rawFlags === 'object' && !Array.isArray(rawFlags)) {
        for (const [key, value] of Object.entries(rawFlags)) {
          if (key.startsWith('kevlar_') || key.startsWith('web_') || key.startsWith('rich_grid_')) {
            if (typeof value === 'boolean' || typeof value === 'number' || typeof value === 'string') {
              filtered[key] = value;
            }
          }
        }
      }
      emit(EXPERIMENTS_RESPONSE_EVENT, filtered);
    } catch (error) {
      logAndBridge('warn', 'Failed to retrieve EXPERIMENT_FLAGS on demand', error);
      emit(EXPERIMENTS_RESPONSE_EVENT, {});
    }
  });
}

// ---------------------------------------------------------------------------
// Initialization
// ---------------------------------------------------------------------------

initSessionTracking();
initDiagnosticsHandler();

if (__DEV__) {
  if (benchmark?.debug !== false) {
    // Benchmark logging must not depend on or overwrite saved debugger preferences.
    initYtEventDebugger(benchmark ? { enabled: true, persist: false } : { enabled: true });
  }
  // Keep experiment overrides identical while measuring event logging overhead.
  initYtExperimentDebugger();
}

document.addEventListener('yt-navigate-finish', () => {
  currentPage = resolvePageType(window.location.pathname);
  customRow.navigateFinish();
});
document.addEventListener('yt-navigate-start', () => customRow.navigateStart());

// ---------------------------------------------------------------------------
// Tier 1: ytInitialData Property Interception (safety net for cold loads)
// ---------------------------------------------------------------------------

function getOrPatchInitialData(): unknown {
  if (patchedInitialData) return patchedInitialData;
  if (!rawInitialData) return null;

  if (bridgeData) {
    patchInitialDataIfReady('ytInitialData (Getter)');
    return patchedInitialData;
  }

  return rawInitialData;
}

function patchInitialDataIfReady(label: string): boolean {
  if (!rawInitialData || !bridgeData || patchedInitialData) return false;

  const result = modifyResponseData(rawInitialData, label, getModifyContext());
  patchedInitialData = result.data;
  return result.modified;
}

function setupInitialDataInterception(): void {
  try {
    const descriptor = Object.getOwnPropertyDescriptor(win, 'ytInitialData');

    if (descriptor) {
      if (descriptor.configurable === false) {
        logAndBridge('warn', 'window.ytInitialData is not configurable; skipping property interception.', descriptor);
        return;
      }

      let existingValue: unknown;
      if (descriptor.get) {
        existingValue = descriptor.get.call(win);
      } else if ('value' in descriptor) {
        existingValue = descriptor.value;
      } else {
        existingValue = win.ytInitialData;
      }

      if (existingValue !== undefined) {
        rawInitialData = existingValue;
      }
    }

    Object.defineProperty(win, 'ytInitialData', {
      get() {
        return getOrPatchInitialData();
      },
      set(newValue: unknown) {
        rawInitialData = newValue;
        patchedInitialData = null;
        patchInitialDataIfReady('ytInitialData (Setter)');
      },
      configurable: true,
      enumerable: true,
    });
  } catch (err) {
    logAndBridge('error', 'Failed to intercept window.ytInitialData:', err);
  }
}

setupInitialDataInterception();

// ---------------------------------------------------------------------------
// Tier 2 & 3: ytd-app Hooks (onYtPageDataFetched + onYtActionBoundListener_)
// ---------------------------------------------------------------------------

const SYM_TIER2_HOOKED = Symbol('ytwl.tier2');
const SYM_TIER3_HOOKED = Symbol('ytwl.tier3');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function safeAssignHook(target: any, method: string, wrapper: unknown, label: string): boolean {
  try {
    target[method] = wrapper;
    if (target[method] !== wrapper) {
      logAndBridge('warn', `${label}: ${method} intercepted by another extension`);
      return false;
    }
    return true;
  } catch (err) {
    logAndBridge('error', `${label}: ${method} assignment failed (read-only)`, err);
    return false;
  }
}

function setupYtdAppHooks(ytdApp: YtdAppElement): void {
  if (!ytdApp[SYM_TIER2_HOOKED] && ytdApp.onYtPageDataFetched) {
    if (hookPageDataFetched(ytdApp)) {
      ytdApp[SYM_TIER2_HOOKED] = true;
      logger.log('Tier 2: onYtPageDataFetched active');
    }
  }

  if (!ytdApp[SYM_TIER3_HOOKED] && ytdApp.onYtActionBoundListener_) {
    if (hookContinuationActions(ytdApp)) {
      ytdApp[SYM_TIER3_HOOKED] = true;
      logger.log('Tier 3: onYtActionBoundListener_ active');
    }
  }

  if (!ytdApp[SYM_TIER2_HOOKED]) {
    logAndBridge('warn', 'setupYtdAppHooks: onYtPageDataFetched not available');
  }
  if (!ytdApp[SYM_TIER3_HOOKED]) {
    // onYtActionBoundListener_ is created in Polymer created() via .bind(this).
    // It may not exist yet if created() hasn't fired. Don't log as error.
    logger.debug('Tier 3: onYtActionBoundListener_ not yet available (will retry)');
  }
}

/** Tier 2: Intercepts full-page data arrivals (cold load + SPA navigation). */
function hookPageDataFetched(ytdApp: YtdAppElement): boolean {
  const original = ytdApp.onYtPageDataFetched!;

  const wrapper = function (this: YtdAppElement, evt: unknown, detail: PageDataDetail) {
    currentPage = resolvePageType(window.location.pathname);

    // Fast path: non-active pages or bridge data already available — zero delay.
    if (!isActivePage(currentPage) || bridgeData) {
      try {
        applyFeedModification(detail);
      } catch (err) {
        logger.error('Tier 2 fast path modification error:', err);
      }
      return original.call(this, evt, detail);
    }

    // Cold-load deferral: hold the call until bridgeData arrives or timeout expires.
    void deferUntilBridgeData()
      .catch((err) => {
        logger.error('Deferral gate encountered an error:', err);
      })
      .then(() => {
        try {
          applyFeedModification(detail);
        } catch (err) {
          logger.error('Tier 2 deferred modification error:', err);
        }
        original.call(this, evt, detail);
      });
  };

  return safeAssignHook(ytdApp, 'onYtPageDataFetched', wrapper, 'Tier 2');
}


/** Applies feed modification if conditions are met. Extracted for reuse in both fast and deferred paths. */
function applyFeedModification(detail: PageDataDetail): void {
  if (!isActivePage(currentPage)) return;

  const isCacheHit = !!detail?.pageData?.response?.cacheMetadata?.isCacheHit;
  // Back preserves chip state; a fresh page response resets to the default feed.
  if (!isCacheHit) {
    sessionManager.setNativeChipActive(false);
    customRow.beginFeed();
  }

  if (detail?.pageData?.response) {
    modifyResponseData(detail.pageData.response, 'onYtPageDataFetched', getModifyContext());
  }
  customRow.refresh();
}

/**
 * Returns a promise that resolves when bridgeData becomes available,
 * or after BRIDGE_WAIT_TIMEOUT_MS — whichever comes first.
 * Guarantees exactly-once resolution.
 */
function deferUntilBridgeData(): Promise<void> {
  if (bridgeData) return Promise.resolve();

  if (!bridgeDataPromise) {
    logger.log('Cold load (deferUntilBridgeData): waiting for bridge data');
    bridgeDataPromise = new Promise<void>((resolve) => {
      bridgeDataResolve = resolve;
      setTimeout(() => {
        if (bridgeDataResolve) {
          const res = bridgeDataResolve;
          bridgeDataResolve = null;
          res();
          try {
            logAndBridge('warn', `Bridge data not received within ${BRIDGE_WAIT_TIMEOUT_MS}ms; proceeding with unpatched feed. Dataset state: ${document.documentElement.dataset.ytwlMainReady}`);
          } catch {
            // Defensive: ensure logging failure never disrupts gate unblocking
          }
        }
      }, BRIDGE_WAIT_TIMEOUT_MS);
    });
  }

  return bridgeDataPromise;
}


function handleWatchLaterRemovalAction(evt: YtActionEvent): void {
  try {
    const targetId = bridgeData?.settings?.playlistId;
    if (!targetId) return;

    const endpoint = evt?.detail?.args?.[0]?.openPopupAction?.popup?.notificationActionRenderer?.actionButton?.buttonRenderer?.command?.playlistEditEndpoint;
    if (endpoint?.playlistId !== targetId) return;

    const removedId = endpoint.actions?.[0]?.addedVideoId;
    if (typeof removedId === 'string' && removedId) {
      if (bridgeData?.videos) {
        bridgeData.videos = bridgeData.videos.filter((v) => v.id !== removedId);
      }
      sessionManager.removeVideo(removedId);
      customRow.refresh();
      emit(REMOVE_CACHED_VIDEO_EVENT, { videoId: removedId });
      logger.debug(`[MainWorld] Removed video ${removedId} from cache.`);
    }
  } catch (err) {
    logger.error('Failed to handle Watch Later removal action:', err);
  }
}

/** Tier 3: Intercepts continuation items and Watch Later popup actions. */
function hookContinuationActions(ytdApp: YtdAppElement): boolean {
  const original = ytdApp.onYtActionBoundListener_;
  if (!original) return false;

  const hooked = function (this: YtdAppElement, evt: YtActionEvent) {
    try {
      const actionName = evt?.detail?.actionName;

      if (actionName === 'yt-open-popup-action') {
        handleWatchLaterRemovalAction(evt);
      }

      // We intercept both 'append' (standard scroll) and 'reload' (e.g., filter chips) continuations.
      const isContinuationAction = actionName === 'yt-append-continuation-items-action' || actionName === 'yt-reload-continuation-items-command';
      if (isContinuationAction && isActivePage(currentPage)) {
        // Reload continuations select a topic; the custom row also observes the
        // default-chip action, which can restore cached contents without Tier 2.
        if (actionName === 'yt-reload-continuation-items-command') {
          sessionManager.setNativeChipActive(true);
          customRow.refresh();
        }

        logger.debug('hookContinuationActions event:', evt);
        const action = evt.detail?.args?.[0];
        if (populateSyntheticFullFeedContinuation(action, getModifyContext())) {
          return original.call(this, evt);
        }

        const continuationItems =
          action?.appendContinuationItemsAction?.continuationItems ??
          action?.reloadContinuationItemsCommand?.continuationItems;
        if (continuationItems && Array.isArray(continuationItems)) {
          modifyFeedItemsFromContinuation(action, getModifyContext());
        }
      }
    } catch (err) {
      logger.error('Tier 3 action handling error, falling back to original action:', err);
    }

    return original.call(this, evt);
  };

  const bound = hooked.bind(ytdApp);
  return safeAssignHook(ytdApp, 'onYtActionBoundListener_', bound, 'Tier 3');
}

function initYtdAppHooking(): void {
  const tryHook = (): boolean => {
    const ytdApp = document.getElementsByTagName('ytd-app')[0] as YtdAppElement | undefined;
    if (!ytdApp || typeof ytdApp.onYtPageDataFetched !== 'function') {
      return false;
    }
    setupYtdAppHooks(ytdApp);
    return !!(ytdApp[SYM_TIER2_HOOKED] && ytdApp[SYM_TIER3_HOOKED]);
  };

  // 1. Fast path: <ytd-app> already defined & upgraded in DOM
  if (tryHook()) return;

  // 2. Canonical web standard: wait for YouTube to define <ytd-app>
  if (typeof customElements !== 'undefined' && customElements.whenDefined) {
    customElements.whenDefined('ytd-app').then(() => {
      tryHook();
    }).catch(() => {});
  }

  // 3. Passive fallback in case DOM parsing finishes after definition
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      tryHook();
    }, { once: true });
  }
}

initYtdAppHooking();

// ---------------------------------------------------------------------------
// Bridge Data Receiver
// ---------------------------------------------------------------------------

listenForDataViaPostMessage((parsed) => {
  bridgeData = acceptPageBridgeData(bridgeData, parsed);

  // Resolve the deferral gate first if onYtPageDataFetched is waiting on cold load.
  if (bridgeDataResolve) {
    const resolve = bridgeDataResolve;
    bridgeDataResolve = null;
    resolve();
  }

  logger.log(`Bridge data received: ${parsed.videos.length} videos, cacheStatus=${parsed.cacheStatus}`);

  // Best-effort: patch ytInitialData if it was captured by Tier 1.
  patchInitialDataIfReady('ytInitialData (Bridge Event)');
  customRow.refresh();
});

// Signal to content.ts that we are ready to receive data via postMessage
document.documentElement.dataset.ytwlMainReady = "true";
logger.debug('[Bridge] Set dataset.ytwlMainReady = "true" and dispatched MAIN_WORLD_READY_EVENT');
document.dispatchEvent(new CustomEvent(MAIN_WORLD_READY_EVENT));

// ---------------------------------------------------------------------------
// Toast relay — isolated world → MAIN world
// ---------------------------------------------------------------------------

/**
 * The isolated content script cannot call toast() directly (no MAIN world access).
 * Instead it emits TOAST_EVENT; this listener catches it and dispatches the toast
 * via ytd-app.resolveCommand which is only reachable from the MAIN world.
 */
on<{ text: string; options?: ToastOptions }>(TOAST_EVENT, ({ text, options }) => {
  toast(text, options);
});

on<{ id?: string }>(CLOSE_TOAST_EVENT, ({ id }) => {
  closeToast(id);
});
