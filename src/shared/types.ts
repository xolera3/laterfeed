/** Canonical shared types used across all extension layers. */

export { DEFAULT_SETTINGS, DEFAULT_PLAYLIST_ID } from './schemas';
export type { AppSettings, DisplayMode, VideoOrder, SessionInfo, LogEntry } from './schemas';

import { DEFAULT_PLAYLIST_ID } from './schemas';
import type { AppSettings, LogEntry, SessionInfo } from './schemas';

export const WATCH_LATER_PLAYLIST_ID = DEFAULT_PLAYLIST_ID;

export const BADGE_STYLE_DEFAULT = 'THUMBNAIL_OVERLAY_BADGE_STYLE_DEFAULT';
export const BADGE_STYLE_LIVE = 'THUMBNAIL_OVERLAY_BADGE_STYLE_LIVE';
export const BADGE_STYLE_SPECIAL = 'THUMBNAIL_OVERLAY_BADGE_STYLE_SPECIAL';

export interface CachedVideo {
  id: string;
  title: string;
  thumbnailUrl: string;
  thumbnailWidth?: number;
  thumbnailHeight?: number;
  durationText?: string;
  authorName?: string;
  authorUrl?: string;
  authorId?: string;
  viewCountText?: string;
  publishedTimeText?: string;
  percentDurationWatched?: number;
  setVideoId?: string;
  badgeStyle?: string;
}

export type NativeCopiedThemedPalette = unknown;

export interface ExtractedMenuLabels {
  moreActions?: string;
  addToQueue?: string;
  saveToPlaylist?: string;
  share?: string;
}

export type SyncType = 'quick' | 'full';

/**
 * Describes the readiness state of the Watch Later cache, derived from storage
 * on every content-script load and sent across the bridge.
 *
 * - `awaiting-session`  No YouTube session stored yet (first install, no open YT tab).
 * - `pending-sync`      Session exists but no sync has ever completed (fresh install or
 *                       post-account-switch reset). Cache is intentionally empty.
 * - `synced-empty`      At least one sync completed successfully; the WL playlist is
 *                       genuinely empty.
 * - `ready`             Cache contains videos; injection can proceed.
 */
export type CacheStatus = 'awaiting-session' | 'pending-sync' | 'synced-empty' | 'ready';

export type SessionReportResult =
  | { status: 'unchanged' }
  | { status: 'transitioned'; session: SessionInfo }
  | { status: 'logged_out' };

export type SyncResult =
  | { ok: true; syncType: 'quick'; freshCount: number; totalCached: number }
  | { ok: true; syncType: 'full'; videoCount: number; isTruncated?: boolean }
  | { ok: false; syncType: SyncType; error: string };

/** Volatile sync progress — stored in chrome.storage.session for live UI updates. */
export interface SyncProgress {
  type: SyncType;
  phase: 'fetching' | 'saving';
  fetched: number;
  total: number;
  page: number;
  startedAt: number;
}

/** Persistent metadata about last sync operations. */
export interface SyncMeta {
  lastQuickSyncTime?: number;
  lastFullSyncTime?: number;
  cachedVideoCount: number;
  fullSyncFailureCount?: number;
  syncedPlaylistId: string;
  syncedPlaylistTitle?: string;
  isTruncated?: boolean;
}

export interface RemoteConfig {
  innertube?: {
    clientVersion?: string;
  };
}

export interface RemoteConfigState {
  config: RemoteConfig;
  etag?: string;
}

export interface StorageSchema {
  settings: AppSettings;
  cachedVideos: CachedVideo[];
  syncLogs: LogEntry[];
  syncMeta: SyncMeta;
  sessionIndex?: number | null;
  delegatedSessionId?: string;
  remoteConfig?: RemoteConfigState;
}

export interface SessionStorageSchema {
  syncProgress?: SyncProgress;
  lastOpportunisticAttemptTime?: number;
}

/** Payload sent from Isolated content script to MAIN world via CustomEvent. */
export interface BridgePayload {
  videos: CachedVideo[];
  settings: AppSettings;
  /** Derived from storage on every page load — never stored directly. */
  cacheStatus: CacheStatus;
  /** The session index this cache belongs to. Used to prevent injecting wrong cache on account switch. */
  cacheOwnerSessionIndex: number | null | undefined;
  /** The brand account ID this cache belongs to. */
  cacheOwnerDelegatedSessionId: string | undefined;
}

/** Represents a YouTube feed item (video card, shelf, or ad). */
export interface YtFeedItem {
  richItemRenderer?: {
    content?: {
      videoRenderer?: Record<string, unknown>;
      lockupViewModel?: Record<string, unknown>;
      adSlotRenderer?: Record<string, unknown>;
      promotedVideoRenderer?: Record<string, unknown>;
      promotedSparklesWebRenderer?: Record<string, unknown>;
      promotedSparklesTextRenderer?: Record<string, unknown>;
      [key: string]: unknown;
    };
    [key: string]: unknown;
  };
  richSectionRenderer?: {
    content?: Record<string, unknown>;
    [key: string]: unknown;
  };
  continuationItemRenderer?: {
    trigger?: string;
    continuationEndpoint?: Record<string, unknown>;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export type { YtPageType } from './pageRouter';

export interface YtWindow extends Window {
  ytInitialData?: unknown;
  ytcfg?: {
    get: (key: string) => unknown;
    EXPERIMENT_FLAGS?: Record<string, unknown>;
  };
  yt?: {
    config_?: {
      EXPERIMENT_FLAGS?: Record<string, unknown>;
      GUIDE_OPENED_BY_DEFAULT?: boolean;
    };
  };
}

/**
 * A Kevlar Command payload dispatched via `ytd-app.resolveCommand`.
 * Intentionally loose: callers construct specific shapes (ToastCommand, etc.)
 * defined in the notifier adapter.
 */
export type KevlarCommand = Record<string, unknown>;

/** Typed representation of the `<ytd-app>` DOM element with its known internal methods. */
export interface YtdAppElement extends HTMLElement {
  onYtPageDataFetched?: (evt: unknown, detail: PageDataDetail) => void;
  onYtActionBoundListener_?: (evt: YtActionEvent) => void;
  /** High-level Kevlar command executor — dispatches popups, toasts, dialogs, etc. */
  resolveCommand?: (command: KevlarCommand) => void;
  [key: symbol]: boolean | undefined;
}

/** Detail object passed to `onYtPageDataFetched`. */
export interface PageDataDetail {
  pageData?: {
    response?: {
      cacheMetadata?: {
        isCacheHit?: boolean;
      };
      [key: string]: unknown;
    };
    endpoint?: {
      browseEndpoint?: {
        params?: string;
      };
      [key: string]: unknown;
    };
    page?: string;
    url?: string;
  };
}

/** Internal yt-action event shape dispatched through the action bus. */
export interface YtActionEvent {
  detail?: {
    actionName?: string;
    args?: Array<{
      appendContinuationItemsAction?: {
        targetId?: string;
        continuationItems?: unknown[];
        ytwlSyntheticFullFeed?: boolean;
      };
      reloadContinuationItemsCommand?: {
        targetId?: string;
        continuationItems?: unknown[];
      };
      openPopupAction?: {
        popup?: {
          notificationActionRenderer?: {
            actionButton?: {
              buttonRenderer?: {
                command?: {
                  playlistEditEndpoint?: {
                    playlistId?: string;
                    actions?: Array<{ addedVideoId?: string }>;
                  };
                };
              };
            };
          };
        };
      };
      [key: string]: unknown;
    }>;
  };
}

declare global {
  const __DEV__: boolean;
}

