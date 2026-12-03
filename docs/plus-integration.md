# Plus integration

Status (2026-11-11): the extension connects Google sign-in, automatic trial, signed access and checkout APIs, including Failed/Expired retry and a persistent full-page purchase flow. Browser acceptance against the configured service remains pending. The server contract currently uses Development/Testing trust and Creem Test Mode; this is not production deployment acceptance.

## User flow

- One stable Plus introduction describes the four paid capabilities. Entry from a setting does not change its heading, feature order or highlighting. The responsive access/action panel waits for the initial account result before rendering trial/purchase controls. No setting draft is saved. After obtaining access, the back arrow returns the user to choose the setting again. Ended access also offers Continue with Free.
- Continue with Google handles new and returning accounts. After successful authentication, the worker calls the idempotent trial endpoint. Eligible accounts get their trial; existing paid/manual access is returned without consuming trial. There is no separate Restore button or registration screen.
- Opening popup/options verifies cached access locally (`LATERFEED_AUTH_STATE`) before rendering. Visiting Plus renders the known local state immediately and revalidates an active session in the background (`LATERFEED_PLUS_REFRESH`), starting trial only when a successful sign-in left a pending activation marker; transient offline errors during background revalidation preserve active local Plus access without showing an error alert. Sign out revokes the session and returns settings to Free; choosing another Google account happens on the next explicit sign-in.
- When authentication expires while cached Plus access remains valid, the page explains that the session ended but Plus is still active and offers Continue with Google to refresh access. A saved checkout without an active session similarly explains that signing in again continues the saved purchase. Neither state is presented as a first-time sign-in.
- The anonymous offer supplies the price and trial duration before sign-in. All future features are included in the one-time purchase; this appears once beside the price. Trial needs no card and creates no automatic charge. Free needs no account.
- When sales are open, users can buy during trial and after it ends. When sales are paused, Plus shows the price and trial terms with a payment-unavailable notice in place of new purchase or restart actions. Sign-in, trial, and continuing or checking an existing payment remain available. The worker owns sign-in → activation → checkout, independently of popup lifetime. A temporary trial-service failure does not prevent an authenticated checkout. Known active paid/manual access avoids a redundant new purchase.
- Buying, continuing or explicitly restarting payment from the popup opens the full Plus page before authentication/payment work, then continues the same action without a second click. Failure to open that page stops the action. A purchase initiated on the full page stays there. The worker-opened page uses `#plus`, with no auto-purchase parameter, account or credentials; payment return additionally uses the passive `payment-return=1` marker.
- Preparation has an eight-second request budget after account/access processing and at most three additional GET reads (delays 750/1500/3000 ms), only for Pending/Unknown with Unconfirmed outcome. Ready opens payment immediately; completion, expiry, failure or an HTTP/validation error stops the reads. Network/timeout, service rejection, rate limiting, expired authentication and terminal creation failure have distinct outcomes. Exhaustion keeps the same attempt and exposes manual recheck; it never creates another attempt automatically. This is preparation checking, not payment polling; there is no permanent client-side retry counter.
- Checkout preparation and a payment return URL do not grant access. Opening the popup/options checks signed access locally (`LATERFEED_AUTH_STATE`). Entering Plus renders local state immediately and silently revalidates an active session in the background (`LATERFEED_PLUS_REFRESH`) plus any saved checkout (`LATERFEED_CHECKOUT_STATE`); Check payment refreshes account access and then the saved checkout. Ordinary pages have no payment polling or focus/visibility listener. A page left open during payment requires Check payment; visiting Plus with an active session checks access automatically, including a purchase from a different checkout/device. The dedicated payment-return behavior is described below.
- Progress, sign-in cancellation and technical errors share the feedback area near the primary controls. Progress appears after 250ms. Errors, results and the worker-confirmed Google-window instruction appear immediately. Failed sign-out cleanup has a dedicated retry. Account-wide access stays visible alongside an unfinished purchase. The support disclosure offers a selectable email address, copy feedback and a mailto link.
- During Check payment, the initiating button displays Checking payment… after the feedback delay and through both access and checkout reads instead of inserting a progress notice above the payment. Fast checks keep the original label. Sign-out also uses delayed button progress. The last checked checkout status survives read-only `saved` continuation snapshots; actual status results and session removal still apply immediately. The status is not a second persisted record. Active access has one heading without a duplicate badge or Go to settings button. Initial loading reveals its indicator only after 250ms; known offer terms stay visible during return-visit revalidation.

## Payment return

