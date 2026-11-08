# Plus Integration Plan

Status: public offer loading and UI implemented; access/activation integration pending. The current live UI reads the anonymous offer but still uses activation/purchase/restore placeholders and grants no Plus access. The API below is available only in the configured Development/Testing service; it does not establish production availability.

This plan covers client behavior and public API dependencies. Sign-in setup and the existing session contract remain in [account integration](extension-identity.md). Existing Free fallback behavior is defined in [ADR 0008](decisions.md#0008-plus-downgrade-reuses-playlist-source-separation).

## Accepted offer and trial flow

- Plus includes Full Feed, Scrollable Top Row, custom playlists and Full Sync limits above 500. A one-time purchase includes all future features; show that promise beside the purchase price.
- Selecting a paid feature opens the contextual Plus offer without changing that setting.
- Before sign-in, show the included features, current one-time purchase price and trial duration. Trial is the primary action; direct purchase and restoration are secondary actions. Free remains usable without a LaterFeed account.
- Explain that trial requires Google sign-in, requires no payment card, creates no automatic charge and ends with a return to Free unless Plus has been purchased. Use the duration returned by the service rather than a hardcoded label.
- Every successful explicit Google sign-in continues with one authenticated trial POST. There is no separate trial intent, auth mode, account-creation screen or activation confirmation. The offer's primary action explains that signing in starts the available trial automatically.
- Trial availability follows the LaterFeed account, not installation history. An account without a used trial or current paid/manual access receives trial on sign-in. An already used/active trial keeps its original dates; a paid/manual account keeps its existing access without consuming trial.
- Reading the offer and ordinary existing-session restoration do not start trial. Opening the account panel may resume an explicitly recorded unfinished post-sign-in activation. When restoration or purchase requires Google sign-in, it uses the same automatic post-sign-in trial operation before continuing its original action.
- Before authentication, eligibility is unknown. Explain that trial is available once per account; do not promise every returning account a new period.
- Existing paid/manual access is restored without consuming trial. An active trial retains its original end; an expired/used trial does not restart. A successful activation shows the actual end date and returns to the requested feature. Unrelated paid preferences are not enabled automatically.
- Buying Plus remains available during trial. A purchase action continues to checkout after sign-in/trial processing; receiving trial is not a reason to divert it to a trial-only success screen. Once paid access is confirmed, trial expiry must not downgrade it.

## Available public API

| Operation | Client use |
| --- | --- |
| Anonymous `GET /v1/checkouts/offer` | Read `{group, plan: "plus", billingType: "one_time", amountMinor, currency: "USD", trialDurationDays}` before sign-in. This does not reserve the price or describe personal eligibility. |
| Existing `/v1/auth/attempts` and `/v1/auth/exchange` | Obtain the LaterFeed session. The current contract has no trial intent or automatic activation semantics. |
| Authenticated `POST /v1/trial`, JSON `{}` | Start or recover the same trial and receive the current access snapshot. Existing paid/manual access is returned without consuming trial. No preceding access GET is required to protect an existing purchase. |
| Authenticated `GET /v1/access` | Restore/check access without starting trial. |
| Authenticated `POST /v1/checkouts`, JSON `{idempotencyKey}` | Begin a separate purchase. Repeat the same key after an uncertain response; `Ready` and a checkout return URL do not prove payment or Plus access. |

The access snapshot contains `subjectId`, nullable `entitlementId`/`version`, `plan`, `state`, `reason`, `basis`, `checkedAt`, trial eligibility/dates/policy revision and nullable `receipt`. Local Plus requires verification of the signed receipt, not a positive JSON flag. Current receipt trust is development-only: ES256, type `laterfeed-access+jwt`, issuer `urn:laterfeed:access:development`, audience `laterfeed-extension:development`, schema version `1` and an explicitly trusted public JWK. Active receipts have an expiry; revoked receipts are a separate signed tombstone shape without `exp`.

Keep the raw signed receipt and reject a response for a previous session subject. For the same subject/entitlement, an older `(epoch, revision)` must not replace a newer decision; a revoked decision must not be replaced by an older active receipt. Account orchestration, receipt persistence/validation and expiry handling must be complete before replacing the closed access boundary.

## Automatic trial after sign-in

The background owns one sign-in workflow: finish authentication, save the session, call `POST /v1/trial` once and verify the returned access snapshot/receipt. The current trial endpoint already handles new, active, expired and paid/manual accounts, so the client needs no eligibility preflight GET or new auth parameter. The UI displays one progress state without another activation click. The extra network request is accepted; do not extend the server auth contract to remove it. A live background operation owns continuation independently of popup lifetime.

Initiate activation from explicit sign-in completion, not a generic session/storage-change listener or access refresh. Preserve the caller's requested next action, such as purchase or restoration, in the running operation. This is navigation/workflow context, not a separate trial activation mode. Unfinished browser authorization still keeps PKCE/state only in memory; the recovery below starts after a valid session is obtained.

### Minimal activation recovery

- Save the session and a pending-activation marker together in the same stored record before the first trial request. The marker belongs to that session/origin, carries no Plus authority and is never enough to grant access. Classify the storage change before implementation and preserve the marker in every session writer.
- On a network timeout or known transient service failure, make at most one automatic retry after a short delay. The same trial POST is idempotent. Surface rate limiting, invalid responses/signatures and authentication failures rather than repeatedly retrying them.
- Clear the marker only after validating and saving the resulting access state/receipt, including a valid paid/manual or already-used-trial outcome. A failure before clearing it safely leaves another idempotent recovery attempt possible.
- If the worker stops or both attempts fail, retain the marker. Resume when the account panel is next opened or the user explicitly retries, using the saved session. Coalesce overlapping recovery requests for that session; a stale completion must not update a replacement session. A saved session without the marker performs ordinary read-only restoration.
- Sign-out removes the marker with its session. An invalid/expired session requires explicit sign-in; it must not trigger an automatic Google window. A lost exchange response before any session is saved remains an interrupted sign-in, not a recoverable trial request.

This slice has no dedicated retry alarm, persistent attempt counter or background retry schedule. Recovery can wait until the next account-panel visit; it is not guaranteed to finish while the UI remains closed. This is the selected simplicity tradeoff. The one marker has a concrete consumer and survives worker/browser restart without persisting unfinished browser authorization.

Authentication and access outcomes remain distinct. Once the session is saved, a trial request or receipt verification failure does not undo sign-in, delete the credential or report that Google sign-in failed. Show that the account is signed in but access could not be activated/verified, with an explicit retry that does not reopen Google. Trial state is not a purchase restriction; checkout has its own session and service requirements.

Sign-in cancellation before the trial request does not consume trial. After a committed trial request, a timeout, signing failure or lost response can leave an active trial even though the UI has no receipt yet. Show a recoverable technical error; do not promise that every failed request leaves trial unused, grant temporary access or restart the period. The trial POST is idempotent and can safely recover the same period.

## Implementation sequence

1. **Implemented:** offer loading and Valibot normalization at the API boundary (`plus/offer.ts`). The real Plus page renders USD price/duration, loading, unavailable, rate-limited and retry states. Requests omit cookies/bearer, reject redirects, use a 20-second deadline and do not automatically retry. Overlapping reads in one live controller share the request. No local price replaces service failure. The isolated studio has example terms and linked loading/unavailable scenarios; Retry restores the example offer without network access. Trial activation stays visibly disabled until the receipt workflow is connected. Offer and access are separately enabled routes: dev/test integration needs both enabled. A trial-only deployment would need a separately available public offer before this full offer screen could work.
2. Implement background-owned access/receipt handling, automatic post-sign-in trial processing and minimal pending-activation recovery above. Validate new optional persisted receipt/recovery data at its loading boundary and classify compatibility before changing storage. Keep bearer credentials and signed documents out of page bridges and public UI replies; expose only the UI state it needs. Compare supported JOSE libraries before selecting the verification dependency.
3. Wire the primary sign-in/trial action and restoration to the shared sign-in workflow. Restoration with an existing session remains a read-only access check. Cover active paid/manual, new/active/expired trial, cancellation, popup closure, account changes, delayed responses and recovery after uncertain activation. Preserve a requested setting with its profile/previous-value checks; access alone does not authorize applying a stale choice.
4. Integrate the verified access boundary, expiry recheck and the existing all-profile Free downgrade policy at background settings/load boundaries. Preserve cache and unrelated settings. No automatic grace or temporary Plus on technical failure.
5. Connect the secondary purchase action. Keep it available throughout trial and continue the purchase path after automatic trial processing. A generic `hasAccess`/`isPlus` guard must not reject checkout: trial is Plus access but not a purchase. Read current access before offering a redundant purchase; the current checkout API has no active-access guard. Any future duplicate-purchase guard must distinguish paid/manual access from trial and preserve replay of an already accepted checkout key. Confirmed paid access supersedes trial, including delayed trial responses and later trial expiry. The public offer is not a price reservation; the actual purchase total is shown before payment confirmation.

This flow supersedes the earlier explicit-trial-intent trigger. No server runtime/auth schema change is required: identity still creates only a session, and the client invokes the existing trial endpoint automatically after sign-in. The server's D03 and extension handoff wording must be aligned with this trigger; identity-only API calls and access GET remain side-effect-free with respect to trial. Separating public offer availability from test checkout configuration and enforcing a paid/manual purchase guard are follow-up server decisions only if the corresponding deployment/purchase guarantees are required. Neither may block purchases during trial.

## Acceptance

- The offer shows current price and trial terms without authentication; unavailable service produces an honest retry state.
- Every successful explicit sign-in attempts trial activation without another confirmation, regardless of the entry point. Existing-session restoration does not initiate activation unless a pending post-sign-in operation is recorded. Authentication cancellation before that request cannot consume trial.
- Cancelling sign-in cannot start trial; repeated activation, account/browser changes and response loss cannot create another period or extend the first.
- Paid/manual access is not replaced by trial. Active/expired trial results use the original dates. A stale result cannot apply access or settings to a different account/profile.
- Trial activation/verification failure preserves successful sign-in and allows retry with the saved session. No automatic grace or new Google window is created by a technical failure.
- A worker/browser restart between session save and activation completion leaves recovery available on the next account-panel visit. Response loss and interruption while saving the result do not restart the trial or clear its pending marker prematurely. One failed recovery invocation makes at most one automatic transient retry and does not create a periodic task.
- Starting trial never cancels a requested purchase or hides the buy action. A user can buy immediately, during trial or after expiry. Confirmed paid access survives trial expiry and rejects stale trial decisions.
- A valid receipt grants only its signed access until expiry; invalid/unknown-key documents and technical failures do not create access. Higher signed revocation versions survive stale responses and reopening.
- Studio and automated checks cover the flow independently of installed credentials. Actual Chrome/Firefox auth, signature verification, popup/worker lifecycle and offline/expiry behavior require separate browser evidence before release.
