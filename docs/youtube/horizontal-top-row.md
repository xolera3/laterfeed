# Horizontal top row

The optional `horizontalTopRow` mode uses an extension-owned scroll viewport with native YouTube cards. It defaults to false and applies only to `first-row` and `first-row-and-mixed`. See [ADR 0004](../decisions.md) for the architectural decision.

When the eligible cache fits within one row, use ordinary Top Row payload injection instead: saved cards come first and native recommendations immediately fill the remaining cells. The custom viewport is selected only when the eligible count exceeds the columns resolved by the existing Top Row column strategy (ADR 0002, including its pre-render estimate). Placement and the default-feed source are stored per rich-grid owner in a `WeakMap` so bootstrap/page-event replays, cache updates and history restoration cannot add a second row or inject the same cards twice. A fresh payload can select a different placement. The controller mounts only after that payload decision; it does not independently guess another placement from DOM state.

## Responsibilities and lifetime

| Module | Owns |
| --- | --- |
| `feedModifier.ts` | Leaves the native top-row payload intact, captures native menu/palette data, and continues ordinary mixed insertion when selected. |
| `CustomHorizontalRow.ts` | Eligibility, bounded readiness, native home ownership/visibility, chip UI reaction and failure recovery. |
| `feedInterception.ts`, `FeedSessionManager.ts` | Shared capture events, chip state and per-rich-grid replay/pagination state. |
| `HorizontalRowView.ts` | Owned DOM, virtual card window, browser input/scrolling, responsive layout and teardown. |
| `horizontalRowSearch.ts`, `HorizontalRowSearchPanel.ts` | In-memory search over the mounted playlist snapshot and accessible controls scoped to the row. |
| `nativeCardElement.ts`, `nativeGrid.ts`, `horizontalControls.ts` | Observed YouTube card, geometry, button and popup-action contracts. |
| `pageBridgeData.ts` | Document settings snapshot and playlist/cache consistency. |

Settings are loaded/validated at the persistent storage boundary. An existing YouTube document keeps its initial settings, including enabled state, filters, order and playlist. Settings changes apply after a full page reload. Background scheduling still uses current settings. Incoming cache updates for the same playlist remain available to subsequent feed mounts; changing playlist does not put another playlist's cache under the old cards' menu commands. A mounted row keeps its existing video snapshot, so sync does not destroy focus or cause a visible remount.

The saved-video toolbar sits in the extension-owned row above the carousel. It starts open by default and restores the local visibility preference before the row is shown. The initial layout reserves that state's space while hidden. Show the ready row once the masthead controls and Home chips are visible and the first native recommendation's thumbnail in the viewport has settled. When collapsed, the expand button anchors directly to the extension-owned container's top-right edge inside the measured leading space before the first cards, matching the collapse button's horizontal alignment without coupling to chip-bar internals. Explicit hide and show actions animate the toolbar's own height and leave the chip controls in place. The toolbar uses scoped styles modeled on the observed masthead search field and Home chips. The carousel uses the native feed's measured leading space and keeps a separate gutter beyond the measured card feedback inset.

Local search matches all words across the titles and channel names of the mounted playlist snapshot. Duration presets are direct controls on wide rows and move into a compact duration menu as width decreases. The Sort button keeps its label and size. On narrow rows its options move into More. Sort offers the current order, shortest first and longest first. A toolbar Shuffle control starts from the document's `videoOrder` setting, re-shuffles cards or restores playlist order in place for the current visit, and resets Sort to the current order. Duration filters omit unknown durations, and duration sorts place them last. Results and the visible count update in one scheduled frame. Filter changes preserve the first surviving visible card when scrolled, subject to the new scroll bounds. Text and order changes start at the beginning of the results. Hiding with search conditions applied restores the ordinary row and its prior horizontal position, while preserving session Shuffle order. Reopening retains the conditions for the mounted row.

The extension-owned row is a sibling immediately before the visible home grid's direct `#contents`. The extension never adopts recommendation components or participates in the native stamper collection. Only one row is retained. When YouTube hides its cached home, the same row/cards/height/offset remain attached; resize/render/probe work pauses. On return, work resumes. Replacement of the owning home/grid/contents or a change of browse subtype disposes that view. A new feed selection can mount against the replacement even when the selection arrives before native replacement. Navigation-finish timing alone is insufficient to determine native visibility.

## YouTube dependency rules

Internal YouTube contracts are acceptable when supported by this project's captures/source and browser observations. They remain unversioned dependencies. Do not treat standard `customElements` creation as a public YouTube mounting API.

