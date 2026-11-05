# Technical Debt & Deferred Refactoring

This document tracks deferred refactoring tasks, architectural improvements, and temporary code workarounds.

> [!IMPORTANT]
> Use the verified YouTube contracts documented in the architecture and support contract. Do not add speculative compatibility paths without an explicit request and source evidence.

---

## [DEBT-0004] Inline Ad Preview Overlap in Custom Horizontal Row

- **Date:** 2026-10-21
- **Location:** `src/pages/content/HorizontalRowView.ts`
- **Priority:** High
- **Status:** Deferred at the user's request; preferred direction is native preview dismissal on row layout change.

The user observed an autoplay ad overlay over the saved row, with its actual ad thumbnail below. Source analysis supports cached preview coordinates becoming stale after row insertion; the exact race has not been independently reproduced. The native no-payload `yt-terminate-video-preview-action` clears the pending preview and its state. Dismissing it can stop the current ad autoplay while leaving the ad card intact; automatic resumption is not established. No dismissal code has been added. Preserve native feed behavior and verify the action in the browser before implementing. Evidence, source references and the preserved local screenshot are in [the prototype research record](youtube/custom-scroll-prototype.md#deferred-inline-ad-preview-overlap).

---

## [DEBT-0002] Deep LockupView Menu Extractor in videoMapper.ts

- **Date:** 2026-08-12
- **Location:** `src/pages/background/videoMapper.ts`
- **Priority:** Low

### Current State
In modern YouTube `LockupView` nodes, `setVideoId` is nested deep inside `metadata.menuButton.buttonViewModel.onTap.innertubeCommand.showSheetCommand`.

### Target Architecture
Create a dedicated zero-copy extractor helper in `videoMapper.ts` to safely parse `setVideoId` from `LockupView` nodes across different InnerTube API revisions.
