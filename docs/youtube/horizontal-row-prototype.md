# Native horizontal first-row prototype

Branch: `codex/prototype-horizontal-watch-later`. Experimental YouTube payload; browser validation is required.

Historical experiment, retained at `experiment/rich-shelf-measured`. The active implementation is documented in [horizontal-top-row.md](horizontal-top-row.md), with research history in [custom-scroll-prototype.md](custom-scroll-prototype.md). Its runtime no longer injects this shelf or includes the timing probe described below. Those instructions apply only to the retained experiment checkpoint.

## Current iteration

First row now inserts `richSectionRenderer.content.richShelfRenderer`, with the entire filtered, ordered cache as `contents[].richItemRenderer.content.lockupViewModel`. Both native chevron button view models enable Polymer's horizontal mode; no compact sizing override is supplied. The native header is `Saved videos`. There is no supported hide-header switch for this component.

All cards are stamped during shelf rendering. Arrow clicks then move the visible range without the old list's six-card lazy stage. This moves DOM work to initial rendering; it does not provide virtualization or reduce total DOM cost.

After successful injection, the owning grid gets `reflowOptions.minimumRowsOfVideosAtStart: 0`; other options are retained. Native reflow otherwise postpones a leading section until after its minimum video rows, even when it is first in the source array. The change affects that grid's leading-row policy for native sections too, rather than just the extension section. Input array order and between-section spacing options are preserved. Other modes and skipped/empty injections retain their original reflow options.

Existing card links, menus and hover actions remain in their payloads. No custom DOM, CSS, event handlers, network fetches or synthetic continuations were added. Original feed items and continuation retain their references and array order. Reprocessing a response does not duplicate the shelf or reshuffle it. Mixed, First row & mixed, and Full feed retain their previous behavior. No setting, permission or migration was added. The list ends without looping; live cache updates take effect on the next fresh feed render.

## Browser evidence from the first iteration

The user tested `shelfRenderer.content.horizontalListRenderer`: it appeared in the second/third row, used six miniature cards with blank space, and stalled on first Next **only when the row had not filled**. A later refresh produced a full row and smooth scrolling.

Read-only live DOM inspection found four native cards before the extension section, four main-grid columns, regular card width 420 px versus horizontal-list width 214 px, and 401 stamped saved cards after interaction. Source confirms initialCount=6, a synchronous fill of the remainder on Next, and a resize path that can fill remaining items when rendered contents are narrower than their container. This explains possible different timing; no cold-start performance trace was captured.

The new rich-shelf iteration tests standard sizing and complete initial population. Existing Shorts DOM IDs matched the Polymer template.

## Current browser check (2026-10-21)

After the user manually reloaded the updated extension and homepage, read-only DOM inspection confirmed the saved-video section is the grid's first child, with `has-chevron-buttons` and four visible columns. Before any arrow interaction, it already contained 401 native lockup cards. Their width was 420 px, matching the regular cards below; closing the guide changed both to 462 px, and reopening it restored both to 420 px while the section remained first.

Next moved the fifth card to the first visible position, Previous returned to the start and became disabled, and the count remained 401 throughout. The old horizontal-list component was absent. A local screenshot is saved under `dev-data/yt-webclient-source/agent_work/horizontal-scroll/prototype-rich-shelf.png` (not committed). This verifies placement, sizing and native arrow operation in this browser session; it is not a frame-time measurement or proof of low initial-render cost.

## Source contract and deliberate exception

The construction retains a local `RULE EXCEPTION`: no homepage capture contains this exact regular-video horizontal shelf. It is based on verified renderer source and a downloads-shelf producer, rather than a server-proven homepage contract.

Source snapshot: `dev-data/yt-webclient-source/fullpage/`, prepared in `agent_work/horizontal-scroll/`. Original main JS SHA-256: `cba7ab20925d76be0ab553aa6fd4c0e872c437e1a890214fad87cffa9fd51fce`. References below use its 464,466-line formatted bundle.

| Contract | Source lines |
| --- | --- |
| Grid to section to rich shelf to regular lockup | 359792–359822; 358762–358779; 231343–231362; 229737–229789 |
| Both arrows expose all contents; clicks move range | 231292–231323; 231659–231691; 231867–231896 |
| Standard sizing without compact override | 231397–231437; 49800–49828 |
| Producer's native chevron button view models | 51519–51541 |
| Reflow section postponement and options | 306212–306215; 306312–306324; 360363–360403 |
| Previous list's initial six, first-click fill and resize fill | 205056–205072; 177002–177021; 177362–177379; 177398–177401; 177441–177449 |

Arrow models use iconName, accessibilityText, MONO/OUTLINE/ACTIVE style/type/state and default size as in the producer, without tracking directives or endpoints. Native callbacks perform scrolling. The captured initial rich grid has minimumRowsOfVideosAtStart=1 and minimumRowsOfVideosBetweenSections=1. The new external-payload schema validates the option before mutation; only the first setting is replaced.

## Remaining limits and manual checks

