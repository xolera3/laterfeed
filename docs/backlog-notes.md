# Backlog Notes & Feature Context Log

This document serves as an informal repository of feature ideas, scope decisions, deferred capabilities, and rationale for consciously skipped functionality. Its purpose is to preserve full technical and product context so past decisions can be quickly understood and re-evaluated over time.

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

## [NOTE-0003] Cache Sync Strategy: Periodic + Opportunistic Pull (Manifest V3)

- **Date:** 2026-08-16
- **Category:** Architecture Decision
- **Status:** Active

### Context & Motivation

We needed a way to keep the Watch Later cache fresh for the user without making unnecessary API requests when YouTube is not actively being used, while strictly adhering to Manifest V3 (MV3) Service Worker lifecycle constraints.

### Decision / Current Standpoint

**Decision Made**: Adopted a combined strategy using native MV3 metadata:

1. **Periodic Alarm Gate (Pull via Metadata)**: The `quick-alarm` (e.g., every 30 mins) wakes up the Service Worker and uses `chrome.tabs.query` to check for active YouTube tabs (`active`, `audible`, `lastAccessed`, `frozen`). If no active/recently accessed tabs are found, the sync is silently skipped. `full-alarm` bypasses this gate to ensure structural self-healing.
2. **Opportunistic Sync (Visibility Trigger)**: `content.ts` listens to `visibilitychange` (and checks on init). When the tab becomes visible, it sends `OPPORTUNISTIC_SYNC`. The Service Worker checks if the cache is older than the user's configured `syncInterval` and runs a quick sync if so.

### Research & Considered Alternatives

- **Rejected: Content Script Heartbeat (Storage/Messaging)**: We considered having `content.ts` periodically write to `chrome.storage` or send messages to indicate activity. **Why Rejected**: This is an MV3 anti-pattern. Every message/storage write wakes up the sleeping Service Worker, severely draining battery.
- **Rejected: Pulling Activity via `chrome.tabs.sendMessage`**: We considered having the Service Worker query `content.ts` for its last-active timestamp when the alarm fires. **Why Rejected**: In Chrome 132+, messages sent to frozen tabs are queued. The `await` promise hangs indefinitely until the tab unfreezes, blocking the alarm handler.
- **Rejected: Hardcoded 5-Minute Staleness Threshold**: We considered triggering opportunistic sync if the cache is older than 5 minutes. **Why Rejected**: It creates a hidden secondary sync channel that ignores the user's `syncInterval` preference, causing excessive syncs if the user frequently switches tabs.

---

## [NOTE-0004] Client-Side Thumbnail & Avatar Generation / Multi-Source Fallbacks

- **Date:** 2026-08-17
- **Category:** Idea / Experiment / TODO
- **Status:** Open Experiment

### Context & Motivation

Exploration of whether video thumbnail URLs and channel avatars can be synthesized purely on the client side (e.g. knowing only `videoId` or `channelId`) without relying strictly on pre-fetched API payload metadata, and how to handle thumbnail resolution fallbacks (404 on `hq720.jpg` / `maxresdefault.jpg` for older or SD content).

### Research & Technical Discoveries

1. **Video Thumbnails (`i.ytimg.com` / `img.youtube.com`)**:
   - Deterministic by `videoId`: `hq720.jpg` (1280x720), `hqdefault.jpg` (480x360), `mqdefault.jpg` (320x180), `default.jpg` (120x90).
   - **404 Risk**: `maxresdefault.jpg` (frequently 404 for non-FHD uploads) and `hq720.jpg` (404 on older pre-2012 / SD videos).
   - **Guaranteed 200 OK**: `hqdefault.jpg` (4:3) and `mqdefault.jpg` (16:9) are always generated by YouTube's processing pipeline.
   - **Kevlar Multi-source Fallback**: `thumbnailViewModel.image.sources` accepts an array of image sources with different resolutions, serving as an adaptive `srcset` for Kevlar rendering.
2. **Channel Avatars (`yt3.ggpht.com` / `yt3.googleusercontent.com`)**:
   - Non-deterministic: Avatar URLs contain arbitrary Google blobstore hashes that cannot be derived mathematically from `channelId` (e.g. `UC...`) or `@handle`.
   - Avatars require either an API lookup (`/browse`, `oEmbed`, RSS), caching from visited pages, or rendering cards without `decoratedAvatarViewModel`.

### Experiments to Try (TODO)

- **[ ] Multi-Source Thumbnail Fallback in `cardCreator.ts`**: Test providing a multi-tier array in `thumbnailViewModel.image.sources` (e.g., `hq720.jpg` primary + `hqdefault.jpg` fallback) to verify whether YouTube's renderer handles 404 degradation smoothly without visual glitches.
- **[ ] Zero-Metadata Standalone Card Synthesis**: Test constructing a valid `lockupViewModel` given solely a `videoId` by using deterministic thumbnail templates and minimal synthetic metadata.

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

