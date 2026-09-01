# Architecture Decision Log

This log records major architectural decisions (ADRs) and their rationale.

---

## [0001] In-Place Kevlar Payload Interception over DOM Manipulation

**Date:** 2026-07-28
**Status:** Accepted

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
**Status:** Accepted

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