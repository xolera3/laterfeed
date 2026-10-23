# Home feed: production review, 2026-10-23

The Ukrainian original is retained in `dev-data/research/home-feed/home-feed-production-readiness-2026-10-23.md`.

## Merge assessment

The current changes in `codex/research-home-feed-lifecycle` pass the code and build checks: no known code blockers remain in the reviewed diff, the full local verification gate passes, production builds succeed for both browsers, and production logging for the new feed path is bounded and does not serialize private payloads. Final browser validation is still outstanding, so these results do not establish unconditional merge or release readiness.

This assessment covers the code and prepared artifacts. It does not mean that the final production build has passed live YouTube validation in both browsers. Before a public release, it still needs Chrome and Firefox checks covering Full Feed, Mixed, the horizontal row, topic → All, and returning to Home. Those live checks were not performed during this review; the installed `dist_chrome` was not replaced. At the time of this review, no merge or commit had been made.

## Criteria and findings

The review covered lifecycle and cursor correctness, command redelivery, feed-owner isolation, native fallback, validation of page-derived input, ownership of asynchronous errors, use of verified YouTube contracts, bounded diagnostics, and the actual release bundle contents. A separate independent reviewer inspected the coordinator, session manager, modifier, MAIN integration, and tests; no new blockers were found after the fixes.

| Finding | Why it blocked merging | Fix |
| --- | --- | --- |
| The working tree failed TypeScript checks | The coordinator passed a third argument to a synthetic handler that accepted only two; `ModifyContext` lacked the `onNewFeed` callback used by a test | Added the contract/callback and guard. A new owner notifies the row lifecycle before capture; identical bootstrap/page owners do this once |
| A missing bridge could leave a usable target | A late bridge could allow continuation mutation after an earlier publication had already been left native | The owner is activated, but its target/pagination is not adopted without a bridge; a subsequent actual page publication provides a new opportunity |
| Removal did not reach another owner's snapshot | A was saved, a removal happened while B was active, and replaying A restored the removed video to future pagination | Removal revisions are applied on restore; the cursor is reduced only for removed entries before it. Repeated restores do not shift it again; a newer snapshot can contain a re-added video |
| Synthetic errors retained targetId | Native append can remove a sentinel even with an empty item list | Error cleanup removes targetId, does not advance the cursor, and does not address the current grid. No automatic retry/repair is introduced |
| Errors in the new capture path appeared only in the console | Diagnostic exports could omit the reason a feed was skipped or failed | Added a bounded production reporter through the existing persistent log relay |

The previous report of successful checks must not be applied to the working tree present at the start of this review. Its actual baseline `typecheck` failed with two errors; the checks below were rerun after the fixes.

## Production logging

`src/pages/content/feedLogging.ts` serves the new feed path, bootstrap interception, and horizontal-row failures. It does not replace the general logger in background/options/other modules.

1. `reportFeedIssue` writes warn/error messages to `[WL:Feed]` and sends a `LogEntry` through `YTWL_LOG_EVENT`. The isolated content script forwards `APPEND_LOG`; the existing background handler validates the message and writes it to `syncLogs`. The journal is available to the existing diagnostic/export tools, is stored locally, and retains at most 50 entries.
2. Each of the 15 fixed issue codes is reported only once per document lifetime. SPA navigation does not reset the limit; a full document reload does. Suppressed calls do not accumulate a repeat counter. This protects the console and storage from repeated failures, but the journal does not show their frequency or every recurrence after recovery.
3. Stored fields are a fixed description, page enum, mode enum, bridge presence, topic state, target presence, numeric cursor, and error class. Responses/commands, URLs, targetId, playlistId, video IDs/titles, account/delegated IDs, `Error.message`, and stacks are excluded. Unexpected labels become `unknown`/`unavailable`; a getter failure while collecting context produces `state=unavailable`.
4. Routine feed traces and raw exception details are available through `traceFeed` only in DEV. Detailed `FeedDiag` lifecycle tracing, its timers/listeners, `__ytDebug`, and experiment overrides are also absent from the inspected production MAIN bundle.
5. This is a best-effort local channel. Persistent delivery is not guaranteed if the isolated listener is not ready or the runtime is disconnected; no separate ACK/retry/spool was added. Console output is immediate. There is no network telemetry or automatic feed recovery through the logger.

