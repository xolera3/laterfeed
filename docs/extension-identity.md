# LaterFeed Account Integration

This document covers the extension's client-side integration only. The extension consumes the configured LaterFeed API; server implementation details beyond the client-visible contract do not belong here. Sign-in is optional. The client verifies signed Plus access and automatically processes available trial after explicit sign-in; see the Plus integration contract below.

## Build modes

| Vite mode | Commands | Accepted receipt claims | Output |
| --- | --- | --- | --- |
| `production` (default) | `yarn build:chrome`, `yarn build:firefox`, or `yarn build:all` | Production | `dist_chrome/`, `dist_firefox/` |
| `testing` | `yarn build:chrome --mode testing` or `yarn build:firefox --mode testing` | Production and Development | `dist_testing/chrome/`, `dist_testing/firefox/` |
| `development` | `yarn dev:chrome` or `yarn dev:firefox` | Production and Development, or local Plus | `dist_chrome/`, `dist_firefox/` |

Testing uses minified bundles without source maps for QA. Stop the development watchers while building testing or production bundles. All modes share the generated `public/mainWorld.js`, and development and production also share the default output directories.

Every live build uses the same two settings, loaded for the selected Vite mode. Put production values in the gitignored `.env.production.local`, development values in `.env.development.local`, and QA values in `.env.testing.local`. Set `LATERFEED_API_ORIGIN` to the environment's HTTPS origin and `LATERFEED_RECEIPT_PUBLIC_JWK` to its public P-256 JWK file. For production key rotation, list both public JWK file paths separated by `;` on Windows or `:` on macOS/Linux. Store private signing keys in the backend's deployment secrets. Shell variables can supply the same values in CI.

Use an HTTPS origin without a path, credentials, query or trailing slash. Relative key paths are resolved from the extension repository.

```dotenv
LATERFEED_API_ORIGIN=https://<api-origin>
LATERFEED_RECEIPT_PUBLIC_JWK=../yt-watchlater-server/.local/access-signing/public.jwk.json
```

The example uses the sibling server's local public key. To use the production API from development or testing, set both values to the production API origin and its public signing key path in that mode's env file. Each live build embeds its configured origin and public keys, and adds the origin's host permission plus the browser `identity` permission. Reload the extension after rebuilding to apply changes.

For each browser installation, obtain the callback with `chrome.identity.getRedirectURL()` from extension background DevTools and register that exact URI with the API deployment. A changed extension ID can change the callback.

## Development configuration

For daily feature development without an API, Google sign-in or payments, add this to the gitignored `.env.development.local`:

```dotenv
LATERFEED_DEV_PLUS=true
```

Run `yarn dev:chrome` or `yarn dev:firefox`, then reload the installed extension. The worker grants local `development` access to all Plus settings and shortcuts; the Plus page labels this mode explicitly. API origin/key configuration is ignored in this mode. No account, receipt or development grant is written to storage, and saved sessions, checkouts and settings are left intact by account operations. Startup removes any previous Plus expiry and session renewal alarms. Ordinary settings changes still persist normally.

Set the flag to `false` and rebuild/reload to exercise account, access and payment with the configured API. Paid settings writes then require a verified receipt, and the normal account downgrade lifecycle applies. The watchers follow local environment files. Testing and production reject an enabled flag.

The server supplies `renewAfter`, the recommended renewal window in whole minutes before `expiresAt`. Set `Authentication__Google__SessionRenewAfterMinutes` on the server and restart it to change the window. The extension uses the next successful session response to update its saved value. The server defaults to `20160` minutes (14 days) and controls the session lifetime separately.

## Client-consumed API contract

- The API origin is fixed at build time. Requests use that origin, reject redirects and omit cookies.
- The extension starts an interactive browser authorization flow, validates the callback origin/path and a single matching `state`, then exchanges the returned code with the configured API.
- A session response exposes `accessToken`, `expiresAt`, `renewAfter`, `subjectId` and `account.email` (`string | null`). `subjectId` is the account key; email is display-only.
- Reopening Plus checks an active saved session through `GET /v1/auth/session`. A matching valid response may update the display email. A `401` removes the checked credential; transport or response-validation failures preserve it and surface an error.
- A Plus check within the saved `renewAfter` window first sends `POST /v1/auth/session/renew` with the same bearer and no body. The worker saves the returned `expiresAt` and `renewAfter` for the current origin and bearer, preserving newer expiry, account and Plus data. `GET /v1/auth/session` also updates the saved window. The window guides the schedule. The server accepts renewal throughout the active session. Checkout status polling does not renew the session.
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

