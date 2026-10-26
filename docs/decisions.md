# Architecture Decision Log

This log records major architectural decisions (ADRs) and their rationale.

ADR 0004 adds a scoped horizontal-row exception to ADR 0001; payload interception remains the default for other modes.


---

## [0001] In-Place Kevlar Payload Interception over DOM Manipulation

**Date:** 2026-07-28
**Status:** Accepted; interception entry points superseded by ADR 0005

### Context
Traditional browser extensions that customize YouTube feeds rely on reactive DOM manipulation: waiting for Polymer web components to mount (`ytd-rich-item-renderer`), scanning the DOM with `MutationObserver`, hiding or removing recommendation cards, and inserting custom HTML elements. This approach causes severe Flash of Unwanted Content (FOUC), layout jitter, breakage when YouTube updates its web components or shadow DOM encapsulation, and high CPU overhead on continuous scrolling.

### Decision
Intercept and mutate YouTube's internal JSON data payloads (*Kevlar*) in-place inside the `MAIN` execution world before Polymer renders them:
1. Hook `window.ytInitialData` (Tier 1 advisory) and monkey-patch `ytd-app.onYtPageDataFetched` (Tier 2 authoritative) for initial and SPA page loads.
2. Hook `ytd-app.onYtActionBoundListener_` (Tier 3) to intercept continuation actions (`yt-append-continuation-items-action`).
3. Construct standard YouTube `lockupViewModel` structures directly from cached video metadata and inject them into the feed array (`contents` or `continuationItems`).

---

## [0002] Grid Column Calculation Strategy & Failure Handling

**Date:** 2026-08-05
**Status:** Accepted

### Context
Watch Later feed injection requires calculating the current grid column count (`pageSize = columns * 4`). YouTube frequently updates layout formulas and executes A/B experiment flags (e.g., dynamic offsets, AI companion thresholds, guide compensation). Attempting to fully guess or replace YouTube's internal layout engine in extension code creates a maintenance nightmare and subtle rendering bugs across A/B test cohorts.

### Decision
We adopt a **Two-Tier Strategy** with strict failure boundaries:

1. **Tier 1 (Primary - DOM CSS Variable)**: Read `--ytd-rich-grid-items-per-row` directly from `ytd-rich-grid-renderer`. This reads YouTube's computed layout state and is 100% immune to algorithm drift.
2. **Tier 2 (Fallback - Pure Math Calculation)**: Executed ONLY during pre-render cold load (~100–500ms window before Polymer mounts). Mirrors YouTube's exact internal formula (`calcElementsPerRow`, `adjustRichGridWidth`, `_.fgT`).
3. **No Guessing Runtime State**: Runtime DOM parameters (CSS vars `--app-drawer-width`, `--ytd-mini-guide-width`, and Polymer state `ytdApp.guideUserStateOpened`) are structured into an all-or-nothing nullable `GuideState` block. If any piece is unavailable, guide compensation is skipped cleanly rather than guessed using fallback constants.

### Consequences
- **Pros**: Zero rendering drift for all continuation pages and rendered grids (Tier 1). Pre-render fallback (Tier 2) relies on direct Polymer properties (`ytdApp.guideUserStateOpened`) rather than brittle `localStorage` bitfield probes.
- **Cons & Risk**: A/B experiment flags unknown to our fallback formula can cause a 1-column discrepancy during the initial ~100–500ms cold load. This self-corrects on the first scroll continuation.
- **Diagnostics**: DEV mode logs drift warnings if Tier 1 (DOM) and Tier 2 (Math) yield different results. Console inspection script verifies CSS var, Polymer properties, and active `EXPERIMENT_FLAGS`.

---

## [0003] Cold-Start Race Elimination via `onYtPageDataFetched` Deferral

**Date:** 2026-09-01
**Status:** Superseded by ADR 0005; retained as historical rationale

### Context
The extension's isolated content script reads `chrome.storage.local` asynchronously (5–30 ms IPC latency). On cold load, YouTube's scripts can fire `onYtPageDataFetched` before bridge data arrives. The previous approach used a reactive `MutationObserver` (`recoveryObserver.ts`) that detected unpatched feed cards in the DOM and triggered `yt-navigate-reload`, causing FOUC (Flash of Unwanted Content) and double network requests to the InnerTube API. Additionally, if Tier 1 (`ytInitialData` interception) failed due to another extension setting the property non-configurable, the recovery observer was never armed, leaving the feed permanently unpatched with no fallback.

### Decision
Replace reactive DOM recovery with a **proactive deferral gate** on `onYtPageDataFetched`:
- On cold load with missing `bridgeData` on an active page, defer the original method call via a `Promise` (`deferUntilBridgeData()`) that resolves when bridge data arrives or after a 150 ms timeout.
- SPA navigations and non-active pages bypass the deferral entirely (zero overhead — `bridgeData` is already in memory for SPA, `isActivePage()` returns false for non-home pages).
- Tier 1 (`ytInitialData`) becomes advisory: it pre-patches data if timing allows, but the Tier 2 deferral is the authoritative gate. Removed side-effects: `initialDataReadBeforeBridge` flag and `ytwlRaceCondition` data attribute.
- `recoveryObserver.ts` deleted entirely.

### Consequences
- **Eliminates FOUC** on cold load — feed data never reaches Polymer until patched (or timeout).
- **Removes `yt-navigate-reload` dependency** — no more double page loads or duplicate InnerTube API requests.
- **Resilient to Tier 1 failure** — even if `ytInitialData` is captured by another extension, the Tier 2 deferral ensures patching occurs.
- **150 ms worst-case delay** — imperceptible; user sees YouTube's native loading skeleton.
- **Code simplification** — removes `recoveryObserver.ts`, `initialDataReadBeforeBridge` flag, and `ytwlRaceCondition` data attribute.