- All-card rendering may cause initial-load cost for 401 items and especially 5000. Measure initial rendering separately from first-click responsiveness.
- Dimensions and guide-driven resize were checked in the session above. Further viewport sizes, pointer/keyboard behavior, removal/Undo, live sync and Back/Forward position restoration remain unverified.
- Horizontal rich-shelf arrows are established for Polymer only. CoW's shelf is expansion-based; this prototype neither forces experiment flags nor adds a speculative fallback.
- Header and arrow labels are English. There is no custom layout CSS or DOM recovery.

Use Node from `.nvmrc` and Yarn Classic. Run `yarn dev:chrome` (or the existing Firefox development workflow), manually reload the unpacked extension, then reload the homepage. The agent must ask for the manual extension reload when the updated development bundle is ready; its browser tool cannot access `chrome://extensions/`.

On the first page load, check that the shelf precedes recommendations, has standard-sized cards and fills the visible width before clicking. Check Next/Previous to the end and back, menu/hover actions, focus, viewport resize, guide open/closed, and normal vertical pagination. Test other display modes and watched/empty states. Profile 50/500/5000 cards in a suitable test setup before claiming scale support.

Automated tests cover payload/order/filtering, response replay, feed references/continuation, preserved reflow settings and invalid option input. Passing `yarn verify` is not a native rendering or frame-time test.

## Opt-in development timing probe

In a development bundle only, open the homepage with `?ytwl-benchmark=on-debug`, `off-debug`, `on-quiet` or `off-quiet`. Each full navigation starts a 25-second measurement window. On/off overrides only the MAIN world's in-memory feed-enabled value; persistent settings, cache ownership and background sync are unchanged. This is a feature-off baseline with the extension loaded, not a Chrome-disabled baseline. Quiet omits event-debugger initialization; debug uses its default enabled configuration without reading or writing persisted debugger preferences. Experiment overrides remain identical in both cases.

The probe records navigation response timing, FCP, first visible regular-row DOM readiness (column count, nonempty titles and thumbnail elements), a subsequent two-animation-frame opportunity, and successful thumbnail readiness separately. DOM and frame opportunities are not exact paint timestamps. It aggregates long tasks and completed ytimg image requests within the window, records visibility changes and probe sampling work, and writes aggregate JSON to `html[data-ytwl-benchmark-result]` and the namespaced console. Resource URLs, titles and video IDs are not retained. Missing phases mean they were not observed within the window, not zero latency; late timer execution is reported separately. A row already present when the probe starts makes its first-appearance timing inconclusive.

Use repeated, interleaved modes in the same active browser tab and viewport, without scrolling. Retain calibration and invalid runs separately. Browser cache and recommendations are not frozen; compare distributions and response times rather than attributing every difference to the extension. Remove the query by navigating to the normal homepage to restore the configured feed behavior. Without a recognized query no observers or overrides start; production bundles do not start the probe.

### Short browser measurement (2026-10-21)

The user requested a shorter session, so the planned repeated series was stopped after the first block. These are individual observations, not averages or a statistically established overhead. The primary paired runs used the same default event-debugger configuration, a visible tab with no visibility changes or scroll, four columns, `first-row` mode and 505 cached videos. Both probes started before the row existed and reported no sampling errors. Navigation HTML, recommendations and browser cache were not frozen.

| Measurement from navigation start | Feed on + debug | Feed off + debug |
| --- | ---: | ---: |
| HTML response complete | 1.460 s | 1.165 s |
| First visible row DOM ready | 13.274 s | 6.408 s |
| Visible-row thumbnails ready | 13.701 s | 7.350 s |
| Long-task time in first 25 s | 12.259 s | 4.908 s |
| Longest task | 7.232 s | 0.848 s |
| All regular lockup cards in grid | 421 | 24 |
| Probe DOM sampling work | 0.137 s | 0.028 s |

This pair shows an additional 6.866 s before saved-row DOM readiness, alongside a 7.232 s main-thread task. It is consistent with the prototype's eager all-card rendering increasing initial-load cost; these aggregate timings do not identify an exact JavaScript stack or prove that stamping alone accounts for all of the difference. The feature-off baseline itself takes 6.4 s, so the slowdown has both a baseline component and a substantial prototype-associated component in this session.

A separate feature-off quiet run produced row DOM at 6.834 s and thumbnails at 8.008 s. An earlier 15-second quiet calibration with the shelf enabled produced row DOM at 11.960 s and thumbnails at 13.004 s. Those observations do not suggest that event logging alone explains the delay, but are insufficient to quantify its effect. The 25-second on-quiet run was excluded because local verification commands ran concurrently and could cause CPU contention. The first on-debug calibration was excluded because visibility changed four times. Raw records, including exclusions and calibrations, are local under `dev-data/yt-webclient-source/agent_work/horizontal-scroll/benchmarks/2026-10-21/` (not committed).

The ordinary homepage URL was restored after measurement. No persistent settings were changed. Exact presentation timing, cold-cache behavior, fully Chrome-disabled behavior and repeated-run variability remain unmeasured.
