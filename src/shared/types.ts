/** Canonical shared types used across all extension layers. */

export { DEFAULT_SETTINGS, DEFAULT_PLAYLIST_ID } from './schemas';
export type { AccountSettings, AppSettings, DisplayMode, VideoOrder, SessionInfo, LogEntry } from './schemas';

import { DEFAULT_PLAYLIST_ID } from './schemas';
import type { AccountSettings, AppSettings, LogEntry, SessionInfo } from './schemas';
import type { SupportCapture, SupportRecord } from './supportDiagnostics';
import type { ProfileSyncMetaKey, ProfileVideosKey } from './storageSchemas/current';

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
 * - `pending-sync`      The selected playlist needs a sync. When returning to Watch Later,
 *                       the document may still receive the profile's previous playlist cache.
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
  | { ok: true; syncType: 'full'; videoCount: number }
  | { ok: false; syncType: SyncType; error: string; cancelled?: true };

/** Volatile sync progress — stored in chrome.storage.session for live UI updates. */
export interface SyncProgress {
  /** Identifies the running operation across options views; absent on older session records. */
  runId?: string;
  /** Owner of this volatile update; legacy unscoped progress is not displayed. */
  dataSyncId?: string;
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
  syncedPlaylistEditable?: boolean;
}

export interface RemoteConfig {
  innertube?: {
    clientVersion?: string;
  };
}

export interface RemoteConfigState {
  config: RemoteConfig;
}

export interface StorageSchema {
  storageSchemaVersion?: number;
  settings: AppSettings;
  accountSettings?: AccountSettings;
  sessionInfo?: SessionInfo;
  [key: ProfileVideosKey]: CachedVideo[];
  syncLogs: LogEntry[];
  supportCapture?: SupportCapture;
  supportLogs?: SupportRecord[];
  [key: ProfileSyncMetaKey]: SyncMeta;
  remoteConfig?: RemoteConfigState;
  lastDismissedAnnouncementId?: string;
  searchPanelVisible?: boolean;
}

export interface SessionStorageSchema {
  syncProgress?: SyncProgress;
  [key: `lastOpportunisticAttemptTime:yt:${string}`]: number;
}

/** Payload sent from Isolated content script to MAIN world via postMessage. */
export interface BridgePayload {
  /** Diagnostic correlation only; never used for cache admission or rendering. */
  diagnosticDispatch?: number;
  videos: CachedVideo[];
  settings: AppSettings;
  searchPanelVisible?: boolean;
  /** Source of the offered cache. Card commands use this playlist while settings define the next sync target. */
  cachePlaylistId: string | null;
  /** Whether the synced source playlist is known to be editable (undefined when unknown/empty). */
  cachePlaylistEditable?: boolean;
  /** Stable profile whose settings are included, independently of the cache owner. */
  settingsAccountId?: string;
  cacheOwnerDataSyncId?: string;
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

export type MovePlaylistVideoResult =
  | { ok: true }
  | { ok: false; error: string };

export type VerifyArchivePlaylistResult =
  | { status: 'verified'; title: string }
  | { status: 'invalid'; error: string }
  | { status: 'skipped' };

export type UserPlaylistKind = 'playlist' | 'course' | 'podcast' | 'mix' | 'shorts';

export interface UserPlaylist {
  id: string;
  title: string;
  thumbnailUrl?: string;
  videoCountText?: string;
  subtitle?: string;
  kind: UserPlaylistKind;
}

export type FetchUserPlaylistsResult =
  | { ok: true; playlists: UserPlaylist[] }
  | { ok: false; reason: 'inactive-account' | 'signed-out' | 'unavailable'; error: string };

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

declare global {
  const __DEV__: boolean;
  const __LATERFEED_DEV_PLUS__: boolean;
  const __LATERFEED_API_ORIGIN__: string | null;
  const __LATERFEED_RECEIPT_TRUST__: import('./plusAccess').ReceiptTrust | null;
}