| Dependency | Evidence and runtime guard |
| --- | --- |
| `ytd-rich-item-renderer.data` with `content.lockupViewModel` | Prepared bundle 229988–230004, 230288, 230587–230592; independently mounted cards were browser-tested on both classic Polymer and CoW (`web_enable_cow_rich_item_renderer`, `ytdRichItemRendererHost`). Require registered element/data property, then a bounded title/thumbnail/menu render probe. Because the CoW host clears non-`slot`/`hidden` attributes on `render()`, wrap each card in an extension-owned slot `div` for positioning, `inert`, and classes, and override the child renderer's grid margin/width via scoped CSS. |
| Saved-card height | Chrome Home capture at 1658px: a wrapped title added 22px to a saved card with two metadata rows. Measure a hidden, inert card with a wrapped title and both metadata rows through the same renderer at the saved card width. Native styling determines the measured height. |
| Home grid placement and regular-card selector | Captured/live direct `#contents` under `ytd-rich-grid-renderer`, template 361208, plus live Chrome CoW capture (`web_enable_cow_rich_item_renderer`) where `yt-lockup-view-model` is a direct child without a `#content` wrapper. Match `:scope > yt-lockup-view-model h3 a[href], :scope > #content > yt-lockup-view-model h3 a[href]` to support both variants while excluding ad wrappers; require positive measured width. |
| `--ytd-rich-grid-item-margin`, `--ytd-rich-grid-items-per-row` | Observed computed native layout; prepared CSS 2700–2713 and 37046–37058. Require finite nonnegative gap, positive integer columns and available width. No copied responsive formula, fixed card height, forced aspect ratio or title clamp. |
| Native feed leading space | Read the direct grid `#contents` computed `padding-top`. Chrome Home at 1658px reported 24px between the chip bar's bottom and the native card row. The saved row also leaves at least 12px beyond its card feedback inset, matching the observed chip gutter. |
| Chip selection/deselection `yt-action` | Prepared source 225220–225259, 226069 onward. Validate named action and chip origin; never match translated chip labels. |
| Initial Home chip readiness | Chrome Home capture, 1658px viewport: the grid's direct `#header` contains `ytd-feed-filter-chip-bar-renderer`. Its `[role="tablist"]` contains a visible `[role="tab"]` with text and a measured box of about 40 × 32 CSS pixels. Use the role, text presence and nonzero visible geometry. |
| Initial Home masthead readiness | Chrome Home reload capture: Home chips and the saved row appeared before any real masthead actions. Under `#masthead-container > ytd-masthead`, inspect the logo link, the search combobox (the narrow search button at 650px) and a button or link in `#end #buttons`. Require visible geometry instead of a placeholder, text label or account-specific button. |
| Initial recommendation readiness | The first regular reference card exposes its image under `yt-thumbnail-view-model img` in the same Chrome capture. Use the selected source and completion state for an on-screen reference. An off-screen card needs no thumbnail check. |
| Trigger placement | Anchor `.ytwl-search-trigger` (`40×24` desktop pill, `44×44` coarse touch target) to the owned row's top-right edge (`top: 0; inset-inline-end: 0`), aligning horizontally with `.ytwl-search-hide`. Full Feed reserves only `max(0px, triggerLane - nativeLeadingSpace)` so standard `24px` desktop spacing stays unshifted while reduced/zero native spacing still prevents card overlap. |
| Search toolbar appearance | Chrome Home capture measured the masthead's 40px search box, 16px text and 16px leading padding, and Home chips with 32px height, 8px corners and 12px spacing. The toolbar owns its styles and uses a leading search icon in its live-search field. The observed `html[dark]` state selects its dark palette. |
| `yt-close-popup-action` | Native no-argument producers and action dispatch shape, 428004–428006, 428856–428858, 25553–25579, 80926–80933. After a card metadata-menu click, emit once on the next viewport scroll. No popup positioning/ID tracking. |
| Native arrow renderer | Reactive `ytd-button-renderer.data` and `forceModernIconButton`, 160524–160528, 160554–160580, 160641–160649; native stampers 217675–217678 and 266189–266196. `STYLE_OVERLAY_PROTECTED` maps to overlay-dark/tonal (45982–45983); matching captured CSS 1994–2027 supplies translucent dark backing, a white icon and icon shadow without a theme selector. The modern icon parameter prevents the legacy text-style override. No native scroll command is called. If this optional UI contract is absent, a normal accessible browser button still controls our viewport. |
| Cached home ownership | Archive bundle `pageNameToElement`/page pool, 296153–296224, activation 304350 onward, history reload 304466–304507. Follow actual DOM connection, home subtype and `hidden`; do not assume cached contents cannot be replaced. |

Source line numbers in this table refer to historical captures and are evidence for the named contracts, not stable API guarantees. Future alternatives require evidence from the current data flow before expanding these guards. Do not add minified runtime calls, namespace scans, private factory discovery, source-string matching, new global renderer patches, experiment overrides, speculative renderer paths or repeated DOM repair. Reassess compatibility and native-rendering consequences before changing these boundaries.

Browser standards own horizontal scrolling, wheel/keyboard input, `ResizeObserver`, `MutationObserver`, frame coalescing and cancellation. CSS/listeners are scoped to extension-owned UI. A regular button fallback is our own UI and does not invent an alternative YouTube renderer. Missing card/layout contracts omit the row entirely.

## Performance and recovery criteria