---

## [0004] Owned Horizontal Viewport with Native Cards

**Date:** 2026-10-21
**Status:** Accepted for opt-in integration

### Context

Native horizontal-list/shelf experiments did not provide the required normal card geometry, first-row placement, wheel/trackpad behavior and bounded rendering together. The user accepted the custom-container prototype and requested its integration into `main`. The extension already depends on internal YouTube contracts; the requirement is evidence-backed coupling with controlled degradation.

### Decision

- Retain payload interception for ordinary feed modes and mixed insertion. The opt-in horizontal row is an explicit, local exception to ADR 0001: a new sibling before the native grid's managed `#contents`, with fresh native rich-item cards.
- The browser owns scrolling/input and scheduling; YouTube owns card internals and themed button rendering. Measure native geometry instead of duplicating YouTube layout constants or formulas.
- Isolate observed component/geometry/action contracts in adapters. Require source/capture evidence plus runtime guards; no minified handles, private factory discovery, new global renderer patches, forced flags, guessed renderer fallbacks or DOM repair loops.
- Bound card count, readiness and probe work. Keep a valid row on YouTube's cached home, pause while hidden, and dispose if its native owner changes. Failure omits our row and preserves native rendering.
- Apply homepage settings on full page reload and keep mounted snapshots stable through sync. Keep `horizontalTopRow` false by default.

### Consequences

The mode provides normal native cards with our own horizontal interaction and a small live component window. Independent native mounting and named DOM/data/action contracts remain unversioned dependencies requiring browser checks. RTL is unsupported, Firefox compatibility is unverified, and the deferred inline-ad preview overlap remains tracked. Native-shelf alternatives are retained in Git, not as runtime fallback branches. The [support contract and acceptance criteria](youtube/horizontal-top-row.md) define maintenance and verification requirements.

---

## [0005] Synchronous Named Kevlar Capture and Per-Feed Replay State

**Date:** 2026-10-23
**Status:** Accepted and implemented; earlier Chrome Full Feed capture/append/SPA validation recorded, final production browser regression outstanding

### Context

Current YouTube registers bound page/action callbacks before replacing their host properties can intercept them. Runtime capture sees page/reload events while the old wrappers are never entered. History can replay the same modified array or publish a new array after expiration, including into the same DOM grid. Observed responses do not supply the cacheMetadata.isCacheHit used by the previous lifecycle code. All can restore cachedContents locally, as already supported by the horizontal-row fix.

### Decision

Use window capture listeners for named `yt-page-data-fetched` and `yt-action`, preserving the original payload references and allowing normal native propagation. Validate page-derived envelopes at entry. Do not call Polymer lifecycle methods, replace app callbacks, invoke minified dispatchers or replay events.

Track current pagination/order/topic state by the native richGridRenderer object in a WeakMap. Replaying that owner restores its latest state; a new owner starts a new session even if its targetId is equal. Retain array dedupe, bind owned synthetic continuations to their feed owner and reject stale/repeated delivery. Observe chip select/deselect centrally for all modes and leave horizontal UI reaction to CustomHorizontalRow.

Keep ytInitialData as advisory bootstrap only. Missing bridge data at synchronous publication leaves that generation native; late bridge delivery does not mutate already-consumed bootstrap data. There is no asynchronous page deferral or automatic reload/repair. This explicitly replaces ADR 0003's gate.

### Consequences

The accepted boundary is the named Kevlar contract. Native consumers/renderers remain owned by YouTube, with the explicit independent horizontal-card mounting exception in ADR 0004. No usable Wiz replacement for page/continuation ingress has been established; generic Wiz renderer-dispatch helpers do not establish an equivalent operation. Future alternatives exposed only through minified entrypoints are ineligible under the user's integration policy.

Cold-load injection is best-effort if the bridge is late. Synthetic command reference preservation and native event ordering require browser validation; mocked tests do not establish native compatibility. See [diagnostic evidence and proposal](youtube/home-feed-lifecycle-2026-10-23.md).

---

## [0006] Profile Settings by Full YouTube Datasync Identity

**Date:** 2026-10-26
**Status:** Implemented; live YouTube account/delegation browser validation outstanding

Store complete preferences per full opaque `DATASYNC_ID`, with no TTL. `SESSION_INDEX` and `DELEGATED_SESSION_ID` remain request-routing fields. YouTube's captured client uses the full datasync value to partition persistent local data; the same ordinary profile retains its value across captures 48 days apart. See [identity evidence and limits](youtube/account-identity-2026-10-26.md).

Migrate old global preferences to the first identified profile only; new profiles use standard enabled defaults. Keep one video cache and one active scheduling projection in this iteration. Switching profiles clears that cache, while reindexing the same authenticated profile preserves it. This gives independent enablement/configuration without adding multi-cache retention or background sync for inactive profiles.

Serialize transitions, preference writes, removals and sync startup in background. Network work remains cancellable outside that queue. Bind popup/shortcut actions to explicit document identity; unresolved identity preserves native rendering, and stale operations cannot target a different profile. Preserve the existing reload boundary for feed-setting changes.

The full delegated value includes both delegated profile and authorizing user. Sharing settings for the same brand channel through different managers is outside this scope; locally captured brand and logout/reindex scenarios remain browser acceptance work. Storage/version behavior is documented in [storage migrations](storage-migrations.md).
