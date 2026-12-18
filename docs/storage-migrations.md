# Storage Initialization, Migrations, and Rollback Principles

LaterFeed 1.0.0 shipped storage schema version `1`. All 1.x releases — including 1.1.0 with per-profile caches and Video Actions — intentionally stay on `storageSchemaVersion: 1` so an instant Chrome Web Store / Firefox AMO rollback to a prior 1.x binary never bricks upgraded users.

This document defines the durable architecture, rollback reality, and decision checklist for any future change to persisted extension data.

---

## 1. Core Principles (Read Before Changing Any Persisted Data)

### 1.1 Classify Data by Durability Tier

Not all keys in `chrome.storage.local` deserve the same migration machinery:

| Tier | Keys | Value & Recovery | Evolution Rule |
| --- | --- | --- | --- |
| **User preferences** | `accountSettings`, `settings` | Small JSON (a few KB); manually configured by the user. | Evolve via **Expand-and-Contract** (optional fields with defaults). Reads use **per-field fallback** (`parsePersistedAppSettings` / `parsePersistedAccountSettings`); writes stay strictly validated (`AppSettingsSchema`). |
| **Auth / Plus session** | `laterfeedSession` | Small JSON (~2 KB); server is authoritative, 1-click re-sign-in. | Self-versioned (`version: 1`). An invalid or future-version record logs a warning, clears itself safely under the write queue, and degrades to signed-out (`null`) so sign-in/sign-out can never deadlock. |
| **Rebuildable caches & operational state** | `cachedVideos:yt:<id>`, `syncMeta:yt:<id>`, `sessionInfo`, `syncLogs`, `supportCapture`, `supportLogs`, `remoteConfig`, `innertube_context_cache`, `lastDismissedAnnouncementId` | Potentially large (up to 5,000 videos) and 100% rebuildable from YouTube/API or disposable. | **Never** bump `storageSchemaVersion` or block extension startup over a rebuildable cache. Move/clean old keys best-effort; discard malformed or unowned cache records with a warning and let sync rebuild them. |

### 1.2 Browser Store Rollback Reality (Why `down()` Alone Is Not Enough)

Unlike a server database (where you run `down()` from the *new* binary before deploying the *old* binary), Chrome Web Store and Firefox AMO have **no pre-downgrade hook**:

- **Instant Store Rollback (CWS Rollback / AMO revert):** Browser stores replace the extension files on disk with the already-shipped older package (e.g., `1.0.1`) and boot it immediately over the existing `chrome.storage.local`. The older binary cannot contain a `down(2 → 1)` migration for a schema version that did not exist when it was compiled, and it rejects any `storageSchemaVersion > CURRENT_STORAGE_VERSION` with `unsupported-version`.
- **Forward Rollback (shipping `1.x.y+1` with reverted behavior + conversion):** This *can* execute a `down` conversion, because it ships new code that understands both schemas — but it requires a full store review cycle (hours to days).

**Design consequence:**
1. **Default to Expand-and-Contract (stay on the current `storageSchemaVersion`).** Add optional preference fields with defaults and additive keys (like `cachedVideos:yt:<id>` or `laterfeedSession`) without bumping `storageSchemaVersion`. Because Valibot `v.object()` strips unknown keys on read and `parsePersistedAppSettings()` falls back per field on unknown enum/range values, instant Store Rollback works cleanly without losing user settings.
2. **Reserve `storageSchemaVersion` bumps strictly for genuinely breaking structural rewrites of user preferences** (`accountSettings` / `settings`) that older binaries cannot safely read.

### 1.3 Active Schemas vs. Frozen Historical Contracts

Never share a single file between active runtime schemas and a historical migration step:

- **`src/shared/storageSchemas/current.ts`** holds the **active** schemas (`AppSettingsSchema`, `AccountSettingsSchema`, `SessionInfoSchema`, `CachedVideoSchema`, `SyncMetaSchema`), per-field fallback parsers (`parsePersistedAppSettings`, `parsePersistedAccountSettings`), and profile cache key helpers (`profileVideosKey`, `profileSyncMetaKey`). Active schemas evolve freely as features are added.
- **Frozen `src/shared/storageSchemas/vN.ts` files** exist **only** when a breaking migration `N → N+1` is introduced. At that moment, snapshot the exact format written by released version `N` into `vN.ts`, import it only from the `N → N+1` migration step, and **never edit `vN.ts` again** after release.

---

## 2. Current Storage Contract (Schema Version 1)

`storageSchemaVersion` (`1`) versions the global persistent contract. `accountSettings.version` (`1`) is independent and versions only the per-account profile document:

```typescript
{
  version: 1,
  profiles: {
    'yt:<full DATASYNC_ID>': { settings: AppSettings, name?: string }
  }
}
```

