# Storage initialization and migrations

The extension has not been released, and the previous development build will be uninstalled. There is no production `0 → 1` conversion and no promise to import data written by older development builds. Storage schema version `1` is initialized directly. The production migration registry is currently empty; generic migration and journal behavior is exercised only with test fixtures.

`storageSchemaVersion` versions the complete persistent contract. `accountSettings.version` is a separate version for that document. The profile document contains only per-account profiles keyed by the full opaque YouTube `DATASYNC_ID`:

```typescript
{
  version: 1,
  profiles: {
    'yt:<full DATASYNC_ID>': { settings: AppSettings, name?: string }
  }
}
```

Profile names are display labels, never identity. Profiles have no TTL and are not automatically deleted. The canonical `sessionInfo` stores both routing fields (`sessionIndex`, `delegatedSessionId`) and the stable profile identity (`dataSyncId`). The old top-level `sessionIndex` and `delegatedSessionId` keys are not part of the global storage contract or reader fallback chain.

LaterFeed authentication adds the optional `laterfeedSession` local-storage document: `{ version: 1, origin, session: { accessToken, expiresAt, renewAfter, subjectId, account: { email } } }`, with nullable display email. Its absence means signed out. This is an addition to the current version-1 storage contract: existing profile/cache formats are preserved, current initialization and key-scoped writes retain it, and no global version bump or production migration is required. The unreleased session document requires `renewAfter`; development sessions saved before the field was added must be removed and recreated. The background identity store validates it on load through the normal readiness gate. See [identity storage, dev reset and lifecycle](extension-identity.md#ownership-and-storage).

## Version 1 initialization

On background startup, the coordinator validates existing version metadata and initializes the current schema directly. For each current-schema key, it supplies the current default only when the key is absent. It never overwrites an existing domain value to make initialization succeed. It validates the resulting preferences and session contract, then writes `storageSchemaVersion: 1` as the final commit. If validation or I/O fails, readiness remains blocked and existing values are left for explicit recovery; there is no blanket reset, cache clear, or conversion from old development formats.

Normal extension updates do not run a storage migration or clear account settings, profiles, session identity, or the video cache. Separate existing `onInstalled` work clears the opaque InnerTube cache, resets the full-sync failure counter, and refreshes remote configuration; those lifecycle actions are not storage-schema conversions.

## Ownership and readiness

`src/pages/background/storageMigrations.ts` owns initialization and the ordered migration registry; `storageMigrationRunner.ts` implements the reusable journal protocol. It starts before background domain work; one shared promise gates concurrent background callers. The frozen contracts for released storage versions live in `src/shared/storageSchemas/vN.ts`. A production step must not import mutable current schemas/defaults in place of its historical input and output contracts.

`src/shared/storageAccess.ts` separates background-owned raw I/O from extension-page reads:

- Background registers its initializer. Shared storage writes and removals require that authority; the migration engine uses its private raw adapter before readiness.
- Options and content request readiness over runtime IPC before reads. The request has a five-second client deadline. Concurrent callers share a request, but failures are not cached: a later read rechecks status so a context can recover after initialization finishes or another options context explicitly retries it. Status rechecks never restart failed initialization. Reads include the version and journal metadata in the same snapshot and reject if the schema changed or a migration is pending.
- Runtime messages carry the compiled `storageSchemaVersion`. The background checks it before dispatch. `GET_STORAGE_STATUS` reports readiness; user-invoked `RETRY_STORAGE_INITIALIZATION` retries recoverable I/O failures.
- Initialization automatically retries browser storage I/O failures twice, after 1 and 3 seconds. All callers share the complete attempt. Each retry re-reads version/journal metadata and resumes through the same verified protocol. Exhaustion remains blocked within the worker until explicit Retry; status requests and storage events cannot reset the budget. Migration-code failures, readback mismatches, invalid contracts and unsupported versions are not retried.
- Readiness failures are visible in options, with editing and sync disabled. Exhausted I/O exposes Retry; a five-second client deadline exposes Check again (status only); an outdated client exposes Reload page. Invalid data, unsupported versions and migration-code failures link to help/diagnostics without offering futile retries. Content read failures omit our bridge data so YouTube keeps its native rendering.
- A final initialization failure sets an action badge (`!`), and successful initialization/retry clears it. Badge updates do not read or write storage; toolbar API failures are console-only and never block readiness. A transient failure that recovers within the retry budget does not set an error badge.

The background registers event listeners synchronously, then gates domain work. Migration-generated storage events do not replay intermediate background operations. Alarm reconciliation uses a promise queue and sequential mutations; helper failures propagate to the operation owner instead of being recorded as successful scheduling. A failed attempt does not poison the queue, and a later reconciliation repairs missing alarms. Ordinary worker activation and storage Retry preserve matching periodic deadlines, including startup's immediate quick deadline, repair missing or mismatched periodic alarms, and retain pending full-sync retry alarms. No startup-completed flag suppresses subsequent repairs. The shared manifest includes `unlimitedStorage`; it removes the standard local-storage quota constraint, but disk/browser I/O can still fail. See [Chrome permissions](https://developer.chrome.com/docs/extensions/reference/permissions-list#unlimitedStorage) and [Firefox unlimited storage](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/manifest.json/permissions#unlimited_storage).

## Migration journal and commit protocol

The production registry is empty until a released schema change requires a step. Each future step must be immutable, ordered, gap-free, and declare the exact input keys, replacement values, removals, and output validation. Account profile records and their settings are protected data: every production step must demonstrate preservation of their identities and user choices in its conversion and regression tests. The generic runner applies the step's validated plan; it cannot infer the meaning of an arbitrary field conversion. A necessary account-data change needs an explicit reviewed product decision and its own preservation/recovery path. `storage.local.clear()` is never a migration strategy.

For a registered step, the coordinator:

1. Reads its declared inputs and prepares and validates the complete destination.
2. Persists a validated `storageMigration` journal with the source/target versions and prepared destination.
3. Applies only declared replacements and removals, then reads back and verifies the result.
4. Writes the target `storageSchemaVersion` last as the commit point, then removes the journal.

On restart, the engine validates and replays the recorded destination rather than recalculating from partially changed source data. If the marker already advanced, it verifies the committed destination before cleaning up the journal. The journal is in `storage.local`, never `storage.session`. The protocol provides restartable logical commits for cooperating extension contexts, not a browser transaction or rollback of earlier committed steps.

Settings, profiles, session identity, video cache, sync metadata, logs, and remote configuration remain unchanged by a storage migration unless a future step explicitly declares the relevant keys and demonstrates why their format or ownership requires conversion. A migration that does not touch them must preserve them byte-for-byte. Unknown unrelated top-level keys remain untouched.

The InnerTube context cache lives separately under `innertube_context_cache`, outside `StorageSchema`. Its opaque `youtubei.js` payload is never decoded or transformed by storage migrations. The existing `onInstalled` handler clears this library cache on extension update, and the existing client-version-change policy may clear it as well; the library repopulates it through its normal request path. These are separate lifecycle invalidations, not consequences of changing `storageSchemaVersion`.

I/O failures retain the journal across the bounded automatic attempts and any subsequent explicit Retry. Invalid stored contracts and unsupported future versions stay blocked; retry cannot bypass validation or downgrade data. Support covers formats produced by released extension versions and specifically identified writer defects, not arbitrary user edits to storage. A known writer defect requires a narrowly validated forward repair before final current-schema validation; unknown corruption is never guessed or silently defaulted. A defective pending journal needs its own specific recovery decision. Diagnostics may expose a bounded version/pending-step summary, never the journal or account identifiers.

## Developer workflow for persisted-data changes

The optional `supportCapture` (recording/stopped policy) and `supportLogs` (bounded support history) keys are compatible additions at global version 1. Missing keys mean recording off and no history. Support readers validate only their own document at loading; invalid support data does not reset or block settings/cache/session. Existing writers update named keys and preserve support data; support controls never change `syncLogs` or user data. No migration or development-format/downgrade promise is introduced. JSON export's version 2 is a separate report format.

Profile-setting additions are normalized through `AppSettingsSchema` before use and save. `showNotifications` defaults to `true`, so profiles created before the field existed retain notifications without a global storage-version change.

`scrollTopRowWithWheel` is a compatible addition to version 1 settings. Missing values default to `true` when settings are read. Existing profile data is preserved, and regular settings writes persist the preference with the rest of the profile.

`lastDismissedAnnouncementId` is an optional local string at global version 1. A missing or invalid ID means there is no saved dismissal. The background replaces only this key on an explicit close-button action. Storage initialization, account changes and extension updates preserve it. Existing installations need no conversion or default write.

Before editing persisted data, inventory every reader/writer and classify the change as initialization, a compatible extension, or a breaking migration.

1. **Initialization:** define defaults for missing current-schema keys only. Confirm existing values are validated without being overwritten or deleted. Do not create a migration step for initial schema creation.
2. **Compatible change:** prove old data remains valid and existing writes preserve new data. Full-object settings saves can erase fields they do not retain, so an optional field may still require a version change or a merge-safe mutation contract.
3. **Breaking change:** add the next immutable migration step and frozen source/destination schemas. State exact preservation, conversion, invalidation, and removal behavior. Profile records and settings must remain intact. Cache/config invalidation is allowed only when a documented format or ownership change requires it.
4. **Recovery:** keep steps small and journalable, preserve unrelated keys, validate before writes, verify postconditions, and commit the version marker last. Specify what options users see after incompatible data and how they can recover without deleting account data.
5. **Verification:** add fixtures for the actual released source shape, valid and malformed profile documents, skipped releases, and interruption at each journal/apply/verify/marker/cleanup boundary. Test normal extension updates separately from storage migrations. Keep test-only engine fixtures out of the production registry.
6. **Release:** exercise old code reading new data and new code reading the prior released version before publishing. Test stable extension IDs, open options/YouTube contexts, offline/restart, and both Chrome and Firefox. Do not promise automatic downgrade compatibility; a rollback plan must be validated against the exact old package and new data shape.

Once a step ships, do not rewrite its historical schema or output. Correct released data with a new forward repair step. The first production migration will be `1 → 2` only if a future change actually needs one.

## Validation status

On 2026-10-27, `yarn verify` passed under Node 24.19.0 / Yarn 1.22.22: ESLint, TypeScript, Svelte (zero errors/warnings), Knip, and 878 tests across 59 files. Tests cover direct initialization, bounded automatic I/O retries, explicit recovery, non-retryable code/data failures and badge lifecycle without rewriting existing accounts or caches; test-only migration fixtures cover declared changes, skipped versions, partial writes, and journal recovery at each I/O boundary. A synthetic historical writer-defect fixture demonstrates a narrowly validated forward repair and preservation of account identities/choices; it is not a production migration or evidence of a released defect. Integration tests exercise real background/storage/alarm modules against mocked browser APIs to verify deadline/retry preservation across worker activations, repair of missing or mismatched periodic alarms, and recovery after startup alarm creation fails. Post-commit scheduling failures preserve completed sync/settings/session outcomes. Client/UI tests cover recovery initiated in a separate context, readiness deadlines, an older failed handshake overlapping a newer Retry, error-specific recovery actions, and avoiding redundant profile-map reads.

The recovery UI was also inspected in a local browser preview with mocked Chrome APIs: compact/wide layouts, disabled controls, keyboard access to diagnostics, and Retry restoring editable settings. These observations and test-only migration fixtures do not establish real browser update behavior. No public release upgrade has occurred. Chrome and Firefox package-update validation remains a release gate; distinguish those observations from unit tests in the eventual release record.
