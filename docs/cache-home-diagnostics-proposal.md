# Diagnostics for cache and LaterFeed display on Home

Status: **historical research proposal, not a runtime contract and not an incident fix**.
The owner agreed to a smaller 80/20 option: shared verbosity policy, separate opt-in support log and improved snapshot. Implemented contract — [diagnostics.md](diagnostics.md); the large `HomeTraceEvent` union and the mixed `syncLogs` journal below are not accepted for implementation.
Researched 2026-11-16 at `2e48063` (`codex/cache-diagnostics-design`). Production code has not been changed.

## Suggested solution

Save normal warn/error and JSON snapshot on request. For a rare failure, add **local decision tracing disabled by default**: short typed entries in the already existing diagnostic stream and journal, with a limit separate from errors. The user enables recording in Help → Diagnostics, stops it after reproducing the issue and downloads the same JSON. After stopping, the report is also available after closing the tab or restarting the browser.

Do not extend DEV `FeedDiag` to production and do not convert all `logger.debug()` to persistent log. Record decisions in the place where they are already taken; diagnostics does not duplicate cache access algorithms, manage synchronization, wait for rendering, or trigger row recovery.

## What is known and what is not

In the provided log 2026-11-13:

| UTC | Observation |
| --- | --- |
| 18:45:08.265 | MAIN has bridge with status `awaiting-session`, 0 videos transferred. |
| 18:45:10.176–.239 | MAIN has `pending-sync`, 0 videos. |
| 18:45:10.456–.458 | Home processed with `pending-sync`, 0 videos; after processing there is a feed target. |
| 18:45:11.549 | MAIN has `ready`, 20 videos. |
| 18:45:53.330 | MAIN has `ready`, 500 videos. |

This is the history of the **tab payload**, not the story of the actual storage. The extension was previously installed; a previous cache might exist. There is no fact to confirm its clearing, absence or belonging to this profile/source at the beginning of the log. There is also no confirmation of freeze/discard, the reason for the later appearance of the data, or the actual visibility of the horizontal row. The number of DOM cards in `FeedDiag` covers native cards and does not prove LaterFeed was displayed.

The connection to the sleeping tab, profile change, cache clearing, source, bridge delay or row lifecycle remains a set of **hypotheses**. Consensus: insufficient data to choose among them. A log from an older development bundle is not proof of the exact execution of the current HEAD.

## Available owners and collection

