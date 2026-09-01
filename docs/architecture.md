# Technical Architecture - Watch Later Feed for YouTube™

This document describes the technical flow, storage schemas, and injection strategies for the YouTube Watch Later Feed extension.

## 1. High-Level Flow Diagram

```mermaid
sequenceDiagram
    autonumber
    actor User as User
    participant Main as MAIN World Content Script<br/>(mainWorld.iife.ts)
    participant Isolated as Isolated Content Script<br/>(content/content.ts)
    participant BG as Background Service Worker<br/>(background/background.ts)
    participant Storage as chrome.storage.local
    participant YT as YouTube API / Page

    %% Background cache flow
    loop Every Sync Interval (e.g. 30 min)
        BG->>YT: Fetch Watch Later using youtubei.js (with session cookies)
        YT-->>BG: Return Raw Playlist Items
        BG->>BG: Map to CachedVideo[]
        BG->>Storage: Cache CachedVideo[] + syncMeta
    end

    %% Inject Flow on Cold Load
    User->>YT: Open youtube.com
    Note over Main: Runs at document_start
    Main->>Main: Intercept window.ytInitialData (Tier 1 — safety net)
    Main->>Main: Hook ytd-app.onYtPageDataFetched (Tier 2 — primary)
    Main->>Main: Hook ytd-app.onYtActionBoundListener_ (Tier 3 — continuations)
    
    Isolated->>Storage: Read CachedVideo[] & Settings
    Storage-->>Isolated: Return Cache & Settings
    Isolated->>Main: Send Cache & Settings via DOM event or hidden element
    
    Main->>Main: Modify pageData.response in-place (onYtPageDataFetched)
    Main->>YT: Render Modified JSON (Native YouTube engine)
    
    %% Infinite Scroll
    Note over YT: User scrolls down
    YT->>Main: Synthetic yt-append-continuation-items-action
    Main->>Main: Fill continuationItems with next local WL page
    Main->>YT: YouTube appends via native rich-grid handler
    
    %% SPA Navigation
    Note over YT: User navigates away then returns to homepage
    YT->>Main: yt-navigate-finish (update currentPage)
    YT->>Main: onYtPageDataFetched fires with new pageData
    Main->>Main: Modify pageData.response in-place
    Main->>YT: Render Modified JSON
```

## 2. Component Design

