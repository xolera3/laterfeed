# Technical Architecture - Watch Later Feed for YouTube™

Technical architecture, data flows, storage schemas, and Kevlar injection mechanics for `yt-watchlater`.

### Browser requirements

The declared desktop minimum is Chrome 124 / Firefox 140. Firefox 140 provides the built-in data collection consent prompt declared in `manifest.firefox.json`. The shared manifest disables the extension in private windows so that private YouTube sessions cannot reach the shared background state and local storage.

Required platform boundaries:

| Contract | Chrome | Firefox |
| --- | --- | --- |
| Manifest `content_scripts.world: MAIN` | 111 | 128 |
| `AbortSignal.any()` | 116 | 124 |
| `AbortSignal.timeout()` with `TimeoutError` semantics | 124 | 100 |

Sources: [MAIN-world compatibility](https://github.com/mdn/browser-compat-data/blob/main/webextensions/manifest/content_scripts.json), [abort signal compatibility](https://github.com/mdn/browser-compat-data/blob/main/api/AbortSignal.json). Chrome 103–123 implements timeout with `AbortError`; using 124 preserves the sync retry classifier's distinction between deadlines and user cancellation without compatibility code. Optional CSS wrapping improvements and guarded CSS `zoom`/`scrollend` do not raise these requirements. Vite's default JS targets (Chrome 111 / Firefox 114 among others) are below the declared minimum. Build transforms do not supply missing runtime APIs. These requirements follow code and platform contracts. Installation, session capture, homepage navigation and browser-specific rendering still require acceptance testing on the declared versions.

---

## 1. High-Level Flow Diagram

```mermaid
sequenceDiagram
    participant BG as Background sync
    participant Storage as chrome.storage
    participant Isolated as Isolated content script
    participant Main as MAIN capture listeners
    participant YT as YouTube navigation/action consumers
    BG->>Storage: Store normalized playlist snapshot
    Isolated->>Storage: Read settings/cache/session
    Isolated->>Main: Validated bridge snapshot
    Note over Main: document_start: capture listeners + advisory ytInitialData
    YT->>Main: yt-page-data-fetched, original pageData reference
    alt Bridge ready and supported Home
        Main->>Main: Activate rich-grid owner; restore replay or modify new feed
    else Bridge not ready
        Main->>Main: Leave this publication native; no asynchronous gate
    end
    Main-->>YT: Same event continues with original payload
    YT->>Main: yt-action append/reload/chip
    Main->>Main: Validate envelope, target and owner; update state/payload
    Main-->>YT: Native consumer appends/renders
    Note over Main,YT: All may restore cachedContents without a page response
```

---

## 2. Component Design

### 2.1 Background Service Worker (`src/pages/background/`)

Handles authenticated background fetching, playlist pagination, cache reconciliation, session transitions, and alarm scheduling:

- **`background.ts`**: Entry point. Listens for runtime lifecycle events (`onInstalled`, `onStartup`), storage changes, alarms, and dispatches messages (`MANUAL_SYNC`, `FULL_SYNC`, `CANCEL_SYNC`, `OPPORTUNISTIC_SYNC` with a 5-minute session-storage cooldown per profile, `REPORT_SESSION`, `SAVE_ACCOUNT_SETTINGS`, `REMOVE_CACHED_VIDEO`, `MOVE_PLAYLIST_VIDEO`, `VERIFY_ARCHIVE_PLAYLIST`, `FETCH_USER_PLAYLISTS`, `APPEND_LOG`). Manual/opportunistic requests carry the intended profile. Cancellation from popup/options also identifies the exact running operation. Removal and archive moves check profile and playlist ownership (`playlistActions.ts` executes `ACTION_ADD_VIDEO` to `settings.archivePlaylistId` first outside the account queue, then `ACTION_REMOVE_VIDEO` / `ACTION_REMOVE_VIDEO_BY_VIDEO_ID` on the source playlist, then acquires the account queue briefly to remove from local cache; `VERIFY_ARCHIVE_PLAYLIST` checks editability and fetches the archive playlist title from the options page when the selected account is active; `FETCH_USER_PLAYLISTS` in `userPlaylists.ts` fetches the active account's `FEplaylist_aggregation` list via `client.getPlaylists()` for the options playlist picker). Settings writes come from extension controls.
- **`storageMigrations.ts`**: Background-owned initialization, schema readiness, and reset coordinator. Gates background domain work; read-only clients take a zero-worker-wakeup fast path when `storageSchemaVersion` matches and fall back to readiness IPC otherwise. Keeps `storageSchemaVersion: 1` across additive changes, migrates legacy v1.0.x global cache keys best-effort into profile-scoped keys, and supports atomic future breaking steps via `storageMigrationRunner.ts`. See [storage migrations](storage-migrations.md) for durability tiers, rollback rules, recovery, and persisted-data workflow, and [ADR 0007](decisions.md#0007-background-owned-versioned-storage-and-resilient-recovery) for the architectural decision.
- **`alarms.ts`**: Quick, Full and retry alarm names identify their profile. Scheduling retains only the active enabled profile's playlist alarms. The sync runner rejects a queued alarm for a different profile. Profile activation reconstructs periodic deadlines from prior successful syncs. A missing Full Sync or a different selected playlist gets an early Full deadline. A stale Quick cache can refresh on tab activation. Worker reactivation preserves matching deadlines and repairs missing alarms. Diagnostics expose alarm labels without profile IDs.
- **`syncErrorClassifier.ts`**: Implements YouTube Web Client's 3-tier error model (`kG`/`vSk`), classifying failures into Type 1 (Network drops in Chrome & Firefox, timeouts), Type 2 (Transient HTTP 429, 503, 504), and Type 3 (Fatal HTTP 400/401/403/404/500/502, alert errors, missing auth, schema drift).
- **`sessionCoordinator.ts`**: Serializes profile transitions and preference writes with sync startup through `accountOperations.ts`. Unresolved reports leave the active routing alone. On a confirmed change, the coordinator cancels and drains the current run before committing the new `sessionInfo` and active settings projection. Switches, reindexing and logout preserve profile caches. Logout and disabled profiles stop playlist scheduling. The visible tab requests an opportunistic Quick Sync after the report. The runner captures the active profile and settings, checks playlist provenance and staleness, and claims the profile's cooldown before starting work outside the queue.
- **`syncRunner.ts`**: Allows one active run, with Full Sync able to preempt Quick Sync. Periodic Quick Sync requires an engaged YouTube tab, including a tab considered active, audible or recently accessed. Manages `AbortController` per run. Network failures report an offline message in the sync result if the browser reports `navigator.onLine === false`. Diagnostics retain the original error for Full Sync retry classification. Full Sync success clears its retry alarm before releasing the run. After Full Sync or tab-activation Quick Sync, periodic alarm updates share the account operation queue with settings writes and use the latest intervals for the profile and playlist that still own the schedule. The queue can drain the run independently of those updates. Alarm failures are logged separately and preserve committed outcomes.
- **`sync.ts`**: Quick Sync collects up to 20 videos and merges them with the same playlist's cache by video ID. With an empty cache, it stops at the first page that yields usable videos. Full Sync collects up to `maxVideos` and atomically replaces the cache and its metadata. A failed page request or unrecognized response shape stops Full Sync before the cache write. The Full Sync heartbeat uses `chrome.runtime.getPlatformInfo` to keep the MV3 worker active.
- **`innertubeClient.ts`**: Uses `shared/authCookies.ts` to scan cookie candidates (`__Secure-3PAPISID`, `__Secure-1PAPISID`, `__Secure-PAPISID`, `SAPISID`, `APISID`) for `Authorization: SAPISIDHASH`; diagnostics uses the same selector and exports only availability. Configures MWEB by default (selected over WEB because MWEB yields high-resolution thumbnails suitable for desktop homepage cards, despite 20-item batches) and supports `ClientType.WEB` for `FEplaylist_aggregation` (which requires WEB on `www.youtube.com`), with custom headers (`Origin`, `Referer`, `X-Origin`, `X-Youtube-Bootstrap-Logged-In`). Native `AbortSignal.any()` combines sync cancellation, the request signal and a 30s `AbortSignal.timeout()` per HTTP request. The connection remains active through body consumption by youtubei.js, including session discovery and HTTP errors; the wrapper returns the original response at headers without buffering or early cleanup. A deadline's native `TimeoutError` propagates to sync retry classification; explicit sync cancellation is handled by the runner. Native timeout cannot be explicitly cleared on early completion and measures active time (suspended workers pause it), as specified by the platform.
- **`innertubeCache.ts`**: Implements `ICache` (`InnertubeStorageCache`), caching InnerTube context tokens in `chrome.storage.local` (`innertube_context_cache`, 24h TTL).
- **`playlistFetcher.ts`**: Async generator (`fetchPlaylistPages`) streaming playlist pages via `client.getPlaylist()` and `playlist.getContinuation()`. An absent continuation ends pagination.
- **`cacheReconciliation.ts`**: ID-anchored reconciliation (`mergeByIdAnchor`). Anchors on the first matching video in `oldCache`, preserves the tail without duplicates, and falls back to positional merge on full reorders.
- **`videoMapper.ts`**: Maps `YTNodes.PlaylistVideo` and `YTNodes.LockupView` nodes into canonical `CachedVideo` models after validating their ID, title and thumbnail URL with one Valibot schema. Legacy rows marked unplayable are skipped before validation. Invalid fields on explicitly playable rows and invalid legacy playability flags are logged. Missing fields on individual lockups are skipped quietly.
- **`commands.ts`**: Dispatches the WebExtension commands declared in [manifest.json](../manifest.json). Toggle mode switches between Full Feed and the previous mode and reloads the active YouTube homepage. Quick Sync triggers a manual sync and displays toast feedback.
- **`backgroundLogger.ts`**: Uses the shared logger's module prefixes/verbosity and writes warnings/errors to `chrome.storage.local` (`syncLogs`). This journal retains 50 entries (context up to 100 characters, message up to 2,000), with deduplication and at most 50 pending writes; storage failures stay console-only. Page error logs are normalized through Valibot and limited to 20 messages per tab per 10 seconds (at most 64 tracked tab IDs). Malformed/oversized entries are rejected without persistent rejection logs. The journal records unexpected per-item mapping exceptions and warns once if a Full Sync finds video candidates but maps none. It also records finite horizontal-row failure reasons.
- **Support recording (`supportRecorder.ts`)**: Sole writer of separate optional `supportCapture`/`supportLogs` local keys. Options-only Start/Stop/Clear and appends share its queue. Start creates a capture ID and replaces only support history; Stop retains history; Clear removes only support keys. Policy and the latest 200 entries survive restarts. Token checks at admission and queued execution exclude stale writes. Admission is bounded to 50 pending writes and 60 messages per tab/10 seconds (64 buckets), independently of ordinary errors. Producers use the shared logger's optional sink through existing diagnostics transport; page-origin records are validated and labeled `page`, with sender-derived tab metadata. See [diagnostics](diagnostics.md) for envelope, limits, coverage and privacy.

---

### 2.2 Isolated Content Script (`src/pages/content/content.ts`)

Passive sensor and bridge between `chrome.storage` and the MAIN world context:

Both the Chrome and Firefox builds package this entry as a standalone IIFE through CRXJS, injecting it directly at `document_start` with its imports bundled into the same file instead of loading them through a dynamic-import content-script loader.

- **Bridge Dispatch**: Waits for `YTWL_MAIN_READY`, reads one `loadAccountSnapshot(pageDataSyncId)` containing profile settings, session/cache owner, videos and metadata, computes derived `CacheStatus` (`awaiting-session` | `pending-sync` | `synced-empty` | `ready`), and dispatches `BridgePayload` via `window.postMessage` (`YTWL_BRIDGE_DATA`). `settingsAccountId` identifies the local document's preferences independently of `cacheOwnerDataSyncId`. `cachePlaylistId` identifies the source of the offered cache and determines its card actions, including when returning to Watch Later with a previous playlist's cache. MAIN requires matching stable identity and routing context before feed changes. Unidentified documents remain native.
- **Multi-Tab Sync**: Listens to `chrome.storage.onChanged` to push updated bridge data to all open tabs on sync completion or settings edit. MAIN world retains each document's initial feed settings and its cache when the playlist source changes. Reloading YouTube adopts the new settings and source.
- **Sensors & Relays**:
  - `visibilitychange`: MAIN republishes its session on activation; enabled identified content dispatches profile-scoped `OPPORTUNISTIC_SYNC`, with staleness checked in background.
  - `SESSION_INFO_EVENT`: Receives document identity and transient `routingReady` through `shared/pageSession.ts`. MAIN takes the full opaque identity, numeric account index and explicit logout from the initial/page payload's `responseContext` (see below). A matching `ytcfg` identity/index supplies optional `DELEGATED_SESSION_ID` and `USER_ACCOUNT_NAME` and confirms sync routing; complete `ytcfg` also supports pages without that payload shape. Missing config fields are unresolved, never evidence of logout; config logout requires `LOGGED_IN === false`. MAIN resamples on bootstrap access, DOM readiness, page publication and activation, deduplicating unchanged samples. Content reads only the document profile’s cache. Before routing is ready, it can offer that cache when the last confirmed route also matches the document profile and index. Only visible, routing-ready documents report `REPORT_SESSION`; unresolved routing also withholds opportunistic sync and `GET_ACCOUNT_SESSION` replies used by popup/shortcuts. The readiness flag is not forwarded to background or persisted.
  - `GET_ACCOUNT_SESSION`: Returns the isolated document's normalized local session to the popup and keyboard shortcuts. This identifies their intended profile without relying on the last globally reporting tab. After subscribing to session updates, the isolated script requests one current sample from MAIN in case it missed the initial publication. If the isolated script starts first, MAIN's initial publication reaches the existing listener.
  - `SHOW_TOAST`: Renders keyboard-shortcut feedback from background IPC directly in the isolated world's [LaterFeed notification UI](youtube/notifications.md). Cache-status notifications use the same UI without IPC.
  - `REMOVE_CACHED_VIDEO_EVENT`: Validates profile/playlist/video fields and matches the profile to the document's routed identity. Background accepts the relay from a top-level YouTube document and serializes the update against profile and playlist changes. It drains an in-flight sync only if that sync writes to the cache being updated.
  - `MOVE_PLAYLIST_VIDEO_EVENT` / `MOVE_PLAYLIST_VIDEO_RESULT_EVENT`: Validates profile/playlist/video fields against the document's routed session, relays `MOVE_PLAYLIST_VIDEO` to the background worker (which reads the target `settings.archivePlaylistId` from storage), displays a failure-only toast if the move fails, and emits the result back to MAIN world so hover toggle state locks or reverts.
  - `GET_TAB_DIAGNOSTICS`: Responds with page type, viewport, the MAIN readiness marker, grid presence, and a validated on-demand MAIN snapshot. The `YTWL_TAB_DIAGNOSTICS_REQUEST` / `YTWL_TAB_DIAGNOSTICS_RESPONSE` relay has a 200ms deadline; its result distinguishes success, timeout, malformed response and page error. The MAIN snapshot includes bridge/cache/feed state, target presence as a boolean, and only the ten experiment flags read by `utils/grid.ts`. Unreadable/invalid flags produce `experiments: null` while retaining the other page state; `{}` means a valid empty flag set. A readiness marker alone does not establish bridge delivery. Page-origin diagnostic/log event strings are bounded before parsing.

---

- **Payment return.** The server redirects to the fixed Plus path using the saved runtime extension origin. `PlusPage.svelte` performs bounded confirmation reads on `payment-return=1`. The worker recovers the saved attempt and verifies account access on completion. See [Plus integration](plus-integration.md#payment-return).

### 2.3 MAIN World Content Script (`src/pages/content/mainWorld.iife.ts`)

The shared manifest points to the TypeScript entry. CRXJS bundles its imports into a standalone IIFE per build for direct `document_start` execution in the page realm. The script mutates YouTube's Kevlar JSON payloads in place before rendering.

- **Page Routing (`pageRouter.ts`)**: Activates only on homepage (`/`). Non-home routes bypass modification entirely.
- **Named Kevlar capture (`feedInterception.ts`)**: Window capture listeners for `yt-page-data-fetched` and `yt-action` run before native consumers, without app-method overrides, cancellation or replay. Valibot validates envelopes; opaque payload leaves retain original references. The MAIN script resolves route context for each event.
- **Advisory bootstrap**: `ytInitialData` getter/setter may patch before publication. Once a page event has been consumed, a late bridge does not mutate that old bootstrap payload. If bridge data is unavailable at publication, native rendering continues synchronously; there is no cold-load Promise deferral or automatic repair/reload.
- **Document identity (`dispatchSessionInfo.ts`)**: Validates `responseContext.mainAppWebResponseContext.{datasyncId,loggedOut}` and `responseContext.webResponseContextExtensionData.ytConfigData.sessionIndex` with Valibot. The explicit paths were verified against the 2026-10-22 project capture (`prepared/inline-script-028.js`, lines 54–57 and 131–136). The setter normalizes the assigned payload directly; an already-present bootstrap value and each validated page publication use the same path. Reporting and feed cache-owner checks share this document identity without reading the intercepted global getter recursively. Payload identity takes priority over mismatched/stale config; config supplements routing/name only when both full identity and index match. An identified payload without matching config may use an eligible existing cache but cannot replace background routing. Explicit `loggedOut: true` is sufficient for logout. The persisted session/cache formats and storage schema version are unchanged.
- **Page sessions (`FeedSessionManager.ts`)**: `feedModifier` activates the owner once for both bootstrap and page events, notifying the row lifecycle before capturing presentation data. WeakMap snapshots keyed by native `richGridRenderer` object identity preserve the latest video order/cursor, target and topic state when switching away; the active state lives in the manager's fields. A new owner resets state even when targetId is reused. Replay restores known state without relying on `cacheMetadata.isCacheHit`; a WeakSet prevents duplicate array injection. Document-local removal revisions filter deletions made after a cached snapshot and adjust its cursor on restore; newer snapshots can retain a re-added video.
- **Continuation**: Mixed insertion mutates native continuationItems. Full Feed fills owned synthetic append commands from its local snapshot and binds successor commands to the current result set of the active feed owner. A confirmed result replacement invalidates the earlier continuations. Interception explicitly passes whether the publication allows continuation consumption, keeping route context unchanged. Suppressed synthetic commands lose their target ID so the native consumer cannot remove the current sentinel. Missing/foreign target IDs do not authorize native-feed mutation. A target ID alone is not a unique page-generation identifier.
- **Full Feed search**: The toolbar uses the same text, channel, duration and progress filters as Scrollable Top Row. When a toolbar action changes the results, the grid adapter dispatches a BODY reload and confirms that the grid accepted the exact replacement array before committing the results and cursor. The toolbar restores the applied query and order from the active feed snapshot on Back and after leaving a native topic. Navigation discards pending text edits. A removal updates local results and pagination, clears outdated counts, and leaves any previously rendered cards in place until the next result change. The empty state describes the last confirmed result. See [Home grid dependencies](youtube/horizontal-top-row.md#youtube-dependency-rules).
- **Chips**: The shared capture listener validates select/deselect names and a chip-renderer origin inside Home. It owns topic state for every mode; a reload command alone is not classified as a topic selection. `CustomHorizontalRow.nativeChipChanged` performs UI cleanup/restoration, including All's local cachedContents restore, without a second chip listener.
- **Removal relay**: A validated `yt-open-popup-action` for the configured playlist updates MAIN cache/session state and emits `YTWL_REMOVE_CACHED_VIDEO` for the existing privileged storage boundary.
- **Archive action (`archiveActionHandler.ts`)**: Capture-phase click handler in MAIN world for injected hover archive buttons and 3-dots menu items (`data-target-id="ytwl-move-to-archive:<videoId>"`), guarding in-flight/already-moved items and locking or reverting optimistic `CHECK` toggles from `MOVE_PLAYLIST_VIDEO_RESULT_EVENT`.
- **Custom-row navigation lifecycle**: Outgoing mounted rows remain with cached native Home. Hidden work pauses; native ownership/visibility controls disposal/resumption. A cached topic replay recaptures the saved default-feed presentation so All can restore the row. Native owner replacement ends its view lifetime.
- **Short top-row caches**: The existing Top Row column strategy selects native insertion for a one-row cache and the custom viewport for larger caches. The choice and default-feed source are retained per rich-grid owner, including topic/replay transitions. No DOM nodes are transferred between layouts.
- **Feed Injection Modes (`feedInjector.ts` & `feedModifier.ts`)**:
  - `first-row`: Prepends a regular first row, preserving native recommendations below. Opt-in `horizontalTopRow` instead mounts `CustomHorizontalRow` immediately before the home grid's managed `#contents`, using fresh native cards and browser scrolling. The same toggle in `first-row-and-mixed` uses the custom row in place of prepended cards; mixing continues below. `CustomHorizontalRow` owns eligibility/lifecycle, `HorizontalRowView` owns the bounded viewport, and YouTube adapters isolate observed card/geometry/control contracts. At most three pages plus a focused card are mounted. Saved-card height is measured and retained until geometry changes; one native reference supplies responsive width/gap/columns. Missing geometry is never replaced with guessed dimensions. Native arrow UI and a one-shot popup close action preserve card interactions; readiness is bounded and failure omits the row without DOM repair. Row capture failures leave Mixed insertion active. A new feed selection survives disposal of its predecessor when YouTube replaces the native container. This scoped exception to payload-only rendering is accepted in ADR 0004. See the [support contract and acceptance criteria](youtube/horizontal-top-row.md).
  - `mixed`: Inserts cards at regular intervals (`splice(i, 0, card)`).
  - `first-row-and-mixed`: Prepends first row and interleaves remaining videos.
  - `full-feed`: Clears feed (`splice(0)`), fills with local page (`columns * 4`), and appends synthetic continuation sentinel. Finite mode ends when cached videos are exhausted.
  - `filterAds`: Filters promotional renderers (`AD_CONTENT_KEYS`) and logs warnings for unrecognized ad-like keys.
- **Event Debugger (`window.__ytDebug`)**: Dev-only runtime controller (tree-shaken from production builds) for inspecting YouTube action bus events (`enable`, `disable`, `configure`, `status`).
- **Feed logging (`feedLogging.ts`)**: Fixed warn/error issue codes still report the first occurrence per code/document through `LOG_EVENT` → isolated → `APPEND_LOG` to the 50-entry error journal. These error messages retain finite metadata and exception classes, without raw payloads/IDs/exception text. Ordinary traces go to the YouTube console in testing and development. Production captures them from the YouTube tab only during support recording. Raw exceptions accompanying those issue reports remain limited to development or explicit support recording. Structured debug milestones describe bridge preparation/post/receipt, actual cache/session commits, feed results and row readiness without driving behavior. The broad `feedLifecycleDiagnostics.ts`, event debugger and experiment debugger are DEV-only manual tools; no automatic research listeners/probes start with the document. The feed collector's Stop/record limit removes listeners and follow-up timers. All reporting remains local best-effort and may miss early/shutdown events.

#### 2.3.1 Kevlar and component migration

Named Kevlar page/action contracts are the accepted integration boundary (ADR 0005). Interception does not call Polymer lifecycle/data methods or minified dispatchers. The horizontal card adapter uses the explicit card contract accepted in ADR 0004.

See [ADR 0005](decisions.md#0005-synchronous-named-kevlar-capture-and-per-feed-replay-state) for the accepted event-ingress contract.
---

### 2.4 YouTube Adapters Layer (`src/adapters/youtube/`)

Translates internal extension models into native YouTube Kevlar/Wiz structures:

- **`cardCreator.ts`**: Assembles native `lockupViewModel` video cards from `CachedVideo` models with thumbnail overlays (progress bar, hover actions) and metadata rows.
- **Playlist actions**: Card add/remove actions target Watch Later only; other playlist IDs do not receive these actions. `setVideoId` is retained when present in `PlaylistVideo` nodes for cache reconciliation.
- **`menuCreator.ts`**: Builds standard 3-dots overflow menu (`MORE_VERT`) with native action endpoints:
  - Add to Queue (`ADD_TO_QUEUE_TAIL` / `addToPlaylistCommand`)
  - Save to Playlist (`BOOKMARK_BORDER` / `showSheetCommand` with Protobuf `PAadd_to_playlist` params)
  - Download (`offlineVideoEndpoint` / `getDownloadActionCommand` for non-live videos)
  - Share (`SHARE` / `shareEntityServiceEndpoint` with Protobuf `buildShareEntity` entity)
- **`commandBuilder.ts`**: Shared builders for `watchEndpoint`, `browseEndpoint`, `addToPlaylistCommand`, and `webCommandMetadata`.
- **`feedExtractor.ts`**: Path-based extraction of `richGridRenderer` contents, grid `targetId`, and localized UI labels (`extractMenuLabels`).
- **`feedInjector.ts`**: Array mutations (`injectFirstRow`, `injectMixed`, `injectFirstRowAndMixed`, `injectFullFeedPage`).
- **`adFilter.ts`**: Strips promotional renderers (`adSlotRenderer`, `promotedVideoRenderer`, `promotedSparklesWebRenderer`).

---

### 2.5 Options Page & Popup (`src/pages/options/`)

Built with **Svelte 5** runes (`$state`, `$derived`, `$effect`) using a multi-view hash-routed architecture:

- **Layout selection (`layout.ts`)**: Before mounting, the shared entry point identifies action-popup windows with `chrome.extension?.getViews?.({ type: 'popup' })` and marks them with `is-popup`. Popups always use the `is-compact` layout, including when low browser zoom makes their CSS viewport wider than 600px. Options tabs toggle the same compact class with `matchMedia('(max-width: 600px)')`; their root fills the viewport and their centered body adapts to the available width up to 380px, with header subtitle wrapping on narrow tabs. Zero-specificity selector prefixes preserve the previous responsive cascade.
- **Popup sizing**: Where CSS `zoom` is supported, the 100% browser-zoom baseline is a 0.9 body scale, 342px width (380px × 0.9) and 600px preferred height. On Chromium popups, `tabs.getZoomSettings().defaultZoomFactor` supplies the profile default rather than the active tab's per-site zoom; defaults below 100% apply an inverse compensation to both body scale and root dimensions, preserving the baseline screen size without cancelling system display scaling, while defaults at or above 100% retain user enlargement. Firefox action popups do not inherit tab `defaultZoomFactor`, so Firefox keeps baseline sizing without querying `tabs.getZoomSettings()`. Missing zoom information keeps baseline sizing; API errors are logged and do not block mounting. Body height accounts for CSS scale and available viewport height, with internal scrolling; view navigation resets both document and body scrolling. Options tabs retain their existing layout, browsers without CSS `zoom` retain the original popup sizing, and native popup limits still apply.
- **Views**:
  - `Settings`: Main configuration view with interactive SVG display mode cards, living source/destination playlist cards, sync status bar, Video Actions, watched filter slider, and advanced timing settings.
  - `Help & FAQ` (`#help`, `#about`, `#faq`): User documentation (sorting rules, hover limitations and sync timing), GitHub resources, and embedded diagnostics.
- **Living Playlist Cards & Inline Picker (`PlaylistCardField.svelte`, `PlaylistPicker.svelte`, `SyncSection.svelte`, `ArchiveSection.svelte`)**: Shared inline card/input field that auto-parses pasted URLs (`?list=...`), displays canonical names and resolved titles (`syncedPlaylistTitle` / `archivePlaylistTitle`), links directly to YouTube, and opens a keyboard-accessible list of the active account's YouTube playlists (`FETCH_USER_PLAYLISTS`, gated to Plus for custom source playlists and open for Video Actions destination playlists). `ArchiveSection.svelte` also blocks `LL`/`LM` and read-only sources, and `saveArchivePlaylistId` falls back to any picker-known or previously saved title when `VERIFY_ARCHIVE_PLAYLIST` skips verification offline.
- **Onboarding & Auth Banners (`StatusBanner.svelte`)**: Proactive alerts for required YouTube tab activation or missing authentication.
- **Account discovery (`stores/settings.svelte.ts`)**: The active YouTube tab's identity lookup has a 500ms deadline. Pending navigation (`tab.pendingUrl`) waits for the new document rather than reading the outgoing receiver on Chromium. While YouTube is loading, an unreadable identity leaves the banner area empty. A completed tab without readable identity or a failed tab lookup shows account recovery guidance. The onboarding banner appears when there is no active YouTube document to query and no usable stored session. Until an account is selected, tab activation, URL/load updates and existing content-script `REPORT_SESSION` messages trigger a fresh lookup, including same-account reloads that cause no storage change. Reports only trigger a lookup: the UI queries and validates the active tab, leaving report responses to the background coordinator. Listeners precede the initial load, are removed on disposal, and stale reads cannot replace a newer selection. Once selected, the profile stays bound for the lifetime of the UI. Firefox's pre-commit behavior is documented in [known limitations](tech-debt.md#firefox-popup-opened-during-navigation).
- **Saved settings preview**: Local reads publish the last stored profile's settings before awaiting tab identity. `displayedAccountId` identifies the visible values; `selectedAccountId` remains null until selection resolves, so preview controls, writes and sync stay disabled. The preview owner stays stable across retries and other tabs' reports. Matching identity unlocks the same controls; different identity replaces them with that profile's settings or standard new-profile defaults. A confirmed anonymous session clears the preview. Header and settings sections are keyed by display identity, so the initial saved state and account replacement do not animate as user toggles, while same-account confirmation preserves DOM and focus. Preview values use the existing profile map; no additional persistent cache or storage version is introduced.
- **Storage recovery diagnostics**: A metadata-only source reports supported/stored storage versions and initialization status (`status`, `errorCode`, `errorStage`) even when domain reads are blocked. It omits profile identities and raw error text; the diagnostics export format's `schemaVersion` remains independent.
- **Storage recovery UI**: One exhaustive local table maps each storage error code to its message, primary action (Retry, Check again, Reload page, or 1-click Reset extension data), and optional Help & diagnostics shortcut. Options read sync metadata for the selected profile without loading videos. Content reads its profile preferences and cache in the same local-storage snapshot via the fast path.
- **Diagnostics (`diagnostics.ts`)**: On-demand JSON snapshot (`schemaVersion: 2`, `collectedAt`) with independent sources and explicit availability statuses. Existing deadlines remain 1,500ms per source, 500ms including tab discovery, and 200ms for MAIN relay. Selection explicitly labels active/fallback/no tab, all-windows scope, selected browser tab/window IDs and frozen/discarded active candidates; another tab's success does not imply the unavailable tab works. MAIN adds effective video count and a read-only row snapshot derived from controller/view fields. Independent settings/cache/session/meta reads remain independent, not a global transaction. Existing projections omit raw account/playlist/video IDs and payloads (reporting only source type and `hasArchivePlaylist`). `recentLogs` stays the ordinary category; `supportRecording` exports normalized policy, bounded structured records and best-effort coverage even without a live tab. Contextual text/stacks may be present in logs: review before sharing. No automatic upload or recovery is performed.

#### Plus UI and studio

The live options/popup and the isolated studio share `plus/flow.ts` and the real Svelte page. Plus pairs a stable introduction/capability list with a responsive access/action panel. Initial account checking has an explicit unresolved state; only after it finishes can the panel show anonymous trial/purchase controls. Google sign-in remains available independently of public offer loading. Active access uses one status heading without a duplicate badge or settings button; payment statuses group their explanation with continuation/check/restart, and cancellation is a neutral notice. The controller retains the originating operation for retry, including sign-out; progress comes from worker-owned stages, with no additional persisted state. The global settings header/footer are omitted; the back/wordmark row includes the full-tab icon in popup. There are no feature-dependent headings/highlights or separate Restore actions. One-time price and trial duration come from the offer contract. Terms and support use native disclosure; support provides a selectable/copyable email and optional email-app link. Error/payment help opens and focuses that disclosure. Async account results do not unconditionally refocus the page; a local action that removes its focused control restores focus to the next action.

`shared/laterfeedApi.ts` owns typed endpoints, deadlines and Valibot validation of HTTP replies. `background/identity.ts` manages browser authorization and session credentials. `background/plusAccount.ts` sequences worker operations and applies their effects. `background/plusEntitlement.ts` verifies the signed snapshot and computes effective access. `background/plusCheckout.ts` owns checkout preparation, continuation and explicit restart. Credentials and receipts stay in the worker/storage flow. Only the extension’s options and popup surfaces may send account operations.

`shared/laterfeedMessages.ts` is the single definition of account IPC schemas, action types and dispatch classification. The live UI derives access and page phase from one Plus snapshot, with one local request flag and a distinct worker-busy indication. The controller owns retry dispatch. Progress comes from the active worker operation's actual stage, independently of the requested action: a purchase can be signing in. Busy IPC snapshots include the stage for new panels; transitions publish `{ id, progress }` metadata on the existing session change key. Panels normalize this payload and apply progress immediately even during a pending local IPC call. Completion remains an ordinary string signal, with pending result reads deferred until the local request finishes. The worker caches meaningful public results and checkout-status reads independently of notification policy; Check status retrieves that result. No additional persisted operation or polling is introduced. A checkout-status failure cannot discard the preceding verified access result, and entering Plus avoids a competing checkout read while another operation is active. Cancellation uses the main sign-in/purchase actions rather than an extra retry button.

The optional session `plus` member holds the signed snapshot, pending activation and accepted checkout continuation. Existing records remain valid and unrelated settings/cache are preserved. Trial recovery runs on panel visits/explicit retry; checkout reuses its saved key/attempt after uncertain responses. The worker owns purchase continuation across popup closure. Receipts enforce subject/version/expiry; a dedicated receipt expiry alarm and access checks apply the shared all-profile downgrade without deleting cached videos. A separate session-renewal alarm runs the existing Plus check using the renewal window in the session response and schedules another attempt after transient renewal failures using the saved expiry. Renewal can proceed while trial activation waits for a panel visit. Sync lifecycle clears only its own alarms. Settings writes and the Full Feed shortcut verify signed access locally. API, storage, trust, error and acceptance details live in [Plus integration](plus-integration.md) and [account setup](extension-identity.md).

The anonymous offer includes new-purchase availability independently of price and trial duration. A paused offer blocks new purchases and restarts in Plus while existing attempts remain accessible. A definitive `503 checkout_unavailable` from checkout POST also updates the offer state and clears the declined key; dependency failures and uncertain replies keep the key for replay. Availability stays in panel memory.

Settings saves and the Full Feed shortcut authorize against the same local receipt decision as the panel. `shared/plusSettings.ts` owns the paid settings and their Free defaults. Live builds verify receipts with their configured public keys. Production claims work in every live build, and development claims also work in development and testing builds. An opt-in development build can supply local development access and clear the account alarms on startup. Testing and production reject this flag.

Popup and options read the worker’s local access decision on opening. Entering Plus silently revalidates the signed-in account and any saved checkout. Check payment requests the same reads explicitly. Only the payment-return page polls for a bounded time. A completed checkout keeps its continuation until the worker saves verified account access. If that read fails, the same attempt remains available after restart. An expired or failed attempt can be replaced only after an explicit restart and status check. Successful checkout and failure paths reconcile expiry against the current session before publishing the result.

The worker projects checkout status from the current subject and attempt key. A local read can report the last observed status while the next status request is in flight. A worker restart loses that in-memory observation and reports a saved continuation until it checks the attempt again. Panels apply the worker snapshot directly. The Plus page owns the initiating button, focus, delayed progress and support-copy feedback. UI Studio maps its simulated scenarios into the same display inputs.

Popup purchase, continue and restart may carry `openFullView`. The worker reserves the operation, opens `#plus`, and continues even if the popup closes. On completion, waiting panels send `LATERFEED_ACCOUNT_UPDATE` for current local access plus the originating action’s feedback. Worker restart clears transient feedback. If settings cleanup failed after sign-out, the options-only `LATERFEED_RETRY_SETTINGS_RESET` request retries that local operation while the installation is signed out. See [Plus integration](plus-integration.md#workflow-and-persistence).

Paid setting selection opens the common Plus page before saving. No pending setting is retained; after obtaining access the user chooses the desired setting again. Full-tab navigation carries no profile, draft setting or access assertion. Signing in or purchasing grants access, not all paid preferences automatically.

`yarn preview:ui` runs the standalone Vite UI studio at `/src/pages/options/preview/index.html`. It renders the actual settings components in a production-scaled popup (380px content at 90%, 342px visible width) or a full-page frame. Named scenarios cover Free, purchased, trial with paid settings, and trial ended → Free. There is no legacy or automatic temporary access.

The studio is the default UI development workflow; usage and the roadmap are in [ui-studio.md](./ui-studio.md). The compact toolbar keeps surface/page selection visible; a native disclosure hides scenario and service controls by default. A direct preview link opens the selected surface without the shell. Studio/direct-app URLs can explicitly seed isolated data using `scenario=free|trial|purchased|ended` and `profile=personal|work`; each entry with a scenario resets the fixture, while absent/invalid seeds preserve saved data. Child frames and view/purchase handoffs omit reset parameters to preserve in-progress interactions. Data remains shared across tabs on the same origin. Retired visual variants and their A/B mode have been removed.

- `App.svelte` accepts optional settings and Plus flow services. Without overrides it uses the real settings store and live Plus controller. Production components depend on the common flow contract, not the studio store; the header uses the preview tab behavior only for the studio implementation.
- Public offer fixtures are separate from preview access/settings persistence. `offer=loading` and `offer=unavailable` select stable scenarios in studio/standalone URLs; the ready fixture is explicitly labeled as an example. Retrying uses the fixture without fetching the API or reading extension credentials.
- `plus/preview.svelte.ts` extends the settings store with synthetic selected/displayed/active profile state, UI-only sync stubs and localStorage-only listeners. `plus/previewState.ts` validates the preview config using the canonical `AccountSettingsSchema` and stores it under `laterfeed.plus-ui-preview.v2`, independently of `chrome.storage`. The development-only v1 preview format is not migrated. Layout initialization accepts an explicit surface to use production CSS without Chrome APIs.
- Golden outline sparkles identify restricted settings. The pencil composition is Combined; retired diamond, upper-right sparkle and inline alternatives and their CSS/URL switches have been removed. Restricted Full Sync presets above 500 are grouped under LaterFeed Plus in the native select; preset and custom numeric input share the same UI gate in both implementations.
- In the studio, purchase continues in a reusable full tab. Simulated access and flow phase survive popup closure and propagate through storage events. Access changes never apply a previously attempted setting. Service controls live outside the product UI. Technical failure never creates access or changes existing access.
- `shared/plusSettings.ts` supplies the immutable downgrade policy for all stored YouTube profiles: Full Feed → default Top Row, Scrollable Top Row → off, custom playlist → `WL`, Full Sync limit >500 →500. Free values, profile names and unrelated preferences are preserved. The preview preserves cache metadata, and exposes an ended-access explanation through normal Plus navigation. Restoration changes access only; no shadow copy of old preferences exists. Adding Scrollable Top Row changes the access policy, not the persisted boolean shape: existing records remain valid and need no schema bump or conversion. The live background uses the same policy for receipt expiry, revocation and sign-out; see [ADR 0008](decisions.md#0008-plus-downgrade-reuses-playlist-source-separation).
- Sync enforces the configured Full Sync collection limit. Cache length is not used as an entitlement check.

The selected playlist and cache source remain distinct: changing `settings.playlistId` to `WL` never relabels `syncMeta.syncedPlaylistId`. The central runner blocks all Quick Sync triggers on a source mismatch. A successful Full Sync replaces the cache with videos from the selected playlist. The settings coordinator resolves active sync before changing the playlist or limit. A manual save of a different playlist starts Full Sync for the active, enabled profile after saving. Plus downgrade keeps the existing Full Sync schedule. When the selected playlist is `WL`, a fresh document can show an existing custom-playlist cache for the same profile. A reload after Full Sync commits adopts the `WL` cache. When switching to a different custom playlist, a fresh document waits for that playlist's own cache.

During fetching, the running button animates its sync icon and reveals Cancel Sync on hover or keyboard focus. Devices without hover show Cancel Sync directly. The worker matches cancellation by profile and run ID, aborts the fetch and clears volatile progress. User cancellation keeps the selected playlist and prior cache and does not schedule a failure retry. During the atomic cache write, the status row reports saving and the button becomes unavailable. Run IDs live in worker memory and the existing session progress record.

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
  scrollTopRowWithWheel: boolean; // default true; convert vertical wheel input to horizontal row scroll while hovering over it
  showNotifications: boolean; // default true; show LaterFeed notifications
  videoOrder: 'default' | 'shuffle';
  filterAds: boolean;
  filterWatched: boolean;
  filterWatchedThreshold: number;
  playlistId: string;
  archivePlaylistId: string;
  archivePlaylistTitle: string;
}

interface SyncMeta {
  lastQuickSyncTime?: number;
  lastFullSyncTime?: number;
  cachedVideoCount: number;
  fullSyncFailureCount?: number;
  syncedPlaylistId: string;
  syncedPlaylistTitle?: string;
  syncedPlaylistEditable?: boolean;
}

interface LogEntry {
  timestamp: string;
  level: 'debug' | 'info' | 'warn' | 'error';
  context: string;
  message: string;
  count?: number;
}

interface SessionInfo {
  sessionIndex?: number | null;
  delegatedSessionId?: string;
  dataSyncId?: string; // full opaque DATASYNC_ID; absent while unresolved or anonymous
  accountName?: string; // display label only
}

interface AccountSettings {
  version: 1;
  profiles: Record<string, { settings: AppSettings; name?: string }>; // key: yt:<full DATASYNC_ID>
}

interface StorageSchema {
  storageSchemaVersion: number; // global contract version (currently 1); independent of accountSettings.version
  settings: AppSettings; // active projection for background scheduling/sync consumers
  accountSettings: AccountSettings;
  sessionInfo: SessionInfo; // canonical routing and active profile identity
  [key: `cachedVideos:yt:${string}`]: CachedVideo[];
  syncLogs: LogEntry[];
  supportCapture?: SupportCapture; // recording/stopped policy, validated on support loading
  supportLogs?: SupportRecord[]; // independent bounded local history; see diagnostics.md
  [key: `syncMeta:yt:${string}`]: SyncMeta;
  remoteConfig?: RemoteConfigState;
  lastDismissedAnnouncementId?: string;
  searchPanelVisible?: boolean;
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

Profile settings and video caches have no TTL; new profiles receive standard defaults, and `sessionInfo` stores the routing and profile identity fields. The global `storageSchemaVersion` is independent of the per-document `accountSettings.version`. See [storage migrations](storage-migrations.md) for readiness, recovery and migration behavior, and [ADR 0006](decisions.md#0006-profile-settings-by-full-youtube-datasync-identity) for the profile identity decision.

The options UI binds YouTube settings to the active YouTube tab; it does not expose a selector for stored YouTube profiles. Before tab identity resolves, it can preview the last stored profile but cannot edit or sync it. An unreadable active YouTube tab never selects another profile as an editable fallback. The separate LaterFeed account panel displays the email returned by its API and uses the server-issued subject as its account identity; see [the client integration contract](extension-identity.md). Settings writes include the selected YouTube profile ID, and sync progress and controls apply only to the active sync profile. Existing per-document feed settings take effect on reload; switching document identity resets replay state and horizontal-row resources.

The saved-video toolbar preference applies to the installation (shared by Scrollable Top Row and Full Feed). The isolated script reads `searchPanelVisible` with the account snapshot and includes it in `BridgePayload`. Showing or hiding the toolbar emits `YTWL_SET_SEARCH_PANEL_VISIBILITY` with a boolean `visible` field. The isolated script validates the field and the background accepts the write through versioned IPC from the top-level YouTube frame. The toggle updates the mounted toolbar immediately. New documents read the persisted choice, with the toolbar visible by default.

On popup mount, the options page makes one anonymous `GET /v1/extension/announcement` to its configured LaterFeed API origin with a three-second deadline. A valid active announcement appears below system warnings on the settings screen when its ID differs from `lastDismissedAnnouncementId`. YouTube session state does not gate the announcement. The close button hides the banner immediately and sends `DISMISS_ANNOUNCEMENT` to the background, which validates the sender and replaces the saved ID. Closing the popup does not save a dismissal. A failed request omits the banner. If dismissal storage is unavailable, a valid announcement can appear again on the next popup opening.

### 3.2 Volatile Session Storage (`chrome.storage.session`)

```typescript
interface SyncProgress {
  runId?: string;
  dataSyncId?: string; // owner; unscoped legacy progress is not displayed
  type: 'quick' | 'full';
  phase: 'fetching' | 'saving';
  fetched: number;
  total: number;
  page: number;
  startedAt: number;
}

interface SessionStorageSchema {
  syncProgress?: SyncProgress;
  [key: `lastOpportunisticAttemptTime:yt:${string}`]: number;
}
```

### 3.3 Bridge & IPC Contracts

```typescript
type CacheStatus = 'awaiting-session' | 'pending-sync' | 'synced-empty' | 'ready';

interface BridgePayload {
  diagnosticDispatch?: number;
  videos: CachedVideo[];
  settings: AppSettings;
  searchPanelVisible?: boolean;
  cachePlaylistId: string | null;
  cachePlaylistEditable?: boolean;
  settingsAccountId?: string;
  cacheOwnerDataSyncId?: string;
  cacheStatus: CacheStatus;
  cacheOwnerSessionIndex: number | null | undefined;
  cacheOwnerDelegatedSessionId: string | undefined;
}

type ExtensionMessage = { storageSchemaVersion: number } & (
  | { type: 'GET_STORAGE_STATUS' }
  | { type: 'RETRY_STORAGE_INITIALIZATION' }
  | { type: 'RESET_STORAGE_DATA' }
  | { type: 'DISMISS_ANNOUNCEMENT'; id: string }
  | { type: 'SET_SEARCH_PANEL_VISIBILITY'; payload: { visible: boolean } }
  | { type: 'MANUAL_SYNC'; dataSyncId?: string; runId?: string }
  | { type: 'FULL_SYNC'; dataSyncId?: string; runId?: string }
  | { type: 'CANCEL_SYNC'; dataSyncId: string; runId: string }
  | { type: 'OPPORTUNISTIC_SYNC'; dataSyncId?: string }
  | { type: 'REPORT_SESSION'; payload: SessionInfo }
  | { type: 'SAVE_ACCOUNT_SETTINGS'; dataSyncId: string; settings: AppSettings; syncChangedPlaylist?: true }
  | { type: 'REMOVE_CACHED_VIDEO'; dataSyncId: string; playlistId: string; videoId: string }
  | { type: 'MOVE_PLAYLIST_VIDEO'; dataSyncId: string; playlistId: string; videoId: string }
  | { type: 'VERIFY_ARCHIVE_PLAYLIST'; dataSyncId: string; playlistId: string }
  | { type: 'FETCH_USER_PLAYLISTS'; dataSyncId: string }
  | { type: 'APPEND_LOG'; payload: LogEntry }
);

type StorageStatus =
  | { status: 'ready'; version: 1 }
  | { status: 'error'; code: 'invalid-storage' | 'unsupported-version' | 'migration-failed' | 'client-version-mismatch' | 'storage-io-failed' | 'readiness-timeout'; message: string; stage?: 'schema-version' | 'migration' | 'preferences' | 'session-cleanup' | 'io' | 'reset' };

type SyncResult =
  | { ok: true; syncType: 'quick'; freshCount: number; totalCached: number }
  | { ok: true; syncType: 'full'; videoCount: number }
  | { ok: false; syncType: 'quick' | 'full'; error: string };
```

### 3.4 Remote Configuration Subsystem

To decouple InnerTube client compatibility updates from browser extension store review delays, the extension dynamically fetches passive runtime configuration from the LaterFeed API (`GET ${__LATERFEED_API_ORIGIN__}/v1/extension/config`).

- **Lifecycle & Execution:** Fetched on browser startup (`onStartup`), on install/update (`onInstalled`, clearing any previously cached override on `update`), and before every scheduled or manual full sync (`syncWatchLaterFull`). When `__LATERFEED_API_ORIGIN__` is `null` (`LATERFEED_DEV_PLUS=true`), network fetches are skipped and the bundled default is used.
- **Browser-Managed HTTP Caching:** Uses `LaterFeedApi.getRemoteConfig()` with `cache: 'default'` (`cache: 'no-cache'` on `onInstalled` so updates immediately revalidate against the server), `credentials: 'omit'`, and a 3-second timeout. Freshness (`Cache-Control: public, max-age=3600`) and conditional revalidation (`ETag` / `If-None-Match` / `304 Not Modified`) are handled natively by the browser HTTP cache without client-side ETag logic.
- **Override Model & Fail-Safe Fallback:** The endpoint returns `{"innertube":{"clientVersion":string|null}}`. A `null` value clears any stored override so the extension uses its bundled `DEFAULT_CLIENT_VERSION`. A non-null string persists the override in `chrome.storage.local` for offline resilience, quick syncs, and diagnostics, invalidating `innertube_context_cache` whenever the effective version changes. On network errors, timeouts, `503`, or invalid payloads, the extension retains its stored override or falls back to `DEFAULT_CLIENT_VERSION` without interrupting sync execution.