A build with live Plus exposes `src/pages/options/index.html` to the API origin and `https://www.creem.io/*` through `web_accessible_resources`. The Creem origin comes from the observed return initiator. The rule exposes the whole options HTML. Development-only local Plus keeps the entrypoint private.

Checkout creation sends `returnOrigin: chrome.runtime.getURL('')` with the existing idempotency key. The server stores this navigation-only origin on the attempt, constructs an HTTPS success URL and redirects to the fixed options path `?payment-return=1#plus`. Firefox's runtime UUID is installation/profile-specific and is not its manifest add-on ID. Replay preserves the originally accepted origin. The redirect never proves payment or grants access.

The current Creem tab becomes Plus after the 302. Existing Plus tabs remain open; tab reuse/focus/deduplication is deferred in [DEBT-0007](tech-debt.md#debt-0007-reuse-an-open-plus-tab-after-payment). There is no dependency on which tab the browser activates after closing another one.

A live Plus page with `payment-return=1` first reads the saved account and checkout, then reads the same checkout sequentially about every two seconds within a 30-second window from mount. No new read starts after the deadline; a running request retains its existing HTTP timeout. Confirmed completion refreshes signed access through the worker. Purchased access, terminal checkout, sign-out, missing checkout, any read error, a hidden page or unmount stops automatic checking. A hidden page does not restart polling on focus. On timeout the UI keeps manual Check payment available. The URL marker cannot start login, trial or a new purchase; an uncertain earlier POST can be recovered with its existing key. UI Studio does not poll.

The earlier Firefox browser observation used a manually configured target; it does not establish browser acceptance for this new per-attempt origin and automatic checking. Installed Chrome/Firefox retests remain required. Server details are in `docs/checkout-attempts.md` in the server repository. Production server enablement is outside this change.

## Client-consumed API

| Operation | Purpose |
| --- | --- |
| Anonymous `GET /v1/checkouts/offer` | Current one-time price, trial duration and required `checkoutAvailable` boolean. Price is not reserved; trial eligibility is account-specific. |
| `/v1/auth/attempts`, `/exchange`, `/session`, `/session/renew` | Existing Google/browser identity contract; see [account integration](extension-identity.md). |
| Authenticated `POST /v1/trial`, JSON `{}` | Start/recover one trial or obtain existing paid/manual access. |
| Authenticated `GET /v1/access` | Read access without starting trial. |
| Authenticated `POST /v1/checkouts`, JSON `{idempotencyKey, returnOrigin}` | Accept or replay a purchase attempt. A `503` Problem Details response with `error: "checkout_unavailable"` declines a new attempt. Replay the same key after an uncertain response. |
| Authenticated `GET /v1/checkouts/{attemptId}` | Read the owned attempt and its server-returned checkout URL. |

`shared/laterfeedApi.ts` owns HTTP requests and normalizes raw response DTOs with Valibot. Requests omit cookies, reject redirects and use the fixed build-configured origin. One deadline covers both fetch and response-body consumption: 20 seconds by default, or the remaining checkout preparation budget supplied by the caller. The client returns `ApiResult<T>` with offline, network, timeout, unauthorized, rate-limited, rejected, checkout-paused, server or invalid-response outcomes. It has no storage or Chrome API access, performs no retries, and does not translate failures into UI messages. The background accepts account IPC only from its actual options/popup URL, never a YouTube content script or page bridge. `shared/laterfeedMessages.ts` defines account IPC schemas, action types and classification together; the dispatcher classifies already validated messages without parsing them again. Public replies contain account display data and access/payment status, never bearer credentials or receipts.

## Workflow and persistence

`background/identity.ts` owns browser authorization and session renewal. `background/plusAccount.ts` orders account operations, publishes their progress and applies verified changes to the current session. `background/plusEntitlement.ts` selects a verified snapshot and derives local access, including its deadline. `background/plusCheckout.ts` recovers the saved attempt, checks its status and opens payment for an explicit purchase action. The options store consumes the public account reply and the anonymous offer. UI Studio supplies isolated display inputs to the same page.

`LATERFEED_ACCOUNT_UPDATE` reads current local access and includes feedback from the last relevant action, such as a checkout status or a failed attempt to open payment. The worker keeps feedback in memory so the full page can receive it after the initiating popup closes. After a worker restart, the panel reads the saved account and checkout continuation. A completion signal received during a local request is consumed after that request finishes.

The active operation reports its current stage (signing in, signing out, checking access, preparing payment or checking payment) through the session-area change signal. Panels can show that stage even while awaiting their own IPC response. The Svelte page owns focus, delayed indicators and the initiating button. The Google-window instruction and terminal outcomes appear immediately. An operation observed on opening the page takes precedence over a competing checkout-status read.

Sign-out waits behind account reads. If a DELETE response is lost, the identity service can confirm revocation with a GET of that session. An unconfirmed revocation keeps the session available for an explicit retry. Once sign-out succeeds or the worker observes that the server removed the session, it resets paid settings and notifies the other panels. A settings reset can fail after sign-out has succeeded. In that case the panel shows the signed-out state and offers **Try again** to repeat the local cleanup. The worker checks for a replacement session before doing this. It uses no additional stored marker.

The existing optional `laterfeedSession.session` gains an optional `plus` member:

```typescript
{
  activationPending: boolean,
  snapshot: AccessSnapshot | null, // Includes the raw signed receipt.
  checkout: { key: string, attemptId: string | null } | null
}
```

This is a compatible extension of the unreleased session document: missing `plus` remains valid, existing session/profile/cache records are preserved, and display-email writes preserve it. The marker is saved atomically with the obtained session, before trial processing. No PKCE verifier or unfinished browser authorization is persisted. No global storage version bump or development-format migration is added.

A temporary failure during trial activation gets at most one automatic retry after 500ms. Rate limits, invalid responses/signatures and authentication failures require a new action. The worker clears `activationPending` after saving the verified activation response. Confirming a completed checkout reads account access and preserves any pending trial activation for the next eligible account refresh. Same-subject sign-in retains the signed decision and checkout continuation. A different subject starts with its own clean state.

When an access check fails and a signed-in account has no usable receipt, the Plus page keeps the account visible and hides purchase actions. Opening the page checks access again with the existing session.

The checkout key is persisted before POST. After response loss/restart, the same key is replayed; after an attempt ID is obtained, its GET is used. A page visit/check never opens a payment tab. Recovering a lost POST response can replay that saved key, but never generates a fresh one. Without a status read, the public UI state is `saved`, not an invented Pending result. A ready URL must be HTTPS and comes from the authenticated API.

The server honors an accepted key even while sales are paused. An explicit `503 checkout_unavailable` on POST confirms that the key has no accepted attempt, so the worker removes it and the panel shows the same pause as the public offer. An in-flight offer read cannot undo a pause reported after that read started. The next successful offer revalidation can restore buying. Dependency errors such as `503 checkout_dependency_unavailable` preserve the key for recovery.

Checkout reports link preparation (`Pending`, `Unknown`, `Ready`, `Failed`) separately from payment outcome (`Unconfirmed`, `Completed`, `Expired`). `Completed` prompts a read of signed account access. The worker saves the verified decision and clears the continuation together. If verification fails temporarily, the existing key and attempt ID survive a worker restart and support another check. A verified Free decision after a refund also finishes that attempt. Existing paid/manual access suppresses new purchases. Only a temporary initial trial activation failure allows a purchase to proceed before access verification succeeds.

Failed/Expired keep the old key/attempt until the explicit Try payment again/Create new payment link action. The worker re-reads it first: if it is still terminal, a new key is saved before POST; if completion arrived meanwhile, it refreshes access instead. Repeated Buy/Continue actions do not replace a failed, expired or uncertain attempt. New attempts use the server's current offer and do not cancel old provider sessions. Unknown offers a recheck and email support at `contact.xolera@gmail.com`; it does not authorize another purchase. Closing a payment tab does not mean cancellation. Service-side expiry is observed by reconciliation and can be delayed; the client does not infer validity from elapsed time or the short preparation budget.

Persisted data is unchanged: key/attempt ID remain the only checkout continuation fields. UI statuses are derived from authenticated responses, not stored in a second lifecycle document. No conversion, invalidation, global schema bump or migration is needed; existing session/profile/cache records are preserved.

The HTTP-client extraction relocates the unchanged session field schema to `shared/laterfeedAuth.ts` for reuse by exchange and storage loading. It changes neither the stored document shape nor its meaning. Checkout DTO validation, including safe HTTPS URLs, belongs to the API boundary and is not persisted. Client tests cover request/response contracts and deadlines; service tests inject typed API outcomes and cover session, trial, receipt and checkout decisions without HTTP mocks.

## Signed access and expiry

`shared/plusAccess.ts` verifies ES256 signatures against the build's public P-256 keys. The protected `kid` selects a key from that local set. Verification requires `typ=laterfeed-access+jwt`, schema `1`, and a complete issuer/audience pair allowed by the [build mode](extension-identity.md#build-modes).

| Accepted by live builds | `iss` | `aud` |
| --- | --- | --- |
| All modes | `urn:laterfeed:access:production` | `laterfeed-extension:production` |
| Development and testing | `urn:laterfeed:access:development` | `laterfeed-extension:development` |

Start with one production public key. To prepare a planned rotation, supply both public JWK paths in `LATERFEED_RECEIPT_PUBLIC_JWK` and roll out that build before the server switches to the next signing key. The same signed JWS storage format and `(epoch, revision)` ordering apply during the overlap. Removing the previous key needs a recovery plan for clients that miss the overlap. A cached receipt signed by a removed key currently stops refresh before the new response is verified, and cached revocations have no expiry.

Both the panel and settings/shortcut authorization use the worker’s local receipt decision. A settings write checks access at execution time. In a development build with `LATERFEED_DEV_PLUS=true`, the worker supplies `development` access locally and skips the account and payment lifecycle. See [local development setup](extension-identity.md#development-configuration).

The worker verifies the signature, subject, entitlement, version and basis before accepting a receipt. It compares `(epoch, revision)` for the same subject and entitlement, including receipts that have expired. A refresh at the same version preserves the decision and the signed trial deadline. After a refund, the remaining trial may run out without another version change. At the same version the worker accepts a signed revocation issued at or after that trial’s `exp`. Once accepted, that revocation takes precedence over the old trial and unsigned Free responses.

The worker uses the signed issue time (`iat`) to order receipts. Effective access ends when the local clock reaches the signed expiry (`exp`).

A valid receipt remains usable through a technical service outage until its signed expiry, including when the stored session needs renewed authentication. No technical error creates access or extends that expiry. The independent `laterfeed-plus-expiry` alarm performs a bounded online recheck. `laterfeed-session-renewal` schedules the same Plus check before session expiry, even without an active receipt: at the start of the server-provided [renewal window](extension-identity.md#development-configuration) for normal lifetimes and around halfway through the remaining time for short test lifetimes. Pending trial activation still waits for a panel visit.

After a transient renewal failure (network, timeout, `5xx` or `429`), the worker schedules another one-shot alarm. Its delay is one quarter of the remaining session lifetime, bounded to 30 seconds–1 hour, subject to `Retry-After` and enough time to finish the request before expiry. Success schedules the next check from the returned `expiresAt`. A worker that starts with a saved session and no renewal alarm rebuilds its schedule. Sync disable/logout clears only sync alarms. Each open panel receives the verified receipt deadline for both trial and paid/manual access. It switches to Free locally when that deadline expires and requests current worker state.

The one-shot expiry alarm waits for an in-flight account operation before checking the current receipt and notifying panels. Checkout also reconciles access loss against the current session so a late reply cannot downgrade newly purchased access or a replacement credential.

Without renewed access at expiry, on signed revocation or on sign-out, the background applies the shared all-profile downgrade: Full Feed → Top Row, Scrollable Top Row → off, custom playlist → Watch Later, limits above 500 → 500. Cache, synced source metadata and unrelated preferences are preserved. Paid preferences are not automatically restored later. Background settings writes verify current signed access before accepting paid values, preventing a stale UI save from undoing downgrade. See [ADR 0008](decisions.md#0008-plus-downgrade-reuses-playlist-source-separation).

## Dev testing and server follow-up

Use the installed development or testing extension for the real browser identity flow. Configure the API origin, public key paths and exact browser callback as described in [account setup](extension-identity.md). Enable identity, access, offer/checkout and payment processing on the test service.

Existing server APIs support this account/trial/access flow; no registration or Restore endpoint is needed. Outstanding server work:

1. The current contract covers Failed creation and Completed/Expired payment outcomes. The service bounds Pending/Unknown creation; only server-confirmed Failed/Expired permits explicit replacement. GET status/access read server-known facts, not a fresh provider check. The client's eight-second preparation budget does not infer server failure or provider expiry. External failure/retry acceptance against the current service remains pending.
2. Production key provisioning, signing-key rollout and deployment acceptance remain server release work.
3. Configure the server’s price catalog for the anonymous offer. To verify paused purchases with the test payment workflow still active, set `Billing__Checkout__AcceptNewPurchases=false` and restart the backend. The client requires an offer response with `checkoutAvailable`.

Local checks cover real .NET public-only receipt vectors, trial recovery, cancellation, stale-account replies, revocation ordering, expiry/outage, checkout-key replay, paid/manual accounts, all-profile downgrade and UI states. They do not establish external Google authorization, real Creem payment/webhook delivery, browser callback registration or worker termination behavior. Run Chrome/Firefox acceptance separately; the user completes Google authentication and test payment.
