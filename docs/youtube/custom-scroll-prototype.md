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

The user requires resilient behavior built on established mechanisms, with controlled loss of extension functionality when incompatible with YouTube.

- No runtime calls through minified function names, bundle namespace scans, private factory discovery, source-text matching or code injection into the bundle. Reading minified source to understand a contract is allowed; depending on its generated identifiers at runtime is not.
- No new global renderer/prototype patches, forced YouTube experiment flags or guessed component methods to make custom mounting work. Existing interception infrastructure is not evidence that a new mounting mechanism is supported.
- Use browser standards for the extension-owned container, scrolling, input handling and lifecycle. Scope styles and listeners to the extension's own UI.
- Native cards may be used only through a confirmed component/data contract. Registration of a custom element alone is insufficient proof of independent mounting, event handling, cleanup or compatibility across renderer implementations.
- An undocumented component/data contract remains a YouTube dependency, even after a successful browser experiment. Web-standard element creation does not make the YouTube component a public or versioned API. Detect unsupported behavior and remove/omit the extension row; preserve the native feed.
- Avoid relocating or cloning existing recommendation nodes, stealing their component instances, rebuilding their ancestors, or repeatedly fighting YouTube's DOM updates. Establish a verified insertion point outside the grid-managed item list before mounting.
- A bounded wait may allow component registration and page readiness without blocking native rendering. On failure, stop the attempt for that page lifecycle; no automatic reload or perpetual repair loop.

## First compatibility experiment

The existing `createWatchLaterItem()` constructs `richItemRenderer.content.lockupViewModel` data already rendered in the native shelf experiment. The prepared source declares a `data` property on `ytd-rich-item-renderer` and maps `data.content.lockupViewModel` to the lockup component (bundle lines 230288, 229988–230004; registration 230587–230592). Another renderer implementation is selected through the component framework (229855–229878), so Polymer-only assumptions are not sufficient.

Creating a fresh registered `ytd-rich-item-renderer` and assigning the rich-item data is a candidate to test, not an established independent-mount API. The observed producers use YouTube's stamper/component framework. There is no verified public standalone mounting or disposal API in the research so far.

Start with one new card inside an extension-owned light-DOM container under the normal YouTube application ancestry. Verify rendering, sizing, navigation, menus, hover behavior and cleanup/remount. Do not promote this candidate by reaching into private factories if direct component mounting fails. Record the failed hypothesis and reassess the approach.

Only after that boundary works should the prototype add horizontal overflow, controls and a bounded window of cards. Validate navigation away/back, filter chips, guide/viewport resize, account and settings changes, open menus/focus during window updates, and preservation of native feed pagination. Passing one render test does not establish long-term stability.

## Scope and recovery

This experiment intentionally explores an extension-owned DOM container, departing from ADR 0001's payload-only rendering approach. Any necessary implementation exception must be explicit and local, as required by `AGENTS.md`; it must not silently turn into general DOM rewriting.

The prototype's failure fallback is the ordinary YouTube feed without the custom row. It does not silently substitute handmade cards or force an incompatible native renderer. The saved Git checkpoints retain alternative experiments for deliberate comparison.