| Component | Proven behavior and diagnostic limit |
| --- | --- |
| [`shared/storage.ts`](../src/shared/storage.ts) | `loadAccountSnapshot()` reads cache/session/meta/preferences with one snapshot. `saveSyncResult()` writes cache+meta together; `resetAccountSession()` changes session/projection together and clears cache+meta if necessary. This is a factual source, not `CacheStatus`. |
| [`background/sessionCoordinator.ts`](../src/pages/background/sessionCoordinator.ts), [`sync.ts`](../src/pages/background/sync.ts), [`syncRunner.ts`](../src/pages/background/syncRunner.ts) | The coordinator serializes profile changes, cancels sync and resolves preserve/reset; quick/full sync and delete write cache. Normal transitions, guard failures and successful syncs are mostly `info`, so they are not saved. `resetAccountSession()`, `saveSyncResult()` and deletion through it are found in production calls; the very fact of existence of `clearAccountData()`/`saveCachedVideos()` does not prove they were called during the incident. |
| [`content/content.ts`](../src/pages/content/content.ts) | The isolated script normalizes session with MAIN, reads snapshot for document profile, calculates owner/source match and only then `ownVideos` and `CacheStatus`. It can hide non-empty storage cache. `Bridge dispatched` counts `ownVideos` and is also printed for queued payload; it is not `postMessage` confirmation or acceptance. Superseded reads are discarded via `currentDispatchId`. |
| [`pageBridgeData.ts`](../src/pages/content/pageBridgeData.ts), [`mainWorld.iife.ts`](../src/pages/content/mainWorld.iife.ts), [`feedModifier.ts`](../src/pages/content/feedModifier.ts) | MAIN can keep previous data after changing playlist, saves settings until reload and rechecks identity and routing. The arrival of a new bridge does not mean that Home has been changed or that the already consumed bootstrap has been replayed. |
| [`CustomHorizontalRow.ts`](../src/pages/content/CustomHorizontalRow.ts), [`HorizontalRowView.ts`](../src/pages/content/HorizontalRowView.ts) | Selection of horizontal method, readiness of native geometry/component, mount and display are different stages. `mount()` first adds a hidden root; `checkProbe()` opens it after readiness. Expected rejections and clears have many reasons; only the first `horizontal-row-unavailable` per document is stored. |
| [`shared/logger.ts`](../src/shared/logger.ts), [`backgroundLogger.ts`](../src/pages/background/backgroundLogger.ts) | A shared logger binds console methods and has no switch/store. Background adds only warn/error to storage; free text and `Error.message` may contain contextual data. Changing the global logger would affect unrelated subsystems. |
| [`feedLogging.ts`](../src/pages/content/feedLogging.ts), [`tabDiagnostics.ts`](../src/pages/content/tabDiagnostics.ts), [`background.ts`](../src/pages/background/background.ts) | 15 final issue codes, one entry per code/document; without raw payload/exception text. Path MAIN `LOG_EVENT` → isolated → `APPEND_LOG` → `appendSyncLog`. Before parsing, detail is limited to 32 KiB; Valibot normalizes page input; worker limits 20 messages/tab/10 s and 64 tab buckets. Info/debug are not recorded. |
| [`appendSyncLog()`](../src/shared/storage.ts) | 50 saved records, 50 pending writes, one Promise queue; adjacent identical messages are merged with overwriting timestamp. This is useful for errors, but erases the timing/order of repeated trace events. |
| [`feedLifecycleDiagnostics.ts`](../src/pages/content/feedLifecycleDiagnostics.ts) | DEV-only console, up to 350 large entries. Listens to page/actions/navigation, reads DOM/Polymer keys and identity, launches follow-ups 0/250 ms. The limit stops output, but does not remove listeners and does not stop all summary/follow-up calculations; there is no runtime shutdown. Current collection does not cover cache mutation or browser lifecycle. |
| [`options/diagnostics.ts`](../src/pages/options/diagnostics.ts) | Local Download/Copy JSON: independent sources with 1500 ms deadline, tab transport 500 ms, MAIN relay 200 ms. Does not report frozen/discarded tabs, takes the active available YouTube tab or the first available one. Returns settings/count/meta/session/alarms/client/logs and a MAIN snapshot with ten grid flags. This is the state at the time of export, not causal history; individual storage reads can cross the profile change. |

`GET_TAB_DIAGNOSTICS` shows marker/grid/bridge/cacheStatus/mode/chip/offset/target presence, but not the number of actual videos received, `acceptPageBridgeData()` decision or row stage. The absence of a common error does not mean a successful display. Tests [`content.test.ts`](../src/pages/content/content.test.ts), [`feedLogging.test.ts`](../src/pages/content/feedLogging.test.ts), [`tabDiagnostics.test.ts`](../src/pages/content/tabDiagnostics.test.ts), [`diagnostics.test.ts`](../src/pages/options/diagnostics.test.ts), [`storage.test.ts`](../src/shared/storage.test.ts), [`sessionCoordinator.test.ts`](../src/pages/background/sessionCoordinator.test.ts) confirm the corresponding unit contracts; do not prove browser sleep/root cause.

## Minimal useful chain

The events below are responsibility groups, not a requirement to log every return or DOM callback. Record only a change in the diagnostic result, the start/end of the operation or a significant new feed. Counters and match signs are taken from already read values/calculated solutions. Don't re-read videos or re-run filters for the sake of the journal.

