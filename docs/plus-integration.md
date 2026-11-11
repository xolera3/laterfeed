# Plus integration

Status (2026-11-11): the extension connects Google sign-in, automatic trial, signed access and checkout APIs, including Failed/Expired retry and a persistent full-page purchase flow. Browser acceptance against the configured service remains pending. The server contract currently uses Development/Testing trust and Creem Test Mode; this is not production deployment acceptance.

## User flow

- One stable Plus page describes the four paid capabilities. Entry from a setting does not change its heading, feature order or highlighting. No setting draft is saved. After obtaining access, the user returns with the back arrow and chooses the setting again.
- Continue with Google handles new and returning accounts. After successful authentication, the worker calls the idempotent trial endpoint. Eligible accounts get their trial; existing paid/manual access is returned without consuming trial. There is no separate Restore button or registration screen.
- Opening a saved account checks existing access. It starts trial only when a successful sign-in left a pending activation marker. Sign out revokes the session and returns settings to Free; choosing another Google account happens on the next explicit sign-in.
- The anonymous offer supplies the price and trial duration before sign-in. All future features are included in the one-time purchase; this appears once beside the price. Trial needs no card and creates no automatic charge. Free needs no account.
- Buying remains available during trial and after it ends. The worker owns sign-in → activation → checkout, independently of popup lifetime. A temporary trial-service failure does not prevent an authenticated checkout. Known active paid/manual access avoids a redundant new purchase.
- Buying, continuing or explicitly restarting payment from the popup opens the full Plus page before authentication/payment work, then continues the same action without a second click. Failure to open that page stops the action. A purchase initiated on the full page stays there. Navigation contains only `#plus`, with no auto-purchase parameter, account or credentials.
- Preparation has an eight-second request budget after account/access processing and at most three additional GET reads (delays 750/1500/3000 ms), only for Pending/Unknown with Unconfirmed outcome. Ready opens payment immediately; completion, expiry, failure or an HTTP/validation error stops the reads. Network/timeout, service rejection, rate limiting, expired authentication and terminal creation failure have distinct outcomes. Exhaustion keeps the same attempt and exposes manual recheck; it never creates another attempt automatically. This is preparation checking, not payment polling; there is no permanent client-side retry counter.
- Checkout preparation and a payment return URL do not grant access. Opening the popup/options checks signed access for a saved account. Entering Plus additionally reads a saved checkout; Check payment refreshes account access and then the saved checkout. There is no payment polling, focus/visibility listener or client checkout TTL. A page left open during payment requires Check payment; reopening the extension checks access automatically, including a purchase from a different checkout/device.

## Client-consumed API

| Operation | Purpose |
| --- | --- |
| Anonymous `GET /v1/checkouts/offer` | Current one-time price and trial duration; no price reservation or personal eligibility. |
| `/v1/auth/attempts`, `/exchange`, `/session` | Existing Google/browser identity contract; see [account integration](extension-identity.md). |
| Authenticated `POST /v1/trial`, JSON `{}` | Start/recover one trial or obtain existing paid/manual access. |
| Authenticated `GET /v1/access` | Read access without starting trial. |
| Authenticated `POST /v1/checkouts`, JSON `{idempotencyKey}` | Accept a purchase attempt. Replay the same key after an uncertain response. |
| Authenticated `GET /v1/checkouts/{attemptId}` | Read the owned attempt and its server-returned checkout URL. |

`shared/laterfeedApi.ts` owns HTTP requests and normalizes raw response DTOs with Valibot. Requests omit cookies, reject redirects and use the fixed build-configured origin. One deadline covers both fetch and response-body consumption: 20 seconds by default, or the remaining checkout preparation budget supplied by the caller. The client returns `ApiResult<T>` with network, timeout, unauthorized, rate-limited, rejected, server or invalid-response outcomes. It has no storage or Chrome API access, performs no retries, and does not translate failures into UI messages. The background accepts account IPC only from its actual options/popup URL, never a YouTube content script or page bridge. `shared/laterfeedMessages.ts` defines account IPC schemas, action types and classification together; the dispatcher classifies already validated messages without parsing them again. Public replies contain account display data and access/payment status, never bearer credentials or receipts.

## Workflow and persistence