- Profile names are display labels, never identity. Profiles have no TTL and are not automatically deleted.
- `sessionInfo` stores routing (`sessionIndex`, `delegatedSessionId`) and stable profile identity (`dataSyncId`).
- Profile caches live under `cachedVideos:yt:<full DATASYNC_ID>` and `syncMeta:yt:<full DATASYNC_ID>`.
- `laterfeedSession` stores `{ version: 1, origin, session }` for LaterFeed Plus; absence means signed out.
- `supportCapture`, `supportLogs`, `remoteConfig`, `lastDismissedAnnouncementId`, and `innertube_context_cache` are optional, independently validated keys.
- `searchPanelVisible` is an optional installation-wide boolean shared by the Scrollable Top Row and Full Feed toolbars. Account snapshots treat missing or invalid values as visible. The background writes the key when the user shows or hides the toolbar. Initialization and upgrades preserve the saved value without a schema bump or a default write.

### 2.1 Initialization and Best-Effort Legacy Cache Transition

1. **Fresh installs** fill absent `settings`, `accountSettings`, `sessionInfo`, and `syncLogs` keys with defaults, validate preferences, and commit `storageSchemaVersion: 1` last. Profile cache keys are created on first sync.
2. **Upgrades from v1.0.x (global cache → profile-scoped cache):** `migrateLegacyGlobalCache()` runs idempotently during `initializeStorage()` while keeping `storageSchemaVersion: 1`:
   - If neither legacy `cachedVideos` nor `syncMeta` exists, it returns immediately with zero writes.
   - If `sessionInfo` has a verified authenticated `dataSyncId`, the target profile keys do not already exist, and both legacy values parse cleanly, it copies them to `cachedVideos:yt:<id>` and `syncMeta:yt:<id>`.
   - If the legacy cache is unowned (signed out / uninitialized) or malformed, it logs a warning and discards the legacy cache without blocking startup — the next sync rebuilds it.
   - Legacy `cachedVideos` and `syncMeta` keys are removed last.
   - If a user rolls back from `1.1.0` to `1.0.1` and later upgrades again, existing profile-scoped keys are preserved and `1.0.1` continues working because `storageSchemaVersion` remained `1`.

### 2.2 Per-Field Fallback vs. Structural Corruption