| Owner / moment | Minimal facts |
| --- | --- |
| Worker: joining record | One baseline with `loadAccountSnapshot()`: actual count, metadata count, presence of sync timestamps, session state, source kind and agreement. Identify the existing condition, do not guess its origin. |
| Session coordinator: decision and result of commit | Old/new state `uninitialized/anonymous/authenticated-unidentified/identified`, `sameIdentity`, `sameRouting`, `sameSource`, preserve/reset reason and `committed/failed`. The transfer/change of only the display name should not appear to be a change of account identity. No raw IDs. |
| Sync runner / commit owner | Quick/full, finite trigger, `started/blocked/cancelled/failed/committed`, finite guard-cause. When committing: fetched and committed count, same/different source, truncation/rescue; before-count only if actually already read, otherwise omitted. Delete: result and new count without video ID. The intention to reset is not a fact of successful cleaning. |
| Isolated: every new bridge decision | Trigger `initial/session/storage/report-completed`; **storedCount is separate from offeredCount**; session state, owner/source agreement, derived `CacheStatus`; `queued/posted/superseded/read-failed`, dataset/event readiness as two features. A later flush records `posted` for the same dispatch. |
| MAIN: obtaining and applying | The same dispatch; incoming/effective count, `accepted/retained-previous-source`, `settings-retained`, identity change, cache-owner/routing check. The exact reason for the guard can be obtained from its actual execution; if a reason-return is required instead of a boolean, a single implementation of the predicate serves both behavior and diagnostics. |
| Feed interception / modifier | Bootstrap/page/replay, supported Home, new or restored feed, actual result `native/modified/horizontal-selected`. Reasons: bridge absent, owner/routing mismatch, disabled, native chip, unsupported feed, no eligible videos, already handled. Do not assign `cacheStatus` a guard role that it does not have in the code. `modified=false` with horizontal selection is a normal result, not an error. |
| Row controller / view | `not-selected/waiting/mounted/visible/paused/omitted/disposed`; the reason for the existing decision, eligible count, attachment/active features. `visible` records exactly the view at the root opening point, not the controller after mount. Here, this is the permission to display at active Home, not the proof of the row entering into the user's viewport. Reusing a saved row snapshot is different from creating a new one. |
| Isolated / MAIN lifecycle | Start of the document: native navigation type, `document.wasDiscarded` if available, visibility. `visibilitychange`, `pagehide/pageshow` with `persisted`; `freeze/resume` only where the browser provides them. Available navigate callbacks indicate SPA start/finish/cancel and return to cached feed. The absence of `freeze` does not prove that the tab did not sleep; discard destroys the document, so the final event may not occur. |

Derive the current state of the row for on-demand snapshot from the available controller/view fields through a read-only accessor. The last reason for the decision and the last-outcome for the suppression of the same records are saved only by the enabled trace; without it, the past cause can be `unavailable`. This is not a second state machine: the code never reads the diagnostic last-outcome to resolve mount/retry/clear. `clear()` gets the reason from the call rather than reproducing it from the flags after clearing.

Likewise, `resetAccountSession()` itself makes the final check of `preserveCache`: caller option — only a request, not proof that the cache was preserved. For a post-commit record, it should return the actual short result `preserved/reset`, which the coordinator passes to the reporter; do not copy its verification to the logger and do not import persistent reporter inside generic storage.

### Contract and correlation

In the small `shared`-module, define Valibot discriminated union `HomeTraceEvent` and derive TS type from it. Each event has its own finite set of enum/boolean/count fields; not `Record<string, unknown>`, free-form text or serialized JSON in `message`. A structural example of an envelope:

```typescript
// Illustration of responsibilities; the exact union will appear upon implementation.
type HomeTraceRecord = {
  kind: 'home-trace';
  captureId: string;
  producer: 'worker' | 'isolated' | 'page';
  producerId: string;
  sequence: number;
  observedAt: number;
  event: HomeTraceEvent;
};
```

