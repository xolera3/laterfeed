/**
 * MAIN world content script — intercepts YouTube's feed data to inject Watch Later videos.
 *
 * Synchronous capture of named Kevlar page/action events before native consumers.
 * ytInitialData remains an advisory bootstrap path; bridge-late pages stay native.
 *
 * Page-aware: injection only runs on pages listed in pageRouter (currently homepage only).
 */

import { TAB_DIAGNOSTICS_REQUEST_EVENT, TAB_DIAGNOSTICS_RESPONSE_EVENT, REMOVE_CACHED_VIDEO_EVENT, on, emit, listenForDataViaPostMessage, MAIN_WORLD_READY_EVENT } from '../../shared/bridge';

import { resolvePageType } from '../../shared/pageRouter';
import type { BridgePayload, YtWindow } from '../../shared/types';
import { dispatchSessionInfo, initSessionTracking } from './dispatchSessionInfo';
import { initYtEventDebugger } from './eventDebugger';
import { initYtExperimentDebugger } from './experimentDebugger';
import { isCacheOwnerValid, modifyResponseData, type ModifyContext } from './feedModifier';
import { FeedSessionManager } from './FeedSessionManager';
import { CustomHorizontalRow } from './CustomHorizontalRow';
import { createArchiveActionHandler } from './archiveActionHandler';
import { FullFeedSearch } from './FullFeedSearch';
import { acceptPageBridgeData } from './pageBridgeData';
import { installFeedInterception } from './feedInterception';
import { initFeedLifecycleDiagnostics, recordFeedDiagnostic } from './feedLifecycleDiagnostics';
import { reportFeedIssue } from './feedLogging';
import { configureLogging, logger, setConsoleDebugEnabled } from '../../shared/logger';
import { CONFIGURE_LOGGING_EVENT, LOG_EVENT } from '../../shared/bridge';
import { ConfigurePageLoggingSchema } from '../../shared/supportDiagnostics';
import * as v from 'valibot';
import { TabExperimentFlagsSchema, type TabExperimentFlags } from '../../shared/tabDiagnostics';

// ---------------------------------------------------------------------------
// Module State
// ---------------------------------------------------------------------------

// Firefox re-injects static MAIN-world content scripts into already-open tabs on
// extension reload/update while the previous MAIN-world instance stays alive in the
// page realm, which would otherwise stack duplicate rows, toolbars, and listeners.
// Also check `ytwlMainReady` so upgrades from older builds (1.0.0) without this symbol
// stay single-instance until the user refreshes the tab (matching Chrome's lifecycle).
const MAIN_WORLD_INITIALIZED = Symbol.for('ytwl.mainWorldInitialized');

function isMainWorldInitialized(): boolean {
  const marked = (window as unknown as Record<symbol, unknown>)[MAIN_WORLD_INITIALIZED] === true;
  return marked || document.documentElement?.dataset.ytwlMainReady === 'true';
}

