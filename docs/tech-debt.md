# Technical Debt & Deferred Refactoring

This document tracks deferred refactoring tasks, architectural improvements, and temporary code workarounds.

---

## Template (Flexible)

### [DEBT-0000] Refactoring / Optimization Title

- **Date:** YYYY-MM-DD
- **Location:** `src/adapters/youtube/...`
- **Priority:** Low / Medium / High

#### Current State
Description of the current implementation and why it was deferred (e.g., MVP speed, minimizing prop drilling).

#### Target Architecture
Optimal long-term refactoring design or implementation approach.

---

## [DEBT-0001] InjectorOptions Object Consolidation in feedInjector.ts

- **Date:** 2026-08-12
- **Location:** `src/adapters/youtube/feedInjector.ts`, `src/pages/content/feedModifier.ts`
- **Priority:** Medium
- **Status:** Resolved (Implemented `InjectOptions` and `FullFeedPageOptions` interfaces)

### Current State
Positional parameters have been refactored into consolidated `InjectOptions` and `FullFeedPageOptions` interfaces (`options: { themedPalette?: NativeCopiedThemedPalette; playlistId: string; interval?: number; isContinuation?: boolean }`).

### Target Architecture
Refactor positional parameters into a consolidated `InjectorOptions` interface (`options: { themedPalette?: NativeCopiedThemedPalette; playlistId?: string }`) to prevent prop drilling as new layout flags are added.

---

## [DEBT-0002] Deep LockupView Menu Extractor in videoMapper.ts

- **Date:** 2026-08-12
- **Location:** `src/pages/background/videoMapper.ts`
- **Priority:** Low

### Current State
In modern YouTube `LockupView` nodes, `setVideoId` is nested deep inside `metadata.menuButton.buttonViewModel.onTap.innertubeCommand.showSheetCommand`.

### Target Architecture
Create a dedicated zero-copy extractor helper in `videoMapper.ts` to safely parse `setVideoId` from `LockupView` nodes across different InnerTube API revisions.

---

## [DEBT-0003] AbortSignal & Timeout Propagation in Innertube Custom Fetch

- **Date:** 2026-08-17
- **Location:** `src/pages/background/sync.ts` (`createClient`, `syncWatchLaterFull`, `syncWatchLaterQuick`)
- **Priority:** Medium

### Current State
`syncWatchLaterFull` and `syncWatchLaterQuick` accept an optional `options.signal` (`AbortSignal`), which is checked synchronously between major milestones (before fetch, after fetch, before save). However, `options.signal` is not passed to `createClient`, and the custom `fetch` handler inside `Innertube.create` does not combine `init?.signal` with `options.signal` (or enforce a network timeout via `AbortSignal.timeout()`).

If a network request to YouTube hangs indefinitely:
1. `fetchPaginatedPlaylist` remains stuck awaiting the HTTP response.
2. In full sync, `withKeepalive` periodically pings `chrome.runtime.getPlatformInfo()`, preventing the MV3 Service Worker from entering idle/sleep mode.
3. If an epoch preemption / abort occurs in `syncRunner.ts`, the ongoing network request is not immediately aborted at the socket level.

### Target Architecture
1. Pass `signal?: AbortSignal` into `createClient`.
2. In the custom `fetch` wrapper inside `createClient`, merge incoming `init?.signal` and the sync `AbortSignal` (e.g. using `AbortSignal.any([optionsSignal, initSignal, AbortSignal.timeout(NETWORK_TIMEOUT_MS)])`).
3. Ensure network cancellation immediately terminates active HTTP streams and releases resources.