`captureId` is a random token of one recording run; `producerId` is a random ID of an isolated document or worker activation, not a profile. MAIN uses the document ID obtained from isolated; separate `producer` separates its sequence. The worker adds the receipt time and tab ID from `sender`; page cannot declare itself worker/isolated. Browser tab ID allows you to link reload/new document within a browser session; this is not an account ID. After a complete restart, do not combine documents only through the reused tab number.

`dispatch` takes an already existing `currentDispatchId` and passes it as an optional diagnostic metadata payload, not as a business cache revision. For lifecycle feed, a local number linked by WeakMap to an already known grid owner is sufficient; it preserves identity on cached replay. The row retains the number of the feed from which it was created, even if another publication arrived later. Both numbers exist only for tracing and do not control data acceptance. Account/playlist pseudonym registry, persistent cache revision and distributed span tree are not required: match/change-tags are enough for the questions asked.

Log order — writer acceptance order, not global happens-before. Sequence sets the order of one producer; dispatch links post/receive; awaited commit distinguishes intent from result. Time helps navigation, but it does not prove the connection between independent tabs/workers. Sequence skips and truncated beginnings are the limit of proof, not success by default.

## One stream, one writer, two budgets

Expand the existing `LOG_EVENT` → `APPEND_LOG` envelope to the union of the usual `LogEntry` and `HomeTraceRecord`, keeping the acceptance of old log messages. Do not add a second runtime bus, collector service, database, or logging library.

- `syncLogs` becomes bounded journal union; there is one Promise queue that owns all append/clear/start/stop. `appendSyncLog()` remains a thin entry point for ordinary errors; general writer divides records by kind. `loadSyncLogs()` returns only normal records; A new journal reader is required for export. No writer reads the journal through log-only projection, otherwise it will erase the trace.
- Leave **50 warn/error**, their dedup and current text limits. Separately offer **200 trace records, up to 1 KiB each**. Trace is not deduped through the message mechanism; identical transition results are suppressed by the producer. Trace never supersedes warn/error; retain-limit applies to each category in one array.
- Leave a maximum of 50 pending writes. Trace does not have the right to occupy the last 10 places in the queue: at 40 pending, it should be rejected, leaving a reserve for ordinary errors. Save the existing limit of 20 log messages/tab/10 s for normal logs; trace needs a separate simple bucket, initially **60/tab/10 s**, because cold Home has several dozen significant transitions. Map remains limited to 64 tab IDs. This is a local volume control, not a log guarantee under a hostile page flood.
- Without batch timers, polling, `onSuspend` flush and crash recovery: append is written immediately by the existing queue. Normal write errors have an existing console owner; trace overflow/rate rejection are taken into account by a compact best-effort loss counter in the worker, without recursive persistent warnings. On-demand export retrieves this counter; after worker restart its value is unknown. The report cannot promise zero losses just because of zero known failures.
- Estimated upper limit of trace — ~200 KiB. For a regular log, the current limits are set in characters, not bytes: 50 × (2000 message + 100 context) — approximately 105 thousand characters plus envelope/JSON overhead; the actual bytes depend on the encoding of the text. One append rewrites the bounded array: this is a deliberate compromise of the opt-in mode. Measure burst/latency/bytes before accepting numbers; do not enter batch/recovery machinery in advance. Writer should not delay an already existing domain commit or native rendering; emit/append on terminal boundary with rejection owner.

A separate trace budget is needed, because a sequence of normal decisions would quickly displace the 50 errors. A single journal and writer provides this without two mutually incompatible storage/queue implementations. Its increase nevertheless increases the cost of recording common errors; it is verified by measurement, not masked by the claim "free".

### Enable, disable, save

Global optional local key `homeTraceCaptureId`: absent → off, valid random token → recording. This is not `AppSettings`, not a profile and not an entitlement. Do not store a synchronized boolean separately. Policy is read/normalized on loading boundary; invalid token means trace unavailable/off with clear status in Diagnostics, not cache lock or reset user data.

