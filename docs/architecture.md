# Technical Architecture - Watch Later Feed for YouTube™

Technical architecture, data flows, storage schemas, and Kevlar injection mechanics for `yt-watchlater`.

---

## 1. High-Level Flow Diagram

```mermaid
sequenceDiagram
    autonumber
    actor User as User
    participant Main as MAIN World Content Script<br/>(mainWorld.iife.ts)
    participant Isolated as Isolated Content Script<br/>(content/content.ts)
    participant BG as Background Service Worker<br/>(background/*.ts)
    participant LocalStorage as chrome.storage.local
    participant SessionStorage as chrome.storage.session
    participant YT as YouTube Page / InnerTube API

    %% Background cache flow
    loop Periodic Alarms (Quick: ~30m, Full: ~24h)
        BG->>BG: canRunSync(): Check enabled, session, and tab engagement
        BG->>YT: Fetch playlist via youtubei.js (MWEB, SAPISIDHASH, cookies)
        YT-->>BG: Stream playlist pages (fetchPlaylistPages)
        BG->>SessionStorage: Update live syncProgress
        BG->>BG: Map nodes (PlaylistVideo & LockupView) to CachedVideo[]
        BG->>BG: Reconcile via mergeByIdAnchor (Quick) or replace (Full)
        BG->>LocalStorage: Commit cachedVideos & syncMeta atomically
    end

    %% Cold Load Injection
    User->>YT: Open youtube.com
    Note over Main: Injected at document_start
    Main->>Main: Hook window.ytInitialData (Tier 1 — advisory)
    Main->>Main: Hook ytd-app.onYtPageDataFetched (Tier 2 — authoritative gate)
    Main->>Main: Hook ytd-app.onYtActionBoundListener_ (Tier 3 — continuations)
    Main->>Isolated: Emit YTWL_MAIN_READY (dataset & CustomEvent)
    
    Isolated->>LocalStorage: Read cachedVideos, settings, sessionInfo, syncMeta
    LocalStorage-->>Isolated: Return storage snapshot
    Isolated->>Isolated: Derive CacheStatus
    Isolated->>Main: Send YTWL_BRIDGE_DATA via window.postMessage

    Note over Main: YouTube fires onYtPageDataFetched
    alt bridgeData already present (Fast Path)
        Main->>Main: Mutate detail.pageData.response in-place
        Main->>YT: Call original onYtPageDataFetched
    else bridgeData pending (Cold-Load Deferral Gate)
        Note over Main: Defer original method call up to 100ms
        Main->>Main: Bridge data arrives (typically 5–30ms)
        Main->>Main: Mutate detail.pageData.response in-place
        Main->>YT: Call original onYtPageDataFetched with patched data
    end
    YT->>YT: Native Polymer engine renders modified feed

    %% Infinite Scroll
    Note over YT: User scrolls down
    YT->>Main: yt-append-continuation-items-action
    alt Full Feed Mode (Synthetic Continuation)
        Main->>Main: populateSyntheticFullFeedContinuation(): Fill next local WL page
        Main->>YT: Native rich-grid handler appends items
    else Mixed / First Row & Mixed Mode
        Main->>Main: modifyFeedItemsFromContinuation(): Inject mixed cards in-place
        Main->>YT: Native rich-grid handler appends modified payload
    end

    %% Topic Filter Chips & SPA Navigation
    Note over YT: User clicks topic chip (Music, Gaming)
    YT->>Main: yt-reload-continuation-items-command
    Main->>Main: FeedSessionManager.setNativeChipActive(true) (shield native category feed)

    Note over YT: User navigates back to Home / "All"
    YT->>Main: yt-navigate-finish & onYtPageDataFetched
    alt isCacheHit === true (Back navigation)
        Main->>Main: Retain previous native chip state
    else isCacheHit === false (Fresh navigation / "All" tab)
        Main->>Main: FeedSessionManager.setNativeChipActive(false)
        Main->>Main: Modify homepage response in-place
    end
```

