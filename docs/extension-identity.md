# LaterFeed Account Integration

This document covers the extension's client-side integration only. The extension consumes the configured LaterFeed API; server implementation details beyond the client-visible contract do not belong here. Sign-in is optional. The client verifies signed Plus access and automatically processes available trial after explicit sign-in; see the Plus integration contract below.

## Build modes

| Vite mode | Commands | Accepted receipt claims | Output |
| --- | --- | --- | --- |
| `production` (default) | `yarn build:chrome`, `yarn build:firefox`, or `yarn build:all` | Production | `dist_chrome/`, `dist_firefox/` |
| `testing` | `yarn build:chrome --mode testing` or `yarn build:firefox --mode testing` | Production and Development | `dist_testing/chrome/`, `dist_testing/firefox/` |
| `development` | `yarn dev:chrome` or `yarn dev:firefox` | Production and Development, or local Plus | `dist_chrome/`, `dist_firefox/` |

Testing uses minified bundles without source maps for QA and has separate output directories. Stop the corresponding development watcher before building for production because both modes write to the same browser-specific output directory.

Every live build uses the same two settings, loaded for the selected Vite mode. Production defaults live in the tracked [`.env.production`](../.env.production) pointing to [`config/receipt-public.jwk.json`](../config/receipt-public.jwk.json); put local production overrides in the gitignored `.env.production.local`, development values in `.env.development.local`, and QA values in `.env.testing.local`. Set `LATERFEED_API_ORIGIN` to the environment's HTTPS origin and `LATERFEED_RECEIPT_PUBLIC_JWK` to its public P-256 JWK file. Multiple public JWK file paths can be supplied for a key rotation, separated by `;` on Windows or `:` on macOS/Linux. Shell variables can supply the same values in CI.

Use an HTTPS origin without a path, credentials, query or trailing slash. Relative key paths are resolved from the extension repository.

```dotenv
LATERFEED_API_ORIGIN=https://<api-origin>
LATERFEED_RECEIPT_PUBLIC_JWK=<path-to-public-jwk.json>
```

To use an API from development or testing, set both values to that API origin and public signing key path in that mode's env file. Each live build embeds its configured origin and public keys, and adds the origin's host permission and payment-return web-accessible resource. Reload the extension after rebuilding to apply changes.

For each browser installation, obtain the callback with `chrome.identity.getRedirectURL()` from extension background DevTools. The API authorization configuration must allow that exact URI. A changed extension ID can change the callback.

## Development configuration

For daily feature development without an API, Google sign-in or payments, add this to the gitignored `.env.development.local`:

```dotenv
LATERFEED_DEV_PLUS=true
```

Run `yarn dev:chrome` or `yarn dev:firefox`, then reload the installed extension. The worker grants local `development` access to all Plus settings and shortcuts; the Plus page labels this mode explicitly. API origin/key configuration is ignored in this mode. No account, receipt or development grant is written to storage, and saved sessions, checkouts and settings are left intact by account operations. Startup removes any previous Plus expiry and session renewal alarms. Ordinary settings changes still persist normally.

Set the flag to `false` and rebuild/reload to exercise account, access and payment with the configured API. Paid settings writes then require a verified receipt, and the normal account downgrade lifecycle applies. The watchers follow local environment files. Testing and production reject an enabled flag.

The session response supplies `renewAfter`, the recommended renewal window in whole minutes before `expiresAt`. The extension uses the value from each successful session response to schedule renewal.

## Client-consumed API contract