Start in the extended Diagnostics UI clears only previous trace records and sets a new capture token in the same writer queue. Stop removes the token, leaving a trace for export. Clear stops recording and deletes only the trace. Old in-flight messages with a previous token are rejected by the worker; token verification is performed at admission **and at queued write** so that Stop/Clear does not resurrect records. Common errors stay on and survive these actions; this is separately signed in the UI.

The policy is saved to catch the next rare case after a browser/worker restart. Data is stored until a new Start/Clear or count-limit override; **TTL and expiry alarm are not required** for the selected local support scenario. The UI constantly shows Recording/Stopped, the start of the available window and the limit. This is local diagnostics without upload/telemetry; export is always explicit. Exact budgets and the acceptability of recording to a manual stop are product questions below.

Existing documents receive a policy through a storage change and a small configure command in the already existing on-demand diagnostics relay. Don't make artificial `dispatchBridgeData()` or `customRow.refresh()` for on/off. Configure has its own schema/action, does not trust arbitrary generic `on<T>` cast, removes trace-only lifecycle listeners via `AbortController` at Stop. At the next MAIN ready isolated retransmits the current policy. For a new tab, the policy reads parallel to its normal initialization: **do not delay Home while waiting for diagnostics**. Early events before joining may be absent; `trace-joined` and baseline clearly mark the beginning of coverage. Do not add a hidden prebuffer when off.

When off, there are no trace-only DOM queries, listeners, timers, serialization, IPC or journal writes; cheap checks enabled on already existing boundaries and one policy read at the start of the context remain. Existing production listeners/behavior do not change. When hidden, record the lifecycle transition, but do not run DOM probes; take the necessary indicators from the controller. Remove all additional listeners and local WeakMap/last-outcome refs when Stop/dispose. With pagehide, delivery of best-effort: native navigation does not wait for IPC.

## Trust boundaries and privacy

We protect the local bounded support log and the correctness of privileged actions. Page can create DOM event, change MAIN runtime, fake sequence or schema-valid page trace and flood the relay. Entry path — `LOG_EVENT`; the consequence in scope is report pollution and redundant local entries, not new access to the cache/credentials. Therefore:

- Isolated checks the byte/character bound before `JSON.parse`, parses page event Valibot schema with **only page event variants**, discards unknown fields, adds provenance and its document context. Worker saves existing boundary validation, checks recording policy/token and sender-derived tab metadata. The normalized internal trace is not parsed again in each helper.
- Neither page trace nor configure can enable privileged recording policy, clear log, change cache/settings or confirm auth. Start/Stop/Clear are allowed on the real options surface; checks use the existing options-only IPC approach. The MAIN trace is marked `page`, not "trusted fact worker"; nonce/token does not make it authentic.
- Only event enums, counts, booleans, times and random correlation IDs are allowed. Account/delegated/session selector IDs, account names/email, playlist/video/target IDs, URL/path, titles, thumbnails, tokens, cookies, raw responses/DOM keys and exception message/stack are prohibited. Routing agreement — boolean, not numeric account index. The reason for failure is a finite code and, if necessary, the standard exception class.
- Do not hash identities and do not add installation binding, signing, anti-tamper or long-lived pseudonym registry: they do not prove the authenticity of page events and are not needed for this product question.

Available free-form warning/error logs **do not have this privacy guarantee**: formatter includes `Error.message` and Valibot bounds do not edit its contents. The documentation already advises to review the report before sharing; The UI should also warn about `recentLogs` instead of claiming the entire JSON is anonymous. When replacing the cache/Home diagnostic calls, remove their raw dataset/payload/source/origin dumps; a separate audit of all other subsystem errors outside this scope.

## What to leave, replace and remove

