/** Diagnostics payload generation and export utilities. */

import {
  loadSettings,
  loadSyncLogs,
  loadCachedVideos,
  loadSessionInfo,
  loadSyncMeta,
  loadRemoteConfigState,
} from '../../shared/storage';
import { logger } from '../../shared/logger';
import { INNERTUBE_CONTEXT_CACHE_KEY } from '../background/innertubeCache';
import type { AppSettings, LogEntry, SyncMeta, SyncProgress } from '../../shared/types';

/** Max log entries included in a diagnostics snapshot (mirrors MAX_SYNC_LOGS in storage.ts). */
const MAX_DIAGNOSTIC_LOGS = 50;

/**
 * Snapshot of the active YouTube tab's runtime state, collected via
 * chrome.tabs.sendMessage('GET_TAB_DIAGNOSTICS').
 *
 * WHY not in ExtensionMessageSchema: GET_TAB_DIAGNOSTICS travels from the
 * options page to a content script via chrome.tabs.sendMessage — a separate
 * channel from chrome.runtime.sendMessage. ExtensionMessageSchema only guards
 * the background service worker's runtime message handler.
 */
interface TabDiagnosticsPayload {
  status: 'ok' | 'no_tabs_permission' | 'no_active_tab' | 'error' | 'timeout';
  url?: string;
  pageType?: string;
  viewport?: string;
  mainWorldReady?: boolean;
  raceConditionMarker?: boolean;
  hasGridRenderer?: boolean;
  experiments?: Record<string, boolean | number | string>;
  message?: string;
}

interface DiagnosticsData {
  environment: {
    extensionVersion: string;
    userAgent: string;
  };
  activeYouTubeTab: TabDiagnosticsPayload;
  storage: {
    bytesInUse?: number;
  };
  auth: {
    hasSessionIndex: boolean;
    hasDelegatedSessionId: boolean;
    hasAuthCookies: boolean;
  };
  cacheHealth: {
    cachedVideoCount: number;
    watchedVideoCount: number;
    innertubeContextAgeMs?: number;
  };
  alarms: chrome.alarms.Alarm[];
  sync: {
    syncMeta: SyncMeta;
    syncProgress: SyncProgress | null;
  };
  remoteConfig?: {
    clientVersion?: string;
    etag?: string;
  };
  settings: AppSettings;
  experiments: Record<string, boolean | number | string>;
  recentLogs: LogEntry[];
}

async function getTabDiagnostics(): Promise<TabDiagnosticsPayload> {
  return new Promise((resolve) => {
    if (!chrome.tabs) {
      return resolve({ status: 'no_tabs_permission' });
    }
    chrome.tabs.query({ url: 'https://www.youtube.com/*' }, (tabs) => {
      const targetTab = tabs.find((t) => t.active && !t.discarded) || tabs.find((t) => !t.discarded);
      if (!targetTab?.id) {
        return resolve({ status: 'no_active_tab' });
      }

      let responded = false;
      chrome.tabs.sendMessage(targetTab.id, { type: 'GET_TAB_DIAGNOSTICS' }, (response) => {
        if (chrome.runtime.lastError) {
          logger.warn('Failed to get tab diagnostics:', chrome.runtime.lastError.message);
          if (!responded) {
            responded = true;
            resolve({ status: 'error', message: chrome.runtime.lastError.message });
          }
        } else if (response && !responded) {
          responded = true;
          resolve({ status: 'ok', ...response } as TabDiagnosticsPayload);
        }
      });

      setTimeout(() => {
        if (!responded) {
          responded = true;
          resolve({ status: 'timeout' });
        }
      }, 500);
    });
  });
}

async function getStorageUsage(): Promise<number | undefined> {
  try {
    if (typeof chrome.storage.local.getBytesInUse === 'function') {
      return await chrome.storage.local.getBytesInUse(null);
    }
  } catch (e) {
    logger.debug('getBytesInUse unavailable:', e);
  }
  return undefined;
}

async function hasAuthCookies(): Promise<boolean> {
  try {
    if (!chrome.cookies) return false;
    
    const [sapisid, sapisid3p, sapisid1p, loginInfo] = await Promise.all([
      chrome.cookies.get({ url: 'https://www.youtube.com', name: 'SAPISID' }),
      chrome.cookies.get({ url: 'https://www.youtube.com', name: '__Secure-3PAPISID' }),
      chrome.cookies.get({ url: 'https://www.youtube.com', name: '__Secure-1PAPISID' }),
      chrome.cookies.get({ url: 'https://www.youtube.com', name: 'LOGIN_INFO' })
    ]);
    
    return !!(sapisid || sapisid3p || sapisid1p || loginInfo);
  } catch {
    return false;
  }
}

