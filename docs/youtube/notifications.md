# YouTube Toast Notifications

The extension uses YouTube's native `TOAST` popup through `src/adapters/youtube/notifier.ts`. This is a client-internal integration, not a public YouTube API.

## Current contract

- Call `toast(text, options?)` from the MAIN world.
- The adapter builds an `openPopupAction` with `popupType: 'TOAST'` and dispatches it through `ytd-app.resolveCommand`.
- `duration` defaults to 4,000 ms; `replace` defaults to `true`; `id` defaults to `ytwl-toast`; `showOnce` defaults to `false`.
- An optional action button may carry a `KevlarCommand`. If omitted, the button is decorative.
- `closeToast(id?)` sends a `closePopupCommand`; the default ID is `ytwl-toast`.
- If `ytd-app.resolveCommand` is unavailable, dispatch is retried for a bounded period and the adapter returns `false` for the initial call.

Only the toast variant is implemented. Dialogs, banners, event-bus fallbacks and alternative notification renderers are not supported by this adapter. Extend it only with a captured YouTube contract, explicit typing and browser verification.
