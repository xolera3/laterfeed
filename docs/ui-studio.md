# Extension UI studio

The UI studio is the default workflow for extension UI changes. It runs the actual settings components with a preview store, without changing extension settings or starting YouTube syncs and payments.

## Accepted baseline — 2026-11-04

Continue UI work in the studio from these accepted defaults. They are the comparison baseline for future candidates. The live extension now uses the same UI with its own controller and real worker-owned sign-in, access and checkout integration; the studio retains simulated scenarios.

| Area | Accepted default |
| --- | --- |
| Plus marker | Golden outline Sparkles; no Pro/Plus badge. Full Feed uses a 14px marker with a 1px upward optical adjustment. |
| Playlist edit | Combined: pencil with the larger golden sparkle at the upper left. With Plus access, use the ordinary pencil. |
| Full Feed | Without access, show its marker and open the common Plus offer on selection; keep the current setting. |
| Scrollable Top Row | Plus feature (owner update, 2026-11-08). Enabling opens the common offer without saving; disabling remains available without access. |
| Full Sync limit | Keep the setting label unmarked; group presets above 500 under LaterFeed Plus when access is required. Check custom input before saving. |
| Navigation | LaterFeed Plus next to Help & FAQ. On the Plus page, place the back arrow in the wordmark/title row. |
| Cancellation | Returning from an offer leaves settings unchanged. Free choices apply directly. |
| Access ends | Across all profiles, reset Full Feed to default Top Row, Scrollable Top Row to off, custom playlist to Watch Later, and limits above 500 to 500. Preserve cache, `syncedPlaylistId` and other preferences; renewed access does not restore old paid choices. |

The Full Feed toggle shortcut now does nothing without Plus access: no notification, offer, settings write or tab reload. Its normal toggle path remains behind the shared access boundary, which currently verifies the configured server’s signed access. The live Full Feed shortcut and settings writes now consult verified signed access; see the Plus integration contract.

The studio is isolated from installed extension credentials and YouTube operations. It does not establish real-browser behavior; record browser acceptance separately from automated tests and studio inspection.

## Run and review

Run `yarn preview:ui` and open `http://127.0.0.1:4173/src/pages/options/preview/index.html`.

- Choose the popup (380px content at the production 90% scale, 342px visible width and a 600px height cap) or full-page surface. The preview uses the production layout initializer with an explicit surface and never reads Chrome zoom or identity APIs.
- Choose the starting page: Settings or LaterFeed Plus.
- Use Start from to reset to Free, Purchased preview, Trial with Plus settings, or Trial ended → Free. Trial/purchased fixtures enable all four paid settings in both synthetic YouTube profiles.
- Use YouTube profile to inspect Personal (the simulated active cache owner) or Work. Both profiles are editable; only Personal has active sync controls, matching the production account rules.
- End access applies the downgrade to the current scenario without resetting cache metadata. Confirm purchase changes access only; Service unavailable change the simulated outcome without creating access. These controls stay outside the product UI.
- Public offer selects Available, Loading or Unavailable independently of access. The available price/duration are labeled examples, not service data. In Unavailable, the product's Retry loading offer button restores those example terms without a network request. Continue with Google simulates trial access; purchase simulation remains controlled by the studio. Real account/payment testing uses the installed dev extension, not localhost.
- Checkout selects Preparing, Unknown, Ready, Failed, Expired or Completed independently of the access fixture. Reset to Free to inspect Completed without paid access; trial access also remains compatible with an unfinished purchase. These states render the real payment controls/messages with a fake signed-in account, and never call the service. Failed retry and Expired new-link actions change only the local preview to Ready. The `checkout` query parameter preserves the review case.
- Use the icon and playlist edit selectors to try design candidates. Sparkles and Combined are the accepted choices.
- Enable Compare A/B to place the accepted design beside the candidate. Both use the same scenario and receive storage updates. Navigation and scrolling are independent; changing one pane can update the other pane's settings or access. This mode compares visual variants, not isolated accounts.
- The studio address preserves surface, starting page, icon, edit composition, offer state, and comparison mode. Bookmark or copy that address to restore the review layout. Preview data remains in localStorage; the URL does not include account data, access grants, or a serialized scenario. Opening a review link does not reset that data.
- Open standalone to inspect the candidate in a full tab. The purchase handoff also preserves its visual variant.

On narrow windows, comparison panes remain their intended size and scroll horizontally. Full-page comparison needs a wide window or horizontal scrolling.

## Current Plus composition — 2026-11-09

The owner accepted this composition on 2026-11-09 for testing in the installed extension. The studio and extension share the same production components; only their state/controllers differ. This approval covers the design, not live Google/payment/browser acceptance.

Plus omits the global settings header/footer. The back/wordmark row leads into one stable heading, a single-column capability list, trial/sign-in, one-time purchase and account actions. No feature-dependent title/order/highlight or Restore button remains. All future features are mentioned once beside the price. One Google sign-in handles eligible trial and existing access; account switching uses Sign out. The Google mark has no added white circular background. The active trial shows its end date (a labeled sample date in the studio); Buy Plus remains a prominent blue action, with settings navigation secondary during trial. Native disclosure contains secondary terms.

