# Native horizontal first-row prototype

Branch: `codex/prototype-horizontal-watch-later`. This is an experiment, not a verified production YouTube payload contract.

## Behavior

On this branch, the existing **First row** display mode inserts one horizontal section before the native homepage feed. It receives every cached video that passes the existing watched filter, in the current default or shuffled order. The order is chosen once when the response is patched. Reprocessing the same response does not add another section or reshuffle it.

The section uses YouTube's own renderers:

```text
richGridRenderer.contents[]
  richSectionRenderer.content
    shelfRenderer.content
      horizontalListRenderer.items[]
        lockupViewModel
```

`createWatchLaterItem` retains its existing card payload. The horizontal list receives its inner `richItemRenderer.content`, without the grid-specific outer wrapper. Existing video links, menus and hover actions remain in that lockup payload. No custom DOM, CSS, event handlers, synthetic continuation or background fetch is added.

The native recommendations, sections and continuation keep their original object references and order. First-row injection is skipped on continuation responses. **Mixed**, **First row & mixed**, and **Full feed** keep their existing behavior; in particular, First row & mixed still has its ordinary grid first row. There is no new persistent setting or migration. Switching branches restores the previous meaning of First row.

This is a finite traversal of the cached playlist, without repetition after its end. New cache contents are used on the next fresh feed render; this prototype does not reconcile an already-rendered horizontal list in place.

## Evidence and deliberate exception

The new wrapper is based on renderer code, not an observed horizontal regular-video shelf from our homepage capture. Its construction therefore has a local `RULE EXCEPTION` comment as required by the agent guide. Browser validation is required before treating it as a supported payload shape.

Evidence comes from the supplied `dev-data/yt-webclient-source/fullpage/` snapshot, prepared under `dev-data/yt-webclient-source/agent_work/horizontal-scroll/`. The original main bundle SHA-256 is `cba7ab20925d76be0ab553aa6fd4c0e872c437e1a890214fad87cffa9fd51fce`. The following lines refer to the 464,466-line prepared bundle, not the older September bundle:

| Contract | Source location |
| --- | --- |
| Rich grid accepts rich sections | 359792–359822 |
| Rich section accepts `shelfRenderer` | 358790 |
| Shelf accepts `content.horizontalListRenderer` | 237290–237317 |
| Horizontal list stamps direct `lockupViewModel` items | 204970–204983 |
| Previous/next slots accept `buttonRenderer`, with locally bound callbacks | 205024–205045; 177536–177565 |
| Optional title and `hideHeader` behavior | 237503–237513 |
| `force16By9ThumbnailAspectRatio` reaches the native card | 204975–204983 |
| Initial item count, native lazy-list and scrolling behavior | 205056–205072; 176886–176908; 177112–177137; 177362–177435 |

The arrow button structure is based on `dev-data/raw-captures/ytInitialData.raw.json` at `contents.twoColumnBrowseResultsRenderer.tabs[0].tabRenderer.content.richGridRenderer.header.feedFilterChipBarRenderer.{previousButton,nextButton}.buttonRenderer`: `STYLE_DEFAULT`, `SIZE_DEFAULT`, `CHEVRON_LEFT` / `CHEVRON_RIGHT`, and nested `accessibilityData.accessibilityData.label`. The prototype does not copy tracking data or commands from the capture. The list's local callbacks handle the arrow clicks without a service endpoint. These buttons were captured in a chip bar, so their use in this list also requires browser validation.

## Known limits

- Home horizontal-list cards use native compact sizing (source base width 210 px); they are not guaranteed to match the current rich-grid card dimensions. The prototype forces 16:9 thumbnails but does not override native layout.
- The list initially stamps a small subset, but its first next/wheel/drag/focus interaction can stamp all remaining items. This is not viewport virtualization. The settings allow 5000 cached videos; costs at that scale are unmeasured.
- Native wheel handling reads horizontal delta, or a dominant delta with Shift. Actual mouse, touchpad, touch and keyboard behavior must be checked in the browser.
- The arrow accessibility labels are currently English (`Previous`, `Next`). The shelf header is hidden. Localization is deferred until the native wrapper is proven.
- The selected renderer type bypasses the `web_enable_cow_rich_shelf_renderer` switch. This does not establish compatibility with every other YouTube experiment or runtime variant.
- Unsupported shapes might fail silently in YouTube after injection. The extension catches construction errors before inserting the section, but it cannot infer successful native rendering from a successful payload mutation. There is no speculative automatic DOM fallback.
- Removal, Undo, live sync and Back/Forward position restoration inside this new container have not been verified. Existing cached-response deduplication is covered by tests; that is not a browser restoration test.

## Running and evaluating

Use Node from `.nvmrc` and Yarn Classic. Build the local development copy with `yarn dev:chrome` (or the existing Firefox development workflow), then manually reload that unpacked extension and a YouTube homepage tab. Select the existing First row mode. Keep a working copy of the ordinary main-branch extension available for comparison.

The prototype does not require a new extension permission, account connection or sync strategy. Do not change the active account or playlist just to test the container.

1. Use a cache larger than one visible row. Confirm the first section has native video cards, and that all ordinary recommendations and vertical continuation remain below it. Check the browser console for renderer errors or a blank shelf.
2. Click next and previous; reach the final video and return to the first. Check horizontal wheel/Shift+wheel or touchpad input and keyboard focus. Open a video menu, dismiss it, and verify hover actions without invoking destructive playlist changes.
3. Resize the viewport and open/close the guide. Inspect card aspect ratio, clipping, controls and reachable end items. Check Back/Forward after navigating through a video; distinguish preserved data from restored scroll position.
4. Check watched filtering, default/shuffled order, empty cache and extension disabled states. Confirm each other display mode retains its previous behavior.
5. Profile 50, 500 and 5000 cached items in a disposable test setup. Measure DOM count before/after the first horizontal interaction, interaction latency and memory. Do not claim large-list suitability from payload-only unit tests.

Automated regression tests cover the injected payload, preservation of the vertical feed/continuation, filtering, response replay and shuffle stability. A completed browser check must be recorded separately; passing `yarn verify` does not establish native rendering.
