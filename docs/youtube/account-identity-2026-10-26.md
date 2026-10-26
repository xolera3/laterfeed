# Account identity for per-account settings

Research date: 2026-10-26. The per-profile settings integration is implemented with regression tests and rendered options UI checks. This document records its source evidence and remaining browser compatibility checks.

## Product scope

Settings should belong to the selected YouTube account/profile, including `enabled`, so users can leave the native feed on accounts where LaterFeed is unwanted. This does not require retaining multiple video caches in the first implementation. Settings have no TTL; switching accounts, cache invalidation and sync failures must not erase preferences.

## Recommended identifier

Use the complete nonempty string returned by `ytcfg.get('DATASYNC_ID')` as an opaque profile scope. An extension-owned namespace such as `yt:<datasyncId>` can distinguish it from future identity sources. Do not convert it to a number, split `||`, or reconstruct it from other fields.

The reason is native behavior: YouTube uses the full value as the user identifier for local storage partitions and a persisted per-user flag. This is stronger evidence for our settings scope than field naming alone. It does not establish a public stability guarantee or prove that this identifier is equivalent to a Google login ID or a channel ID.

## Capture evidence

All paths below are relative to `dev-data/yt-webclient-source/`. Captures are personalized local research data; account identifiers and names are intentionally omitted here.

| Capture | Config evidence | Observation |
| --- | --- | --- |
| 2026-07-24 | `snapshots/2026-07-24/archive/` | Only the client bundle is retained; no concrete current-account datasync value was found. It cannot extend the observed stability period. |
| 2026-09-04 Chrome | `snapshots/2026-09-04/chrome/ytcfg.data_.json`: `SESSION_INDEX` line 1221, `DATASYNC_ID` line 1768, `USER_SESSION_ID` line 2525 | Profile A has a datasync string ending in `||`, with session index 2. |
| 2026-09-12 Firefox | `snapshots/2026-09-12/firefox/ytcfg.data_.json`: `SESSION_INDEX` line 1233, `DATASYNC_ID` line 1780, `USER_SESSION_ID` line 2541 | Profile B has a different datasync string, with session index 0. |
| 2026-10-22 | `snapshots/2026-10-22/prepared/inline-script-008.js`: `LOGGED_IN` line 1273, `SESSION_INDEX` line 1278, `DATASYNC_ID` line 1948, `USER_SESSION_ID` line 2290, `USER_ACCOUNT_NAME` line 2327 | Profile A retains the same datasync value as on September 4. Its session index remains 2, so these captures do not prove behavior after reindexing. |

The October initial page response also contains the same value at `responseContext.mainAppWebResponseContext.datasyncId` (`inline-script-028.js`, line 56). This establishes agreement in this capture, not a need for a second extraction path. The current session sensor already reads `ytcfg`; prefer that explicit entry point.

No captured delegated/brand session has been established by this investigation.

The complete snapshot tree was searched, including ignored files and the original October HTML. The concrete values occur only in the September configs and October config/page-response copies listed above. Profile A's unchanged value spans 48 days; duplicate occurrences within the same capture are not independent stability evidence.

## Delimiter semantics: external implementation evidence

