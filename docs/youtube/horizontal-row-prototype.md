# Native horizontal first-row prototype

Branch: `codex/prototype-horizontal-watch-later`. Experimental YouTube payload; browser validation is required.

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