---

## 2. Component Design

### 2.1 Background Service Worker (`src/pages/background/`)

Handles authenticated background fetching, playlist pagination, cache reconciliation, session transitions, and alarm scheduling:

- **`background.ts`**: Entry point. Listens for runtime lifecycle events (`onInstalled`, `onStartup`), storage changes, alarms, and dispatches messages (`MANUAL_SYNC`, `FULL_SYNC`, `OPPORTUNISTIC_SYNC` with 5-minute session storage cooldown, `REPORT_SESSION`, `APPEND_LOG`).
- **`alarms.ts`**: Schedules periodic alarms (`quick-sync`, `full-sync`) and bounded transient retry alarms (`full-sync-retry`). Preserves constant base periodic cadence (never inflates 24h schedule), schedules one-shot retries (5m -> 15m -> 30m, max 3) on transient failures, and cleans up failure state on settings changes.
- **`syncErrorClassifier.ts`**: Implements YouTube Web Client's 3-tier error model (`kG`/`vSk`), classifying failures into Type 1 (Network drops in Chrome & Firefox, timeouts), Type 2 (Transient HTTP 429, 503, 504), and Type 3 (Fatal HTTP 400/401/403/404/500/502, alert errors, missing auth, schema drift).
- **`sessionCoordinator.ts`**: Coordinates account transitions (login, switch, logout). Aborts running syncs (`cancelActiveSync`), wipes account cache, commits new session credentials atomically, and reschedules alarms.
- **`syncRunner.ts`**: Enforces single-execution mutex (`syncInFlight`) with full-over-quick sync preemption. Verifies guard checks (`canRunSync` skips periodic quick sync if no YouTube tab was active/audible in the last hour). Manages `AbortController` per run.
- **`sync.ts`**: Orchestrates `syncWatchLaterQuick` (fetches 20 videos, runs ID-anchored merge) and `syncWatchLaterFull` (fetches up to `maxVideos`, replaces cache atomically). Maintains MV3 keepalive heartbeat (`chrome.runtime.getPlatformInfo`).
- **`innertubeClient.ts`**: Scans cookie candidates (`__Secure-3PAPISID`, `__Secure-1PAPISID`, `__Secure-PAPISID`, `SAPISID`, `APISID`) to generate `Authorization: SAPISIDHASH`. Configures MWEB client (selected over WEB because MWEB yields high-resolution thumbnails suitable for desktop homepage cards, despite 20-item batches) with custom headers (`Origin`, `Referer`, `X-Origin`, `X-Youtube-Bootstrap-Logged-In`) and a 30s timeout.
- **`innertubeCache.ts`**: Implements `ICache` (`InnertubeStorageCache`), caching InnerTube context tokens in `chrome.storage.local` (`innertube_context_cache`, 24h TTL).
- **`playlistFetcher.ts`**: Async generator (`fetchPlaylistPages`) streaming playlist pages via `client.getPlaylist()` and `playlist.getContinuation()`.
- **`cacheReconciliation.ts`**: ID-anchored reconciliation (`mergeByIdAnchor`). Anchors on the first matching video in `oldCache`, preserves the tail without duplicates, and falls back to positional merge on full reorders.
- **`videoMapper.ts`**: Maps `YTNodes.PlaylistVideo` and `YTNodes.LockupView` nodes into canonical `CachedVideo` models.
- **`commands.ts`**: Dispatches WebExtension keyboard shortcuts (`Alt+Shift+W` for focus mode toggle with active tab homepage reload; `Alt+Shift+S` for manual quick sync with live toast feedback).
- **`backgroundLogger.ts`**: Logs to console and writes warnings/errors to `chrome.storage.local` (`syncLogs`) for diagnostics.

---

### 2.2 Isolated Content Script (`src/pages/content/content.ts`)

