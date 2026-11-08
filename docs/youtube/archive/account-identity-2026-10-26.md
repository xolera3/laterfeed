# YouTube Profile Identity Research (Archived)

The current implementation uses the full opaque `DATASYNC_ID` as the per-profile settings key. `SESSION_INDEX` and `DELEGATED_SESSION_ID` remain routing fields. YouTube's captured client used the full value for local profile partitioning, but this is not a public stability guarantee and does not establish equivalence to a Google account or channel ID.

Delegated identity may include both the delegated profile and authorizing user. Settings sharing across different managers of the same brand profile is not established.

Current storage and identity behavior is defined by [ADR 0006](../../decisions.md#0006-profile-settings-by-full-youtube-datasync-identity), [storage migrations](../../storage-migrations.md) and the runtime implementation. This research is not a compatibility guarantee.
