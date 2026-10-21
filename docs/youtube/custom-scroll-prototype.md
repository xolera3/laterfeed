# Custom horizontal container with native cards

Status: implemented compatibility prototype on `codex/prototype-custom-scroll-native-cards`. Direct component mounting and basic interactions work in the current Chrome/YouTube session; other renderer implementations remain unverified.

## Preserved experiments

The branch `codex/prototype-horizontal-watch-later` remains at `0454814`. The following local Git tags retain each implementation for comparison or recovery:

| Tag | Commit | Experiment |
| --- | --- | --- |
| `experiment/horizontal-list` | `7c09067` | Native horizontal list; compact cards and lazy expansion |
| `experiment/rich-shelf` | `c5d7f4a` | Standard native rich shelf, first-row placement |
| `experiment/rich-shelf-measured` | `0454814` | Rich shelf plus opt-in development timing probe and measurement results |

Use `git switch codex/prototype-horizontal-watch-later` to return to the measured shelf implementation, or create a new branch from one of the tags to continue another experiment. Check for uncommitted changes before switching. A different source checkout does not update the loaded extension: rebuild the development bundle, ask the user to reload the extension, then reload YouTube. Git preserves source and committed documentation; ignored captures, screenshots and raw measurements remain local under `dev-data/` and are not included in these tags.

## Required stability boundary

The user requires resilient behavior built on established mechanisms, with controlled loss of extension functionality when incompatible with YouTube. Internal YouTube mechanisms are acceptable dependencies: the existing extension already uses them. Undocumented does not automatically mean unsuitable. Avoid overtly brittle solutions, and present consequential compatibility trade-offs to the user for assessment before implementing them.

- The user's stated criterion excludes runtime dependency on minified function names or similarly transient implementation handles. Reading minified source to understand a contract is allowed. If a candidate would require such a dependency, explain that conflict and discuss alternatives; do not silently introduce it.
- Bundle namespace scans, private factory discovery, source-text matching, new global renderer/prototype patches and forced experiment flags are signs of potentially brittle coupling, not a blanket prohibition on internal APIs. Present the concrete dependency, evidence, likely failure modes, impact on native YouTube, detection/recovery and alternatives before proceeding with such a design. The user assesses the options.
- Use browser standards for the extension-owned container, scrolling, input handling and lifecycle. Scope styles and listeners to the extension's own UI.
- Prefer observed component/data contracts and validate candidate mounting routes in a limited experiment. Registration of a custom element alone is insufficient proof of independent mounting, event handling, cleanup or compatibility across renderer implementations.
- An undocumented component/data contract remains a YouTube dependency, even after a successful browser experiment. Web-standard element creation does not make the YouTube component a public or versioned API. Detect unsupported behavior and remove/omit the extension row; preserve the native feed.
- Avoid relocating or cloning existing recommendation nodes, stealing their component instances, rebuilding their ancestors, or repeatedly fighting YouTube's DOM updates. Establish a verified insertion point outside the grid-managed item list before mounting.
- A bounded wait may allow component registration and page readiness without blocking native rendering. On failure, stop the attempt for that feed lifecycle; a new navigation, fresh page response or explicit return to the default chip permits a new attempt. No automatic reload or perpetual repair loop.

## First compatibility experiment

The existing `createWatchLaterItem()` constructs `richItemRenderer.content.lockupViewModel` data already rendered in the native shelf experiment. The prepared source declares a `data` property on `ytd-rich-item-renderer` and maps `data.content.lockupViewModel` to the lockup component (bundle lines 230288, 229988–230004; registration 230587–230592). Another renderer implementation is selected through the component framework (229855–229878), so Polymer-only assumptions are not sufficient.

Creating a fresh registered `ytd-rich-item-renderer` and assigning the rich-item data is a candidate to test, not an established independent-mount API. The observed producers use YouTube's stamper/component framework. There is no verified public standalone mounting or disposal API in the research so far.

Start with one new card inside an extension-owned light-DOM container under the normal YouTube application ancestry. Verify rendering, sizing, navigation, menus, hover behavior and cleanup/remount. If direct component mounting fails, record the failed hypothesis. Present alternatives and their additional coupling to the user before escalating to a different internal integration mechanism.

The prototype first mounts one card and waits up to three seconds for a native title link, thumbnail element and menu button. Only then does it expose the row and create the bounded card window. This detects a missing render contract; it cannot prove every native interaction is compatible. Passing one render test does not establish long-term stability.

## Implemented boundaries