/** Collects diagnostics state across settings, sync metadata, cache, sessions, and environment. */
export async function generateDiagnosticsPayload(): Promise<string> {
  const [
    settings,
    syncMeta,
    syncLogs,
    cachedVideos,
    sessionInfo,
    tabDiagnostics,
    storageBytes,
    alarms,
    hasCookies,
    syncProgressRes,
    contextCacheRes,
    remoteConfigState,
  ] = await Promise.all([
    loadSettings(),
    loadSyncMeta(),
    loadSyncLogs(),
    loadCachedVideos(),
    loadSessionInfo(),
    getTabDiagnostics(),
    getStorageUsage(),
    chrome.alarms?.getAll?.().catch(() => []) ?? Promise.resolve([]),
    hasAuthCookies(),
    chrome.storage.session?.get('syncProgress').catch(() => ({} as Record<string, unknown>)) ?? Promise.resolve({} as Record<string, unknown>),
    chrome.storage.local.get(INNERTUBE_CONTEXT_CACHE_KEY).catch(() => ({} as Record<string, unknown>)),
    loadRemoteConfigState().catch(() => null),
  ]);

  const manifest = chrome.runtime?.getManifest?.() ?? { version: '0.0.0' };
  const userAgent = typeof navigator !== 'undefined' ? navigator.userAgent : 'unknown';

  const experiments: Record<string, boolean | number | string> = {};
  if (tabDiagnostics.status === 'ok' && tabDiagnostics.experiments) {
    for (const [key, value] of Object.entries(tabDiagnostics.experiments)) {
      if (key.startsWith('kevlar_') || key.startsWith('web_') || key.startsWith('rich_grid_')) {
        if (typeof value === 'boolean' || typeof value === 'number' || typeof value === 'string') {
          experiments[key] = value;
        }
      }
    }
  }

  const contextCache = (contextCacheRes as Record<string, unknown>)[INNERTUBE_CONTEXT_CACHE_KEY] as { cachedAt?: number } | undefined;
  let innertubeContextAgeMs: number | undefined;
  if (contextCache && typeof contextCache.cachedAt === 'number') {
    innertubeContextAgeMs = Date.now() - contextCache.cachedAt;
  }

  let watchedVideoCount = 0;
  for (const video of cachedVideos) {
    const p = video.percentDurationWatched;
    if (p !== undefined && p >= settings.filterWatchedThreshold) {
      watchedVideoCount++;
    }
  }

  const diagnostics: DiagnosticsData = {
    environment: {
      extensionVersion: manifest.version,
      userAgent,
    },
    activeYouTubeTab: tabDiagnostics,
    storage: {
      bytesInUse: storageBytes,
    },
    auth: {
      hasSessionIndex: sessionInfo.sessionIndex !== undefined,
      hasDelegatedSessionId: !!sessionInfo.delegatedSessionId,
      hasAuthCookies: hasCookies,
    },
    cacheHealth: {
      cachedVideoCount: cachedVideos.length,
      watchedVideoCount,
      innertubeContextAgeMs,
    },
    alarms,
    sync: {
      syncMeta,
      syncProgress: (syncProgressRes as Record<string, SyncProgress | null>).syncProgress ?? null,
    },
    remoteConfig: remoteConfigState
      ? {
          clientVersion: remoteConfigState.config.innertube?.clientVersion,
          etag: remoteConfigState.etag,
        }
      : undefined,
    settings,
    experiments,
    recentLogs: syncLogs.slice(-MAX_DIAGNOSTIC_LOGS),
  };

  return JSON.stringify(diagnostics, null, 2);
}

/** Generates diagnostics and triggers a local JSON file download. */
export async function exportDiagnostics(showToast: (msg: string, isError?: boolean) => void): Promise<void> {
  try {
    const payload = await generateDiagnosticsPayload();
    const blob = new Blob([payload], { type: 'application/json' });
    const url = URL.createObjectURL(blob);

    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `laterfeed-diagnostics-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
    anchor.click();

    URL.revokeObjectURL(url);
    showToast('Diagnostics exported');
  } catch (error) {
    logger.error('Failed to export diagnostics:', error);
    showToast('Failed to export diagnostics', true);
  }
}

/** Generates diagnostics and copies JSON text to clipboard. */
export async function copyDiagnostics(showToast: (msg: string, isError?: boolean) => void): Promise<void> {
  try {
    const payload = await generateDiagnosticsPayload();
    await navigator.clipboard.writeText(payload);
    showToast('Diagnostics copied to clipboard');
  } catch (error) {
    logger.error('Failed to copy diagnostics:', error);
    showToast('Failed to copy diagnostics', true);
  }
}
