# Deferred Technical Work

Only unresolved work with a current code location belongs here. Move completed items into the relevant contract or remove them. Recheck each item against the current implementation before starting work.

## DEBT-0010: Firefox pre-commit navigation account binding

- **Location:** `src/pages/options/stores/settings.svelte.ts` (`resolveInitialSession` and `SettingsStore.loadAll`).
- **Status:** Deferred by the owner on 2026-12-04 (Option A accepted; revisit after release).

`resolveInitialSession()` relies on `tab.pendingUrl` to hold account binding while an active tab is navigating to `www.youtube.com` before commit. Firefox does not implement `tabs.Tab.pendingUrl` (it is always `undefined`), and `tab.url` retains the outgoing origin until commit. Opening the popup in Firefox during a cross-origin navigation to YouTube resolves the non-YouTube branch (`storedSession`) and sets `boundAccount = true` on the previously saved profile; if the arriving YouTube tab uses a different profile, the open popup stays bound to the old profile until reopened (while the YouTube tab itself and background sync still switch properly). Revisit whether loading non-YouTube tabs should defer `boundAccount` or keep a lightweight pre-commit transition without adding `webNavigation` permissions.

## DEBT-0009: Cross-world session startup race (`ISOLATED` vs `MAIN`)

- **Location:** `src/pages/content/content.ts`, `src/pages/content/dispatchSessionInfo.ts`, and `src/shared/bridge.ts`.
- **Status:** Deferred by the owner on 2026-12-03; mitigated by bundling `content.ts` as a standalone IIFE in `vite.config.firefox.ts` as well as `vite.config.chrome.ts`.

`dispatchSessionInfo()` caches `lastSession` and suppresses non-forced re-emissions (`if (!force && key === lastSession) return;`), and `SESSION_INFO_EVENT` (`YTWL_SESSION_READY`) has no replay/request handshake from `content.ts` (unlike `MAIN_WORLD_READY_EVENT`, which has the `dataset.ytwlMainReady` fallback). Although both browsers now inject `content.ts` and `mainWorld.js` as standalone IIFEs at `document_start`, MV3 does not guarantee strict execution order between separate `ISOLATED` and `MAIN` content scripts under all browser scheduling conditions. If `mainWorld.js` ever dispatches `YTWL_SESSION_READY` before `content.ts` attaches `listenForSessionInfo()`, `content.ts` misses the session (`pageSession` stays `null`), skips `REPORT_SESSION`, and replies `null` to `GET_ACCOUNT_SESSION` (showing `YouTube Tab Required` until manual reload or tab reactivation via `visibilitychange`). When prioritizing, add an explicit `ISOLATED -> MAIN` session replay request so session delivery is order-independent.

## DEBT-0008: Surface failures inside the YouTube.js playlist parser

- **Location:** `src/pages/background/playlistFetcher.ts` (`getPlaylist` and `getContinuation`).
- **Status:** Deferred by the owner on 2026-11-23.

YouTube.js can drop a playlist row before LaterFeed's mapper receives it. A Watch Later capture replay reproduced this for a private row without `title.accessibility`. Removing that field from an explicitly playable row in a copy of the capture reproduced a silent omission at the mapper boundary as well. Reassess the installed parser on current captures and evaluate its error handler as a way to surface failures on explicitly playable rows. Keep expected private or unavailable rows out of the ordinary sync journal.

## DEBT-0007: Reuse an open Plus tab after payment

- **Location:** `src/pages/options/plus/PlusPage.svelte` and the worker's page-opening flow in `src/pages/background/plusAccount.ts`.
- **Status:** Deferred by the owner on 2026-11-15; the accepted first version simply navigates the current payment tab to Plus.

A future version may activate an existing Plus tab/window and close only the return tab after a successful handoff; otherwise it must keep the returned Plus UI usable. Evaluate whether the benefit warrants tab discovery, races and window-focus behavior. This is not required for the current payment-return flow.

## DEBT-0006: Plus navigation test selectors

- **Location:** `src/pages/options/plus/plus.test.ts` and `src/pages/options/plus/PlusFlow.test.ts`
- **Status:** Existing test failures, reproduced on unchanged `562da8c` during Studio optimization (2026-11-14).

Three tests query the exact button name `LaterFeed Plus`, while the rendered accessible name also includes its descriptive text. The full check reports 1,238 passing and these three failing tests after the Studio changes; the unchanged baseline reproduces the same three failures. Reconcile the intended accessible name and selectors in a separate accessibility/test change; do not change production navigation as part of the Studio layout work.

## DEBT-0002: LockupView playlist-entry identity

- **Location:** `src/pages/background/videoMapper.ts` (`mapLockupView`)
- **Status:** Deferred; no verified extraction path documented.

`mapPlaylistVideo` preserves `set_video_id`; `mapLockupView` currently does not populate `CachedVideo.setVideoId`. Assess whether the supported playlist response exposes a stable entry ID at an explicit verified path and whether reconciliation requires it. Do not recursively search or add speculative alternatives.

## DEBT-0004: Inline preview overlap

- **Location:** `src/pages/content/HorizontalRowView.ts`
- **Status:** Deferred pending browser reproduction and a verified correction contract.

The inline preview can retain stale coordinates after row insertion and overlap a saved thumbnail. The cause has not been reproduced consistently. A native preview-termination action may stop the current autoplay; automatic resumption is not established. Keep this limitation documented in [the horizontal-row contract](youtube/horizontal-top-row.md). Do not add a player action or layout workaround without current browser evidence.

## DEBT-0005: Duplicate items from native recommendations

- **Location:** `src/adapters/youtube/feedInjector.ts`
- **Status:** Deferred; behavior and ordering policy are not specified.

Native recommendations may contain videos that also appear in the injected Watch Later items in modes that retain native recommendations. Any future deduplication must define ordering and continuation behavior before implementation.