Passive sensor and bridge between `chrome.storage` and the MAIN world context:

The Chrome build packages this entry as a standalone IIFE through CRXJS. Chrome injects it directly at `document_start`, with its imports bundled into the same file instead of loading them through a dynamic-import content-script loader. The Firefox build retains its separate configuration.

- **Bridge Dispatch**: Waits for `YTWL_MAIN_READY`, loads storage data, computes derived `CacheStatus` (`awaiting-session` | `pending-sync` | `synced-empty` | `ready`), and dispatches `BridgePayload` via `window.postMessage` (`YTWL_BRIDGE_DATA`).
- **Multi-Tab Sync**: Listens to `chrome.storage.onChanged` to push updated bridge data to all open tabs on sync completion or settings edit. MAIN world retains each document's initial feed settings; display changes require reloading YouTube. A cache for a newly selected playlist is not paired with the old document's playlist commands.
- **Sensors & Relays**:
  - `visibilitychange`: Dispatches `OPPORTUNISTIC_SYNC` to background if cache is stale past `syncInterval`.
  - `SESSION_INFO_EVENT`: Relays detected session info to background via `REPORT_SESSION`.
  - `TOAST_EVENT` / `CLOSE_TOAST_EVENT`: Relays isolated world notifications to MAIN world for native toast rendering.
  - `REMOVE_CACHED_VIDEO_EVENT`: Relays immediate video deletions from MAIN world to update `chrome.storage.local` atomically via `removeCachedVideo`.
  - `GET_TAB_DIAGNOSTICS`: Responds to options page diagnostic queries with runtime tab state.

---

### 2.3 MAIN World Content Script (`src/pages/content/mainWorld.iife.ts`)

Runs in the page realm at `document_start`. Mutates YouTube's Kevlar JSON payloads in-place before rendering:

- **Page Routing (`pageRouter.ts`)**: Activates only on homepage (`/`). Non-home routes bypass modification entirely.
- **Three-Tier Interception Pipeline**:
  1. **Tier 1 (`window.ytInitialData`)**: Getter/setter hook via `Object.defineProperty`. Early advisory patch on cold load.
  2. **Tier 2 (`ytd-app.onYtPageDataFetched`)**: Authoritative gate for cold load and SPA navigation.
     - *Cold-Load Deferral Gate*: If `bridgeData` is pending on an active page, defers the original method call up to 100 ms (`deferUntilBridgeData()`). Resolves immediately once bridge data arrives.
     - *Filter Chip Lifecycle*: Inspects `cacheMetadata.isCacheHit`. Back navigation preserves active topic chip mode; fresh navigations reset `isNativeChipActive = false`.
  3. **Tier 3 (`ytd-app.onYtActionBoundListener_`)**: Action bus hook.
     - *Topic Chip Click (`yt-reload-continuation-items-command`)*: Sets `isNativeChipActive = true`, shielding category feeds from modification.
     - *Infinite Scroll (`yt-append-continuation-items-action`)*: Injects synthetic continuation pages (Full Feed) or mutates continuation items in-place (Mixed).
     - *Watch Later Removal (`yt-open-popup-action`)*: Intercepts Undo toast notifications across all YouTube pages, extracts the removed video's ID, immediately purges in-memory arrays (`bridgeData.videos`, `FeedSessionManager.fullFeedVideos` with offset adjustment), and relays `YTWL_REMOVE_CACHED_VIDEO` to `content.ts` for atomic deletion from `chrome.storage.local`.
