# Custom horizontal container with native cards

Status: planned compatibility experiment; no custom-container runtime has been implemented or browser-verified. Branch: `codex/prototype-custom-scroll-native-cards`.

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
- A bounded wait may allow component registration and page readiness without blocking native rendering. On failure, stop the attempt for that page lifecycle; no automatic reload or perpetual repair loop.

## First compatibility experiment

The existing `createWatchLaterItem()` constructs `richItemRenderer.content.lockupViewModel` data already rendered in the native shelf experiment. The prepared source declares a `data` property on `ytd-rich-item-renderer` and maps `data.content.lockupViewModel` to the lockup component (bundle lines 230288, 229988–230004; registration 230587–230592). Another renderer implementation is selected through the component framework (229855–229878), so Polymer-only assumptions are not sufficient.

Creating a fresh registered `ytd-rich-item-renderer` and assigning the rich-item data is a candidate to test, not an established independent-mount API. The observed producers use YouTube's stamper/component framework. There is no verified public standalone mounting or disposal API in the research so far.

Start with one new card inside an extension-owned light-DOM container under the normal YouTube application ancestry. Verify rendering, sizing, navigation, menus, hover behavior and cleanup/remount. If direct component mounting fails, record the failed hypothesis. Present alternatives and their additional coupling to the user before escalating to a different internal integration mechanism.

Only after that boundary works should the prototype add horizontal overflow, controls and a bounded window of cards. Validate navigation away/back, filter chips, guide/viewport resize, account and settings changes, open menus/focus during window updates, and preservation of native feed pagination. Passing one render test does not establish long-term stability.

## Scope and recovery

This experiment intentionally explores an extension-owned DOM container, departing from ADR 0001's payload-only rendering approach. Any necessary implementation exception must be explicit and local, as required by `AGENTS.md`; it must not silently turn into general DOM rewriting.

The prototype's failure fallback is the ordinary YouTube feed without the custom row. It does not silently substitute handmade cards or force an incompatible native renderer. The saved Git checkpoints retain alternative experiments for deliberate comparison.
