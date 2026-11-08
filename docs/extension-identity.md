# LaterFeed Account Integration

This document covers the extension's client-side integration only. The extension consumes the configured LaterFeed API; server implementation details beyond the client-visible contract do not belong here. Sign-in is optional. The current client does not grant Plus access; automatic post-sign-in trial processing is planned below.

## Development configuration

Set `LATERFEED_API_ORIGIN` to an HTTPS origin without a path, credentials, query or trailing slash before starting a development build:

```powershell
$env:LATERFEED_API_ORIGIN = 'https://<api-origin>'
yarn dev:chrome
# Or: yarn dev:firefox
```

The build embeds the origin and adds its host permission plus the browser `identity` permission. Without the variable, sign-in is unavailable and those permissions are omitted. This configuration is for development/testing, not production deployment.

For each browser installation, obtain the callback with `chrome.identity.getRedirectURL()` from extension background DevTools and register that exact URI with the API deployment. Do not construct it manually. A changed extension ID can change the callback.

## Client-consumed API contract

- The API origin is fixed at build time. Requests use that origin, reject redirects and omit cookies.
- The extension starts an interactive browser authorization flow, validates the callback origin/path and a single matching `state`, then exchanges the returned code with the configured API.
- A session response exposes `accessToken`, `expiresAt`, `subjectId` and `account.email` (`string | null`). `subjectId` is the account key; email is display-only.
- Reopening the account panel checks the saved session through `GET /v1/auth/session`. A matching valid response may update the display email. A `401` removes the checked credential; transport or response-validation failures preserve it and surface an error.
- Sign-out revokes the session. If revocation fails technically, the session remains available for an explicit retry.

These are the API facts consumed by this extension. Do not document server storage, internal state transitions, deployment milestones or unexposed service behavior in this repository.

## Client ownership and storage

The background worker owns browser authorization, callback validation, API requests and session writes. PKCE verifier, state and unfinished login operations remain in memory; a worker restart interrupts the flow. The extension does not start sign-in automatically on panel load, session expiry or request failure.

The session is stored in the optional `storage.local.laterfeedSession` record:

```typescript
{
  version: 1,
  origin: string,
  session: {
    accessToken: string,
    expiresAt: string, // ISO 8601 timestamp
    subjectId: string,
    account: { email: string | null }
  }
}
```

The configured origin is recorded with the session; a session for another origin is ignored. Saved data is validated when loaded. Reads do not refresh or rewrite the session. Credential-bearing values are excluded from DOM/page bridges, logs, diagnostics and public IPC replies. The display email is also excluded from YouTube bridges, sync data, logs and diagnostics.

This is an unreleased optional key in the current storage schema. Missing data means signed out. Existing YouTube settings, profiles and video cache are unchanged; no global storage version bump or legacy development-format fallback is supported.

## Planned Plus continuation

The live offer now shows the one-time price and trial terms from the anonymous public offer API before sign-in. Activation remains planned: every successful explicit Google sign-in will continue with a trial POST, so an eligible account receives trial automatically, an existing trial keeps its original dates, and paid/manual access is preserved without consuming trial. This applies to sign-in from purchase and restoration too; ordinary existing-session restoration remains read-only. Trial does not block purchase. A trial failure preserves successful sign-in. The plan adds a session-bound pending marker, one short transient retry and recovery on the next account-panel visit or explicit retry; it does not schedule periodic background retries. This marker is saved only with an obtained session, not unfinished browser authorization. Available public APIs and the background-owned implementation sequence are described in the [Plus integration plan](plus-integration.md). Access/trial processing is not connected to this client yet; the auth API itself carries no trial intent and needs no new parameter.

## Verification boundary

Automated tests cover callback/state validation, cancellation, deadlines, concurrent operations, session expiry/revocation, storage failures and malformed records. They do not prove live Google authorization or browser callback behavior.

The Chrome happy-path sign-in was manually confirmed on 2026-11-05. This confirms only the basic successful flow; the remaining browser scenarios below are pending and do not block development of the next integration slice.

Before production authentication, verify Chrome and Firefox callback registration, account chooser and email display, login cancellation, popup closure, worker/browser restart, outage, expiry, persistence and sign-out. The isolated UI preview uses fake accounts and requests; it does not access installed credentials or establish production access.