- **Feed State Management (`FeedSessionManager.ts`)**: Tracks grid `targetId`, `fullFeedOffset`, `fullFeedVideos`, `isNativeChipActive`, and `patchedResponses` (`WeakSet`).
- **Custom-row navigation lifecycle**: Navigation starts cancel pending mounting work while preserving the outgoing mounted row. A hidden cached home retains the same row/cards, measured height and horizontal offset; resize/render/probe work pauses while hidden and resumes on unhide. Returning via history or cancelling navigation reuses the owned view and restores chip handling, independently of cache metadata flags. Native replacement/removal of the grid, contents or home invalidates that view. Navigation-finish events may precede the native page visibility update, so disposal/resumption follows actual DOM ownership and visibility.
- **Short top-row caches**: Before rendering an opted-in top-row payload, compare the eligible cache count with the existing Top Row column resolution. A cache fitting one row uses ordinary payload injection, so recommendations fill the remaining cells. Larger caches select the custom viewport. `FeedSessionManager.horizontalRowChoices` retains that choice per native feed array through replay/history, and the controller waits for this selection before mounting. A fresh payload reevaluates placement; DOM nodes are never transferred between layouts.
- **Feed Injection Modes (`feedInjector.ts` & `feedModifier.ts`)**:
  - `first-row`: Inserts a regular first row by default. Opt-in `horizontalTopRow` instead mounts `CustomHorizontalRow` immediately before the home grid's managed `#contents`, using fresh native cards and browser scrolling. The same toggle in `first-row-and-mixed` replaces only top-row injection; mixing continues below. `CustomHorizontalRow` owns eligibility/lifecycle, `HorizontalRowView` owns the bounded viewport, and YouTube adapters isolate observed card/geometry/control contracts. At most three pages plus a focused card are mounted. Saved-card height is measured and retained until geometry changes; one native reference supplies responsive width/gap/columns. Missing geometry is never replaced with guessed dimensions. Native arrow UI and a one-shot popup close action preserve card interactions; readiness is bounded and failure omits the row without DOM repair. This scoped exception to payload-only rendering is accepted in ADR 0004. See the [support contract and acceptance criteria](youtube/horizontal-top-row.md); previous shelf experiments and the removed timing probe remain in Git history.
  - `mixed`: Inserts cards at regular intervals (`splice(i, 0, card)`).
  - `first-row-and-mixed`: Prepends first row and interleaves remaining videos.
  - `full-feed`: Clears feed (`splice(0)`), fills with local page (`columns * 4`), and appends synthetic continuation sentinel. Finite mode ends when cached videos are exhausted.
  - `filterAds`: Filters promotional renderers (`AD_CONTENT_KEYS`) and logs warnings for unrecognized ad-like keys.
- **Event Debugger (`window.__ytDebug`)**: Dev-only runtime controller (tree-shaken from production builds) for inspecting YouTube action bus events (`enable`, `disable`, `configure`, `status`).

#### 2.3.1 Note: Kevlar & Wiz Runtime Coexistence

> YouTube currently operates in a hybrid state where the legacy **Polymer (Kevlar)** outer shell (`<ytd-app>`) hosts modern **Wiz (Components on Web / CoW)** view models (such as `<yt-lockup-view-model>`). The extension's three-tier interception pipeline hooks into this outer Polymer lifecycle (`onYtPageDataFetched`, `onYtActionBoundListener_`), while its injected video cards already output native Wiz `lockupViewModel` structures.
> 
> For an empirical analysis of the YouTube runtime, transport mechanics, and serialization protocols, see [`docs/youtube/runtime-transport-and-wiz-migration.md`](./youtube/runtime-transport-and-wiz-migration.md).

---

### 2.4 YouTube Adapters Layer (`src/adapters/youtube/`)

Translates internal extension models into native YouTube Kevlar/Wiz structures:

- **`cardCreator.ts`**: Assembles native `lockupViewModel` video cards from `CachedVideo` models with thumbnail overlays (progress bar, hover actions) and metadata rows.
- **`menuCreator.ts`**: Builds standard 3-dots overflow menu (`MORE_VERT`) with native action endpoints:
  - Add to Queue (`ADD_TO_QUEUE_TAIL` / `addToPlaylistCommand`)
  - Save to Playlist (`BOOKMARK_BORDER` / `showSheetCommand` with Protobuf `PAadd_to_playlist` params)
  - Download (`offlineVideoEndpoint` / `getDownloadActionCommand` for non-live videos)
  - Share (`SHARE` / `shareEntityServiceEndpoint` with Protobuf `buildShareEntity` entity)
