# LaterFeed notifications on YouTube

The isolated content script renders LaterFeed notifications in an extension-owned Shadow DOM (using constructable `adoptedStyleSheets` with a `<style>` element fallback when Xray wrappers reject `adoptedStyleSheets`). They do not use YouTube renderers, commands or page events. Only existing sync feedback is shown; this does not change when syncing runs or add notifications to new flows.

## Current contract

- `content.ts` calls `show(text, { id, duration, showOnce })` or `close(id)` on the document's notifier. Background shortcut feedback arrives via typed `SHOW_TOAST` extension IPC; the MAIN world is not involved.
- One toast is visible at a time. A new one replaces it; `close(id)` only closes the matching toast. The default duration is 4,000 ms. Callers retain their existing timeouts, and `showOnce` suppresses repeats of its ID until the document reloads.
- The compact, opaque graphite card uses the LaterFeed lighthouse icon. The message is plain text in a polite status region labeled LaterFeed; callers do not add a brand prefix. The close button dismisses only the notification, and automatic dismissal waits until the button loses focus if the timer expires while it is focused.

## Position

The card uses a fixed 16 px left inset and a 72 px bottom inset. The captured desktop `yt-notification-action-renderer` stylesheet in `dev-data/yt-webclient-source/agent_work/horizontal-scroll/prepared/` shows a 16 px margin and a 48 px minimum toast height. The LaterFeed inset reserves that standard space plus an 8 px gap. These are fixed presentation choices: no lookup or tracking of native toasts, so unusually tall native notices can overlap. The card is capped at 344 px and wraps in narrow windows.

The same stylesheet puts `tp-yt-app-drawer.ytd-app` at `z-index` 2021 when persistent and 2030 otherwise. The toast uses 2040 to cover the guide labels where they intersect. It stays in the regular page stacking order; it does not use the browser top layer or observe the guide.

The Options and popup notification UI is separate and unchanged.