`background/identity.ts` owns browser authorization and session lifecycle. `background/plusAccount.ts` owns account/access/checkout orchestration and serializes overlapping operations. Both receive the same typed API client at worker composition; each depends only on its consumed methods. An unauthorized response does not itself mutate a session: the service removes only the checked credential, applies downgrade and notifies panels. Receipt signature/subject/version checks, trial retry, checkout idempotency and preparation checking remain service responsibilities. The anonymous offer uses the same client, while `options/plus/offer.ts` maps its result to presentation state. The account service keeps the current action and Promise together; checkout modes explicitly distinguish read, open and restart. `options/plus/plus.svelte.ts` stores one public Plus snapshot and derives access, page phase and settings-retry visibility from it. Local request progress and another panel's worker operation remain distinct. Preview scenario phases belong to the isolated studio; production actions use `checkout(surface)` and `openFullView()` without simulated-phase arguments.

The worker retains the latest meaningful public operation result in memory, including checkout-status reads; unchanged ordinary account reads preserve the preceding outcome, and caching is independent of notification policy. On the existing session-area change signal, a panel reads it through options-only `LATERFEED_ACCOUNT_UPDATE`; the reply includes the originating action. A signal received during a local request is consumed after that request finishes. The newly opened full page receives checkout/error/cancellation outcomes even after the initiating popup closes, without replacing them with a plain access read. Credentials and receipts are excluded. After worker restart, an update read falls back to normal account state. A page observing another context's operation shows progress and uses the same result read for Check status. Manual access refresh applies verified access before reading checkout, so failure of that follow-up cannot discard successful verification. Neither the result nor cleanup status adds local-storage recovery state.

Sign-out waits behind an ongoing account/access/status read, but does not queue behind an interactive sign-in or purchase. When DELETE fails technically, one GET of the same session can confirm a lost successful revocation response through 401; it does not repeat DELETE. A rate-limited response stops immediately. Without confirmed revocation, the session remains saved for explicit retry. Explicit sign-out and verification that removes a previously saved Plus session reset Plus settings and notify other panels, whether revocation is observed by the identity or access endpoint. Anonymous panel reads do not attempt a reset. If the settings update actually fails after sign-out, the public state still shows the signed-out account and offers Try again for an explicit retry. No extra persisted cleanup marker is used. The worker imports the reset implementation statically, as Chrome extension service workers do not support dynamic imports.

The existing optional `laterfeedSession.session` gains an optional `plus` member:

```typescript
{
  activationPending: boolean,
  snapshot: AccessSnapshot | null, // Includes the raw signed receipt.
  checkout: { key: string, attemptId: string | null } | null
}
```

This is a compatible extension of the unreleased session document: missing `plus` remains valid, existing session/profile/cache records are preserved, and display-email writes preserve it. The marker is saved atomically with the obtained session, before trial processing. No PKCE verifier or unfinished browser authorization is persisted. No global storage version bump or development-format migration is added.

A transient activation failure gets at most one automatic retry after 500ms. Rate limits, invalid responses/signatures and auth failures are not automatically retried. Successful sign-in remains successful when access processing fails. The marker clears only after a verified outcome is saved. Panel visits or explicit retry resume it; ordinary worker startup does not restart a pending activation. Stale results cannot update a replacement credential. Same-subject sign-in preserves known signed decisions and an unfinished checkout; another subject gets its own clean state.

The checkout key is persisted before POST. After response loss/restart, the same key is replayed; after an attempt ID is obtained, its GET is used. A page visit/check never opens a payment tab. Recovering a lost POST response can replay that saved key, but never generates a fresh one. Without a status read, the public UI state is `saved`, not an invented Pending result. A ready URL must be HTTPS and comes from the authenticated API.

Checkout status has two independent fields: dispatch `state` (Pending/Unknown/Ready/Failed) and `paymentOutcome` (Unconfirmed/Completed/Expired). The normalized DTO checks their URL relationship. Completed clears only that local continuation and refreshes signed access; completion can include full refund and never grants Plus itself. Paid/manual/trial access is not proof that this specific attempt completed, so access refresh alone preserves the continuation. Existing paid/manual access hides purchase actions and avoids redundant checkout creation.