The configured origin is recorded with the session; a session for another origin is ignored. Saved data is validated when loaded. Reads do not refresh or rewrite the session. Credential-bearing values are excluded from DOM/page bridges, logs, diagnostics and public IPC replies. The display email is also excluded from YouTube bridges, sync data, logs and diagnostics.

This is an unreleased optional key in the current storage schema. Missing data means signed out. After installing a development build that requires `renewAfter`, remove only `laterfeedSession` from extension local storage if it contains the old shape, then reload and sign in again. The settings, profiles and video cache use their existing formats.

## Plus continuation

One Google sign-in handles both new and returning accounts. The background saves a pending marker with the obtained session, calls the existing trial endpoint, verifies the signed result and saves access before clearing the marker. Paid/manual access is returned without consuming trial; used trial never restarts. There is no separate Restore action. Opening an ordinary saved session reads access without starting trial; a pending post-sign-in operation resumes on the next panel visit or explicit retry. A trial-service failure preserves successful authentication. Purchase continuation remains in the worker after popup closure.

The optional `plus` member is a compatible extension: old sessions remain valid, missing data creates no access, display-email writes preserve new data, and stale writes cannot replace another session. Settings/cache/profile formats and the global storage version are unchanged. Signed receipts, recovery, expiry/downgrade and checkout behavior are defined in [Plus integration](plus-integration.md).

## Sign-in troubleshooting

The worker distinguishes cancellation, offline status and browser authorization failure. For `browser-authorization-failed`, the UI identifies the browser sign-in step and the worker logs a fixed warning without exception text, callback URLs or credentials. `launchWebAuthFlow()` returns the final callback URL or a browser error. Check service logs for endpoint failures such as `invalid_auth_attempt` from `GET /v1/auth/google`.

If Google account selection closes the window without completing sign-in, inspect the service's auth logs. `CorrelationFailed` means the OIDC cookie check failed; check browser cookie handling and clock synchronization on both device and server. A clock far behind an HTTPS proxy's `Date` header can make an `Expires`-only cookie expire immediately. The service uses a matching bounded `Max-Age` for OIDC cookies, but correct time remains necessary for token/receipt validity. Do not bypass correlation or widen token clock tolerances to hide clock drift.

## Verification boundary

Automated tests cover callback/state validation, cancellation, deadlines, concurrent operations, session expiry/revocation, storage failures and malformed records. They do not prove live Google authorization or browser callback behavior.

The Chrome happy-path sign-in was manually confirmed on 2026-11-05. This confirms only the basic successful flow; the remaining browser scenarios below are pending and do not block development of the next integration slice.

Before production authentication, verify Chrome and Firefox callback registration, account chooser and email display, login cancellation, popup closure, worker/browser restart, outage, expiry, persistence and sign-out. The isolated UI preview uses fake accounts and requests; it does not access installed credentials or establish production access.

For renewal QA, use a disposable sign-in against the server's short-lifetime preset (create a new session after changing the preset). Leave both the Plus panel and extension DevTools closed and check that the session expiry advances past the original deadline with no Google popup, even if the receipt outlives the session. Restart the browser to check deadline restoration. Repeat the lost-reply case with explicit sign-out; the saved expiry must not prevent the DELETE. When the session expires locally, verify that any valid Plus receipt is preserved while Plus prompts to sign in again; when the server revokes the bearer, verify that the next check clears the session and requires explicit sign-in. Do not copy or log the bearer while inspecting these cases.

For an outage test, make the server unavailable across the first renewal alarm, then restore it before the saved expiry. With the default window and a five-minute session, the first retry after an immediate failure is about 38 seconds later. Check that the expiry advances without opening Plus.
