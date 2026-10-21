# Technical Debt & Deferred Refactoring

This document tracks deferred refactoring tasks, architectural improvements, and temporary code workarounds.

> [!IMPORTANT]
> ### ⚠️ AI Agent Directive: Current Runtime is Kevlar
> **We are currently building for and interacting with YouTube's live Kevlar runtime.**
> - Do **NOT** preemptively refactor, break, or refuse to use working Kevlar APIs (such as `ytd-app.resolveCommand`, `default_kevlar_base`, or Kevlar Action Bus) on the grounds of future Wiz deprecation.
> - Ignore speculative future compatibility unless the user **explicitly asks** to work on forward-compatibility or address specific items in this registry.

---

## [DEBT-0004] Inline Ad Preview Overlap in Custom Horizontal Row

- **Date:** 2026-10-21
- **Location:** `src/pages/content/HorizontalRowView.ts`
- **Priority:** High
- **Status:** Deferred at the user's request; preferred direction is native preview dismissal on row layout change.

The user observed an autoplay ad overlay over the saved row, with its actual ad thumbnail below. Source analysis supports cached preview coordinates becoming stale after row insertion; the exact race has not been independently reproduced. The native no-payload `yt-terminate-video-preview-action` clears the pending preview and its state. Dismissing it can stop the current ad autoplay while leaving the ad card intact; automatic resumption is not established. No dismissal code has been added. Preserve native feed behavior and verify the action in the browser before implementing. Evidence, source references and the preserved local screenshot are in [the prototype research record](youtube/custom-scroll-prototype.md#deferred-inline-ad-preview-overlap).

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

## [DEBT-0003] Migration from Polymer (Kevlar) Lifecycles to Tier 0 Network Interception (Wiz Resilience)

- **Date:** 2026-09-12
- **Location:** `src/pages/content/mainWorld.iife.ts`, `src/adapters/youtube/notifier.ts`, `src/adapters/youtube/feedExtractor.ts`
- **Priority:** Low (Deferred Strategic / Future Architecture)
- **Status:** Monitoring (Non-critical currently; long-term transition watchpoint)

### Current State
Currently, everything functions stably on YouTube's active Kevlar / CoW hybrid runtime. This is a non-critical future architectural watchpoint rather than an immediate blocker, as Google's full Polymer decommission timeline is unknown and may span months or years.

The extension relies on Polymer (Kevlar) lifecycle hooks and elements in `mainWorld.iife.ts`:
1. `document.addEventListener('attached')` to detect `<ytd-app>`.
2. `ytdApp.onYtPageDataFetched` (Tier 2 authoritative gate for initial cold load and SPA navigation).
3. `ytdApp.onYtActionBoundListener_` (Tier 3 Action Bus for `yt-append-continuation-items-action` and `yt-reload-continuation-items-command`).
4. `ytdApp.resolveCommand` in `notifier.ts` for native toasts.
5. Rigid path in `feedExtractor.ts` expecting `richGridRenderer.contents`.

### Problems & Risks (Temporally Indeterminate Migration)
YouTube is progressively migrating its frontend runtime from **Polymer (Kevlar)** to **Wiz (Components on Web / Wiz-Next)**:
- **Indeterminate timing:** Google rolls out Wiz via A/B experiment flags (`EXPERIMENT_FLAGS`) and `VISITOR_INFO1_LIVE` cookie cohorts without a public deprecation schedule.
- **Failure modes upon Polymer decommission:**
  - `attached` never fires on standard Custom Elements / Incremental DOM, causing script initialization to stall.
  - `onYtPageDataFetched` is bypassed by Wiz routing controllers, completely halting homepage feed replacement.
  - Polymer Action Bus is superseded by Wiz's internal `jsaction` dispatcher and Angular Signals, breaking infinite scroll pagination (Full Feed synthetic continuation and Mixed mode).
  - `<ytd-app>` removal causes `ytdApp.resolveCommand` to become undefined, breaking user notifications.

### Target Architecture
Migrate to a **Framework-Agnostic Tier 0 Network Interception** model before Polymer is completely deprecated:
1. **`window.fetch` Interception (`/youtubei/v1/browse`)**:
   - Mutate response payloads before they reach any UI framework (Polymer or Wiz Incremental DOM).
   - Address the `new window.Request()` signature trap identified in YouTube's `qHU` (inspecting `input instanceof Request` and asynchronously reading `cloned.json()`).
2. **Dual JSON / Protobuf Mutation Listener (`/youtubei/v1/browse/edit_playlist`)**:
   - Parse both JSON (Chrome) and binary Protobuf Wire Format (Firefox/Canary) to detect real-time user playlist additions/removals.
   - Verify `response.ok === true` before updating `chrome.storage.local`.
3. **Autonomous Toast Fallback**:
   - Implement an isolated Shadow DOM toast component (`<ytwl-toast>`) that activates when `ytdApp.resolveCommand` is unavailable.
4. **Resilient Feed Extraction**:
   - Implement a defensive path-based extractor in `feedExtractor.ts` that identifies the primary feed items array across both `richGridRenderer` and future `richGridViewModel` nodes.

For the full empirical evidence, bytecode traces, and architectural specifications, see:  
👉 [`docs/youtube/runtime-transport-and-wiz-migration.md`](./youtube/runtime-transport-and-wiz-migration.md).

---
