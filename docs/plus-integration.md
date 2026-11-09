# Plus integration

Status (2026-11-09): the extension now connects the real Google sign-in, automatic trial, signed access and checkout APIs. Browser acceptance against the configured service remains pending. The server contract currently uses Development/Testing trust and Creem Test Mode; this is not production deployment acceptance.

## User flow

- One stable Plus page describes the four paid capabilities. Entry from a setting does not change its heading, feature order or highlighting. No setting draft is saved. After obtaining access, the user returns with the back arrow and chooses the setting again.
- Continue with Google handles new and returning accounts. After successful authentication, the worker calls the idempotent trial endpoint. Eligible accounts get their trial; existing paid/manual access is returned without consuming trial. There is no separate Restore button or registration screen.
- Opening a saved account checks existing access. It starts trial only when a successful sign-in left a pending activation marker. Sign out revokes the session and returns settings to Free; choosing another Google account happens on the next explicit sign-in.
- The anonymous offer supplies the price and trial duration before sign-in. All future features are included in the one-time purchase; this appears once beside the price. Trial needs no card and creates no automatic charge. Free needs no account.
- Buying remains available during trial and after it ends. The worker owns sign-in → activation → checkout, independently of popup lifetime. A temporary trial-service failure does not prevent an authenticated checkout. Known active paid/manual access avoids a redundant new purchase.
- Checkout preparation and a payment return URL do not grant access. After paying, Check payment reads signed access from the service. Reopening the Plus page also checks it automatically.

## Client-consumed API

| Operation | Purpose |
| --- | --- |
| Anonymous `GET /v1/checkouts/offer` | Current one-time price and trial duration; no price reservation or personal eligibility. |
| `/v1/auth/attempts`, `/exchange`, `/session` | Existing Google/browser identity contract; see [account integration](extension-identity.md). |
| Authenticated `POST /v1/trial`, JSON `{}` | Start/recover one trial or obtain existing paid/manual access. |
| Authenticated `GET /v1/access` | Read access without starting trial. |
| Authenticated `POST /v1/checkouts`, JSON `{idempotencyKey}` | Accept a purchase attempt. Replay the same key after an uncertain response. |
| Authenticated `GET /v1/checkouts/{attemptId}` | Read the owned attempt and its server-returned checkout URL. |

Raw API responses are normalized with Valibot. Requests omit cookies, reject redirects, use the fixed build-configured origin and a 20-second deadline. The background accepts these messages only from its actual options/popup URL, never a YouTube content script or page bridge. Public replies contain account display data and access/payment status, never bearer credentials or receipts.

## Workflow and persistence

`background/identity.ts` owns browser authorization and session lifecycle. `background/plusAccount.ts` owns account/access/checkout orchestration and serializes overlapping operations. `options/plus/plus.svelte.ts` renders worker outcomes and owns only the displayed account/operation and navigation state.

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

The checkout key is persisted before POST. After response loss/restart, the same key is replayed; after an attempt ID is obtained, its GET is used. Pending/Unknown need an explicit recheck through the purchase action; no repair/polling loop or automatically generated second purchase is added. A ready URL must be HTTPS and comes from the authenticated API. A confirmed paid decision clears the completed local checkout continuation.

## Signed access and expiry

`shared/plusAccess.ts` uses JOSE for ES256 signature verification and Valibot for the signed claims. The build explicitly trusts one public P-256 JWK supplied through `LATERFEED_RECEIPT_PUBLIC_JWK`; remote URLs/embedded keys never establish trust. The development protocol is `laterfeed-access+jwt`, issuer `urn:laterfeed:access:development`, audience `laterfeed-extension:development`, schema `1`.

The signed subject must match the stored session, and signed decision/version/basis must match the API snapshot. An active receipt requires an expiry; a revoked tombstone has no expiry and no Plus basis. Stored receipts are cryptographically checked again when used. Expired signatures remain verifiable for version comparison but never grant access. Higher `(epoch, revision)` wins; equal-version refreshes cannot change the decision or extend trial. A signed tombstone is retained and cannot be replaced by unsigned Free or an older active reply.

A valid receipt remains usable through a technical service outage until its signed expiry, including when the stored session needs renewed authentication. No technical error creates access or extends that expiry. The independent `laterfeed-plus-expiry` alarm performs a bounded online recheck; worker startup restores the check/deadline. Sync disable/logout clears only sync alarms. The open UI also respects the trial deadline locally.

Without renewed access at expiry, on signed revocation or on sign-out, the background applies the shared all-profile downgrade: Full Feed → Top Row, Scrollable Top Row → off, custom playlist → Watch Later, limits above 500 → 500. Cache, synced source metadata and unrelated preferences are preserved. Paid preferences are not automatically restored later. Background settings writes verify current signed access before accepting paid values, preventing a stale UI save from undoing downgrade. See [ADR 0008](decisions.md#0008-plus-downgrade-reuses-playlist-source-separation).

## Dev testing and server follow-up

Use the installed dev extension for the real browser identity flow; localhost studio has no `chrome.identity` and stays isolated for design scenarios. Configure the API origin, public JWK path and exact browser callback as described in [account setup](extension-identity.md). Do not embed a private signing key or production credential. Enable identity, access, offer/checkout and payment processing on the test service.

Existing server APIs support this account/trial/access flow; no registration or Restore endpoint is needed. Outstanding server work:

1. Expose checkout payment lifecycle/expiry beyond `Pending`, `Unknown`, `Ready`, so the UI can distinguish expired/cancelled/completed payment sessions and offer an explicit new attempt when appropriate. The saved local key/attempt proves a requested or accepted attempt, not that its payment session remains usable. Unresolved no-ID Unknown attempts also need an explicit server recovery outcome; the client must not invent a TTL or automatically discard their key. Until then, the client preserves/rechecks the existing attempt and uses access GET as the authority for purchased Plus.
2. Production signing trust, key rotation/recovery and deployment acceptance remain separate server release work. Current development issuer/audience must not be reused as production trust.
3. If anonymous offer availability is needed while test checkout is disabled, separate those route switches. The current deployment must enable checkout for this offer screen.

Local checks cover real .NET public-only receipt vectors, trial recovery, cancellation, stale-account replies, revocation ordering, expiry/outage, checkout-key replay, paid/manual accounts, all-profile downgrade and UI states. They do not establish external Google authorization, real Creem payment/webhook delivery, browser callback registration or worker termination behavior. Run Chrome/Firefox acceptance separately; the user completes Google authentication and test payment.