Use the installed dev extension to test the actual Google identity, signed trial/access and checkout APIs with the test service. Studio controls remain isolated design scenarios and never create service sessions or purchases. Setup and API/lifecycle limitations are in [Plus integration](plus-integration.md).

The preview includes common offers for Full Feed, Scrollable Top Row, custom playlists, and Full Sync limits above 500. Above-limit options appear in a LaterFeed Plus group inside the native select; the setting label is unmarked. There is no legacy/grandfathered access because the extension has not been published.

End access uses the shared `resetPaidAccountSettings` policy: every profile changes Full Feed to the default Top Row, Scrollable Top Row to off, a custom playlist to Watch Later, and limits above 500 to 500. Existing free values and unrelated preferences remain intact. Cached video count and `syncedPlaylistId` stay unchanged. No copy of old paid preferences is stored; restoring access does not restore those choices.

To review the transition: select Trial with Plus settings, click End access, inspect both profiles, then Confirm purchase. Personal shows Playlist changed and blocks Quick Sync while keeping Full Sync available. The studio summary still reports the old custom source and 1,200 cached videos. Sync buttons only show a preview notice; they do not simulate a successful YouTube fetch or replace real data. The actual runner's source checks and Full Sync replacement behavior are covered by the background tests.

The accepted playlist edit marker combines a recognizable pencil and a larger golden sparkle at the upper left. The alternatives remain available for comparison. The Plus page uses an arrow beside its wordmark instead of a separate Settings row; all access and service states share that header.

The ended-access explanation is reachable through the normal LaterFeed Plus navigation. A new feature request opens its common offer instead. No setting draft is retained or applied after obtaining access; the user returns with the back arrow and selects the setting again. A stale settings save after downgrade cannot restore the old access or paid choices.

The live offer reads current price/duration from the service. Google sign-in, trial processing, receipt verification, expiry handling and checkout now use the real worker-owned client. They require API/JWK build configuration and enabled test-service routes. The localhost studio remains independent of installed extension credentials. Service errors never grant temporary access. Live external Google/payment/browser acceptance is recorded separately from local UI and automated checks.

Offer review links (use **Reset to Free** if an earlier preview has access):

- [Popup offer](http://127.0.0.1:4173/src/pages/options/preview/index.html?page=plus&surface=popup&offer=ready)
- [Full-page loading](http://127.0.0.1:4173/src/pages/options/preview/index.html?page=plus&surface=full&offer=loading)
- [Popup failure and retry](http://127.0.0.1:4173/src/pages/options/preview/index.html?page=plus&surface=popup&offer=unavailable)

The Full Feed marker is 14px with a 1px upward optical adjustment. The shared Plus SVG has padding around its strokes to avoid clipping the rightmost sparkle.

## Identity preview

In the studio toolbar, choose **Start page → LaterFeed account**, then select **Account scenario**. The page/scenario selection is preserved in the studio URL; Popup, Full page and Open standalone use that selection. Account previews hide unrelated Plus simulation controls and disable A/B comparison. Start page also includes Help & FAQ.

Open `/src/pages/options/preview/identity.html?surface=popup` or `?surface=full`. It renders the real account panel with fake HTTP/browser boundaries and isolated preview localStorage, separate from installed extension storage. No Google, backend or extension API is called.

`scenario=signed-in`, `no-email`, `long-email`, `cancelled`, `unavailable`, `session-unavailable` and `busy` cover account display, nullable/long email, browser cancellation, service failure, a saved account with a failed session check, and a pending browser window. The default starts signed out; Continue with Google simulates success, and Sign out simulates revocation. `scenario=resume` preserves the existing preview document to verify persistence across page loads. Scenario parameters belong only to this preview entry and are not recognized by the live identity controller.

## Development rules

Use production components and design tokens rather than copying the UI into static mockups. Add scenarios at the preview boundary. Keep development controls outside the extension UI and keep preview persistence separate from chrome.storage.

For each change, inspect the relevant surfaces and states, keyboard focus, hover hints, cancellation, and explicit setting changes. Run checks according to AGENTS.md; a build is not required for routine UI work. If hot updates appear stale, reload; if necessary, restart the studio and verify the actual rendered variant.

## Next improvements

These are future work, not features currently shipped:

1. Extend named review cases with receipt/checking states as verified backend contracts become available; isolate independent review sessions when needed.
2. Optional synchronized navigation and scrolling for A/B review; explicit independent scenarios when needed.
3. Visual regression captures at stable viewport sizes, plus documented screenshot baselines for accepted designs.
4. A compact state catalog for loading, empty, error, long text, and keyboard-only flows as those cases are introduced.

Extend the studio in response to real UI tasks. Avoid building a parallel product or introducing backend dependencies for visual review.
