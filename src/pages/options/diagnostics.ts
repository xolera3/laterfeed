/** On-demand support snapshot. Each source can fail without losing the rest. */
import * as v from 'valibot';
import { syncAlarmLabel } from '../../shared/syncAlarms';
import {
  loadSettings, loadSyncLogs, loadCachedVideos, loadSessionInfo,
  loadSyncMeta, loadRemoteConfigState, loadSyncProgress,
} from '../../shared/storage';
import { DEFAULT_PLAYLIST_ID } from '../../shared/schemas';
import { findSapisidCookie } from '../../shared/authCookies';
import { TabDiagnosticsReplySchema, type TabDiagnosticsReply } from '../../shared/tabDiagnostics';
import { logger } from '../../shared/logger';
import { getInnertubeCacheSummary } from '../background/innertubeCache';
import { DEFAULT_CLIENT_VERSION } from '../background/remoteConfig';
import { readStorageMetadata } from '../../shared/storageAccess';
import { loadSupportReport } from '../../shared/supportStorage';

const SOURCE_TIMEOUT_MS = 1500;
const TAB_TIMEOUT_MS = 500;
const MAX_DIAGNOSTIC_LOGS = 50;
type CollectionStatus = 'ok' | 'error' | 'timeout' | 'unavailable';
type TabSelection = {
  strategy: 'active-youtube' | 'fallback-youtube' | 'none';
  scope: 'all-windows';
  tabId?: number;
  windowId?: number;
  unavailableActiveTabs: { tabId?: number; frozen: boolean; discarded: boolean }[];
};
type TabSnapshot = (({ status: 'ok' } & TabDiagnosticsReply)
  | { status: 'unavailable' | 'no_tab' | 'frozen' | 'discarded' | 'error' | 'timeout' | 'invalid_response' })
  & { selection?: TabSelection };

function getTabDiagnostics(): Promise<TabSnapshot> {
  return new Promise(resolve => {
    let settled = false;
    let selection: TabSelection | undefined;
    const finish = (value: TabSnapshot) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ...value, ...(selection ? { selection } : {}) });
    };
    // Includes tabs.query: a frozen or disconnected recipient must not hang export.
    const timer = setTimeout(() => finish({ status: 'timeout' }), TAB_TIMEOUT_MS);
    if (!chrome.tabs) return finish({ status: 'unavailable' });
    try {
      chrome.tabs.query({ url: 'https://www.youtube.com/*' }, tabs => {
        if (chrome.runtime.lastError) return finish({ status: 'error' });
        if (settled) return;
        const available = tabs.filter(tab => !tab.discarded && !tab.frozen);
        const target = available.find(tab => tab.active) ?? available[0];
        selection = {
          strategy: target ? target.active ? 'active-youtube' : 'fallback-youtube' : 'none',
          scope: 'all-windows',
          ...(target ? { tabId: target.id, windowId: target.windowId } : {}),
          unavailableActiveTabs: tabs.filter(tab => tab.active && (tab.frozen || tab.discarded))
            .map(tab => ({ tabId: tab.id, frozen: !!tab.frozen, discarded: !!tab.discarded })),
        };
        if (target?.id === undefined) {
          return finish({ status: tabs.some(tab => !tab.discarded && tab.frozen) ? 'frozen'
            : tabs.some(tab => tab.discarded) ? 'discarded' : 'no_tab' });
        }
        try {
          chrome.tabs.sendMessage(target.id, { type: 'GET_TAB_DIAGNOSTICS' }, (response: unknown) => {
            // Consume lastError even when a late callback follows the deadline.
            if (chrome.runtime.lastError) return finish({ status: 'error' });
            if (settled) return;
            const parsed = v.safeParse(TabDiagnosticsReplySchema, response);
            finish(parsed.success ? { status: 'ok', ...parsed.output } : { status: 'invalid_response' });
          });
        } catch {
          finish({ status: 'error' });
        }
      });
    } catch {
      finish({ status: 'error' });
    }
  });
}