- Mount a new section as a direct child of the visible home `ytd-rich-grid-renderer`, immediately before its `#contents`. The fullpage capture, prepared template (361208) and live DOM agree on this location. Do not move recommendations or change grid reflow options.
- Wait up to 15 seconds for native home cards, geometry and component registration. Disconnect the readiness observer after mounting or failure. A direct-child observer detects removal of the row/grid and ends the attempt, without reinsertion. Navigation starts dispose the view; navigation finishes allow a fresh attempt. A fresh page response also resets the compatibility attempt.
- Reuse watched-video filtering and cache-account guards. Omit the row on non-home routes, topic chips, disabled settings, another display mode or an empty filtered cache. Storage updates rebuild its local snapshot when applicable.
- Own `overflow-x`, `scrollLeft`, previous/next controls and Arrow/Home/End keyboard input on the viewport. Preserve native horizontal gestures, Shift-wheel and zoom. Convert dominant vertical wheel input only while the row can move in that direction; page scrolling remains available at its edges.
- Reserve native feedback overflow using measured card scroll/layout dimensions. The source's feedback effect has a negative 12 px margin (229714–229734, 229410–229417); clipping it or using overflowing descendants as the logical playlist length caused incorrect edge state and focus-induced vertical scrolling. The logical extent is now the extension's virtual track; Home/End jump immediately.
- Observe only chip-originated `yt-action` select/deselect events in capture phase on this grid, validate their names and allow native handling to continue. The default chip restores cached contents without a page-data response (360408–360466), so it needs an explicit resume path. The source emits bubbling/composed CustomEvents with `detail.actionName` (25553–25579, 80926–80933); the extension never invokes the minified emitters or matches localized chip text.
- Retain one visible page and one page of overscan on either side (initially two pages). Keep the most recently interacted card and any separately focused card during window recycling. This bounds elements and card-payload creation independently of cache size. Native component disconnection handles its internals; the extension disposes its observers/listeners/frames.
- Measure actual native item width and inherit observed `--ytd-rich-grid-item-margin` / `--ytd-rich-grid-items-per-row`. Missing geometry/contract or RTL layout omits the row. RTL scrolling needs a separate implementation and browser verification.

## Verification record

Current Chrome session: direct mounting produced native title links, thumbnails and menu buttons. The first row had four full-size cards (419.96 px, equal to recommendations), with eight saved-card elements initially instead of all 401. Native menu opening and arrow paging worked; one completed page turn retained 12 card elements. This is compatibility evidence for the active renderer, not a performance benchmark or cross-browser guarantee.

Home/End reached the last/first saved page with zero vertical viewport offset; the last-page arrow disabled correctly. Closing the guide resized custom and native cards together (about 462 px). Clicking a saved title navigated to its native watch URL and removed the custom row. After the chip-action correction and browser restart, selecting Music removed the row and selecting the default chip restored a ready row, without a page reload.

The user reported an `Unsafe attempt to load URL chrome-extension://…/assets/content.ts-D4vITNM2.js` message from CRXJS's generated dynamic-import loader. The current output file exists and the generated manifest explicitly exposes it to `https://www.youtube.com/*` with `use_dynamic_url: false`. A subsequently inspected live homepage had a functioning isolated bridge and custom row. An ordinary reload with unchanged build files again produced a ready row (eight saved cards, 20 native recommendation cards), with no warning/error entries captured by the browser inspection session. This does not establish the cause of the earlier message or a loader fix; preserve it as a separate bootstrap diagnostic if it recurs on a fresh page with unchanged build files. No loader, permission or security-policy workaround was introduced. Screenshot: local ignored `dev-data/yt-webclient-source/agent_work/horizontal-scroll/prototype-custom-scroll.png`.

Remaining validation: real wheel/touchpad hardware behavior, hover/inline playback, additional renderer variants/Firefox, and exhaustive focus/menu/account/settings transitions. Unit tests exercise guards, cleanup, timeouts, gesture ownership and bounded recycling; they do not establish native browser compatibility. No saved settings or playlists need to change for these checks.

Completed local check: `yarn verify` passed ESLint, TypeScript, Svelte, Knip and 584 tests across 46 test files. The Chrome development bundle was generated for manual extension reloading; this is not Firefox or production-packaging verification.

## Scope and recovery

This experiment intentionally explores an extension-owned DOM container, departing from ADR 0001's payload-only rendering approach. Any necessary implementation exception must be explicit and local, as required by `AGENTS.md`; it must not silently turn into general DOM rewriting.

The prototype's failure fallback is the ordinary YouTube feed without the custom row. It does not silently substitute handmade cards or force an incompatible native renderer. The saved Git checkpoints retain alternative experiments for deliberate comparison.
