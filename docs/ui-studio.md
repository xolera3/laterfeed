# Extension UI studio

The UI studio is the default workflow for future extension UI changes, as requested by the project owner. It runs the actual settings components with a preview store, without changing extension settings or starting YouTube syncs and payments.

## Run and review

Run `yarn preview:ui` and open `http://127.0.0.1:4173/src/pages/options/preview/index.html`.

- Choose the popup (380px content width) or full-page surface.
- Choose the starting page: Settings or LaterFeed Plus.
- Use Start from to reset the preview to Free, existing active features, purchased, trial, or temporary access. This explicitly resets the preview scenario, including pending selections.
- Use the icon and playlist edit selectors to try design candidates. Sparkles and Combined are the accepted choices.
- Enable Compare A/B to place the accepted design beside the candidate. Both use the same scenario and receive storage updates. Navigation and scrolling are independent; changing one pane can update the other pane's settings or access. This mode compares visual variants, not isolated accounts.
- The studio address preserves surface, starting page, icon, edit composition, and comparison mode. Bookmark or copy that address to restore the review layout. Preview data remains in localStorage; the URL does not include account data, access grants, or a serialized scenario. Opening a review link does not reset that data.
- Open standalone to inspect the candidate in a full tab. The purchase/restore handoff also preserves its visual variant.

On narrow windows, comparison panes remain their intended size and scroll horizontally. Full-page comparison needs a wide window or horizontal scrolling.

## Current Plus prototype

The preview includes contextual offers for Full Feed, custom playlists, and Full Sync limits above 500. The sync algorithms remain unchanged. Above-limit options appear in a LaterFeed Plus group inside the native select; the setting label is unmarked. Existing active capabilities remain available until switched to a free setting; returning then requires simulated access.

The accepted playlist edit marker combines a recognizable pencil and a larger golden sparkle at the upper left. The alternatives remain available for comparison. The Plus page uses an arrow beside its wordmark instead of a separate Settings row; all access and service states share that header.

Purchases and restoration have explicit simulation controls. Price, payment provider, trial duration, and production entitlement migration are not implemented. This preview does not enable a production paywall.

## Development rules

Use production components and design tokens rather than copying the UI into static mockups. Add scenarios at the preview boundary. Keep development controls outside the extension UI and keep preview persistence separate from chrome.storage.

For each change, inspect the relevant surfaces and states, keyboard focus, hover hints, cancellation, and pending selections. Run checks according to AGENTS.md; a build is not required for routine UI work. If hot updates appear stale, reload; if necessary, restart the studio and verify the actual rendered variant.

## Next improvements

These are future work, not features currently shipped:

1. Named review cases that reproduce a page, scenario, and interaction state without overwriting unrelated preview sessions.
2. Optional synchronized navigation and scrolling for A/B review; explicit independent scenarios when needed.
3. Visual regression captures at stable viewport sizes, plus documented screenshot baselines for accepted designs.
4. A compact state catalog for loading, empty, error, long text, and keyboard-only flows as those cases are introduced.

Extend the studio in response to real UI tasks. Avoid building a parallel product or introducing backend dependencies for visual review.
