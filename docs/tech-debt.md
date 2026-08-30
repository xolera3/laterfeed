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