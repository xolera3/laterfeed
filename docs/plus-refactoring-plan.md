# Plus access and checkout refactoring plan

For the next implementation work, use the [Plus maintainability plan](plus-maintainability-plan.md).

This plan records the 2026-12-02 review and the acceptance criteria for its implementation. The fixes and client refactoring are implemented. The [Plus integration guide](plus-integration.md) describes the current behavior, and [ADR 0008](decisions.md#0008-plus-downgrade-reuses-playlist-source-separation) defines the settings downgrade policy.

## What owns each decision

| Question | Owner and lifetime |
| --- | --- |
| Does this account have Plus? | Backend `AccessDecision` evaluates paid sources, manual grants and trial at the time of the read. The worker verifies the resulting receipt for the subject and evaluates its expiry locally. An expired session can coexist with a valid receipt. |
| What happened to this payment? | The checkout attempt owns link preparation. The payment ledger supplies the financial outcome. Completion can include a refund. Keep the saved key and attempt ID across worker restarts. |
| Can this installation use a paid setting now? | The worker checks the verified local decision when saving settings. Losing access applies the existing downgrade to all YouTube profiles and preserves the cache. |
| What should a panel display? | Read the current account and access. Add the observed checkout status for the current attempt, the worker's current activity, and feedback from the initiating action. Popup closure must allow the full page to receive that feedback. |

## Behavior before the fixes and regression criteria

1. **Keep a completed attempt recoverable until access verification succeeds.** The checkout workflow used to clear the continuation before reading access. If that read returned 503, a later Buy with another 503 could create a second payment page. The backend deduplicates on subject and key. The worker now keeps the existing continuation on failure and clears it in the same write as the verified decision, including a verified Free result after a refund. Only a temporary initial trial activation failure lets a purchase proceed before the access read succeeds.

   **Acceptance.** Return from checkout, receive `Completed`, fail access verification, restart the worker and retry. The same attempt remains recoverable and no second create or payment tab occurs. When verification recovers, the panel shows the verified access. An eligible first-time buyer can still proceed during a temporary trial activation failure.

2. **Agree on the time-driven transition at a single access revision.** After a full refund during trial, the backend can issue a fallback trial receipt. When that trial ends, the existing refund fact produces a signed revocation at the same revision. The previous comparator rejected it and blocked later refresh and purchase actions. The [receipt comparator](../src/shared/plusAccess.ts) now permits the one-way transition for the same subject, entitlement and version when the revocation was issued at or after the signed trial end.

   **Acceptance.** Add a backend contract case for both sides of the trial deadline and a matching extension regression. The revocation is accepted, the former trial cannot replace it, and an explicit new purchase can proceed. Keep ordinary trial expiry with its unsigned Free response and existing rollback checks covered.

3. **Publish current access separately from action feedback.** After a paid receipt expired offline, the worker rejected paid settings writes while `LATERFEED_ACCOUNT_UPDATE` could still return a cached `purchased` result. The update now computes local access and includes the earlier action outcome separately for popup-to-full-page handoff. The expiry alarm notifies open panels, and each panel receives the cached receipt deadline so it can also expire access locally.

   **Acceptance.** With two panels and an offline expiry, both panels converge to Free and the worker rejects a paid setting. The popup-to-full-page handoff still shows checkout failures and cancellations. A valid cached receipt continues to work through a service outage until its deadline.

## Simplify the implementation in vertical slices

| Order | Change | Completion criterion |
| --- | --- | --- |
| 1 | Apply the three fixes independently at their current entry points. Add a regression for each observed sequence. | Each fix has a small behavioral diff that can be reviewed and verified on its own. |
| 2 | Keep `LaterFeedAccount` as the worker entry point and owner of operation ordering. Move receipt selection and effective-access calculation together. Move checkout read, continue and explicit restart together. Keep the identity service responsible for credentials and renewal. Keep expiry scheduling, notifications and settings writes outside the pure access calculation. | A reader can trace sign-in → trial and payment return → verified access from the entry point. Evaluating a paid settings write cannot enqueue another operation on the settings queue it already holds. |
| 3 | Give the public worker reply an explicit access value and a separate action outcome. Carry deadline and ended information only for the applicable access variants. Keep checkout independent of access. Have the live and studio controllers provide the same display inputs to the page. Keep studio scenario selection private to the preview. | The page can display trial alongside an unfinished purchase. It needs no knowledge of preview-only phases. The store no longer infers that access ended by comparing the current account to a previous screen. |
| 4 | Co-locate the four paid setting rules and their Free defaults in [the settings policy](../src/shared/plusSettings.ts). Reuse it for worker write checks and all-profile downgrade. The UI can use a single access selector while all four capabilities have identical eligibility. | Changing a paid threshold updates write authorization, downgrade and the corresponding settings UI from one policy. Unrelated preferences and cached videos survive downgrade. |

Use the existing session document, checkout identifiers and worker serialization for these changes. The HTTP shapes, ledger schema and payment processing can support them. Keep browser-local presentation state such as focus, delayed spinners and the initiating button with the page. Keep the offer's sales availability independent from account access and from recovery of an existing checkout.

After a sign-out cleanup failure, the open panel can retry the local reset with `LATERFEED_RETRY_SETTINGS_RESET`. The worker skips that reset if a replacement session exists. Installed Chrome and Firefox acceptance for real sign-in and payment return remains part of [Plus integration](plus-integration.md#dev-testing-and-server-follow-up).