- Render one visible page plus one overscan page on either side, with at most one additional focused card. The live card count is bounded by columns rather than playlist length; 5,000 cached videos must not create 5,000 components.
- Read the first supported native reference card rather than measuring every recommendation on resize. Batch saved-card geometry reads before height/padding writes. Coalesce work into one pending frame; scroll frames do not rescan the native feed.
- Observe native contents/reference and mounted saved cards only after mounting. The broad readiness observer stops after mount or its 15-second deadline. The initial reveal probe watches the first saved card, the sizing card, the chip header, the masthead and the recommendation reference for up to 3 active seconds. These deadlines are compatibility budgets, not assumptions about YouTube animation durations.
- Reserve the measured sizing card's height and feedback inset before revealing the row. At the current geometry, retain any larger measurement from an actual saved card to fit renderer variations. Recycling shorter cards or showing empty results keeps the existing dimensions. Width, column or available-space changes start a new measurement.
- Ignore repeated smooth page commands until the browser's own `scrollend`. Home/End, wheel and layout changes may interrupt. Reduced motion or unavailable `scrollend` uses immediate movement; do not add animation-duration timers or queued turns.
- With **Scroll Top Row with Mouse Wheel** enabled (the default), convert dominant vertical wheel input only while the viewport can move. When disabled, leave wheel input to the browser so the page scrolls normally. Preserve horizontal gestures, browser-handled Shift-wheel, zoom and page scrolling at the row's edges in both modes. Keep card input native and viewport keyboard handling local.
- A row capture error leaves the independent native and mixed feed processing active. A render failure or removal of just the owned row ends that attempt and releases its resources. Do not suppress native rendering, reload the page or retry on storage noise. A new feed/navigation lifecycle permits another bounded attempt. Ordinary chip deselection can restore a healthy row without a page response.
- Production code contains no URL-driven benchmark, alternate shelf renderer, diagnostic settings override or permanent document-wide repair observer.

## Acceptance checks

| Scenario | Expected observable result |
| --- | --- |
| Toggle off; mixed/full-feed modes | Existing behavior; no custom viewport. |
| Either top-row mode, toggle on, cache exceeds one row | Horizontal saved row; native recommendations remain below; mixed mode continues mixing. |
| Eligible cache has fewer cards than columns, or exactly fills them | Ordinary Top Row: saved cards followed immediately by native items, with no separate partially empty viewport. Zero eligible cards leaves native items alone. |
| No eligible cache, wrong owner, unsupported cards/geometry, RTL | No custom row; native YouTube remains usable. RTL is explicitly unsupported. |
| Vertical wheel over the row | Scrolls the row while it can move in that direction and the page at the edge by default. With **Scroll Top Row with Mouse Wheel** disabled in Advanced Settings, leaves vertical wheel input to scroll the page. The setting takes effect on reload. |
| Horizontal gestures, Shift-wheel, arrows, Home/End, repeated paging | Smooth or reduced-motion-appropriate movement, correct edge state, no restart spam. A focused arrow hands focus back to the viewport before hiding at the edge. |
| Card title/menu/focus | Native navigation/menu handling; next scroll closes the opened menu; focused card is not recycled. |
| Browser zoom, guide resize, long titles | Card widths follow native measurements. Space for a wrapped title and both metadata rows is reserved before scrolling, and the recommendations below stay in place as those cards come into view. |
| Home → video → Back, both visibility/event orders | Retained native home reuses the saved row/card instances, height and offset. Actual native replacement starts a new lifetime. |
| Settings/sync update while browsing | No forced row remount. New homepage settings require full reload; playlist cache and commands remain consistent. |
| Search through a long playlist | A match past the mounted card window appears. Empty results keep the row's space and search focus. Hiding the panel restores the ordinary position. |
| First paint and opening/closing search | Restore visibility on reload and wait for the native Home controls and visible recommendation reference within the initial probe budget. Animate the owned toolbar height only for explicit toggles, respect reduced motion, and restore keyboard focus without scrolling the document. |
| Responsive filter controls | Keep search in the toolbar at all widths, preserve the current filters across sizing changes and avoid moving sibling controls as filter or sort selections change. |
| Native owner removed or probe fails | Owned UI/resources removed; no automatic insertion loop; native grid preserved. |
| Light/dark theme | Native themed arrow style and readable icon; verify against both light and dark thumbnails. |

Run relevant behavior tests during iteration and `yarn verify` before integration, following `AGENTS.md`. Native card behavior, visual contrast and browser navigation require browser evidence; mocked geometry tests cannot prove them. Keep unverified browsers/scenarios explicit rather than claiming universal compatibility.

## Known limits

Chrome is the browser used for the compatibility experiment and user testing. Firefox and other YouTube renderer implementations have not been browser-verified. Native cards may fetch thumbnails when newly mounted; the extension does not preload the whole playlist. RTL omits the custom row.

The inline-ad preview can retain stale coordinates after row insertion and overlap a saved thumbnail. The cause and correction have not been established in a browser. Do not introduce player repositioning or preview-dismissal dependencies without browser evidence.
