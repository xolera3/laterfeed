# Known technical limitations

This document lists unresolved implementation limitations that may affect users. Historical plans, completed work and release decisions belong in Git history or the current technical contract.

## Firefox popup opened during navigation

`src/pages/options/stores/settings.svelte.ts` uses `tabs.Tab.pendingUrl` when identifying the active YouTube tab. If Firefox opens the popup during a cross-origin navigation to YouTube before commit, the previous tab URL can cause the popup to bind to the last stored profile until it is reopened. The YouTube tab and background sync resolve the arriving profile after navigation.

## Session event ordering across content-script worlds

`src/pages/content/content.ts` listens for `YTWL_SESSION_READY`; `src/pages/content/dispatchSessionInfo.ts` can publish the event before that listener is attached because the isolated and MAIN world scripts have no guaranteed execution order. The session event has no replay handshake. If it is missed, the content script has no page session until a later session publication or new document lifecycle.

## Playlist parser omissions

The upstream YouTube parser can omit a playlist row before `src/pages/background/playlistFetcher.ts` receives it. The mapper cannot report an item it never sees. Current behavior does not distinguish an upstream parser omission from an absent row.

## Lockup playlist-entry identity

`src/pages/background/videoMapper.ts` does not populate `CachedVideo.setVideoId` for `LockupView` items. No verified extraction path is documented. The mapper must not guess a field or recursively search the response.