/** Records source availability; no raw exception text is copied into the report. */
async function collect<T>(
  name: string,
  read: () => T | Promise<T>,
  statuses: Record<string, CollectionStatus>,
): Promise<T | undefined> {
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const deadline = new Promise<undefined>(resolve => {
      timer = setTimeout(() => { timedOut = true; resolve(undefined); }, SOURCE_TIMEOUT_MS);
    });
    const value = await Promise.race([Promise.resolve().then(read), deadline]);
    statuses[name] = timedOut ? 'timeout' : value === undefined ? 'unavailable' : 'ok';
    return value;
  } catch (error) {
    statuses[name] = 'error';
    logger.debug(`Diagnostics source ${name} failed:`, error);
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

export async function generateDiagnosticsPayload(): Promise<string> {
  const collection: Record<string, CollectionStatus> = {};
  const activeSession = collect('session', loadSessionInfo, collection);
  const [settings, meta, logs, videos, session, tab, bytes, alarms, authCookie, progress, context, remote, storageSchema, supportRecording] = await Promise.all([
    collect('settings', loadSettings, collection),
    collect('syncMeta', async () => loadSyncMeta((await activeSession)?.dataSyncId), collection),
    collect('logs', loadSyncLogs, collection),
    collect('cache', async () => {
      const cached = await loadCachedVideos((await activeSession)?.dataSyncId);
      return { count: cached.length, watchedPercentages: cached.map(video => video.percentDurationWatched) };
    }, collection),
    activeSession,
    getTabDiagnostics(),
    collect('storageUsage', () => chrome.storage.local.getBytesInUse?.(null), collection),
    collect('alarms', async () => {
      const scheduled = await chrome.alarms?.getAll?.();
      return scheduled?.map(alarm => ({ name: syncAlarmLabel(alarm.name) ?? alarm.name, scheduledTime: alarm.scheduledTime, periodInMinutes: alarm.periodInMinutes }));
    }, collection),
    collect('authCookies', async () => chrome.cookies ? !!(await findSapisidCookie()) : undefined, collection),
    collect('syncProgress', () => chrome.storage.session ? loadSyncProgress() : undefined, collection),
    collect('innertubeCache', getInnertubeCacheSummary, collection),
    collect('remoteConfig', async () => {
      const state = await loadRemoteConfigState();
      const override = state?.config.innertube?.clientVersion?.trim();
      return { version: override || DEFAULT_CLIENT_VERSION, source: override ? 'remote' : 'default' };
    }, collection),
    collect('storageSchema', readStorageMetadata, collection),
    collect('supportRecording', loadSupportReport, collection),
  ]);
  // Projection is deliberate: internal storage objects can gain private fields later.
  const safeSettings = settings ? {
    enabled: settings.enabled,
    syncInterval: settings.syncInterval,
    fullSyncInterval: settings.fullSyncInterval,
    maxVideos: settings.maxVideos,
    displayMode: settings.displayMode,
    previousDisplayMode: settings.previousDisplayMode,
    horizontalTopRow: settings.horizontalTopRow,
    scrollTopRowWithWheel: settings.scrollTopRowWithWheel,
    showNotifications: settings.showNotifications,
    videoOrder: settings.videoOrder,
    filterAds: settings.filterAds,
    filterWatched: settings.filterWatched,
    filterWatchedThreshold: settings.filterWatchedThreshold,
    source: settings.playlistId === DEFAULT_PLAYLIST_ID ? 'watch-later' : 'custom',
    hasArchivePlaylist: Boolean(settings.archivePlaylistId),
  } : null;
  const safeMeta = meta ? {
    lastQuickSyncTime: meta.lastQuickSyncTime,
    lastFullSyncTime: meta.lastFullSyncTime,
    cachedVideoCount: meta.cachedVideoCount,
    fullSyncFailureCount: meta.fullSyncFailureCount,
    matchesCurrentSource: settings ? meta.syncedPlaylistId === settings.playlistId : undefined,
  } : null;
  return JSON.stringify({
    schemaVersion: 2,
    collectedAt: new Date().toISOString(),
    environment: {
      extensionVersion: chrome.runtime.getManifest().version,
      userAgent: navigator.userAgent,
    },
    collection,
    youtubeTab: tab,
    storage: { bytesInUse: bytes, schema: storageSchema },
    auth: {
      sessionState: session ? session.sessionIndex === undefined ? 'uninitialized'
        : session.sessionIndex === null ? 'anonymous' : 'authenticated' : 'unavailable',
      hasDelegatedSessionId: session ? !!session.delegatedSessionId : undefined,
      hasAuthCookie: authCookie,
    },
    cacheHealth: {
      cachedVideoCount: videos?.count,
      watchedVideoCount: videos && settings ? videos.watchedPercentages.filter(percent =>
        percent !== undefined && percent >= settings.filterWatchedThreshold,
      ).length : undefined,
      innertubeContext: context,
    },
    alarms,
    sync: {
      syncMeta: safeMeta,
      syncProgress: progress ? {
        type: progress.type, phase: progress.phase, fetched: progress.fetched,
        total: progress.total, page: progress.page, startedAt: progress.startedAt,
      } : null,
    },
    // A failed remote-config read leaves the effective override unknown.
    client: remote ?? { source: 'unavailable' },
    settings: safeSettings,
    recentLogs: logs?.slice(-MAX_DIAGNOSTIC_LOGS).map(entry => ({
      timestamp: entry.timestamp, level: entry.level, context: entry.context,
      message: entry.message, count: entry.count,
    })),
    supportRecording: supportRecording ?? null,
  }, null, 2);
}

/** Generates diagnostics and triggers a local JSON file download. */
export async function exportDiagnostics(showToast: (msg: string, isError?: boolean) => void, generate = generateDiagnosticsPayload): Promise<void> {
  try {
    const payload = await generate();
    const url = URL.createObjectURL(new Blob([payload], { type: 'application/json' }));
    try {
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `laterfeed-diagnostics-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
      anchor.click();
    } finally {
      URL.revokeObjectURL(url);
    }
    showToast('Diagnostics exported');
  } catch (error) {
    logger.error('Failed to export diagnostics:', error);
    showToast('Failed to export diagnostics', true);
  }
}

/** Generates diagnostics and copies JSON text to clipboard. */
export async function copyDiagnostics(showToast: (msg: string, isError?: boolean) => void, generate = generateDiagnosticsPayload): Promise<void> {
  try {
    await navigator.clipboard.writeText(await generate());
    showToast('Diagnostics copied to clipboard');
  } catch (error) {
    logger.error('Failed to copy diagnostics:', error);
    showToast('Failed to copy diagnostics', true);
  }
}