| Current | Proposed action |
| --- | --- |
| Namespaced console logger | Leave bound call-sites; do not connect global persistence and do not break its API for the sake of trace. |
| `bgLogger`, bounded feed issue codes, `syncLogs` | Leave common errors and finite failure reasons; generalize only journal writer/reader and transport envelope. In the trace, a repeated row failure is recorded for its attempt, even when the normal issue is already suppressed per document. |
| Bridge TODO(debug), raw dataset/payload/source dumps and ambiguous `Bridge dispatched` | Replace with structured queued/posted/received/effective decisions; compact console view can format the same events instead of running a second collection. Save the usual dispatch error. |
| `traceFeed(...unknown[])` | Leave DEV raw details if they are useful to the developer; do not use as a production event API. Relevant structured decision has a single producer, not duplicated manual text. |
| `feedLifecycleDiagnostics.ts` and `InterceptionOptions.diagnostic(stage, detail)` | After covering the structured feed/row transitions, remove the automatic broad lifecycle collector and its raw-detail hooks. Do not leave two automatic parallel feed collectors. Some explicitly enabled DEV event/experiment debugger tools remain research tools; do not transfer their payloads to the report. |
| On-demand tab/page snapshot | Save deadlines and source statuses. Add latest dispatch/effective count, policy/coverage, latest feed/row outcome. Receive from controllers; do not scan private Polymer fields. |
| JSON Download/Copy | Expand the existing report with a separate `homeTrace` section with structured records, active capture and coverage; `recentLogs` remains a normal category. Do not create a second support export. |

On-demand storage base for cache count/owner/source/settings should use a single `loadAccountSnapshot()`, not mutually independent reads. This reduces false positives during export. The global worker owner and the profile of the selected tab may differ: the report names the scope of sources and gives the tab owner/source agreement, does not add raw IDs. Preserve a partial report if that source fails; other sources do not become transactional through `Promise.all`.

The export indicates which tab was polled and separately saved records of other documents. The current fallback to the first available YouTube tab must be clearly marked as fallback; do not submit its snapshot as a state of frozen active tab. Trace is available even when live tab/MAIN is unavailable. Report shows oldest/newest retained time, counts, producer/dispatch gaps and known losses; the start/end of the window is not a guarantee of a complete history. Changing the structure of the report requires a deliberate update of its `schemaVersion`, independent of the global storage version.

## Scope of implementation and compatibility

1. Add a small schema/type Home trace module; union in the existing diagnostics transport, shared storage journal and writer. Implement policy/control and limits without the dependency of generic storage on feed modules. Shared storage does not import a reporter that writes back to storage.
2. Add post-decision/post-commit reporters to coordinator/sync/removal and isolated bridge; guards return a reason from the same calculation only where it is needed. Do not change the conditions of reset/preserve, source gating, retry, reception or display.
3. Add MAIN bridge/feed/row/lifecycle events and compact snapshot. Remove replaced broad DEV collector and bridge debug dumps. Producer works through a no-throw best-effort boundary; each Promise has a terminal owner.
4. Expand Diagnostics UI and existing export; update `architecture.md`, storage contract and relevant unit/integration tests after implementation. Do not rewrite the runtime architecture under an unapproved proposal now.