function initMainWorld(): void {
  if (isMainWorldInitialized()) return;
  (window as unknown as Record<symbol, unknown>)[MAIN_WORLD_INITIALIZED] = true;

  setConsoleDebugEnabled(import.meta.env.MODE !== 'production');
  const win = window as unknown as YtWindow;

  let initialDataConsumed = false;
  let bridgeData: BridgePayload | null = null;
  let rawInitialData: unknown = null;
  let patchedInitialData: unknown = null;

  let sessionManager = new FeedSessionManager();
  const log = logger.withContext('Feed');
  const getModifyContext = (): ModifyContext => ({
    bridgeData,
    currentPage: resolvePageType(window.location.pathname),
    feedSession: sessionManager,
    movedVideoIds: archiveActions?.movedVideoIds,
    onNewFeed: () => {
      customRow.beginFeed();
      fullFeedSearch.beginFeed();
    },
    captureFirstRow: selection => customRow.captureFeed(selection),
  });
  const customRow = new CustomHorizontalRow(getModifyContext);
  const fullFeedSearch = new FullFeedSearch(getModifyContext);
  const archiveActions = createArchiveActionHandler(getModifyContext, {
    onMoved: (videoId) => {
      if (!bridgeData?.cacheOwnerDataSyncId || !bridgeData.cachePlaylistId || !isCacheOwnerValid(getModifyContext())) return;
      bridgeData.videos = bridgeData.videos.filter(video => video.id !== videoId);
      sessionManager.removeVideo(videoId);
      customRow.videoRemoved(videoId);
      customRow.refresh();
      fullFeedSearch.videoRemoved();
      fullFeedSearch.refresh();
    },
  });

  // ---------------------------------------------------------------------------
  // On-demand Diagnostics Handler
  // ---------------------------------------------------------------------------

  function readDiagnosticExperiments(): TabExperimentFlags | null {
    try {
      const rawFlags = win.ytcfg?.get?.('EXPERIMENT_FLAGS');
      const result = v.safeParse(TabExperimentFlagsSchema, rawFlags);
      return result.success ? result.output : null;
    } catch (error) {
      reportFeedIssue('experiments-read-failed', undefined, error);
      return null;
    }
  }

  function initDiagnosticsHandler(): void {
    on(TAB_DIAGNOSTICS_REQUEST_EVENT, () => {
      try {
        const experiments = readDiagnosticExperiments();
        const state = diagnosticState();
        emit(TAB_DIAGNOSTICS_RESPONSE_EVENT, {
          status: 'ok',
          experiments,
          bridge: state.bridge,
          cacheStatus: state.cacheStatus,
          mode: state.mode,
          horizontal: state.horizontal,
          feedTargetPresent: state.feedTargetPresent,
          nativeChip: state.nativeChip,
          offset: state.offset,
          videoCount: state.videoCount,
          row: customRow.getDiagnostics(),
        });
      } catch (error) {
        reportFeedIssue('experiments-read-failed', undefined, error);
        emit(TAB_DIAGNOSTICS_RESPONSE_EVENT, { status: 'error' });
      }
    });
  }

  // ---------------------------------------------------------------------------
  // Initialization
  // ---------------------------------------------------------------------------

  initSessionTracking();
  initDiagnosticsHandler();

  if (__DEV__) {
    initFeedLifecycleDiagnostics();
    window.__ytStartEventDebugger = initYtEventDebugger;
    window.__ytStartExperimentDebugger = initYtExperimentDebugger;
  }

  let recordingId: string | null = null;
  let lifecycle: AbortController | undefined;
  document.addEventListener(CONFIGURE_LOGGING_EVENT, event => {
    const detail: unknown = 'detail' in event ? event.detail : undefined;
    if (typeof detail !== 'string' || detail.length > 4096) return;
    let raw: unknown;
    try { raw = JSON.parse(detail); } catch { return; }
    const parsed = v.safeParse(ConfigurePageLoggingSchema, raw);
    if (!parsed.success || parsed.output.captureId === recordingId) return;
    recordingId = parsed.output.captureId;
    lifecycle?.abort();
    const id = recordingId;
    configureLogging(id ? entry => emit(LOG_EVENT, { kind: 'support', captureId: id, entry }) : undefined);
    if (!id) return;
    lifecycle = new AbortController();
    const signal = lifecycle.signal;
    log.event('recording-joined', { videoCount: bridgeData?.videos.length ?? 0,
      visibility: document.visibilityState, wasDiscarded: 'wasDiscarded' in document && document.wasDiscarded === true });
    document.addEventListener('visibilitychange', () => log.event('visibility', { state: document.visibilityState }), { signal });
    for (const type of ['pagehide', 'pageshow'] as const) {
      window.addEventListener(type, event => log.event(type, { persisted: event.persisted }), { signal });
    }
    if ('onfreeze' in document) document.addEventListener('freeze', () => log.event('freeze'), { signal });
    if ('onresume' in document) document.addEventListener('resume', () => log.event('resume'), { signal });
  });


  // ---------------------------------------------------------------------------
  // Tier 1: ytInitialData Property Interception (safety net for cold loads)
  // ---------------------------------------------------------------------------

  function getOrPatchInitialData(): unknown {
    // Bootstrap inline config precedes the initial payload; sample it before consumption.
    dispatchSessionInfo();
    if (patchedInitialData) return patchedInitialData;
    if (!rawInitialData) return null;

    if (bridgeData) {
      patchInitialDataIfReady('ytInitialData (Getter)');
      return patchedInitialData ?? rawInitialData;
    }

    return rawInitialData;
  }

  function patchInitialDataIfReady(label: string): boolean {
    if (!rawInitialData || !bridgeData || patchedInitialData || initialDataConsumed) return false;

    const result = modifyResponseData(rawInitialData, label, getModifyContext());
    patchedInitialData = result.data;
    return result.modified;
  }

  function setupInitialDataInterception(): void {
    try {
      const descriptor = Object.getOwnPropertyDescriptor(win, 'ytInitialData');

      if (descriptor) {
        if (descriptor.configurable === false) {
          reportFeedIssue('bootstrap-unavailable');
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
          dispatchSessionInfo(existingValue);
        }
      }

      Object.defineProperty(win, 'ytInitialData', {
        get() {
          return getOrPatchInitialData();
        },
        set(newValue: unknown) {
          dispatchSessionInfo(newValue);
          rawInitialData = newValue;
          initialDataConsumed = false;
          patchedInitialData = null;
          patchInitialDataIfReady('ytInitialData (Setter)');
        },
        configurable: true,
        enumerable: true,
      });
    } catch (err) {
      reportFeedIssue('bootstrap-interception-failed', undefined, err);
    }
  }

  setupInitialDataInterception();

  // ---------------------------------------------------------------------------
  // Named Kevlar capture contracts
  // ---------------------------------------------------------------------------

  installFeedInterception({
    context: getModifyContext,
    pageReceived: response => {
      initialDataConsumed = true;
      dispatchSessionInfo(response);
    },
    updated: () => {
      customRow.refresh();
      fullFeedSearch.refresh();
    },
    chipChanged: topic => {
      customRow.nativeChipChanged(topic);
      fullFeedSearch.nativeChipChanged(topic);
    },
    videoRemoved: videoId => {
      if (!bridgeData?.cacheOwnerDataSyncId || !bridgeData.cachePlaylistId || !isCacheOwnerValid(getModifyContext())) return;
      bridgeData.videos = bridgeData.videos.filter(video => video.id !== videoId);
      sessionManager.removeVideo(videoId);
      customRow.videoRemoved(videoId);
      customRow.refresh();
      fullFeedSearch.videoRemoved();
      fullFeedSearch.refresh();
      emit(REMOVE_CACHED_VIDEO_EVENT, { videoId, dataSyncId: bridgeData.cacheOwnerDataSyncId, playlistId: bridgeData.cachePlaylistId });
    },
    navigateStart: () => {
      customRow.navigateStart();
      fullFeedSearch.navigateStart();
    },
    navigateFinish: () => {
      customRow.navigateFinish();
      fullFeedSearch.navigateFinish();
    },
    diagnostic: __DEV__ ? (stage, detail) => {
      if (window.__ytFeedDiagnostics?.active) recordFeedDiagnostic(stage, detail, diagnosticState());
    } : undefined,
  });

  function diagnosticState() {
    return {
      currentPage: resolvePageType(window.location.pathname),
      bridge: !!bridgeData,
      mode: bridgeData?.settings.displayMode ?? null,
      horizontal: bridgeData?.settings.horizontalTopRow ?? null,
      cacheStatus: bridgeData?.cacheStatus ?? null,
      videoCount: bridgeData?.videos.length ?? null,
      nativeChip: sessionManager.isNativeChipActive,
      offset: Number.isSafeInteger(sessionManager.fullFeedOffset) && sessionManager.fullFeedOffset >= 0 ? sessionManager.fullFeedOffset : null,
      feedTargetPresent: !!sessionManager.targetId,
    };
  }

  // ---------------------------------------------------------------------------
  // Bridge Data Receiver
  // ---------------------------------------------------------------------------

  listenForDataViaPostMessage((parsed) => {
    const previous = bridgeData;
    if (bridgeData?.settingsAccountId !== parsed.settingsAccountId) {
      // Feed replay snapshots and synthetic commands may never cross profiles.
      sessionManager = new FeedSessionManager();
      customRow.resetAccount();
      archiveActions.reset();
      fullFeedSearch.resetAccount();
      // An unresolved bootstrap may have been inspected while still unconsumed.
      if (!initialDataConsumed) patchedInitialData = null;
    }
    bridgeData = acceptPageBridgeData(bridgeData, parsed);
    log.event('bridge-received', { dispatch: parsed.diagnosticDispatch ?? null, incomingCount: parsed.videos.length,
      effectiveCount: bridgeData.videos.length, retainedPrevious: previous !== null && bridgeData === previous,
      settingsRetained: previous !== null && bridgeData.settings === previous.settings });
    if (__DEV__ && window.__ytFeedDiagnostics?.active) recordFeedDiagnostic('bridge', undefined, diagnosticState());

    // Best-effort: patch ytInitialData if it was captured by Tier 1.
    patchInitialDataIfReady('ytInitialData (Bridge Event)');
    customRow.refresh();
    fullFeedSearch.refresh();
  });

  // Signal to content.ts that we are ready to receive data via postMessage
  document.documentElement.dataset.ytwlMainReady = "true";
  log.event('[Bridge] MAIN world ready.', undefined, 'info');
  document.dispatchEvent(new CustomEvent(MAIN_WORLD_READY_EVENT));
}

declare global {
  interface Window {
    __ytStartEventDebugger?: typeof initYtEventDebugger;
    __ytStartExperimentDebugger?: typeof initYtExperimentDebugger;
  }
}

initMainWorld();