- **Writes & IPC (`AppSettingsSchema`, `AccountSettingsSchema`):** Strict validation rejects malformed inputs before persisting.
- **Persisted reads (`parsePersistedAppSettings`, `parsePersistedAccountSettings`):**
  - If an individual leaf field fails validation (for example, an unknown future `displayMode` / `videoOrder` value after rolling back a newer release, or an out-of-range numeric bound), **only that field** falls back to `DEFAULT_SETTINGS[field]` and logs a sanitized warning naming the defaulted field(s). All other preferences and profiles remain intact.
  - If the root envelope itself is structurally corrupt (e.g., `settings` is not an object, `accountSettings.version !== 1`, `profiles` is not an object, a profile key lacks `yt:`, or a profile's `settings` is not an object), validation fails with `invalid-storage` (`stage: 'preferences'`), keeping existing data untouched until the user inspects diagnostics or triggers a reset.

---

## 3. Ownership, Readiness, and Recovery

`src/pages/background/storageMigrations.ts` owns initialization, ordered migrations, and explicit reset; `src/pages/background/storageMigrationRunner.ts` executes registered breaking steps; `src/shared/storageAccess.ts` coordinates background authority and client access.

### 3.1 Client Fast Path vs. Readiness Handshake

- **Background** registers `ensureStorageReady` as its private initializer and gates all domain listeners/writes on it.
- **Read-only clients (`content.ts`, options reads)** use a zero-worker-wakeup fast path in `readLocalStorage()`: they read the requested keys together with `storageSchemaVersion` directly from `chrome.storage.local`. When `storageSchemaVersion === CURRENT_STORAGE_VERSION`, no service-worker IPC round-trip is needed (preserving cold-load homepage injection latency on YouTube `document_start`).
- When `storageSchemaVersion` is missing or mismatched (fresh install, in-progress upgrade, or rollback from a newer schema), the client falls back to `GET_STORAGE_STATUS` (5s deadline) and re-reads after readiness resolves.
- **Options startup** also reads `syncProgress` (which calls `ensureStorageAccess()`), so the options UI always observes background initialization failures immediately.
- **Writes and removals** always require background ownership (`requireBackgroundStorageAccess`).

### 3.2 Failure Classification, Retries, Diagnostics, and 1-Click Reset

- **Transient I/O errors (`storage-io-failed`):** Automatically retried twice (1s, 3s) inside a shared worker promise. Exhaustion sets the `!` action badge and exposes **Retry** (`RETRY_STORAGE_INITIALIZATION`) in options.
- **Client timeout (`readiness-timeout`):** Exposes **Check again** (`GET_STORAGE_STATUS`, never restarts failed initialization).
- **Stale client (`client-version-mismatch`):** Exposes **Reload page**.
- **Fatal storage errors (`invalid-storage`, `unsupported-version`, `migration-failed`):**
  - Never retried automatically; the `!` action badge is shown and editing/sync controls stay disabled while content scripts degrade silently to native YouTube rendering.
  - Options displays a direct **1-click `Reset extension data`** button (`RESET_STORAGE_DATA`, restricted to options/popup senders, no extra confirmation dialog) alongside **`Open help & diagnostics`**.
  - `RESET_STORAGE_DATA` clears all alarms, `chrome.storage.local`, and `chrome.storage.session`, re-initializes a clean current schema, clears the `!` badge, and refreshes options + Plus state so a user is never forced to uninstall/reinstall.
- **Diagnostics metadata (`readStorageMetadata()`):** Safe to run even while domain reads are blocked. Exports `supportedVersion`, `storedVersion`, `status`, `errorCode`, and `errorStage` (`schema-version` | `migration` | `preferences` | `session-cleanup` | `io` | `reset`) without exposing private account/playlist identifiers or raw exception text.

---

## 4. Atomic Migration Protocol (For Future Breaking Changes)

When a future release genuinely requires a breaking structural change to user preferences (`N → N+1`):

1. Freeze the released version-`N` source schema in `src/shared/storageSchemas/vN.ts` (keep `current.ts` separate for active runtime code).
2. Add an immutable `StorageMigrationStep` to the ordered `migrations` array in `src/pages/background/storageMigrations.ts` (`fromVersion: N`, `toVersion: N + 1`, exact `readKeys`, `removeKeys`, `prepare`, `parse`).
3. `runStorageMigrations()` executes each contiguous step cleanly:
   - Reads only `step.readKeys`.
   - Computes and strictly validates the complete destination via `step.prepare()` + `step.parse()` **before any write**, rejecting reserved keys (`storageSchemaVersion`) or overlapping `removeKeys`.
   - Commits the replacement keys **and** `storageSchemaVersion: step.toVersion` together in **one atomic `chrome.storage.local.set()` batch** (no WAL journal, no multi-copy cache duplication).
   - Removes `step.removeKeys` afterward (idempotent cleanup; interruption before removal still leaves storage consistently committed at `toVersion`).
4. Keep every breaking step small (user preferences only — never copy large rebuildable caches through it).

---

## 5. Developer & Agent Checklist for Persisted-Data Changes

Before modifying any stored key or schema, inventory all readers and writers and classify the change:

1. **Additive preference field (most features):**
   - Add an optional field with a default to `AppSettingsSchema` in `src/shared/storageSchemas/current.ts`.
   - Confirm `storageSchemaVersion` stays unchanged.
   - Verify old saved data loads cleanly with the default, and that an older binary ignores the new key (`v.object()` strips unknown keys) or falls back per field if an enum/range expanded.
2. **Additive cache or auxiliary key:**
   - Choose a distinct key (or prefix) and keep `storageSchemaVersion` unchanged.
   - Treat missing or malformed cache data as empty/rebuildable — never block initialization.
   - If retiring an older cache key, clean it up idempotently and best-effort during startup (like `migrateLegacyGlobalCache()`).
3. **Auth / server-backed session change (`laterfeedSession`):**
   - Bump `laterfeedSession.version` only if the local session shape breaks. Remember `identityStore.ts` treats incompatible/invalid records as signed out and clears them safely, so users can re-authenticate in one click.
4. **Breaking structural rewrite of user preferences (rare):**
   - Bump `CURRENT_STORAGE_VERSION` in `src/shared/storageAccess.ts`.
   - Freeze the old schema in `src/shared/storageSchemas/vN.ts` (never reuse `current.ts`).
   - Add an immutable `StorageMigrationStep` in `storageMigrations.ts` and preserve every profile ID and user choice.
   - Document the rollback plan explicitly: instant Store Rollback will hit `unsupported-version` on older binaries (which now offer 1-click Reset), while a settings-preserving rollback requires a forward release (`vX.Y.Z+1`) with explicit conversion.
5. **Verification before release:**
   - Run `yarn verify`.
   - Add unit tests for: existing released source shapes, per-field fallback on unknown values, structural root corruption → error stage + Reset recovery, and I/O interruption boundaries.
   - Before store publication, test real Chrome and Firefox upgrades from the previous shipped store package (with existing profiles, cache, and Plus state) and verify rollback behavior in a local profile.