- The API origin is fixed at build time. Requests use that origin, reject redirects and omit cookies.
- The extension starts an interactive browser authorization flow, validates the callback origin/path and a single matching `state`, then exchanges the returned code with the configured API.
- A session response exposes `accessToken`, `expiresAt`, `renewAfter`, `subjectId` and `account.email` (`string | null`). `subjectId` is the account key; email is display-only.
- Reopening Plus checks an active saved session through `GET /v1/auth/session`. A matching valid response may update the display email. A `401` removes the checked credential; transport or response-validation failures preserve it and surface an error.
- A Plus check within the saved `renewAfter` window first sends `POST /v1/auth/session/renew` with the same bearer and no body. The worker saves the returned `expiresAt` and `renewAfter` for the current origin and bearer, preserving newer expiry, account and Plus data. `GET /v1/auth/session` also updates the saved window. Checkout status polling does not renew the session.
- After local expiry (`expiresAt <= now`), the session is treated as expired immediately without making renewal or session network calls, clearing the renewal alarm while preserving any still-valid signed Plus receipt and saved checkout until receipt expiry or explicit sign-in/sign-out. Technical failures on active sessions retain the bearer for the next check and do not invalidate a still-valid signed receipt.
- Sign-out sends `DELETE /v1/auth/session` even after the saved expiry, since the server may still accept the bearer. After a technical DELETE failure, one session GET can confirm revocation through 401; otherwise the saved credential remains available for explicit retry. Rate limits are reported separately and stop immediately. Completed sign-out stays visible even if the subsequent Plus-settings update fails; the UI offers an explicit retry. Anonymous panel reads do not reset settings; observing removal of a previously saved Plus session still triggers downgrade. See [Plus lifecycle](plus-integration.md#workflow-and-persistence).

These are the API facts consumed by this extension. Do not document server storage, internal state transitions, deployment milestones or unexposed service behavior in this repository.

## Client ownership and storage

`shared/laterfeedApi.ts` owns HTTP serialization, response DTO validation and protocol errors. `LaterFeedIdentity` receives typed auth methods and owns browser authorization, callback validation, credential writes and sign-out recovery. API `unauthorized` outcomes are interpreted by that service; the client itself never removes credentials. The session field schema is shared by exchange validation and persisted-session loading.

The background worker owns browser authorization, callback validation, API requests and session writes. PKCE verifier, state and unfinished login operations remain in memory; a worker restart interrupts the flow. The extension does not start sign-in automatically on panel load, session expiry or request failure.

The session is stored in the optional `storage.local.laterfeedSession` record:

```typescript
{
  version: 1,
  origin: string,
  session: {
    accessToken: string,
    expiresAt: string, // ISO 8601 timestamp
    renewAfter: number, // Whole minutes before expiresAt
    subjectId: string,
    account: { email: string | null },
    plus?: { activationPending: boolean, snapshot: AccessSnapshot | null, checkout: { key: string, attemptId: string | null } | null }
  }
}
```

The configured origin is recorded with the session; a session for another origin is ignored. Saved data is validated when loaded; valid reads do not refresh or rewrite the session, while an invalid or incompatible persisted record logs a warning, clears itself safely under the write queue, and degrades to signed out so re-authentication can never deadlock. Credential-bearing values are excluded from DOM/page bridges, logs, diagnostics and public IPC replies. The display email is also excluded from YouTube bridges, sync data, logs and diagnostics.

Missing data means signed out. The session schema and persisted-data compatibility rules are documented in [storage migrations](storage-migrations.md).

## Plus continuation

One Google sign-in handles both new and returning accounts. The background saves a pending marker with the obtained session, calls the existing trial endpoint, verifies the signed result and saves access before clearing the marker. Paid/manual access is returned without consuming trial; used trial never restarts. There is no separate Restore action. Opening an ordinary saved session reads access without starting trial; a pending post-sign-in operation resumes on the next panel visit or explicit retry. A trial-service failure preserves successful authentication. Purchase continuation remains in the worker after popup closure.

The optional `plus` member is a compatible extension: old sessions remain valid, missing data creates no access, display-email writes preserve new data, and stale writes cannot replace another session. Settings/cache/profile formats and the global storage version are unchanged. Signed receipts, recovery, expiry/downgrade and checkout behavior are defined in [Plus integration](plus-integration.md).

## Verification boundary

Automated tests cover callback/state validation, cancellation, deadlines, concurrent operations, session expiry/revocation, storage failures and malformed records. They do not prove live Google authorization or browser callback behavior.
Browser callback behavior and real Google authorization must be verified in the target browsers; unit tests do not establish them.
