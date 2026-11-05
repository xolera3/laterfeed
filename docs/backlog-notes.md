# Backlog Notes & Feature Context Log

This document keeps scope notes that are not part of the current architecture or support contract. Implemented behavior belongs in the architecture documentation; current deferred work belongs in `tech-debt.md`.

---

## Template (Flexible)

### [NOTE-0000] Title

- **Date:** YYYY-MM-DD
- **Category:** Decision / Scope Boundary / Deferred Feature / Idea
- **Status:** Active / Deferred / Rejected

#### Context & Motivation

Why this item came up, what problem or feature was being considered.

#### Research & Technical Discoveries

JSON evidence, protocol nuances, API limitations, or trade-offs discovered during analysis.

#### Decision / Current Standpoint

What was explicitly decided (e.g. "We do NOT support X because...").

#### Re-evaluation Trigger

When or under what conditions this note should be revisited.

---

## [NOTE-0001] Restriction: Supporting Add/Remove Exclusively for Watch Later (WL)

- **Date:** 2026-08-12
- **Category:** Decision & Scope Boundary
- **Status:** Active (Enforced Limitation)

### Context & Motivation

When evaluating video action buttons across Home feed, search results, and playlist pages, we considered supporting addition and removal for custom owned playlists alongside Watch Later (`WL`). However, due to protocol differences and missing parameter constraints on feed cards, the decision was made to restrict button functionality exclusively to Watch Later (`WL`) and disable the button for all other playlists.

### Research & Technical Discoveries

Analysis of YouTube InnerTube endpoints and Kevlar client code (`m=kevlar_base_module...js`) revealed fundamental differences in how video deletion actions work:

1. **Watch Later (`WL`) Playlist**:
   - Uses `ACTION_REMOVE_VIDEO_BY_VIDEO_ID` with `removedVideoId: video.id` (and `ACTION_ADD_VIDEO` with `addedVideoId: video.id`).
   - Works universally across Home feed, search results, and video cards without requiring a `setVideoId` (unique item entry ID within a playlist).
   - Watch Later is an owned system playlist where user authorization is implicit.

2. **Custom & Non-WL Playlists (Owned, Collaborative, Third-Party)**:
   - Require `ACTION_REMOVE_VIDEO` with a specific `setVideoId` (the unique primary key of a video entry inside that playlist).
   - `ACTION_REMOVE_VIDEO_BY_VIDEO_ID` is **not** supported by InnerTube for custom playlists.
   - On Home feed cards or general feed items, `setVideoId` is `undefined` because items are not rendered within a playlist context.
   - For collaborative and third-party playlists, `setVideoId` is omitted by InnerTube whenever the user lacks deletion permissions (`isEditable: false` or video owned by another collaborator).

### Decision / Current Standpoint

**Decision Made**: We ONLY support adding/removing videos for the Watch Later (`WL`) playlist.

- For all other playlists (custom owned playlists, collaborator playlists, and third-party playlists), the action button will be **disabled**.
- The extension/UI button will exclusively handle Watch Later (`WL`) operations using `ACTION_ADD_VIDEO` and `ACTION_REMOVE_VIDEO_BY_VIDEO_ID`.

### Re-evaluation Trigger

Re-evaluate if we decide to implement playlist-page-specific context parsing where `setVideoId` is explicitly extracted and supported for custom owned playlists (`PL...`).

---

## [NOTE-0002] Feed Deduplication: Watch Later Videos Appearing in Native Feed

- **Date:** 2026-08-16
- **Category:** Deferred Feature / Problem Description
- **Status:** Deferred

### Problem Description

YouTube's recommendation feed sometimes already contains videos from the user's Watch Later playlist. In modes that retain native recommendations (e.g. `first-row`, `mixed`, `first-row-and-mixed`), this causes duplicate video cards to appear on the homepage. When considering deduplication, preserving the user's expected video order is a key constraint.

---

## [NOTE-0005] Full Sync Alarm Scheduling Across Playlist ID Changes

- **Date:** 2026-09-29
- **Category:** Architecture & Scheduling Decision
- **Status:** Active (By Design / To Be Reviewed)

### Context & Motivation

When the user switches `playlistId` in settings (e.g. from `WL` to `LM`), `syncAlarmsOnSettingsChange` reschedules the full sync alarm via `setupFullSyncAlarm`. 

Under the current implementation, `setupFullSyncAlarm` calculates the initial alarm delay using `computeInitialDelay(basePeriod, meta.lastFullSyncTime)`. Because `meta.lastFullSyncTime` records the timestamp of the full sync completed for the *previous* playlist, the new playlist inherits the remaining duration of the active 24h cycle (e.g. a delay of ~1439 min if the previous playlist synced recently) rather than scheduling an immediate background sync.

### Decision / Current Standpoint

**Decision Made**: This behavior is intentional by design:
- Retaining the existing 24-hour cycle boundary prevents uncoordinated background sync spam and heavy API calls immediately upon user settings edits or rapid playlist toggling.
- Initial cache population for the newly selected playlist is expected to be triggered by user action (manual sync via popup/settings).

### Re-evaluation Trigger

Re-evaluate if:
1. User feedback indicates confusion when switching playlists if manual sync is not immediately triggered.
2. We decide to introduce an explicit "Sync Now" prompt on playlist change, or decouple initial playlist population scheduling from the recurring 24h maintenance cycle without creating race conditions.

