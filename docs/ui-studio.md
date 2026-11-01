# Extension UI studio

The UI studio is the default workflow for future extension UI changes, as requested by the project owner. It runs the actual settings components with a preview store, without changing extension settings or starting YouTube syncs and payments.

## Run and review

Run `yarn preview:ui` and open `http://127.0.0.1:4173/src/pages/options/preview/index.html`.

- Choose the popup (380px content at the production 90% scale, 342px visible width and a 600px height cap) or full-page surface. The preview uses the production layout initializer with an explicit surface and never reads Chrome zoom or identity APIs.
- Choose the starting page: Settings or LaterFeed Plus.
- Use Start from to reset to Free, Purchased preview, Trial with Plus settings, or Trial ended → Free. Trial/purchased fixtures enable all three paid settings in both synthetic YouTube profiles. Resetting also clears pending selections.
- Use YouTube profile to inspect Personal (the simulated active cache owner) or Work. Both profiles are editable; only Personal has active sync controls, matching the production account rules.
- End access applies the downgrade to the current scenario without resetting cache metadata. Confirm purchase / restore changes access only; Service unavailable and No purchase found change the simulated outcome without creating access. These controls stay outside the product UI.
- Use the icon and playlist edit selectors to try design candidates. Sparkles and Combined are the accepted choices.
- Enable Compare A/B to place the accepted design beside the candidate. Both use the same scenario and receive storage updates. Navigation and scrolling are independent; changing one pane can update the other pane's settings or access. This mode compares visual variants, not isolated accounts.
- The studio address preserves surface, starting page, icon, edit composition, and comparison mode. Bookmark or copy that address to restore the review layout. Preview data remains in localStorage; the URL does not include account data, access grants, or a serialized scenario. Opening a review link does not reset that data.
- Open standalone to inspect the candidate in a full tab. The purchase/restore handoff also preserves its visual variant.

On narrow windows, comparison panes remain their intended size and scroll horizontally. Full-page comparison needs a wide window or horizontal scrolling.

## Current Plus prototype

The preview includes contextual offers for Full Feed, custom playlists, and Full Sync limits above 500. Above-limit options appear in a LaterFeed Plus group inside the native select; the setting label is unmarked. There is no legacy/grandfathered access because the extension has not been published.

End access uses the shared `resetPaidAccountSettings` policy: every profile changes Full Feed to the default Top Row, a custom playlist to Watch Later, and limits above 500 to 500. Existing free values and unrelated preferences remain intact. Cached video count and `syncedPlaylistId` stay unchanged. No copy of old paid preferences is stored; restoring access does not restore those choices.

To review the transition: select Trial with Plus settings, click End access, inspect both profiles, then Confirm purchase / restore. Personal shows Playlist changed and blocks Quick Sync while keeping Full Sync available. The studio summary still reports the old custom source and 1,200 cached videos. Sync buttons only show a preview notice; they do not simulate a successful YouTube fetch or replace real data. The actual runner's source checks and Full Sync replacement behavior are covered by the background tests.

The accepted playlist edit marker combines a recognizable pencil and a larger golden sparkle at the upper left. The alternatives remain available for comparison. The Plus page uses an arrow beside its wordmark instead of a separate Settings row; all access and service states share that header.

The ended-access explanation is reachable through the normal LaterFeed Plus navigation. A new feature request opens its contextual offer instead. Pending selections are bound to a profile and previous value; a profile switch or conflicting edit prevents applying them. A stale settings save after downgrade cannot restore the old access or paid choices.

Production receipt verification, expiry triggers, Google sign-in, trial issuance, prices and payments are not connected. A backend or Google error does not grant temporary access. The shared policy and explicit preview outcomes do not enable a production paywall.

The Full Feed marker is 14px with a 1px upward optical adjustment. The shared Plus SVG has padding around its strokes to avoid clipping the rightmost sparkle.

## Development rules

Use production components and design tokens rather than copying the UI into static mockups. Add scenarios at the preview boundary. Keep development controls outside the extension UI and keep preview persistence separate from chrome.storage.

For each change, inspect the relevant surfaces and states, keyboard focus, hover hints, cancellation, and pending selections. Run checks according to AGENTS.md; a build is not required for routine UI work. If hot updates appear stale, reload; if necessary, restart the studio and verify the actual rendered variant.

## Next improvements

These are future work, not features currently shipped:

1. Extend named review cases with receipt/checking states as verified backend contracts become available; isolate independent review sessions when needed.
2. Optional synchronized navigation and scrolling for A/B review; explicit independent scenarios when needed.
3. Visual regression captures at stable viewport sizes, plus documented screenshot baselines for accepted designs.
4. A compact state catalog for loading, empty, error, long text, and keyboard-only flows as those cases are introduced.

Extend the studio in response to real UI tasks. Avoid building a parallel product or introducing backend dependencies for visual review.