Failed/Expired keep the old key/attempt until the explicit Try payment again/Create new payment link action. The worker re-reads it first: if it is still terminal, a new key is saved before POST; if completion arrived meanwhile, it refreshes access instead. Repeated Buy/Continue actions do not replace a failed, expired or uncertain attempt. New attempts use the server's current offer and do not cancel old provider sessions. Unknown offers a recheck and email support at `contact.xolera@gmail.com`; it does not authorize another purchase. Closing a payment tab does not mean cancellation. Service-side expiry is observed by reconciliation and can be delayed; the client does not infer validity from elapsed time or the short preparation budget.

Persisted data is unchanged: key/attempt ID remain the only checkout continuation fields. UI statuses are derived from authenticated responses, not stored in a second lifecycle document. No conversion, invalidation, global schema bump or migration is needed; existing session/profile/cache records are preserved.

The HTTP-client extraction relocates the unchanged session field schema to `shared/laterfeedAuth.ts` for reuse by exchange and storage loading. It changes neither the stored document shape nor its meaning. Checkout DTO validation, including safe HTTPS URLs, belongs to the API boundary and is not persisted. Client tests cover request/response contracts and deadlines; service tests inject typed API outcomes and cover session, trial, receipt and checkout decisions without HTTP mocks.

## Signed access and expiry

`shared/plusAccess.ts` uses JOSE for ES256 signature verification and Valibot for the signed claims. The build explicitly trusts one public P-256 JWK supplied through `LATERFEED_RECEIPT_PUBLIC_JWK`; remote URLs/embedded keys never establish trust. The development protocol is `laterfeed-access+jwt`, issuer `urn:laterfeed:access:development`, audience `laterfeed-extension:development`, schema `1`.

The signed subject must match the stored session, and signed decision/version/basis must match the API snapshot. An active receipt requires an expiry; a revoked tombstone has no expiry and no Plus basis. Stored receipts are cryptographically checked again when used. Expired signatures remain verifiable for version comparison but never grant access. Higher `(epoch, revision)` wins; equal-version refreshes cannot change the decision or extend trial. A signed tombstone is retained and cannot be replaced by unsigned Free or an older active reply.

A valid receipt remains usable through a technical service outage until its signed expiry, including when the stored session needs renewed authentication. No technical error creates access or extends that expiry. The independent `laterfeed-plus-expiry` alarm performs a bounded online recheck; worker startup restores the check/deadline. Sync disable/logout clears only sync alarms. The open UI also respects the trial deadline locally.

Without renewed access at expiry, on signed revocation or on sign-out, the background applies the shared all-profile downgrade: Full Feed → Top Row, Scrollable Top Row → off, custom playlist → Watch Later, limits above 500 → 500. Cache, synced source metadata and unrelated preferences are preserved. Paid preferences are not automatically restored later. Background settings writes verify current signed access before accepting paid values, preventing a stale UI save from undoing downgrade. See [ADR 0008](decisions.md#0008-plus-downgrade-reuses-playlist-source-separation).

## Dev testing and server follow-up

Use the installed dev extension for the real browser identity flow; localhost studio has no `chrome.identity` and stays isolated for design scenarios. Configure the API origin, public JWK path and exact browser callback as described in [account setup](extension-identity.md). Do not embed a private signing key or production credential. Enable identity, access, offer/checkout and payment processing on the test service.

Existing server APIs support this account/trial/access flow; no registration or Restore endpoint is needed. Outstanding server work:

1. The current contract covers Failed creation and Completed/Expired payment outcomes. The service bounds Pending/Unknown creation; only server-confirmed Failed/Expired permits explicit replacement. GET status/access read server-known facts, not a fresh provider check. The client's eight-second preparation budget does not infer server failure or provider expiry. External failure/retry acceptance against the current service remains pending.
2. Production signing trust, key rotation/recovery and deployment acceptance remain separate server release work. Current development issuer/audience must not be reused as production trust.
3. If anonymous offer availability is needed while test checkout is disabled, separate those route switches. The current deployment must enable checkout for this offer screen.

Local checks cover real .NET public-only receipt vectors, trial recovery, cancellation, stale-account replies, revocation ordering, expiry/outage, checkout-key replay, paid/manual accounts, all-profile downgrade and UI states. They do not establish external Google authorization, real Creem payment/webhook delivery, browser callback registration or worker termination behavior. Run Chrome/Firefox acceptance separately; the user completes Google authentication and test payment.