- **`commandBuilder.ts`**: Shared builders for `watchEndpoint`, `browseEndpoint`, `addToPlaylistCommand`, and `webCommandMetadata`.
- **`feedExtractor.ts`**: Path-based extraction of `richGridRenderer` contents, grid `targetId`, and localized UI labels (`extractMenuLabels`).
- **`feedInjector.ts`**: Array mutations (`injectFirstRow`, `injectMixed`, `injectFirstRowAndMixed`, `injectFullFeedPage`).
- **`adFilter.ts`**: Strips promotional renderers (`adSlotRenderer`, `promotedVideoRenderer`, `promotedSparklesWebRenderer`).
- **`notifier.ts`**: Dispatches native YouTube toast notifications via `ytd-app.resolveCommand` (MAIN world only).

---

### 2.5 Options Page & Popup (`src/pages/options/`)

Built with **Svelte 5** runes (`$state`, `$derived`, `$effect`) using a multi-view hash-routed architecture:

- **Views**:
  - `Settings`: Main configuration view with interactive SVG display mode cards, watched filter slider, living playlist card, sync status bar, and advanced timing settings.
  - `Help & FAQ` (`#help`, `#about`, `#faq`): User documentation (sorting rules, hover limitations, filter behavior), GitHub resources, and embedded diagnostics.
- **Living Playlist Card (`SyncSection.svelte`)**: Auto-parses pasted URLs (`?list=...`), displays canonical names and remote titles (`syncedPlaylistTitle`), and provides direct YouTube navigation.
- **Onboarding & Auth Banners (`StatusBanner.svelte`)**: Proactive alerts for required YouTube tab activation or missing authentication.
- **Diagnostics (`diagnostics.ts`)**: On-demand collection of extension state, tab diagnostics (`GET_TAB_DIAGNOSTICS`), InnerTube cache age, and experiment flags exported as JSON.

---

## 3. Storage Schema

### 3.1 Persistent Storage (`chrome.storage.local`)

```typescript
interface CachedVideo {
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

interface AppSettings {
  enabled: boolean;
  syncInterval: string;
  fullSyncInterval: string;
  maxVideos: number;
  displayMode: 'first-row' | 'mixed' | 'first-row-and-mixed' | 'full-feed';
  previousDisplayMode?: 'first-row' | 'mixed' | 'first-row-and-mixed';
  horizontalTopRow: boolean; // default false; applies to both modes with a top row
  videoOrder: 'default' | 'shuffle';
  filterAds: boolean;
  filterWatched: boolean;
  filterWatchedThreshold: number;
  playlistId: string;
}

interface SyncMeta {
  lastQuickSyncTime?: number;
  lastFullSyncTime?: number;
  cachedVideoCount: number;
  fullSyncFailureCount?: number;
  syncedPlaylistId: string;
  syncedPlaylistTitle?: string;
  isTruncated?: boolean;
}

interface LogEntry {
  timestamp: string;
  level: 'debug' | 'info' | 'warn' | 'error';
  context: string;
  message: string;
  count?: number;
  data?: unknown;
}

interface StorageSchema {
  settings: AppSettings;
  cachedVideos: CachedVideo[];
  syncLogs: LogEntry[];
  syncMeta: SyncMeta;
  sessionIndex?: number | null;
  delegatedSessionId?: string;
  remoteConfig?: RemoteConfigState;
}

interface RemoteConfig {
  innertube?: {
    clientVersion?: string;
  };
}

interface RemoteConfigState {
  config: RemoteConfig;
  etag?: string;
}
```

