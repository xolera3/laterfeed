# Technical Architecture - Watch Later Feed for YouTube™

Technical architecture, data flows, storage schemas, and Kevlar injection mechanics for `yt-watchlater`.

### Browser requirements

The declared desktop minimum is Chrome 124 / Firefox 140. Firefox 140 provides the built-in data collection consent prompt declared in `manifest.firefox.json`. Required platform boundaries:

| Contract | Chrome | Firefox |
| --- | --- | --- |
| Manifest `content_scripts.world: MAIN` | 111 | 128 |
| `AbortSignal.any()` | 116 | 124 |
| `AbortSignal.timeout()` with `TimeoutError` semantics | 124 | 100 |

Sources: [MAIN-world compatibility](https://github.com/mdn/browser-compat-data/blob/main/webextensions/manifest/content_scripts.json), [abort signal compatibility](https://github.com/mdn/browser-compat-data/blob/main/api/AbortSignal.json). Chrome 103–123 implements timeout with `AbortError`; using 124 preserves the sync retry classifier's distinction between deadlines and user cancellation without compatibility code. Optional CSS wrapping improvements and guarded CSS `zoom`/`scrollend` do not raise these requirements. Installed Vite's default JS targets (Chrome 111 / Firefox 114 among others) and the MAIN script's Chrome 100 syntax target are below the declared minimum; build transforms do not supply missing runtime APIs. These requirements follow code and platform contracts; installation, session capture, homepage navigation and browser-specific rendering still require acceptance testing on the declared versions.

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

- **`background.ts`**: Entry point. Listens for runtime lifecycle events (`onInstalled`, `onStartup`), storage changes, alarms, and dispatches messages (`MANUAL_SYNC`, `FULL_SYNC`, `CANCEL_SYNC`, `OPPORTUNISTIC_SYNC` with 5-minute session storage cooldown, `REPORT_SESSION`, `SAVE_ACCOUNT_SETTINGS`, `REMOVE_CACHED_VIDEO`, `APPEND_LOG`). Manual/opportunistic requests carry the intended profile. Cancellation from popup/options also identifies the exact running operation. Removal checks profile and playlist ownership. Settings writes come from extension controls.
- **`storageMigrations.ts`**: Background-owned initialization and schema readiness coordinator. It gates background domain work; options/content clients use versioned readiness IPC. Current version 1 initializes directly, and the production migration registry is empty. See [storage migrations](storage-migrations.md) for initialization, recovery, journal protocol and persisted-data workflow, and [ADR 0007](decisions.md#0007-background-owned-versioned-storage-migrations) for the architectural decision.
- **`alarms.ts`**: Schedules periodic alarms (`quick-sync`, `full-sync`) and bounded transient retry alarms (`full-sync-retry`). Ordinary worker activation preserves matching periodic deadlines and pending retries, repairing only missing or mismatched periodic alarms. Browser startup retains the immediate-quick policy. Reconciliation uses a promise queue without a startup-completed latch; scheduling mutations run sequentially and helpers propagate failures to their responsible caller, so a failed attempt does not suppress later repairs. Preserves constant base periodic cadence (never inflates 24h schedule), schedules one-shot retries (5m -> 15m -> 30m, max 3) on transient failures, and cleans up failure state on settings changes.
- **`syncErrorClassifier.ts`**: Implements YouTube Web Client's 3-tier error model (`kG`/`vSk`), classifying failures into Type 1 (Network drops in Chrome & Firefox, timeouts), Type 2 (Transient HTTP 429, 503, 504), and Type 3 (Fatal HTTP 400/401/403/404/500/502, alert errors, missing auth, schema drift).
- **`sessionCoordinator.ts`**: Coordinates login, switch, logout and profile preference writes through `accountOperations.ts`. Ignores unresolved reports (missing account index or stable identity) without changing canonical state, cache, syncs or alarms. Cancels and awaits running syncs before changing account/cache ownership. Atomically commits canonical `sessionInfo`, profile preferences and the active settings projection. A different identified profile or explicit logout clears the single video cache. On a profile switch, the empty cache is initialized with the incoming profile's selected playlist and no successful sync timestamps. This allows immediate Quick Sync for both Watch Later and custom playlists, followed by the scheduled Full Sync. Reindexing the same authenticated `DATASYNC_ID` preserves the cache. Disabled profiles have no initial sync or transition toast. Enabling an active profile starts quick sync and schedules full sync. Sync startup shares the operation queue, while network work runs outside it so transitions can cancel it; old progress cleanup finishes before cancellation resolves.
- **`syncRunner.ts`**: Enforces single-execution mutex (`syncInFlight`) with full-over-quick sync preemption. Verifies guard checks (`canRunSync` skips periodic quick sync if no YouTube tab was active/audible in the last hour). Manages `AbortController` per run. Network failures report an offline message in the sync result if the browser reports `navigator.onLine === false`. Diagnostics retain the original error and full-sync retry classification uses that error. Alarm rescheduling after a completed full sync is best-effort and logged separately: it cannot change the committed sync result or consume the fetch retry budget. Settings/session coordinators likewise retain a successful committed state transition when its subsequent alarm maintenance fails.
- **`sync.ts`**: Quick Sync collects up to 20 videos and merges them with the same playlist's cache by video ID. With an empty cache, it stops at the first page that yields usable videos. Full Sync collects up to `maxVideos` and atomically replaces the cache and its metadata. A failed page request or unrecognized response shape stops Full Sync before the cache write. The Full Sync heartbeat uses `chrome.runtime.getPlatformInfo` to keep the MV3 worker active.
- **`innertubeClient.ts`**: Uses `shared/authCookies.ts` to scan cookie candidates (`__Secure-3PAPISID`, `__Secure-1PAPISID`, `__Secure-PAPISID`, `SAPISID`, `APISID`) for `Authorization: SAPISIDHASH`; diagnostics uses the same selector and exports only availability. Configures MWEB client (selected over WEB because MWEB yields high-resolution thumbnails suitable for desktop homepage cards, despite 20-item batches) with custom headers (`Origin`, `Referer`, `X-Origin`, `X-Youtube-Bootstrap-Logged-In`). Native `AbortSignal.any()` combines sync cancellation, the request signal and a 30s `AbortSignal.timeout()` per HTTP request. The connection remains active through body consumption by youtubei.js, including session discovery and HTTP errors; the wrapper returns the original response at headers without buffering or early cleanup. A deadline's native `TimeoutError` propagates to sync retry classification; explicit sync cancellation is handled by the runner. Native timeout cannot be explicitly cleared on early completion and measures active time (suspended workers pause it), as specified by the platform.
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

The Chrome build packages this entry as a standalone IIFE through CRXJS. Chrome injects it directly at `document_start`, with its imports bundled into the same file instead of loading them through a dynamic-import content-script loader. The Firefox build retains its separate configuration.

- **Bridge Dispatch**: Waits for `YTWL_MAIN_READY`, reads one `loadAccountSnapshot(pageDataSyncId)` containing profile settings, session/cache owner, videos and metadata, computes derived `CacheStatus` (`awaiting-session` | `pending-sync` | `synced-empty` | `ready`), and dispatches `BridgePayload` via `window.postMessage` (`YTWL_BRIDGE_DATA`). `settingsAccountId` identifies the local document's preferences independently of `cacheOwnerDataSyncId`. `cachePlaylistId` identifies the source of the offered cache and determines its card actions, including when returning to Watch Later with a previous playlist's cache. MAIN requires matching stable identity and routing context before feed changes. Unidentified documents remain native.
- **Multi-Tab Sync**: Listens to `chrome.storage.onChanged` to push updated bridge data to all open tabs on sync completion or settings edit. MAIN world retains each document's initial feed settings and its cache when the playlist source changes. Reloading YouTube adopts the new settings and source.
- **Sensors & Relays**:
  - `visibilitychange`: MAIN republishes its session on activation; enabled identified content dispatches profile-scoped `OPPORTUNISTIC_SYNC`, with staleness checked in background.
  - `SESSION_INFO_EVENT`: Receives document identity and transient `routingReady` through `shared/pageSession.ts`. MAIN takes the full opaque identity, numeric account index and explicit logout from the initial/page payload's `responseContext` (see below). A matching `ytcfg` identity/index supplies optional `DELEGATED_SESSION_ID` and `USER_ACCOUNT_NAME` and confirms sync routing; complete `ytcfg` also supports pages without that payload shape. Missing config fields are unresolved, never evidence of logout; config logout requires `LOGGED_IN === false`. MAIN resamples on bootstrap access, DOM readiness, page publication and activation, deduplicating unchanged samples. Content can offer the matching cache before routing is ready, but only visible, routing-ready documents report `REPORT_SESSION`; unresolved routing also withholds opportunistic sync and `GET_ACCOUNT_SESSION` replies used by popup/shortcuts. The readiness flag is not forwarded to background or persisted.
  - `GET_ACCOUNT_SESSION`: Returns the isolated document's normalized local session to the popup and keyboard shortcuts. This identifies their intended profile without relying on the last globally reporting tab.
  - `SHOW_TOAST`: Renders keyboard-shortcut feedback from background IPC directly in the isolated world's [LaterFeed notification UI](youtube/notifications.md). Cache-status notifications use the same UI without IPC.
  - `REMOVE_CACHED_VIDEO_EVENT`: Validates profile/playlist/video fields and sends `REMOVE_CACHED_VIDEO` to background. A serialized owner check and sync cancellation precede the cache update; obsolete documents cannot edit another profile's cache.
  - `GET_TAB_DIAGNOSTICS`: Responds with page type, viewport, the MAIN readiness marker, grid presence, and a validated on-demand MAIN snapshot. The `YTWL_TAB_DIAGNOSTICS_REQUEST` / `YTWL_TAB_DIAGNOSTICS_RESPONSE` relay has a 200ms deadline; its result distinguishes success, timeout, malformed response and page error. The MAIN snapshot includes bridge/cache/feed state, target presence as a boolean, and only the ten experiment flags read by `utils/grid.ts`. Unreadable/invalid flags produce `experiments: null` while retaining the other page state; `{}` means a valid empty flag set. A readiness marker alone does not establish bridge delivery. Page-origin diagnostic/log event strings are bounded before parsing.

---

- **Payment return:** The checkout request carries the runtime extension origin; the server owns the HTTPS return and fixed Plus path. `PlusPage.svelte` owns bounded confirmation reads on `payment-return=1`, while `plusAccount.ts` owns saved-checkout recovery, completion and signed-access verification. No tab coordination or additional background worker is introduced; see [Plus integration](plus-integration.md#payment-return).

### 2.3 MAIN World Content Script (`src/pages/content/mainWorld.iife.ts`)

Runs in the page realm at `document_start`. Mutates YouTube's Kevlar JSON payloads in-place before rendering:

- **Page Routing (`pageRouter.ts`)**: Activates only on homepage (`/`). Non-home routes bypass modification entirely.
- **Named Kevlar capture (`feedInterception.ts`)**: Window capture listeners for `yt-page-data-fetched` and `yt-action` run before native consumers, without app-method overrides, cancellation or replay. Valibot validates envelopes; opaque payload leaves retain original references. The MAIN script resolves route context for each event.
- **Advisory bootstrap**: `ytInitialData` getter/setter may patch before publication. Once a page event has been consumed, a late bridge does not mutate that old bootstrap payload. If bridge data is unavailable at publication, native rendering continues synchronously; there is no cold-load Promise deferral or automatic repair/reload.
- **Document identity (`dispatchSessionInfo.ts`)**: Validates `responseContext.mainAppWebResponseContext.{datasyncId,loggedOut}` and `responseContext.webResponseContextExtensionData.ytConfigData.sessionIndex` with Valibot. Evidence: the 2026-10-22 snapshot's `prepared/inline-script-028.js`, lines 54–57 and 131–136, and `dev-data/raw-captures/ytInitialData.scheme.json`. The setter normalizes the assigned payload directly; an already-present bootstrap value and each validated page publication use the same path. Reporting and feed cache-owner checks share this document identity without reading the intercepted global getter recursively. Payload identity takes priority over mismatched/stale config; config supplements routing/name only when both full identity and index match. An identified payload without matching config may use an eligible existing cache but cannot replace background routing, because the captured payload has no `DELEGATED_SESSION_ID` contract. Explicit `loggedOut: true` is sufficient for logout. The persisted session/cache formats and storage schema version are unchanged.
- **Page sessions (`FeedSessionManager.ts`)**: `feedModifier` activates the owner once for both bootstrap and page events, notifying the row lifecycle before capturing presentation data. WeakMap snapshots keyed by native `richGridRenderer` object identity preserve the latest video order/cursor, target and topic state when switching away; the active state lives in the manager's fields. A new owner resets state even when targetId is reused. Replay restores known state without relying on `cacheMetadata.isCacheHit`; a WeakSet prevents duplicate array injection. Document-local removal revisions filter deletions made after a cached snapshot and adjust its cursor on restore; newer snapshots can retain a re-added video.
- **Continuation**: Mixed insertion mutates native continuationItems. Full Feed fills owned synthetic append commands from its local snapshot, binds successor commands to the active feed owner, and rejects stale/duplicate commands. Interception explicitly passes whether the publication allows continuation consumption, keeping route context unchanged. Suppressed synthetic commands lose their target ID so the native consumer cannot remove the current sentinel. Missing/foreign target IDs do not authorize native-feed mutation. A target ID alone is not a unique page-generation identifier.
- **Chips**: The shared capture listener validates select/deselect names and a chip-renderer origin inside Home. It owns topic state for every mode; a reload command alone is not classified as a topic selection. `CustomHorizontalRow.nativeChipChanged` performs UI cleanup/restoration, including All's local cachedContents restore, without a second chip listener.
- **Removal relay**: A validated `yt-open-popup-action` for the configured playlist updates MAIN cache/session state and emits `YTWL_REMOVE_CACHED_VIDEO` for the existing privileged storage boundary.
- **Custom-row navigation lifecycle**: Outgoing mounted rows remain with cached native Home. Hidden work pauses; native ownership/visibility controls disposal/resumption. A cached topic replay recaptures the saved default-feed presentation so All can restore the row. Native owner replacement ends its view lifetime.
- **Short top-row caches**: The existing Top Row column strategy selects native insertion for a one-row cache and the custom viewport for larger caches. The choice and default-feed source are retained per rich-grid owner, including topic/replay transitions. No DOM nodes are transferred between layouts.
- **Feed Injection Modes (`feedInjector.ts` & `feedModifier.ts`)**:
  - `first-row`: Prepends a regular first row, preserving native recommendations below. Opt-in `horizontalTopRow` instead mounts `CustomHorizontalRow` immediately before the home grid's managed `#contents`, using fresh native cards and browser scrolling. The same toggle in `first-row-and-mixed` uses the custom row in place of prepended cards; mixing continues below. `CustomHorizontalRow` owns eligibility/lifecycle, `HorizontalRowView` owns the bounded viewport, and YouTube adapters isolate observed card/geometry/control contracts. At most three pages plus a focused card are mounted. Saved-card height is measured and retained until geometry changes; one native reference supplies responsive width/gap/columns. Missing geometry is never replaced with guessed dimensions. Native arrow UI and a one-shot popup close action preserve card interactions; readiness is bounded and failure omits the row without DOM repair. Row capture failures leave Mixed insertion active. A new feed selection survives disposal of its predecessor when YouTube replaces the native container. This scoped exception to payload-only rendering is accepted in ADR 0004. See the [support contract and acceptance criteria](youtube/horizontal-top-row.md); previous shelf experiments and the removed timing probe remain in Git history.
  - `mixed`: Inserts cards at regular intervals (`splice(i, 0, card)`).
  - `first-row-and-mixed`: Prepends first row and interleaves remaining videos.
  - `full-feed`: Clears feed (`splice(0)`), fills with local page (`columns * 4`), and appends synthetic continuation sentinel. Finite mode ends when cached videos are exhausted.
  - `filterAds`: Filters promotional renderers (`AD_CONTENT_KEYS`) and logs warnings for unrecognized ad-like keys.
- **Event Debugger (`window.__ytDebug`)**: Dev-only runtime controller (tree-shaken from production builds) for inspecting YouTube action bus events (`enable`, `disable`, `configure`, `status`).
- **Feed logging (`feedLogging.ts`)**: Fixed warn/error issue codes still report the first occurrence per code/document through `LOG_EVENT` → isolated → `APPEND_LOG` to the 50-entry error journal. These error messages retain finite metadata and exception classes, without raw payloads/IDs/exception text. Ordinary traces are available in DEV or explicit production support recording. Structured debug milestones describe bridge preparation/post/receipt, actual cache/session commits, feed results and row readiness without driving behavior. The broad `feedLifecycleDiagnostics.ts`, event debugger and experiment debugger are DEV-only manual tools; no automatic research listeners/probes start with the document. The feed collector's Stop/record limit removes listeners and follow-up timers. All reporting remains local best-effort and may miss early/shutdown events.

#### 2.3.1 Kevlar and component migration

Named Kevlar page/action contracts are the accepted integration boundary (ADR 0005). Interception does not call Polymer lifecycle/data methods or minified dispatchers. The observed renderer remains hybrid: rich-grid/rich-item wrappers host a lockup view-model component. This source evidence does not by itself establish Wiz ownership of that component. The independent horizontal card adapter still uses the explicit Polymer data contract accepted in ADR 0004; a usable Wiz mounting alternative has not been established.

See [ADR 0005](decisions.md#0005-synchronous-named-kevlar-capture-and-per-feed-replay-state) for the accepted event-ingress contract and [the archived research summary](youtube/archive/home-feed-lifecycle-2026-10-23.md) for bounded findings from the inspected capture.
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

- **Layout selection (`layout.ts`)**: Before mounting, the shared entry point identifies action-popup windows with `chrome.extension.getViews({ type: 'popup' })` and marks them with `is-popup`. Popups always use the `is-compact` layout, including when low browser zoom makes their CSS viewport wider than 600px. Options tabs toggle the same compact class with `matchMedia('(max-width: 600px)')`; their root fills the viewport and their centered body adapts to the available width up to 380px, with header subtitle wrapping on narrow tabs. Zero-specificity selector prefixes preserve the previous responsive cascade.
- **Popup sizing**: Where CSS `zoom` is supported, the 100% browser-zoom baseline is a 0.9 body scale, 342px width (380px × 0.9) and 600px preferred height. On opening, `tabs.getZoomSettings().defaultZoomFactor` supplies the profile default rather than the active tab's per-site zoom. Defaults below 100% apply an inverse compensation to both body scale and root dimensions, preserving the baseline screen size without cancelling system display scaling. Defaults at or above 100% retain user enlargement. Missing zoom information keeps baseline sizing; API errors are logged and do not block mounting. Body height accounts for CSS scale and available viewport height, with internal scrolling; view navigation resets both document and body scrolling. Options tabs retain their existing layout, browsers without CSS `zoom` retain the original popup sizing, and native popup limits still apply.
- **Views**:
  - `Settings`: Main configuration view with interactive SVG display mode cards, watched filter slider, living playlist card, sync status bar, and advanced timing settings.
  - `Help & FAQ` (`#help`, `#about`, `#faq`): User documentation (sorting rules, hover limitations and sync timing), GitHub resources, and embedded diagnostics.
- **Living Playlist Card (`SyncSection.svelte`)**: Auto-parses pasted URLs (`?list=...`), displays canonical names and remote titles (`syncedPlaylistTitle`), and provides direct YouTube navigation.
- **Onboarding & Auth Banners (`StatusBanner.svelte`)**: Proactive alerts for required YouTube tab activation or missing authentication.
- **Account discovery (`stores/settings.svelte.ts`)**: The active YouTube tab's identity lookup has a 500ms deadline. Pending navigation waits for the new document rather than reading the outgoing receiver. While YouTube is loading, an unreadable identity does not show the YouTube-visit warning; a completed tab without readable identity still shows recovery guidance. Until an account is selected, tab activation, URL/load updates and existing content-script `REPORT_SESSION` messages trigger a fresh lookup, including same-account reloads that cause no storage change. Reports only trigger a lookup: the UI queries and validates the active tab, leaving report responses to the background coordinator. Listeners precede the initial load, are removed on disposal, and stale reads cannot replace a newer selection. Once selected, the profile stays bound for the lifetime of the UI.
- **Saved settings preview**: Local reads publish the last stored profile's settings before awaiting tab identity. `displayedAccountId` identifies the visible values; `selectedAccountId` remains null until selection resolves, so preview controls, writes and sync stay disabled. The preview owner stays stable across retries and other tabs' reports. Matching identity unlocks the same controls; different identity replaces them with that profile's settings or standard new-profile defaults. A confirmed anonymous session clears the preview. Header and settings sections are keyed by display identity, so the initial saved state and account replacement do not animate as user toggles, while same-account confirmation preserves DOM and focus. Preview values use the existing profile map; no additional persistent cache or storage version is introduced.
- **Storage recovery diagnostics**: A metadata-only source reports supported/stored storage versions and pending transition versions even when domain reads are blocked. It omits the migration journal and profile identities; the diagnostics export format's `schemaVersion` remains independent.
- **Storage recovery UI**: One exhaustive local table maps each storage error code to its message, action and button labels. The options snapshot reads the active settings projection without fetching the full profile map a second time; explicit-profile snapshots retain account settings and cache ownership in the same local-storage read.
- **Diagnostics (`diagnostics.ts`)**: On-demand JSON snapshot (`schemaVersion: 2`, `collectedAt`) with independent sources and explicit availability statuses. Existing deadlines remain 1,500ms per source, 500ms including tab discovery, and 200ms for MAIN relay. Selection explicitly labels active/fallback/no tab, all-windows scope, selected browser tab/window IDs and frozen/discarded active candidates; another tab's success does not imply the unavailable tab works. MAIN adds effective video count and a read-only row snapshot derived from controller/view fields. Independent settings/cache/session/meta reads remain independent, not a global transaction. Existing projections omit raw account/playlist/video IDs and payloads. `recentLogs` stays the ordinary category; `supportRecording` exports normalized policy, bounded structured records and best-effort coverage even without a live tab. Contextual text/stacks may be present in logs: review before sharing. No automatic upload or recovery is performed.

#### Plus UI and studio

The live options/popup and the isolated studio share `plus/flow.ts` and the real Svelte page. Plus pairs a stable introduction/capability list with a responsive access/action panel. Initial account checking has an explicit unresolved state; only after it finishes can the panel show anonymous trial/purchase controls. Google sign-in remains available independently of public offer loading. Active access uses one status heading without a duplicate badge or settings button; payment statuses group their explanation with continuation/check/restart, and cancellation is a neutral notice. The controller retains the originating operation for retry, including sign-out; progress comes from worker-owned stages, with no additional persisted state. The global settings header/footer are omitted; the back/wordmark row includes the full-tab icon in popup. There are no feature-dependent headings/highlights or separate Restore actions. One-time price and trial duration come from the offer contract. Terms and support use native disclosure; support provides a selectable/copyable email and optional email-app link. Error/payment help opens and focuses that disclosure. Async account results do not unconditionally refocus the page; a local action that removes its focused control restores focus to the next action.

`shared/laterfeedApi.ts` owns typed endpoint methods, HTTP policy, response DTO normalization and transport errors. It returns `ApiResult<T>`, performs one request per call and never changes storage, retries, opens tabs or grants access. A request deadline includes response-body consumption. The worker composes one client and injects its consumed methods into the services; the anonymous offer also uses this client. `background/identity.ts` owns Google/browser authorization and session lifecycle; `background/plusAccount.ts` owns automatic post-sign-in trial, signed access verification and checkout continuation. They translate API failures into scenario outcomes and own revocation handling, retries and idempotency. All requests use a fixed configured service origin. Raw service payloads are normalized with Valibot; JOSE verifies ES256 receipts against a public-only build-configured JWK. Credentials and receipts stay in the worker/storage flow and never appear in public IPC/page bridges. Runtime handlers accept account operations only from the real options surface.

`shared/laterfeedMessages.ts` is the single definition of account IPC schemas, action types and dispatch classification. The live UI derives access and page phase from one Plus snapshot, with one local request flag and a distinct worker-busy indication. The controller owns retry dispatch. Progress comes from the active worker operation's actual stage, independently of the requested action: a purchase can be signing in. Busy IPC snapshots include the stage for new panels; transitions publish `{ id, progress }` metadata on the existing session change key. Panels normalize this payload and apply progress immediately even during a pending local IPC call. Completion remains an ordinary string signal, with pending result reads deferred until the local request finishes. The worker caches meaningful public results and checkout-status reads independently of notification policy; Check status retrieves that result. No additional persisted operation or polling is introduced. A checkout-status failure cannot discard the preceding verified access result, and entering Plus avoids a competing checkout read while another operation is active. Cancellation uses the main sign-in/purchase actions rather than an extra retry button.

The optional session `plus` member holds the signed snapshot, pending activation and accepted checkout continuation. Existing records remain valid and unrelated settings/cache are preserved. Trial recovery runs on panel visits/explicit retry; checkout reuses its saved key/attempt after uncertain responses. The worker owns purchase continuation across popup closure. Receipts enforce subject/version/expiry; a dedicated receipt expiry alarm and access checks apply the shared all-profile downgrade without deleting cached videos. A separate session-renewal alarm runs the existing Plus check using the renewal window returned by the server and schedules another attempt after transient renewal failures using the saved expiry. Renewal can proceed while trial activation waits for a panel visit. Sync lifecycle clears only its own alarms. Settings writes and the Full Feed shortcut verify signed access locally. API, storage, trust, error and acceptance details live in [Plus integration](plus-integration.md) and [account setup](extension-identity.md).

The anonymous offer includes new-purchase availability independently of price and trial duration. A paused offer blocks new purchases and restarts in Plus while existing attempts remain accessible. A definitive `503 checkout_unavailable` from checkout POST also updates the offer state and clears the declined key; dependency failures and uncertain replies keep the key for replay. Availability stays in panel memory.

The account service centralizes cached receipt validation and access-to-UI mapping. Settings and shortcut authorization reuse the local decision. The [build mode](extension-identity.md#build-modes) selects the receipt issuer/audience and embeds the public keys for that deployment, including both keys during rotation. An explicit development build flag, `LATERFEED_DEV_PLUS=true`, selects local `development` access for both consumers, skips account/payment/downgrade operations and clears old receipt expiry and session renewal alarms on startup. The UI labels local access separately from a purchase. Testing and production reject an enabled flag.

Opening popup/options reads and verifies cached access locally through `LATERFEED_AUTH_STATE` before mounting without network requests; entering Plus renders the local state immediately and silently revalidates an active session in the background (`LATERFEED_PLUS_REFRESH`, plus `LATERFEED_CHECKOUT_STATE` when a checkout is saved), without opening payment. Manual Check payment refreshes access then reads the checkout. There is no payment polling or focus trigger. `paymentOutcome` is independent of dispatch state: Completed clears the continuation and refreshes signed access, while Expired allows only an explicit `LATERFEED_CHECKOUT_RESTART`, rechecking expiry before persisting a new key and creating another attempt. Before publishing a successful checkout result, the worker locally reconciles access loss against the current session/receipt, so expiry during a busy checkout still applies the all-profile downgrade without resetting newly purchased access or a replacement session. Account-wide access can reflect a different paid checkout and is not evidence of this attempt's completion. The existing persisted key/attempt format is preserved.

The controller retains the last checked checkout status when a read-only response merely reports a `saved` continuation, rather than replacing Ready with a temporary generic state between access and checkout reads. Explicit checkout/restart actions and authoritative status/session-removal results still replace it. The page owns one local pending action across each user request chain, independently of controller/worker busy state. Check payment displays progress in its button and retains focus; sign-out also uses its button. A permanent feedback area below the primary actions and before the account reserves two text lines, expanding for longer errors without clipping. Background reads keep the existing content and do not show generic progress. The component-scoped delayed indicator waits 250ms before showing loading/progress, cancels its timer on completion/disposal, and never delays results or errors. A worker-confirmed Google sign-in instruction appears immediately. Before the first account read, the access panel/footer remain hidden until the result or the delayed initial indicator; the introduction and navigation remain visible. Offer revalidation retains known terms while waiting. Support copy success changes the fixed-width button label; failure has a reserved local feedback area. These presentation states are not persisted.

Popup purchase/continue/restart carries an optional `openFullView` IPC flag. The worker reserves the operation, opens the ordinary `#plus` options page, then continues authentication and checkout. Full-page requests omit the flag. On the worker-owned session-area signal, other panels retrieve the latest meaningful public result through options-only `LATERFEED_ACCOUNT_UPDATE`, including errors after the popup closes; no action/credential is encoded in navigation. Results stay in worker memory and update reads fall back to normal state after restart. Preparation alone uses an eight-second request budget and up to three additional GET reads; payment remains manual-check/reopen. Server-confirmed Failed or Expired permits explicit restart with a new saved key. Sign-out waits behind reads, checks an uncertain revocation once, and reports completed logout separately from a failed settings update. Anonymous panel reads do not reset settings; explicit sign-out or verification removing a prior Plus session triggers downgrade. The reset implementation is imported statically for Chrome service-worker compatibility.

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
}

interface SyncMeta {
  lastQuickSyncTime?: number;
  lastFullSyncTime?: number;
  cachedVideoCount: number;
  fullSyncFailureCount?: number;
  syncedPlaylistId: string;
  syncedPlaylistTitle?: string;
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

interface StorageMigrationJournal {
  journalFormatVersion: 1;
  fromVersion: number;
  toVersion: number;
  data: Record<string, unknown>; // test-only fixtures currently exercise this generic journal format
}

interface AccountSettings {
  version: 1;
  profiles: Record<string, { settings: AppSettings; name?: string }>; // key: yt:<full DATASYNC_ID>
}

interface StorageSchema {
  storageSchemaVersion: number; // global contract version; independent of accountSettings.version
  storageMigration?: StorageMigrationJournal; // present only while a future production step is pending
  settings: AppSettings; // active projection for background scheduling/sync consumers
  accountSettings: AccountSettings;
  sessionInfo: SessionInfo; // canonical routing and profile identity, committed with its projection/cache transition
  cachedVideos: CachedVideo[];
  syncLogs: LogEntry[];
  supportCapture?: SupportCapture; // recording/stopped policy, validated on support loading
  supportLogs?: SupportRecord[]; // independent bounded local history; see diagnostics.md
  syncMeta: SyncMeta;
  remoteConfig?: RemoteConfigState;
  lastDismissedAnnouncementId?: string;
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

Profile settings have no TTL; new profiles receive standard defaults, and `sessionInfo` stores the routing and profile identity fields. The global `storageSchemaVersion` is independent of the per-document `accountSettings.version`. See [storage migrations](storage-migrations.md) for readiness, recovery and migration behavior, and [ADR 0006](decisions.md#0006-profile-settings-by-full-youtube-datasync-identity) for the profile identity decision.

The options UI binds YouTube settings to the active YouTube tab; it does not expose a selector for stored YouTube profiles. Before tab identity resolves, it can preview the last stored profile but cannot edit or sync it. An unreadable active YouTube tab never selects another profile as an editable fallback. The separate LaterFeed account panel displays the email returned by its API and uses the server-issued subject as its account identity; see [the client integration contract](extension-identity.md). Settings writes include the selected YouTube profile ID, and sync progress/controls apply only to the current cache owner. Existing per-document feed settings take effect on reload; switching document identity resets replay state and horizontal-row resources.

On popup mount, the options page makes one anonymous `GET /v1/extension/announcement` to its configured LaterFeed API origin with a three-second deadline. A valid active announcement appears below system warnings on the settings screen when its ID differs from `lastDismissedAnnouncementId`. YouTube session state does not gate the announcement. The close button hides the banner immediately and sends `DISMISS_ANNOUNCEMENT` to the background, which validates the sender and replaces the saved ID. Closing the popup does not save a dismissal. A failed request omits the banner. If dismissal storage is unavailable, a valid announcement can appear again on the next popup opening.

### 3.2 Volatile Session Storage (`chrome.storage.session`)

```typescript
interface SyncProgress {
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
  lastOpportunisticAttemptTime?: number;
}
```

### 3.3 Bridge & IPC Contracts

```typescript
type CacheStatus = 'awaiting-session' | 'pending-sync' | 'synced-empty' | 'ready';

interface BridgePayload {
  videos: CachedVideo[];
  settings: AppSettings;
  settingsAccountId?: string;
  cacheOwnerDataSyncId?: string;
  cacheStatus: CacheStatus;
  cacheOwnerSessionIndex: number | null | undefined;
  cacheOwnerDelegatedSessionId: string | undefined;
}

type ExtensionMessage = { storageSchemaVersion: number } & (
  | { type: 'GET_STORAGE_STATUS' }
  | { type: 'RETRY_STORAGE_INITIALIZATION' }
  | { type: 'DISMISS_ANNOUNCEMENT'; id: string }
  | { type: 'MANUAL_SYNC'; dataSyncId?: string; runId?: string }
  | { type: 'FULL_SYNC'; dataSyncId?: string; runId?: string }
  | { type: 'CANCEL_SYNC'; dataSyncId: string; runId: string }
  | { type: 'OPPORTUNISTIC_SYNC'; dataSyncId?: string }
  | { type: 'REPORT_SESSION'; payload: SessionInfo }
  | { type: 'SAVE_ACCOUNT_SETTINGS'; dataSyncId: string; settings: AppSettings; syncChangedPlaylist?: true }
  | { type: 'REMOVE_CACHED_VIDEO'; dataSyncId: string; playlistId: string; videoId: string }
  | { type: 'APPEND_LOG'; payload: LogEntry }
);

type StorageStatus =
  | { status: 'ready'; version: 1 }
  | { status: 'error'; code: 'invalid-storage' | 'unsupported-version' | 'migration-failed' | 'client-version-mismatch' | 'storage-io-failed' | 'readiness-timeout'; message: string };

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
