# Home, Chip, and Continuation Diagnostics — 2026-10-23

The original Ukrainian research report is at `dev-data/research/home-feed/home-feed-lifecycle-2026-10-23.md`.

## Maintenance entry point

Read [ADR 0005](../decisions.md#0005-synchronous-named-kevlar-capture-and-per-feed-replay-state) and [architecture section 2.3](../architecture.md#23-main-world-content-script-srcpagescontentmainworldiifets) for the current contract. The remaining sections preserve research history; use the [production review](home-feed-production-readiness-2026-10-23.md) for final checks and unresolved validation.

| Responsibility | Code |
| --- | --- |
| Synchronous page/action capture, navigation and chip gates | `src/pages/content/feedInterception.ts` |
| Bootstrap/bridge wiring and horizontal-row callbacks | `src/pages/content/mainWorld.iife.ts` |
| Payload mutation and native/synthetic pagination | `src/pages/content/feedModifier.ts` |
| Owner snapshots, cursor/order, command identity and removal revisions | `src/pages/content/FeedSessionManager.ts` |
| Row lifecycle / bounded production issue reporting | `src/pages/content/CustomHorizontalRow.ts` / `feedLogging.ts` |

- A feed **owner** is a `richGridRenderer` payload object, not an account or DOM node. A new owner resets pagination even with the same targetId; replay restores its latest state.
- Mutate original payload references synchronously before native consumption. A late bridge leaves that publication native; do not add asynchronous deferral, event replay or automatic repair.
- All can restore cached contents without a page event. Chip select/deselect owns topic state; an arbitrary reload does not imply a topic selection.
- Suppressed or failed synthetic commands must lose targetId: empty items alone can still remove the native sentinel. Keep successor command ownership and one-time handling intact.
- Named Kevlar contracts are accepted; Polymer app-method overrides and minified entrypoints are not. The horizontal card adapter remains the separate ADR 0004 exception.

The final code passed 651 tests and both production builds; the final production browser regression remains outstanding. Focused tests sit beside the modules. Run checks from `AGENTS.md`; native event/reference compatibility requires live YouTube evidence, not mock results.

Status: the recommended approach has been implemented in `codex/research-home-feed-lifecycle`. The diagnostic evidence and rationale are preserved below; the current implementation and verification status appear at the end. The research passes established data-flow order; they were not intended to require reproducing defects already known to the user.

## Scope and evidence provenance

- The investigation started anew, without relying on conclusions from previous conversations.
- Static code: the newest local capture, `dev-data/yt-webclient-source/snapshots/2026-10-22/prepared/`. Below, **bundle** means `m=kevlar_base_module,kevlar_main_module,kevlar_base_sync_mod_chunk.js` in that directory. Line numbers refer to that formatted capture, not the current network bundle.
- Runtime: Chrome, Second profile, YouTube; diagnostic DEV build from branch `codex/research-home-feed-lifecycle`. The static capture and live client are not assumed to be identical automatically.
- Diagnostics are observational only: bounded JSON logs `[WL:FeedDiag]`, 350 entries per document. They do not retain tokens, video/account payloads, video titles, or query parameters. WeakMap identifiers mark local object identity, not YouTube IDs.
- Instrumentation does not fix product behavior. `tier2-enter` and `tier3-enter` mark actual entry into extension wrappers; `event:*` independently observes DOM events.

## What was established

### 1. All and a fresh Home response are different operations

Observations at 09:56–09:57 UTC before instrumentation:

1. Gaming: `yt-chip-cloud-chip-select-action` → `continuationCommand` / `showReloadUiCommand` → `reloadContinuationItemsCommand` → `yt-reload-continuation-items-command` → `yt-update-page-expiration-time`.
2. All: `yt-chip-cloud-chip-deselect-action` → card-index updates. There was no new `yt-page-data-fetched` during this transition; the previous feed was restored.

Static explanation: when a topic is selected, rich-grid saves `cachedContents` (bundle:360408); on deselect it restores them with `set('data.contents', this.cachedContents)`, clears its local filter cache, recalculates layout, and completes the reload (bundle:360430–360444). This is the grid's local content cache for chips, separate from the navigation page cache.

**Clarification after checking commit history:** support for this behavior in the custom horizontal row is already implemented. `f94fe76` added `CustomHorizontalRow.trackChipActions`: a capture listener checks that the event came from the chip renderer, parses select/deselect, resets topic state, and restores the row on deselect. The current `CustomHorizontalRow.test.ts` test, `handles native default-chip cache restoration without waiting for a page response`, also covers the case where the native grid stops propagation. Commits `6a97404` and `0b7b12e` refine row preservation during cached navigation and selection between horizontal/native top-row paths.

The report's earlier description of a separate “chip defect” was too broad. The listener belongs to the horizontal path, but the difference in mode coverage alone does not establish a new user-facing defect. This work does not reopen the already fixed All scenario. Any change to general interception must preserve its existing semantics and must not set topic state solely on the basis of an arbitrary reload.

### 2. A method's presence on ytd-app does not guarantee interception

Diagnostic-build cold load, 10:00:11–10:00:14 UTC:

- Bridge ready: `first-row`, `horizontal=false`, 145 videos, `cacheStatus=ready`.
- `yt-page-data-fetched` contains one rich grid, 30 items, `maxAgeSeconds=180`.
- `onYtPageDataFetched` and `onYtActionBoundListener_` on `ytd-app` are functions.
- No `tier2-enter` / `apply-before` / `apply-after` occurs for this event.
- The first three Watch Later cards are nevertheless present: the cold-load intervention through `ytInitialData` worked. This does not prove Tier 2 works.

Static code: app behavior registers `yt-page-data-fetched` on the navigation manager through `_.hZ(this, this.onYtPageDataFetched)` (bundle:338324–338332). `_.hZ` caches the callback by receiver/function and binds the exact function passed to it (bundle:38758–38769). Replacing the property later does not change that callback. The handler itself assigns `this.data = pageData` and calls `updatePageData` (bundle:338598–338614).

Important clarification: this is not evidence that a different controller object exists. `H0.prototype` is part of YtdAppBehavior (bundle:338886), the behavior is applied to the component (bundle:437321), and `hostElement` on this path returns the host itself (bundle:150589–150600). The demonstrated problem is the saved callback and when it is bound, not a receiver change by itself.

Tier 3 has a similar dependency: `created` creates a bound callback, and `attached` passes it to `addEventListener('yt-action', ...)`; later property assignment does not reconnect the listener (bundle:437280–437312). Runtime at 10:05:33.722 UTC confirmed that capture sees `yt-reload-continuation-items-command`, target `browse-feedFEwhat_to_watch`, 21 items, but `tier3-enter` does not appear. On All at 10:05:47.521, topic array #10 (21 items) changes back to #8 (26 items). No new page response occurs.

An additional check of existing logs after manually enabling Full Feed: at 10:11:41.247 UTC the extension reports `Tier 2 ... active` and `Tier 3 ... active`, but there is no wrapper entry among the `yt-page-data-fetched` processing records. Thus “active” proves property assignment succeeded, not that data passed through it. No new scenarios were run for this check.

This cannot be explained only by the chip flag value: the extension does not execute its Tier 3 at all for the recorded reload flow. The already fixed horizontal chip listener operates at another point—capture before the native grid—and is not this inactive wrapper.

### 3. Warm history return republishes the same feed

Control pass without chips: Home → Subscriptions → Back, 10:01:01–10:01:06 UTC, before the Home deadline of 10:03:13.528 UTC.

- On Home cold load: array ID = 1, grid ID = 7, browse ID = 5.
- After Back, `yt-page-data-fetched` again has array ID = 1. Grid and browse are unchanged; the first three WL cards remain.
- Home `expirationTime` is preserved; Tier 2 wrapper is again not called.
- Therefore `yt-page-data-fetched` does not necessarily mean a network request. Distinguishing fresh from replay requires navigation provenance and payload identity, not just the event name.

Diagnostics found no `response.cacheMetadata` in either warm or fresh Home responses; therefore the current `!!response.cacheMetadata?.isCacheHit` in `applyFeedModification` does not distinguish these two observed cases. Connecting the existing helper to a new listener without revisiting this assumption is insufficient: it could treat a warm replay as a fresh lifecycle and reset state. Explicitly track our own state over the lifetime of the page payload, using the existing WeakSet/WeakMap for modified arrays and pagination metadata. A previously unseen array alone also does not prove a new All feed: it could be a topic surface. Provenance and chip state must be considered together.

### 4. Cache expiration has an explicit deadline

Static code, independent of the runtime defect conclusion:

- `onYtHistoryLoad` reads `historyEntry.rootData`; if it is absent, expired, or a filler, it starts a new `navigate(endpoint, true)`. For a live cache it passes the saved rootData into warm navigation (bundle:338370–338412).
- `isDataExpired` compares the current time with `expirationTime`; a missing/NaN deadline is not considered expired in the normal branch (bundle:338701–338708).
- During new navigation, `responseContext.maxAgeSeconds` can set the deadline under the `kevlar_use_response_ttl_to_invalidate_cache` flag (bundle:178725–178736).
- The InnerTube service also sends `yt-update-page-expiration-time` for a positive numeric max-age (bundle:46240); the app handler records now + seconds × 1000 (bundle:338758).
- Chip deselection may extend the current page deadline using its response max-age (bundle:338765–338777). Therefore do not toggle chips between recording the deadline and returning for a clean expiration experiment.

180 seconds is the measured Home value in this particular pass, not a universal YouTube constant. Subscriptions had 300 seconds in the control pass. Do not confuse this with the extension's Watch Later storage cache.

### 5. Return after expiration reproduced

Clean pass without chips: left Home at 10:02:43 UTC; Back at 10:03:20.422 UTC, after the Home deadline of 10:03:13.528 UTC.

| Event / UTC time | Home payload | Installed grid | Tier 2 entry |
| --- | --- | --- | --- |
| Cold fetched 10:00:13.532 | array #1, 30 items | not yet created | absent |
| Warm Back fetched 10:01:05.982 | same array #1 | same grid #7 | absent |
| Expired Back fetched 10:03:22.875 | new array #8, 26 items | still array #1, grid #7 | absent |
| updated 10:03:22.909 | — | now array #8, grid #7 | absent |

On warm Back the first three WL cards remain. After expired Back, native recommendations appear instead. The browse/grid DOM need not be replaced: here the same elements received new data. The app's `onYtPageDataFetched` retains the same local identity #3 throughout; the wrapper replacement was not overwritten between passes. The saved callback is what bypasses that property.

This confirms the causal chain: new payload after expiration → does not pass through Tier 2 → gets no WL modification → is installed natively. Successful cold load is explained by Tier 1, and warm Back by reuse of the already modified array.

The `yt-page-data-fetched` capture listener saw the new payload before the new array appeared in the grid. Source explains the order: `publishPageData(k)` passes `{pageData:k}` without cloning (bundle:178581); `fireEvent` creates a composed/bubbling, noncancelable CustomEvent and synchronously dispatches it on clientRoot (bundle:178776–178785). The service listener registration is also forwarded to that root. `_.hZ` passes the same `event.detail` to the app handler. Standard DOM capture ordering implies that window capture can synchronously modify the same payload before the app consumes it.

This is a strong candidate to replace the method hook. It is not yet a tested fix at this point in the report. `preventDefault()` cannot delay a noncancelable event, and `await` in the listener does not delay its propagation. Therefore the old promise-based cold-load deferral cannot be moved into an event listener without a separate decision.

## Layers involved

| Layer | Evidence in the investigated flow | Conclusion boundary / migration risk |
| --- | --- | --- |
| Browser | DOM events, capture listener, standard DOM APIs | Browser APIs are stable; YouTube event names and targets are internal |
| Polymer components | `ytd-rich-grid-renderer`, behavior handlers, `set('data.contents', ...)`, cachedContents | Depends on a specific component and its lifecycle; a tag's presence does not prove its API remains |
| Kevlar / client services | Navigation manager, app behavior, action/command routing, page-data publication | Private callbacks/DI/command routes; the DOM facade may no longer be the execution point |
| InnerTube | Response `contents`, `onResponseReceivedActions`, continuation commands, responseContext max-age | These are data and command shapes, not guarantees about delivery or rendering |
| Wiz | Requires separate evidence for each surface | This defect cannot be called “everything moved to Wiz” merely because a Polymer hook was missed. View-model shape, renderer, and transport can migrate independently |

Minified names in source references serve only to investigate this particular capture; they are not proposed for use in the extension.

Specific render chain in source: rich grid provides `richItemRenderer` to `ytd-rich-item-renderer` (bundle:231346–231360); the latter renders `data.content.lockupViewModel` through `yt-lockup-view-model` (bundle:229986–230007). Polymer wrapper registration is visible near bundle:230587, lockup registration near bundle:197718. There is also a conditional `web_enable_cow_rich_item_renderer` path (bundle:229856). This proves coexistence of a wrapper and a separate VM component; the card itself should not be called Wiz without further evidence. `wizMetadata` / `__wizdispatcher` elsewhere in the bundle does not establish the card's framework.

The `kevlar_use_response_ttl_to_invalidate_cache` flag is enabled in the saved config (`prepared/inline-script-008.js:361`). This is a fact about the capture. Deadline setting was checked directly in the live pass; we do not assume all experiment flags match between capture and runtime.

```mermaid
flowchart TD
  A[Cold Home: Tier 1 modifies array A] --> B[Leave for another page]
  B --> C{Has the Home deadline passed?}
  C -->|no| D[History republishes array A]
  D --> E[WL remain in payload]
  C -->|yes| F[New navigation: array B]
  F --> G[yt-page-data-fetched]
  G --> H[Saved callback bypasses our method wrapper]
  H --> I[Native grid receives B without WL]
```

## Diagnostic-stage coverage before implementation

| Check | Result |
| --- | --- |
| Cold load, current first-row without horizontal | WL present; Tier 2 not called |
| Warm Home → Subscriptions → Back | Same array #1, WL present |
| Expired Home → Subscriptions → Back without chips | New array #8, no WL, Tier 2 not called |
| Gaming → All, runtime events and arrays | Topic array #10; All restores #8 without a page response |
| Reload continuation to Tier 3 | Capture sees command; wrapper not called |
| Full Feed | Startup logs read after manual switch; wrappers marked active, no calls. Separate pagination scenarios were not run |
| Mixed | No separate behavioral check; uses the same interception code |
| Product fix through capture events | Not implemented; direction proposed |

The user clarified the scope: diagnose the mechanism and propose a solution, not reproduce known defects again. Additional mode transitions are not a blocker for the conclusion. Behavioral checks of modes belong in acceptance of a future fix; this work does not claim they are complete.

## Proposed solution

**Foundation accepted by the user:** named/public Kevlar contracts are trusted as the permitted integration boundary. This is the project's working contract, not a claim that Google provides an official extension API. Avoid direct Polymer APIs when a suitable Wiz alternative exists. Explicitly mark an alternative available only through minified functions as unsuitable; do not equate “not found” with “exists only as a minified option.”

1. Replace dependence on overwriting `ytd-app.onYtPageDataFetched` with named `yt-page-data-fetched` in the capture phase. Validate the page-derived envelope at entry; synchronously modify verified feed arrays and let the event continue. No new private factory/resolver or minified functions are needed for this.
2. Likewise assess moving continuation interception from overwriting a bound property to capture of `yt-action`, validating action shape and the current Home targetId. Append/reload are separate paths from full-page responses.
3. Coordinate page replay, pagination, and chip state in a shared feed lifecycle while preserving the existing horizontal All fix. Chip select/deselect, payload republishing, and a new Home payload have different semantics. Do not treat missing `cacheMetadata.isCacheHit` as proof of fresh navigation; do not classify every reload as a topic chip. On return to All, retain already modified cachedContents, dedupe, and full-feed offset. Keep row UI handling in CustomHorizontalRow; move shared state only where needed by the single interception point.
4. Keep cold-load Tier 1 as the current advisory path. In the measured pass the bridge arrived about 2.4 seconds before fetched, so synchronous event interception has the data available. Bridge-late cases need a separate product requirement: safely skip this generation or add a newly verified delay point. Do not promise preservation of the old “authoritative deferral,” which is not currently executing in practice.
5. These YouTube events remain internal contracts. During future migration, separately verify delivery, envelope, feed shape, renderer, and continuation. Missing/unsupported shapes must preserve native rendering; no assumed fallback chains or automatic reload.

Recommended scope for the first fix is event interception, correct replay/fresh lifecycle, and regression coverage for these transitions. Reproducing every mode is unnecessary to choose this direction; validation of the future fix should cover their observable behavior.

### Alternatives and trade-offs

| Option | Benefit | Cost / limitation |
| --- | --- | --- |
| Capture named page/action events — recommended | Handles data at the observed semantic stage before consumption; does not depend on replacing a method property or binding time | YouTube internal events; synchronous processing; verify on new client paths |
| Reconnect private callbacks/controllers | Could preserve wrapper-based delay if the actual listener can be accessed | Requires knowing owner, registration, and lifecycle; component migration changes this dependency again. Necessity was not established here |
| Intercept network transport | Could provide an asynchronous stage before network data is handed over | Does not cover memory replay/All by itself; adds transport/parsing dependency. Broader change than needed for the established gap |

Page/action events are APIs of Kevlar's internal client flow, delivered through the standard DOM mechanism. They are not public extension APIs, and are not Polymer component APIs merely because Polymer behavior currently consumes them. If a new Wiz surface uses the same navigation/action flow and payload, interception remains suitable. If it bypasses that flow or changes the data shape, support will need a newly verified adapter. This is a conditional forecast, not a guarantee about YouTube's migration direction.

## How the recommended approach works

### Registration and delivery

The MAIN script installs capture listeners for `yt-page-data-fetched` and `yt-action` on window at document_start. Installation does not require a ready ytd-app or `customElements.whenDefined`. The callback is synchronous: it validates the event, modifies a supported payload, and returns. The event continues on YouTube's normal path to its consumer. There is no original-handler call, stopPropagation, preventDefault, or redispatch.

For a page event, the order is: navigation manager publishes original pageData → extension window capture → normal app handler → native update/render. For an action event: original action event → window capture → normal routing/component consumer. The reload order is confirmed by diagnostics and source; the synthetic Full Feed append path needs validation during implementation.

Valibot validates the page/action envelope at entry; opaque response/command data is then narrowed through verified paths. Modify the original objects YouTube will receive, not an incidental parser-created copy. Do not parse the normalized bridge/cache again on every event.

### Page lifecycle

1. On fetched, update route context before processing the payload; do not wait for navigate-finish. Handle only the supported Home shape.
2. Identify the corresponding feed session: new to the extension or a replay of a known session. Do not call an event a network response merely because its name contains “fetched.”
3. For a known session, restore its surface/chip state, video order, current cursor, and top-row choice; do not inject the array again.
4. For a new supported default Home payload, prepare a batch for the mode and modify native contents before consumption. A topic surface follows its own semantics without WL insertions.
5. Keep pagination state current after continuation, not only a first-batch snapshot. Preserve existing array dedupe; align metadata lifetime with the feed owner.
6. On navigate-start, pause work on the outgoing surface without destroying its restorable cached session. On navigate-finish, reconcile UI; this is not the point for the initial data substitution.

### Continuation and modes

In the action listener, use actionName and a validated args[0] command. Separate chip select/deselect from append/reload: an arbitrary reload does not prove a topic selection. Check the Home target and active surface.

- Mixed: native appendItems → construct required WL insertions → modify original continuationItems → native append. YouTube controls the network request and subsequent rendering.
- Full Feed: initial default Home payload → first WL batch + existing synthetic continuation. When YouTube delivers our append command, the extension fills its continuationItems with the next batch from the local snapshot and advances the cursor. At cache exhaustion, remove the next synthetic continuation. No additional InnerTube request is needed for a WL batch.
- All: preserve the already implemented restoration of native cachedContents and the horizontal row. Returning to All must not require a new page event or automatically restart full-feed ordering from zero.

targetId addresses a consumer; it is not a proven unique navigation ID: at runtime the same grid survived a payload change. Therefore separate generation/session state is also needed. We can track our own generation metadata for synthetic commands; the exact way it is attached to a command in native delivery needs implementation validation. Do not promise to reject every late native response based on targetId alone.

### Synchronous work and cold load

The listener performs no storage reads, fetch, or await. The bridge supplies an already prepared snapshot through the existing isolated→MAIN channel. Work is bounded to the current batch; Full Feed does not create all cached cards at once. Tier 1 remains advisory for bootstrap; encountering the same array again does not duplicate the modification.

If the bridge is not ready, the recommended first version leaves that batch native and records a diagnostic result. A late bridge does not start DOM repair or reload. This is an explicit best-effort cold-load contract; it does not guarantee WL substitution when the bridge is late. A strict guarantee needs a separately verified asynchronous gate; a noncancelable DOM event is not one.

### Polymer/Wiz: alternative status

| Operation | Chosen entry point | Wiz alternative in verified source | Decision |
| --- | --- | --- | --- |
| Get full-page data before consumer | Kevlar `yt-page-data-fetched` capture | No suitable separate Wiz entry point established | Use named Kevlar contract |
| Modify append/reload payload | Kevlar `yt-action` and named command | No suitable separate Wiz entry point established | Use named action/command contract |
| Directly invoke Wiz runtime dispatcher | Not needed for the decision | `document.__wizdispatcher` and an internal call through minified helpers are visible, but no link to feed mutation was established | Not a proven alternative for our operation; do not call |
| Independently mount native card in horizontal row | Existing `ytd-rich-item-renderer.data` | No verified Wiz mounting API in this investigation | Polymer dependency remains in the existing adapter, outside the interception replacement |

Fresh bounded source pass: the generic Wiz dispatcher is used in renderer wrappers behind `legacyTriggerSoyRendererEvents` (bundle:11281–11288, 11345+, 12514+; default false near 80062). No route from there to pageData/append/reload was traced. Thus the accurate status is “no suitable Wiz alternative established,” not “an equivalent is proven to exist only through a minified API.” Findings with status “equivalent traced, but entry point only minified” should be added separately to this table as unsuitable under the user's rule.

The new interception does not call Polymer set/push/splice, attached/ready, or private routers. YouTube itself may use these mechanisms after receiving the payload. The existing horizontal-card adapter explicitly creates `ytd-rich-item-renderer` and assigns data (`src/adapters/youtube/nativeCardElement.ts`); therefore this approach should not be described as eliminating all Polymer dependencies from the extension.

## Mode implications and sufficiency of the conclusion

| Surface | Current code dependency | Established / not established |
| --- | --- | --- |
| Full Feed | Initial substitution, own synthetic append commands, fullFeedOffset | Shared page/action wrappers are not a reliable entry point. Missing `populateSyntheticFullFeedContinuation` may stop filling the next batch. A concrete synthetic append was not separately traced in live runtime here |
| Mixed | Initial array substitution and subsequent native append batches | All batches depend on shared interception. This explains the mode's vulnerability but is not a complete trace of every failure |
| SPA Home after expiration | New response must pass through modifyResponseData | Skipped wrapper and new array without WL directly measured |
| Horizontal All | Own chip capture listener, native grid cachedContents | Existing fix with test; preserve when changing shared infrastructure |

Confidence distinctions:

- Measured: page/reload events arrive, wrappers are not called in these passes; cached replay repeats the array, expired navigation brings a new one; All restores the old array without a page response.
- Confirmed in source: callback is saved at registration; page event synchronously carries a reference to pageData; history expiration starts new navigation; grid has local cachedContents.
- Supported direction for a solution: synchronously mutate the same payload in capture before the app/grid consumer. A product mutation prototype was not implemented live in this work.
- Not established: when the client changed historically, whether Wiz migration directly caused this, whether all future Wiz surfaces preserve these events, or whether every Full/Mixed failure has only this cause. Older bundles were deliberately not used for a historical bisect.

Future-fix acceptance criteria: new Home response modified before native consumer; replay does not duplicate cards or reset pagination/chip state; Full Feed synthetic append fills the next batch; Mixed modifies only relevant Home batches; All preserves the existing fix; unsupported payload and bridge-late have explicit native outcomes without reload/repair loops. Validating these criteria belongs to implementation, not further reproduction of known problems in this investigation.

## Instrumentation checks before implementation

Node 24.19.0 from `.nvmrc`, Yarn Classic 1.22.22. ESLint on changed files and `yarn typecheck` passed; after instrumentation was complete, `yarn verify` passed: ESLint, TypeScript, Svelte (0 errors/warnings), Knip, 49 test files / 627 tests. A DEV Chrome build was made for the user-authorized diagnostics. Tests verify repository state; browser behavior evidence is reported separately above.

## Implemented approach and its validation

**Clarification after production review:** the 640 tests and browser observations below are a historical checkpoint. Inspection of the current tree found missing `onNewFeed` wiring and a mismatched synthetic-consumption guard signature; therefore the prior successful checks did not confirm the current file state. Both inconsistencies and additional defects have been fixed. Current status, production logging, and final verification results are in the [separate readiness report](home-feed-production-readiness-2026-10-23.md).

New `feedInterception.ts` installs synchronous window capture listeners for page/action contracts. MAIN no longer overwrites `onYtPageDataFetched` / `onYtActionBoundListener_`, waits for ytd-app readiness, or uses Promise deferral. Valibot validates page/action envelopes while preserving references to opaque response/command objects. Publication without a bridge remains native; a late bridge does not change an already consumed bootstrap payload.

FeedSessionManager stores current snapshots by rich-grid owner. Identical targetId does not conflate different feeds. Replay restores current order/cursor/topic state; array dedupe does not add cards twice. Default-feed presentation is also retained for All after topic replay. Topic state belongs to the coordinator; CustomHorizontalRow has UI-only `nativeChipChanged`. An unsupported Home publication deactivates continuation interception until the next supported publication. Navigation error/cancellation restores activity for the saved surface.

Synthetic append commands are associated with an owner through WeakMap and handled once. For stale/duplicate commands or a hidden topic/inactive surface, the command receives empty items and loses its targetId: empty items alone are insufficient because native append could remove the current sentinel. The native handler requires a matching targetId (bundle:206665). An unhandled command for a cached owner can restore its address on later legitimate delivery. New successor commands are linked to the same session.

Native Chrome validation of the final DEV build `mainWorld.js-BuasGWxi.js`, October 23, 2026:

| Event | Data and result |
| --- | --- |
| Cold Home | capture page-before/page-after invoked; 12 WL cards + sentinel, cursor 12 |
| Synthetic append 12:25:37 UTC | append-before cursor 12 → synthetic-after cursor 24; native DOM contains the next batch |
| Successor append 12:25:38 UTC | cursor 24 → 36; delivery of the newly created next command confirmed |
| Home after SPA navigation 12:25:45 UTC | new array #8: page-before 27 native items/cursor 0 → page-after 13 items/cursor 12; native Home displays WL |
| Gaming → All 12:26:35–12:27:41 UTC | chip state false → true → false, cursor remained 12; topic reload remained native, All restored WL batch without new page response |

This check confirms mutation before consumption and preservation of the original synthetic command reference in the investigated native route. Fresh payload was checked through SPA Home publication; waiting again for TTL after implementation was not necessary to check this same entry point.

Automated checks covered Mixed append, default/topic transitions (including stopPropagation in native grid), replay with current cursor/order, a new owner with the same targetId, stale/duplicate synthetic no-op, subsequent synthetic batches, bridge-late native fallback, malformed/unsupported payload, navigation errors/cancellation, and removal relay. No separate live Mixed/horizontal UI pass or Firefox pass was performed.

`yarn verify` passed: ESLint, TypeScript, Svelte (0 errors/warnings), Knip, 50 test files / 640 tests. The exact Node 24.19.0 binary and Yarn Classic 1.22.22 were used. Knip was given its standard `KNIP_DISABLE_RAW_TRANSFER=1`: the standard parser path runs the same checks without the experimental raw-transfer allocator, which failed in this environment while reserving a 6 GiB ArrayBuffer. Check configuration and dependencies were not changed. The final DEV Chrome build succeeded; this was the build permitted for native validation, not a release packaging build.