> **Note on InnerTube Context Cache:** `innertube_context_cache` is stored in `chrome.storage.local` under `INNERTUBE_CONTEXT_CACHE_KEY` separately with a 24h TTL, outside the core `StorageSchema` interface. When `clientVersion` changes via remote config, this cache is automatically cleared to ensure clean session generation.

### 3.2 Volatile Session Storage (`chrome.storage.session`)

```typescript
interface SyncProgress {
  type: 'quick' | 'full';
  phase: 'fetching' | 'saving';
  fetched: number;
  total: number;
  page: number;
  startedAt: number;
}

interface SessionStorageSchema {
  syncProgress?: SyncProgress;
  lastOpportunisticAttemptTime?: number;
}
```

### 3.3 Bridge & IPC Contracts

```typescript
type CacheStatus = 'awaiting-session' | 'pending-sync' | 'synced-empty' | 'ready';

interface BridgePayload {
  videos: CachedVideo[];
  settings: AppSettings;
  cacheStatus: CacheStatus;
  cacheOwnerSessionIndex: number | null | undefined;
  cacheOwnerDelegatedSessionId: string | undefined;
}

type ExtensionMessage =
  | { type: 'MANUAL_SYNC' }
  | { type: 'FULL_SYNC' }
  | { type: 'OPPORTUNISTIC_SYNC' }
  | { type: 'REPORT_SESSION'; payload: SessionInfo }
  | { type: 'APPEND_LOG'; payload: LogEntry };

type SyncResult =
  | { ok: true; syncType: 'quick'; freshCount: number; totalCached: number }
  | { ok: true; syncType: 'full'; videoCount: number }
  | { ok: false; syncType: 'quick' | 'full'; error: string };
```

### 3.4 Remote Configuration Subsystem

To decouple InnerTube client compatibility updates from browser extension store review delays, the extension dynamically fetches runtime configuration (`config/remote-config.json`) from GitHub.

- **Lifecycle & Execution:** Fetched at extension startup (`onStartup`), on install/update (`onInstalled`), and pre-fetched directly before every scheduled or manual full sync (`syncWatchLaterFull`) when not in a transient retry loop (`fullSyncFailureCount === 0`).
- **Fast Timeout & Fail-Safe Fallback:** Uses a bounded 3-second timeout (`FETCH_TIMEOUT_MS = 3s`). If offline or if GitHub is unreachable, falls back to the locally cached config or bundled default (`DEFAULT_CLIENT_VERSION = '2.20260205.04.01'`) without interrupting sync execution.
- **HTTP Caching:** Uses `If-None-Match` (ETag) for conditional requests (`304 Not Modified`) to eliminate unnecessary network transfer and avoid rate limits.
- **Language-Independent Header Extraction:** In `playlistFetcher.ts`, declared total video count is extracted structurally:
  - Modern `PageHeader` (`contentMetadataViewModel`): scans `metadataRows` for the first `metadataParts` entry containing numeric digits (language-agnostic).
  - Legacy `PlaylistHeader` (`num_videos`, `stats[0]`, `brief_stats[0]`, or `byline` with `playlistBylineRenderer.text.runs[0]`).
  - If header extraction yields no valid count, returns `undefined` (strictly no speculative fallbacks).
- **Continuation Truncation & Cache Protection:** If YouTube InnerTube deprecates the active `clientVersion`, pagination halts prematurely. When `playlistFetcher.ts` detects that `has_continuation` ended while declared videos are missing (`missingCount >= 20`), it flags `isTruncated: true`. In `sync.ts`, if truncation occurs and the previous cache was larger than the fetched batch, prefix merging (`mergeByIdAnchor`) is applied to protect user feed from data loss. The `isTruncated` state is saved in `SyncMeta` and returned in `SyncResult`, allowing `SyncStatusBar` to gently surface "Partial sync (YouTube limited)" with an amber dot and preserved video count until the next successful full sync.
