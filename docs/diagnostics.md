# Logging and support diagnostics

## Everyday use

Testing and development emit all log levels to the browser console. In production, the YouTube tab emits `info`, warnings and errors, and the extension background console also emits `debug`. Support recording captures `debug` from the production YouTube tab without printing it there. Enable **Verbose** in Chrome DevTools or **Debug** in Firefox to see console debug output. Research debuggers are available only in development and start on request.

| Level | Events | Console |
| --- | --- | --- |
| `info` | `MAIN world ready.` when LaterFeed installs its page integration, `feed-processed` when it modifies a Home response outside pagination, and `row-ready-for-display` when the saved row is revealed. | YouTube tab |
| `info` | Quick and Full Sync completion with a video count, reasons for skipped or interrupted syncs where reported, and YouTube account/cache transitions. | Extension service worker |
| `warn` / `error` | Failures or degraded behavior such as an unavailable row, a failed sync, storage errors, or sign-in validation and browser authorization failures. | The context that handles the failure |
| `debug` | Bridge handshake and payload counts, feed replays and pass-through decisions, pagination, row waiting and visibility, and sync start and completion traces. | YouTube tab in testing/development, or support export when recording. Extension background console in every build. |

Keep credentials, cookies, OAuth callback query values and raw private payloads out of LaterFeed logs. Record outcomes, counts and safe failure details. Third-party warnings in the console may include extra data, so review anything before sharing it.

Filter the browser console by `[WL` for all LaterFeed output, or `[WL:Bridge]`, `[WL:Feed]`, `[WL:Row]`, `[WL:Sync]` for a subsystem. The shared logger supplies prefixes and console levels. Outside recording it returns bound console methods to preserve their call sites. During recording wrappers also create bounded export entries; the console still receives the original arguments.

The background's existing `syncLogs` journal keeps 50 warning/error entries with its existing deduplication. It is independent of support history.

## Capture a user problem

1. Open Help & FAQ → Diagnostics & Export and select **Start recording**. This replaces the previous support history, without touching settings, video cache or ordinary error logs.
2. Reproduce the problem. Recording applies to open extension contexts and YouTube documents as they receive the policy; new contexts read it during their normal startup. Reload YouTube if the issue concerns initial Home loading.
3. Select **Stop recording**, then **Download JSON** or **Copy JSON**. Stop retains history; **Clear recording** stops and removes only support data.

Recording continues after worker/browser restart until Stop/Clear. It is local, opt-in, and never uploaded automatically. Both ordinary logs and support history may contain contextual information. Support errors include bounded exception stacks. Review the JSON before sharing; it is not guaranteed anonymous.

The report is an initial troubleshooting aid, not a complete replay. It combines a current snapshot with the last 200 support entries. Early events before `recording-joined`, evicted entries, rate-limited messages and shutdown delivery may be missing. `coverage: bounded-best-effort` explicitly makes no completeness or zero-loss promise. Persisted `contextId` distinguishes documents/worker activations; `tabId` alone must not correlate documents across browser restarts. `timestamp` is the producer observation, `receivedAt` is worker receipt time; their ordering does not establish causality across independent contexts.

The next investigation depends on the failure: console/logpoints, a selected network response, DOM breakpoints, or a targeted development build. Avoid expanding every discovery into permanent instrumentation. Inspecting a Chrome service worker keeps it active, so test worker-suspension cases with its DevTools closed.

## Implementation boundaries

- `shared/logger.ts`: console output, prefixes, verbosity and an optional synchronous sink. No storage or browser-message ownership. `event(name, details, level)` emits an entry with simple structured fields, at `debug` by default. Ordinary object arguments stay inspectable in the console and are represented as `[object]` in text exports, rather than recursively serialized.
- `shared/logContracts.ts`, `supportDiagnostics.ts`: shared envelope validation and inferred types. Details contain at most 20 scalar fields; messages retain the existing 2,000-character limit and error stacks are capped at 4,000 characters. These are size bounds, not a privacy sanitizer.
- `shared/supportLogging.ts`: entry-point policy subscription and transport ownership. It does not delay domain startup or trigger bridge-data dispatch, sync, refresh or retry. An initial read cannot override a later control change.
- `background/supportRecorder.ts`: sole support writer. `supportCapture` and `supportLogs` are optional local keys, separate from `syncLogs`. Start/Stop/Clear and support appends share one queue. Appends check the capture ID before admission and again in the queued write, so stale messages cannot resurrect stopped/cleared history. There are at most 50 pending appends and 60 admitted records per tab/10 seconds (64 tracked buckets). Records retain repetition/order; old entries are evicted by count. Controls are options-only; a tab cannot claim worker/options provenance.
- Existing `LOG_EVENT` → isolated → runtime transport carries either ordinary errors or support entries. Page-origin strings remain bounded before parsing; Valibot strips unknown fields. The isolated context assigns page provenance and its document context, and the worker supplies tab metadata. Page diagnostics are observations from page-controlled code, not authenticated worker facts.
- `options/diagnostics.ts`: partial export with per-source deadlines. Report `schemaVersion: 2` is independent of storage version. `youtubeTab.selection` states active/fallback selection across all windows and lists unavailable active YouTube tabs. A fallback snapshot does not describe a frozen/discarded active tab. `page.videoCount` is the effective MAIN count. `page.row` derives current controller/view fields; `visible` means the root was opened for display, not that the user saw it in the viewport.

Cache/session commit messages originate after the existing write succeeds and use the actual preservation decision. Bridge logs distinguish stored/offered counts and queued/posted/received/effective data. Feed/row messages use decisions already computed by their owners. Diagnostic fields never control acceptance or rendering.

## Explicit development tools

In the YouTube MAIN console of a development build:

```js
window.__ytFeedDiagnostics.start(); // broad feed/DOM research; stops after 350 records
window.__ytFeedDiagnostics.stop();  // removes listeners and pending follow-ups
window.__ytStartEventDebugger({ enabled: true, hookCommands: false });
window.__ytDebug.destroy();
window.__ytStartExperimentDebugger(); // separate tool: can change YouTube experiments
window.__ytExperiments.destroy();
```

These tools are not initialized automatically, except for exposing the idle feed-controller handle. They remain DEV-only; support recording never enables experiment overrides or private command hooks. See [event debugger](event-debugger.md) and [experiment debugger](experiment-debugger.md).

## UI review

The UI studio injects isolated preview controls into the real Diagnostics component, without calling extension APIs. Open `src/pages/options/preview/app.html?surface=popup&scenario=free#about` or `surface=full`. Add `diagnostics=recording|stopped|error` for those states; omit it for an empty recording. Start/Stop/Clear and JSON export in these views operate only on preview data.