The [yt-dlp YouTube extractor](https://github.com/yt-dlp/yt-dlp/blob/master/yt_dlp/extractor/youtube/_base.py), specifically `_parse_data_sync_id`, `_extract_user_session_id` and `_extract_delegated_session_id`, explicitly implements two forms:

| Context | Format | Parsed identity fields |
| --- | --- | --- |
| Primary profile | `USER_SESSION_ID||` | No delegated ID; the first component is the user session ID. |
| Secondary/delegated profile | `DELEGATED_SESSION_ID||USER_SESSION_ID` | The first component is the delegated ID; the second is the user session ID. |

Thus the empty suffix in our captures is expected for a primary profile. Both ordinary-profile configs also expose `USER_SESSION_ID` equal to that first component. This is implementation evidence from an independent reverse-engineered client, not a published YouTube API contract or a substitute for a delegated-profile capture in our flow.

The distinction affects scope: a complete delegated datasync value includes both the selected delegated profile and the authorizing user. If the same delegated profile is reached through different users, its complete value can differ even if the delegated component is identical. The full opaque key recommendation deliberately follows YouTube's storage partition. Sharing settings for a brand channel across different authorized Google logins would be a different requirement, requiring a verified profile-only key and captures before implementation.

The observed unchanged value supports persistence across the captured dates, not a guarantee of immutability. Logout/login, account-list reindexing and delegation changes remain unverified locally.

## Native source evidence

The following locations refer to `snapshots/2026-10-22/prepared/m=kevlar_base_module,kevlar_main_module,kevlar_base_sync_mod_chunk.js`. Minified symbol names identify this capture only and must not become extension dependencies.

| Location | Verified behavior |
| --- | --- |
| 13561–13564 | The datasync getter returns the config value unchanged and throws if it is absent. |
| 13951–13954, 13973–13977 | User-scoped IndexedDB opens use `{ actualName: dbName + ':' + datasyncId, userIdentifier: datasyncId }`. |
| 153452–153454 | User-scoped CacheStorage names append `':' + datasyncId`. |
| 42777–42781, 153456–153474 | CacheStorage enumeration extracts the complete suffix after the first colon and compares it to the current datasync value. |
| 186688–186689 | A persisted notice flag uses `'post-aadc-notice-shown-' + DATASYNC_ID`. This is direct evidence of per-user preference-like state being keyed by this value. |
| 82234–82246 | `USER_SESSION_ID` contributes an authorization value; `SESSION_INDEX` selects `X-Goog-AuthUser`, and `DELEGATED_SESSION_ID` selects `X-Goog-PageId`. These are separate responsibilities from the storage namespace. |
| 279345–279358, 312372–312399, 306019–306046 | Native code requests `/getDatasyncIdsEndpoint`, reads `datasyncIds`, and uses that list when cleaning storage partitions. There is no captured response establishing list completeness or account/channel semantics; do not introduce this endpoint for settings discovery or deletion. |

## Alternatives

- `SESSION_INDEX`: current authentication selector. Keep it for requests; the native storage path does not use it as the persistent user identifier.
- `DELEGATED_SESSION_ID`: request delegation context, absent in the captured ordinary profiles. It cannot identify every supported account on its own.
- `USER_SESSION_ID`: equals the numeric prefix of the datasync string in the captured ordinary profiles, but the source does not establish that substituting it preserves the native storage scope, especially for delegated profiles.
- `USER_ACCOUNT_NAME`: optional UI label only, never a unique key. Do not persist or expose it unless the UI needs it.
- Channel ID: this investigation has not established an explicit current-viewer channel ID extraction path in the existing flow. IDs belonging to viewed videos/channels do not identify the viewer.

## Integration constraints

1. Extend the page session sensor with the full datasync value. Normalize page-derived input at the existing isolated/background trust boundaries. Validate a nonempty bounded string without guessing a numeric delimiter grammar. A page-supplied identifier selects a settings scope; it is not an authorization credential or proof of ownership.
2. Keep persistent profile identity separate from the request routing fields (`sessionIndex`, `delegatedSessionId`). An updated session index for the same profile must not create a fresh settings record.
3. Resolve the profile before applying account settings. Missing or invalid identity must preserve the native feed and must not create a shared `unknown` settings record or overwrite another profile's settings. Preserve the existing anonymous/uninitialized distinction.
4. Pass the profile scope explicitly through settings reads/writes and bridge data. Bind the popup's edited profile to the relevant YouTube tab rather than implicitly using whichever tab reported last. Serialize transitions and reject stale updates.
5. A disabled profile must skip feed modifications and its sync work. It must not disable another profile or receive initial-sync notifications for work it does not need. Settings persist across logout and switching unless explicitly deleted; do not infer account deletion from an anonymous tab report.
6. Migrate existing global settings only when their target profile can be established; make new-profile defaults an explicit product choice. Do not silently copy a private playlist configuration to every new profile.
7. Video-cache retention remains a separate decision. If the cache stays single-owner initially, switching between two enabled profiles will still require refetching. No TTL is introduced for settings or video caches by this proposal.

## Verification still required before shipping

- Reload and restart: the same profile resolves to the same settings record.
- Sign out/in and add/remove another Google login: verify datasync identity while authentication indices can change.
- Switch between a personal and delegated/brand profile: capture both complete values and verify independent settings. Also inspect a delegated profile reached through different authorized Google logins if shared-channel settings are intended.
- Rename the profile: settings remain bound to identity, not its display name.
- Multiple tabs, delayed reports and unavailable `ytcfg`: no cross-profile reads, writes, destructive resets or transient application of another profile's settings.
- Disable one profile, switch away and back: it stays disabled without a custom-feed flash or unnecessary sync.

Static captures support choosing the full datasync namespace. They do not replace these browser checks. Production integration uses versioned per-profile settings, a canonical atomic session transition, scoped IPC and a single video cache. No TTL was added.