Main codes:

| Situation | Code / level | Meaning |
| --- | --- | --- |
| Late bridge | `bridge-not-ready` / warn | The publication was deliberately left native; this is a fallback, not proof of a YouTube failure |
| Unsupported Home shape | `unsupported-home` / warn | Continuation interception is paused until a supported publication |
| Missing target | `full-feed-target-missing` / warn | Full Feed has no supported address for pagination |
| Row unavailable or failed | `horizontal-row-unavailable` / warn | Only the extension row is omitted; the detailed reason is available in DEV |
| Exception in capture/lifecycle/modifier | Corresponding `*-failed` / error | The specific stage and safe state are recorded; native dispatch is not cancelled |

Example message:

```text
[synthetic-continuation-failed] Saved feed continuation failed. page=home mode=full-feed bridge=true topic=false target=true offset=12 error=TypeError
```

The privacy guarantee above applies to the new feed reporter. The independent reviewer also found an old `logAndBridge` call in the MAIN experiment-request handler that could persist exception text. It was removed: that path now reports `experiments-read-failed` through the same safe reporter. Logging in other modules was not globally redesigned; this review does not establish that no module can ever log private data.

## Final verification

| Check | Result |
| --- | --- |
| Node / Yarn | Node 24.19.0 from `.nvmrc`, Yarn Classic 1.22.22 |
| `yarn verify` | Passed: ESLint zero warnings, TypeScript, Svelte 0 errors/warnings, Knip, **51 test files / 651 tests** |
| Knip environment | Supported `KNIP_DISABLE_RAW_TRANSFER=1`, as in the previous check: the experimental allocator is disabled; no checks are skipped |
| Production Chrome | `__DEV__=false`, `build:chrome --outDir .temp/production-readiness/chrome` — passed |
| Production Firefox | `__DEV__=false`, `build:firefox --outDir .temp/production-readiness/firefox` — passed |
| Final MAIN asset | `assets/mainWorld.js-D8HWt7q7.js`, identical in both outputs |
| Release MAIN contents | No `FeedDiag`, `followup:`, `__ytDebug`, `yt_experiment_overrides`, `sourceMappingURL`, or routine injection trace; production issue codes are present |
| Release artifact smoke | Both actual generated MAIN bundles were executed in Happy DOM: manifest/resources, capture mutation before the consumer, append, duplicate no-op, one persistent warning for 100 unsupported publications, experiment-diagnostics error redaction/deduplication, and DEV trace exclusion were checked |
| Independent review of fixes | Confirmed removal revision/cursor handling, synthetic cleanup, and the bounded/redacted reporter; no new blockers found |

The release smoke executes **extension code**, with a modeled native consumer. It checks the compilation/build output and production branch; it does not prove compatibility with the live YouTube runtime. The smoke script and artifacts are in the local ignored `.temp/production-readiness/` directory.

The builds emitted the existing large-background-chunk warning (~685 kB); Chrome also warned that `inlineDynamicImports` is ignored with `codeSplitting: false`. This diff does not change dependencies or build configuration and does not resolve these warnings. They do not prevent building.

## Assessment limits

- The historical native Chrome checkpoint confirmed Full Feed append 12 → 24 → 36, fresh SPA Home, and Gaming → All. It predates production-hardening fixes and does not replace rechecking the final build.
- Mixed, horizontal lifecycle, and the new error/removal paths have automated coverage. Final live Mixed/horizontal validation and Firefox validation were not performed.
- Named Kevlar contracts remain the accepted integration boundary. No new minified calls, Polymer lifecycle hooks, renderer factories, forced experiments, permissions, or network endpoints were added. The existing horizontal card adapter and its Polymer data contract were not migrated.
- The journal explains observed failures, but cannot by itself prove that YouTube stopped producing an expected event: if no event is emitted, the handler is not called. No new watchdog/repair loop was added.