### 2.1 Background Service Worker (`src/pages/background/background.ts`) & Session Coordinator (`sessionCoordinator.ts`)
- **Responsibility:** Periodically fetches and caches the Watch Later playlist, coordinates session transitions, and manages alarms.
- **Library:** `youtubei.js` (uses the browser's active cookies since it runs in the extension context).
- **Execution:** Runs in the background. Listens to `chrome.alarms` for periodic syncs and `chrome.runtime.onMessage` for manual refresh requests and session discovery reports (`REPORT_SESSION`).
- **Sync Strategy & Architecture:**
  - **Module Splitting:** The sync engine is divided into distinct layers: `innertubeClient` handles HTTP auth policies, `playlistFetcher` handles continuation generators, `cacheReconciliation` handles ID-anchored merging, and `sync.ts` acts purely as an orchestrator and handles background idling prevention.
  - **Quick Sync:** Fetches and merges up to 20 MWEB videos into the cache prefix. It may follow continuations when the preceding page has fewer than 20 playable videos.
  - **Full Sync:** Fetches MWEB pages through `youtubei.js` continuations up to the configured maximum and atomically replaces the cache only after the complete fetch succeeds.
  - **Session Coordinator & Sync Preemption:** Every sync run owns an `AbortController`. During login, profile switch, or logout, the coordinator aborts and waits for the active run to finish cleanup before atomically resetting account-scoped storage and restarting alarms.
  - **Preemptive Invalidation:** The active run checks its signal immediately before cache commit. Since `saveSyncResult()` begins its single storage write synchronously, a session reset either prevents the old commit or executes after it and becomes the final state.
  - **Network Cancellation:** The authenticated `youtubei.js` fetch adapter combines the sync signal, library request signal, and a 30-second timeout with a portable `AbortController` implementation compatible with Firefox 115.

### 2.2 Isolated Content Script (`src/pages/content/content.ts`)
- **Responsibility:** Serves as a passive sensor and bridge between `chrome.storage.local` and the MAIN world context.
- **Context:** Runs in the standard isolated extension context. It has access to `chrome.storage` but cannot access the page's global variables like `window.ytInitialData`.
- **Injection Flow:** The manifest loads the compiled MAIN-world script at `document_start`, while the isolated content script loads storage data and sends it across the DOM bridge.
- **Bridge mechanism:** Reads data from storage, then dispatches data via `window.postMessage` (`MAIN_WORLD_READY_EVENT`) carrying the cached videos, settings, and cache ownership metadata to the MAIN world script.
- **Live Multi-Tab Synchronization:** Listens to `chrome.storage.onChanged` so that when sync completes or account switches occur in any tab, all other open YouTube tabs automatically receive updated bridge payloads.

### 2.3 MAIN World Content Script (`src/pages/content/mainWorld.iife.ts`)
- **Responsibility:** Modifies the homepage feed data before rendering.
- **Context:** Runs in the `MAIN` world (same context as YouTube's scripts) at `document_start`.
- **Page-Aware Routing:** A `pageRouter` module resolves the current URL pathname to a `YtPageType` (currently `'home'` or `'unknown'`). All injection is guarded by `isActivePage()` — non-home pages are skipped. The current page type is updated on `yt-navigate-finish` events for SPA navigation.
- **Interception Strategy (Three-Tier, Unified ytd-app Hooks):**
  1. **Tier 1: `ytInitialData` getter/setter (Advisory Early Patch):** Redefines `window.ytInitialData` using `Object.defineProperty`. Captures pre-existing values and patches them when bridge data arrives. With the Tier 2 deferral gate in place, this is a best-effort pre-patch — if bridge data arrives before `onYtPageDataFetched` fires, Tier 1 delivers it; if not, Tier 2 holds the rendering pipeline until data is ready.
  2. **Tier 2: `onYtPageDataFetched` hook (Authoritative Gate — Cold Loads + SPA Navigation):** Monkey-patches `ytd-app.onYtPageDataFetched` to intercept `detail.pageData.response` before YouTube's renderer processes it. Mutates the response object in-place. On cold load with missing `bridgeData`, defers calling the original method for up to 150 ms via `deferUntilBridgeData()`. Fires for both initial page loads and SPA navigations (e.g., clicking the YouTube logo or browser Back/Forward).
     - **Filter Chip & Cache Lifecycle:** When returning to Home via SPA Back navigation, YouTube checks its in-memory cache. If `response.cacheMetadata.isCacheHit === true`, the previous feed state (e.g. an active topic chip) is restored, and `FeedSessionManager.isNativeChipActive` is preserved. If `isCacheHit` is false/undefined (fresh load or clicking the «All» tab), YouTube resets to the root «All» feed, and `isNativeChipActive` is reset to `false`.
  3. **Tier 3: `onYtActionBoundListener_` hook (Infinite Scroll Continuations & Chip Selection):** Monkey-patches `ytd-app.onYtActionBoundListener_` to intercept action events before processing:
     - **Chip Selection (`yt-reload-continuation-items-command`):** When the user clicks a topic filter chip (e.g. Music, Gaming), YouTube sends a reload continuation command. The hook detects this on the Home page and sets `isNativeChipActive = true`, immediately shielding all native chip items from extension modification.
     - **Append Continuation (`yt-append-continuation-items-action`):** For normal infinite scroll continuations, it mutates `continuationItems` in-place only when not in native chip mode and when `targetId` matches the active homepage rich grid. For Full Feed modes, it recognizes the extension's synthetic continuation marker and fills that action with the next local Watch Later page. Non-feed structures (e.g. comments) are filtered out by `extractFeedItems()` returning null.
  4. **Session Info:** Listens to `DOMContentLoaded` to extract `SESSION_INDEX` and `DELEGATED_SESSION_ID` directly from `window.ytcfg` and dispatches them back to the isolated script.
  5. **Cold-Load Deferral Gate:** On cold load, if `bridgeData` has not yet arrived when `onYtPageDataFetched` fires on an active page, the hook defers calling the original method for up to 150 ms. This holds YouTube's rendering pipeline at the data gateway — the DOM grid does not yet exist at this point, so the user sees only the standard loading skeleton. When bridge data arrives (typically 5–30 ms), the deferred call proceeds with fully patched data. If the timeout expires without bridge data (extension disabled, storage failure), the call proceeds with unpatched data for graceful degradation. SPA navigations and non-active pages bypass the deferral entirely (zero overhead). Tier 1 (`ytInitialData`) becomes advisory: it pre-patches data if timing allows, but the Tier 2 deferral is the authoritative gate.
  6. **Event Debugger Controller (`window.__ytDebug`):** Exposes a runtime debugger controller on `window.__ytDebug`. Enabled automatically in development builds; initialized in a disabled state in production builds (`enabled: false`) with on-demand activation via `window.__ytDebug.enable()`.
- **Modification Logic:**
  - Extracts the core video array from the YouTube payload (navigating through structural paths like `contents.twoColumnBrowseResultsRenderer.tabs[0].tabRenderer.content.richGridRenderer.contents`).
  - **Option 1 (First Row):** Determines dynamic columns (N) based on `window.innerWidth`. Substitutes the first N items in the `contents` array with Watch Later videos mapped to YouTube's `richItemRenderer` structure.
  - **Option 2 (Mixing):** Replaces items at specific intervals (e.g., every 3rd or 4th item) with Watch Later videos. Random mixed mode keeps a module-level shuffled deck and cursor so initial rows and later continuation pages sample without replacement until the homepage feed state is reset.
  - **Option 3 (Full Feed):** Clears the entire `contents` array (via `splice(0)`) and fills it exclusively with Watch Later videos paginated at `columnCount × 4` per page. The first page receives a synthetic `continuationItemRenderer` whose endpoint is a local `appendContinuationItemsAction` marker, not a server `/browse` token. YouTube's own `ytd-continuation-item-renderer` observes the sentinel, routes the action, and `ytd-rich-grid-renderer` appends the supplied `continuationItems`. A module-level offset cursor (`fullFeedOffset`) is advanced on each synthetic continuation and reset on cold load/SPA navigation. In sequential mode the synthetic continuation is omitted at the end. In shuffle mode, the playlist is pre-shuffled once at reset time with Fisher-Yates; when the offset exceeds the playlist length the array is re-shuffled and the cursor restarts from zero.
  - **Option 4 (Ad Filtering):** Scans the feed list and filters out elements containing known ad renderer keys.

### 2.4 Options Page (`src/pages/options`)

- **Responsibility:** Configuration UI and diagnostics dashboard.
- **Settings Saved:**
  - `enabled`: `boolean` (toggle feed modification on/off).
  - `syncInterval`: Quick sync frequency in minutes (e.g. `'30'`).
  - `fullSyncInterval`: Full sync frequency in minutes (e.g. `'1440'`).
  - `maxVideos`: Maximum videos to cache during full sync (20–5000, default `500`).
  - `displayMode`: `'first-row'` | `'mixed'` | `'first-row-and-mixed'` | `'full-feed'`.
  - `videoOrder`: `'default'` | `'shuffle'`.
  - `playlistId`: Target playlist ID (defaults to `'WL'` for Watch Later).
  - `filterAds`: `boolean` (hide promotional cards).
  - `filterWatched`: `boolean` (hide watched videos).
  - `filterWatchedThreshold`: `number` (watch percentage threshold, 1–100%, default `80`).

## 3. Storage Schema

Saved in `chrome.storage.local`:

```typescript
interface CachedVideo {
  id: string;
  title: string;
  thumbnailUrl: string;
  thumbnailWidth: number;
  thumbnailHeight: number;
  durationText: string;
  authorName: string;
  authorUrl: string;
  authorId?: string;
  viewCountText: string;
  publishedTimeText: string;
  percentDurationWatched?: number;
  setVideoId?: string;
}

interface AppSettings {
  enabled: boolean;
  syncInterval: string;
  fullSyncInterval: string;
  maxVideos: number;
  displayMode: 'first-row' | 'mixed' | 'first-row-and-mixed' | 'full-feed';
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
}

interface StorageSchema {
  settings: AppSettings;
  cachedVideos: CachedVideo[];
  syncLogs: LogEntry[]; // Debugging log entries
  syncMeta: SyncMeta;
  sessionIndex?: number;
  delegatedSessionId?: string;
}
```

External runtime messages are validated with **Valibot** (`ExtensionMessageSchema`). Internal storage reads use the extension's TypeScript contracts, with runtime validation reserved for settings/session migrations.

Manual sync messages return a discriminated result:

```typescript
type SyncResult =
  | { ok: true; syncType: 'quick'; freshCount: number; totalCached: number }
  | { ok: true; syncType: 'full'; videoCount: number }
  | { ok: false; syncType: SyncType; error: string };
```
