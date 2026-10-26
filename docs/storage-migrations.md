# Storage migrations

## Per-account settings, version 1 (2026-10-26)

`accountSettings` is a versioned persistent document:

```typescript
{
  version: 1,
  profiles: {
    'yt:<full DATASYNC_ID>': { settings: AppSettings, name?: string }
  },
  unclaimedSettings?: AppSettings
}
```

Every profile has complete validated settings, including `enabled` and `playlistId`. The optional name is a display label, not identity. No TTL or automatic profile deletion is applied. New profiles use standard settings and are enabled by default.

### Existing installations

Before a versioned document exists, `loadAccountSettings()` treats the old global `settings` value as unclaimed preferences. An anonymous or unidentified session transition persists that seed in `unclaimedSettings` while disabling the active projection. The first identified signed-in profile claims the seed; the next atomic commit removes `unclaimedSettings`. Later profiles receive defaults, so a custom/private playlist configuration is not silently copied between accounts.

The canonical session is now one `sessionInfo` object. Readers fall back to the old `sessionIndex` / `delegatedSessionId` keys only when this object is absent. The first transition writes canonical state without requiring removal of the old keys. They can remain on disk but no longer select an account once `sessionInfo` exists.

No account ownership is inferred from an old authentication index. Legacy cached videos are cleared on the first stable-profile transition and fetched again. Existing profile preferences survive logout, unidentified reports, video-cache clears and authentication-index changes.

### Consistency and failure behavior

The background serializes profile preference writes, account transitions, removals and sync startup. A transition writes `sessionInfo`, `accountSettings`, the active `settings` projection and cache reset in one `storage.local.set()`. Cache preservation is allowed only for the same identified authenticated profile. Content reads cache, metadata, owner and selected-profile settings in a single storage snapshot.

The active `settings` projection remains for background scheduling/sync consumers. Editing an inactive profile updates its record without changing this projection or the active cache. UI writes include the selected profile ID; content-origin settings writes are rejected.

Persisted documents are validated at their loading boundary. Unknown `accountSettings.version` or malformed canonical data causes the operation to fail; it is not silently replaced with defaults. The content boundary handles read failures and keeps native rendering. A failed storage write propagates to the caller, and the operation queue remains usable for later attempts. Any future schema change must add an explicit supported version/migration before rewriting the existing document.