Persisted change is classified by [storage workflow](storage-migrations.md#developer-workflow-for-persisted-data-changes): optional capture-token key — compatible addition; journal union accepts all available `LogEntry` without conversion, user preferences/cache/session are preserved. The old log-only writer could erase the trace, so **all** append/clear consumers change together; there should not be a new reader that cuts the entire journal down to the last 50 before filtering. `clearSyncLogs()` preserves trace, separate Clear trace preserves logs; both actions go through the same queue. The initial scheme is still unreleased, the production registry is empty: do not add the migration of development formats or the promise of downgrade compatibility. Do not change the global version only through an additional optional key; confirm the exact classification of the widening journal with reader/writer tests before implementation, and do not mask an incompatible writer with the same version marker.

### Rejected alternatives

- **Console/DEV only:** does not report on the following rare case after closing DevTools/reload. **On-demand snapshot only:** does not restore previous state of cache and decisions during Home publication.
- **Detailed trace always on:** adds persistent logging, privacy/maintenance and noise without agreed need. Off-by-default comes at a price: the first case without first being on will remain underexplained.
- **Memory or `storage.session` as the only storage:** easier than disk, but document/worker/browser restart can take the required history. Local is chosen precisely because the report is consumed after these events.
- **Separate trace store + queue/collector:** isolates I/O errors from trace, but duplicates existing retention/admission/write responsibilities. One bounded journal — less code; if the measurements show an unacceptable cost of the increased array, return to storage partitioning, do not build a telemetry framework.
- **Trace as info/debug lines in the same 50 logs:** displaces errors, dedup erases order, fields have to be parsed from the text. **All FeedDiag in production:** expensive structural exploration, raw keys/IDs and follow-up timers without answers about cache admission.
- **Permanent storage-change watcher/revisions, raw snapshots, account pseudonyms:** duplicate known mutation owners or collect more data than necessary. Current counts/equality + explicit commit are sufficient; for an unknown external writer, the report will honestly show the snapshot difference for no established reason.
- **Automatic reload/retry/re-render, notifier changes:** this is a behavior change and a separate solution after determining the cause, not diagnostics.

## Checks after approval

Regression scenarios should test causal distinctions, not the exact set of logger calls:

- Non-empty storage → foreign owner/source → offered 0; uninitialized and identified-without-sync do not declare an empty playlist. Same-identity routing update preserve, identity switch/logout reset, failed reset is not `committed`; quick/full/rescue/removal have correct results without IDs.
- Queued → posted → received; superseded read/queued replacement is not represented as delivered. Incoming source retained, frozen settings and effective count differ from incoming. A late bridge after a consumed Home is not claimed to have been displayed.
- Horizontal selection with `modified=false`, watched-filtered empty, native chip, readiness wait, mount-hidden → visible, pause/restore retained row, deadline/removed/dispose; repeated failure of another attempt is not lost through the usual per-document dedup. Cached feed replay stores the corresponding correlation.
- Off does not create trace IPC/storage/DOM work; Start in an already open document does not trigger sync/refresh. Stop/Clear during in-flight write, enable with a new token, worker restart, inappropriate policy, overflow queue, rate limit and storage rejection: do not affect native rendering and do not restore erased records. Trace does not replace normal errors and does not dedup as text.
- Malformed/oversized/page-forged origin/type/fields; third-party page does not manage policy; raw credentials/account/source/video/URLs/exception text do not appear in trace or structured snapshot. Free-form logs are tested as a separately labeled category.
- Export is partially available when worker/tab/MAIN fails; multiple tabs/profiles do not mix; frozen active and fallback are clearly different. Download/Copy work after Stop/reload/browser restart. Existing log-only reads/writes/clear save trace according to defined rules.

When implemented: targeted Vitest and ESLint during iteration; `yarn typecheck`, `yarn check:svelte`; through shared IPC/storage/UI scope one `yarn verify` before handoff. Node **24.19.0**, Yarn Classic. In UI studio, check popup/full, keyboard/focus, recording/stopped/error/empty report states. Separately in real Chrome and Firefox: cold Home, SPA back/forward, hide/show, freeze/discard/reload where available, multiple profiles/tabs, worker/browser restart; record the actual capabilities of the browser. Compare enabled/off volume of records/IPC/writes, journal size, append latency and Home load on the same scenario. Unit tests do not confirm sleep lifecycle or native row visibility.

## Open product decisions

1. Agree to opt-in local recording, which continues through restart until Stop; an alternative is automatic stop, but it may miss a rare case and requires expiry semantics. Recommendation: Manual Stop with clear status in Diagnostics.
2. Agree the initial 200 records / 1 KiB / 60 per tab per 10 s as measurable budgets, not a guarantee of a multi-day window. Do you need history longer than the last few Home lifecycles — currently there is no requirement.
3. Agree to replace the automatic DEV FeedDiag with a structured trace; specialized event/experiment debuggers remain. Specific production event variants and thresholds are specified during a small implementation within the scope of the described contract, without new collection of raw data.

In this exploratory change, the code/tests/documentation and doc diff are checked; runtime checks, build and browser reproduction were not run. Root cause is not established.
