# Plus maintainability implementation plan

**Goal:** A maintainer can open the owner of a Plus rule, read the full decision in one place, and change it without reconstructing the account worker, checkout protocol and Svelte lifecycle together.

**Starting point:** extension commit `372835d`. The [previous refactoring](plus-refactoring-plan.md) already extracted checkout and receipt verification and unified the paid-settings policy. This is the next implementation plan. [Plus integration](plus-integration.md) describes the product behavior to carry through the work.

## Work queue

Start at the first open slice. Each slice produces a working change through the real entry points and removes the implementation it supersedes. A subsequent agent should be able to resume from this table and the current code. When finishing a slice, record the resulting entry points, checks actually run and any outstanding acceptance in its row.

| Order | Deliverable | Status |
| --- | --- | --- |
| 1 | Buy, restart and payment check have readable worker workflows | Open — start here |
| 2 | Account ordering, access reconciliation and renewal each have one owner | Open — after 1 |
| 3 | Identity returns session results; the worker publishes one account snapshot | Open — after 2 |
| 4 | Live and preview consume a small UI contract; the panel derives its feedback | Open — after 3 |
| 5 | Purchase controls and the return-page lifecycle each have a visible home | Open — after 4 |

### Where a future change should land

| Example change | Intended owner |
| --- | --- |
| Change when Buy prompts for sign-in or continues an existing attempt | Purchase workflow in the worker |
| Change how a saved checkout key is replayed or a Ready URL is opened | Existing checkout module |
| Change what happens when sign-out arrives during a payment check | Account coordinator, alongside the other overlap rules |
| Change how signed access is verified or projected | Existing receipt verifier and entitlement module |
| Change what the worker does when verified access ends | Access reconciliation; profile defaults stay in the shared settings policy |
| Change the label or available actions for an expired payment link | Purchase section in the Plus UI |
| Change when the return page stops checking payment | Return-page lifecycle in options |

Use ordinary functions, discriminated unions and existing dependencies. Group a function with the rule it owns. A forwarding method, a new generic service base or a folder rename alone does not close a slice. The paths below identify today's files. The proposed symbol names describe their intended meaning and can follow local naming conventions.

## 1. Make the purchase path readable from its entry point

**Start in** [plusAccount.ts](../src/pages/background/plusAccount.ts), methods `handle`, `run` and `refresh`, and [plusCheckout.ts](../src/pages/background/plusCheckout.ts), function `continueCheckout`. Read the existing [worker scenarios](../src/pages/background/plusAccount.test.ts) for popup handoff, lost POST, completed checkout and explicit restart.

1. Route Buy and Restart to one named purchase workflow, e.g. `startOrContinuePurchase`. Route the passive checkout-status action to `checkSavedPayment`. Both go through the existing worker admission policy. Translate the IPC action at this boundary. Pass purchase intent only to code that needs it.
2. Write the purchase workflow in execution order: open the full page if requested → obtain or check the session → check access → decide whether to reuse, restart or skip the attempt → return the outcome. Keep the exception for a transient **initial trial activation** next to the purchase decision. A general access-read failure stops the purchase. Active paid/manual access skips creation; an already saved attempt can still be checked. Trial permits purchase.
3. Keep the durable checkout protocol inside `plusCheckout.ts`. Preserve the key before first POST, reuse it after an uncertain result, and require a verified terminal Failed/Expired status before explicit replacement. A passive check can replay a saved key with a missing attempt ID. It cannot generate a new key or open a payment tab.
4. Return the observed checkout outcome to the workflow. On Completed, the caller refreshes signed access with the identity of the attempt it just checked. Clear the continuation in the same conditional write as the verified access snapshot. A verification failure leaves the attempt recoverable. This makes the completion sequence visible and removes the callback from checkout into account orchestration.
5. Remove the purchase branches of the generic `run`, its mutable `stage` for these paths, and `confirmAccess` from checkout dependencies. Keep failure context at the failing operation so the worker can still distinguish a failed access check from a failed payment check. Use named dependencies when touching the ten-argument account constructor, including its factory and test setup.

**Readability acceptance:** An agent can answer “Can a trial user buy while initial activation is unavailable?” and “When does a completed attempt release its key?” by reading the two workflows. Neither answer requires tracing a callback that mutates its caller. The old implementation is removed in the same change.

**Verify:** Run `yarn test src/pages/background/plusAccount.test.ts`. Keep coverage for popup closure, paused sales with a saved attempt, restart after a lost reply, refund/Free after Completed and replacement of a session during a request. Run the cross-module checks below at handoff.

## 2. Separate command ordering, access effects and renewal

**Start in** [plusAccount.ts](../src/pages/background/plusAccount.ts), especially `handle`, `localState`, `runningState`, `accountUpdate`, `reconcileAccessLoss`, `planSessionRenewal` and the production factory. Reuse [plusEntitlement.ts](../src/pages/background/plusEntitlement.ts), [identity.ts](../src/pages/background/identity.ts) and [plusSettings.ts](../src/pages/background/plusSettings.ts).

1. Give the worker a single dispatch point for the remaining intents: read local account, read current account plus last feedback, sign in, sign out, refresh access and retry sign-out cleanup. Distinguish renewal and receipt-expiry triggers at the worker boundary. Each scenario calls identity/access operations by meaning. Delete the remaining generic `run(action, openFullView, source)` once its callers have moved.
2. Keep overlap policy together in the coordinator. Reads can observe a running operation. An expiry alarm waits and checks again. A renewal alarm can join the operation that maintains the deadline, but must follow a verify-only checkout read. Sign-out can wait behind a refresh or checkout-status read. Other overlapping user mutations return busy. Keep the current action, progress and notification bookkeeping on the lifetime of that operation. Keep latest feedback scoped to subject and attempt for the popup-to-tab handoff.
3. Give local projection and effectful reconciliation separate names and call sites. `readSavedReceipt` and `projectPlusAccess` already implement the essential read. Use the same decision for panel snapshots and `hasPlusAccess`. The latter runs from inside a [serialized settings write](../src/pages/background/sessionCoordinator.ts) and must complete without acquiring the profile queue or contacting the server.
4. Reconcile alarms and settings from the current decision inside worker ordering. Opening a panel after a real expiry still triggers reconciliation; a concurrent local read cannot apply an older receipt after a newer decision for the same token. Keep alarm/storage failures distinct from receipt-invalid failures. Remove the opaque `accessChanged(claims, downgrade)` callback and the `reconcile` boolean on the read method. The call site should reveal whether it projects a snapshot, schedules expiry or requests a profile reset.
5. Move renewal-deadline calculation out of the account workflow. Represent its existing three outcomes explicitly: retain the existing alarm, clear it or schedule it at a time. Keep retry timing and the existing Chrome alarm adapter together by responsibility. Preserve development-mode bypass, pending trial activation rules and explicit retry after failed sign-out cleanup.

**Readability acceptance:** The coordinator can be read as an admission policy and a list of intents. A developer can locate every path that resets paid settings from the reconciliation owner. Reading a snapshot has no hidden settings write. The session-renewal formula is understandable and testable without constructing a purchase.

**Verify:** Run the worker, identity and downgrade tests. Cover a late local read of an expired trial after a paid refresh for the same token, an alarm scheduling failure with valid access, and initial reconciliation after genuine expiry. Keep authoritative command/shortcut access checks and the all-profile reset covered. Move existing renewal or overlap cases beside the extracted owner where that improves navigation.

## 3. Give identity, account snapshots and action feedback distinct types

**Start in** [laterfeedAuth.ts](../src/shared/laterfeedAuth.ts), [laterfeedPlus.ts](../src/shared/laterfeedPlus.ts), [identity.ts](../src/pages/background/identity.ts) and the account worker. Find all consumers with `rg -n 'LaterFeedAuthResult|LaterFeedAuthState|IdentityResult' src`.

1. Define an internal identity result containing the identity operation outcome, session display data when available, and renewal information where applicable. Replace identity's inheritance from the public account reply. Use distinct internal names for reading a cached account and checking/renewing a session online.
2. Assemble the public snapshot in one worker projection. A known snapshot includes configuration, public account or null, required `LaterFeedPlusState`, and worker activity expressed as idle or running with progress. Reuse the existing discriminated access type and checkout statuses. A missing snapshot after a transport or storage failure is distinct from verified Free.
3. Model latest action feedback separately from the snapshot. Its type must express cancellation, identity failure, and a successful sign-in with a later access/checkout failure. Re-reading feedback must combine it with **current** verified access. An error for an old subject or attempt cannot overwrite the current one. Keep the feedback transient.
4. Change producers and consumers together: [background dispatcher](../src/pages/background/background.ts), live store, [IdentityPanel](../src/pages/options/plus/IdentityPanel.svelte), its [isolated preview](../src/pages/options/preview/identity.ts), and affected mocks. Handle the readiness/version rejection that can occur before the account handler. Remove obsolete optional fields and the UI fallback that interprets absent Plus data as Free. Use typed fixture builders or `satisfies` for normal replies.

**Readability acceptance:** The type tells a caller whether a snapshot exists. Given one, access is always present. Identity code does not import the public Plus reply. Showing an active trial alongside a failed checkout requires no reconstruction of independent optional errors. The sender validation, IPC command names and persisted session/receipt formats can all be reused.

**Verify:** Typecheck every consumer. Run worker, dispatcher, identity, live-store and IdentityPanel tests. Check cold popup, second window reading during sign-in, cancellation, expired session with a valid receipt and failed follow-up checkout read with previously verified access.

## 4. Reduce synchronized UI state and narrow consumers

**Start in** [plus.svelte.ts](../src/pages/options/plus/plus.svelte.ts), [flow.ts](../src/pages/options/plus/flow.ts), [preview.svelte.ts](../src/pages/options/plus/preview.svelte.ts) and [App.svelte](../src/pages/options/App.svelte).

1. Apply the worker snapshot in one place. Derive access, trial end, checkout and service activity from it. Keep the in-flight **local** IPC request distinct from a **worker** operation observed from another panel. The page still owns the button that initiated an action. Each value has a different lifetime.
2. Replace the three synchronized feedback fields `cancelled`, `lastError` and rendered `error` with one representation from which the message, accessibility role and retry action are derived. Preserve local errors such as a browser failing to open a tab, silent revalidation with a valid receipt, and offer availability independently of account feedback.
3. Replace opaque call combinations such as `run(action, { checkCheckout, silent })` with named panel intents for visiting Plus, manually checking access/payment and checking a payment return. Share the actual send/apply implementation. Preserve the visible verified access between the two reads. Retain the pending-update mechanism for a completion signal arriving during local IPC.
4. Give settings sections a narrow context view for readiness, eligibility and opening Plus. Rename generic `request()` to describe its navigation. Live and preview can expose the same object through narrower types. Keep the four paid setting rules in the existing [policy](../src/shared/plusSettings.ts). Derive preview checkout-status validation from the shared local list.

**Readability acceptance:** A settings editor can be understood without learning checkout recovery. A cancellation or a failed cleanup has one UI source from which text, role and next action follow. Fake preview storage and real account storage still have separate owners.

**Verify:** Run live/preview store, settings-flow and page tests plus `yarn check:svelte`. Inspect the real rendered components with trial plus unfinished payment, expired session plus active access, sign-out cleanup retry and a second panel observing progress. Check that a manual status read remains reachable if the final worker notification is missed.

## 5. Organize the page around what a user sees and does

**Start in** [PlusPage.svelte](../src/pages/options/plus/PlusPage.svelte), its [page tests](../src/pages/options/plus/PlusPage.test.ts), the live/preview flows and [UI studio](ui-studio.md).

1. Give the purchase section one owner for checkout status text and actions (continue, check, restart, support). Keep the status cases next to their controls. Extract a purchase component if it lets the parent read as access summary, purchase, feedback and footer. Use a typed display decision where conditions are shared. Keep DOM and focus handling at the component that owns the control.
2. Move the bounded **return-page** check out of the page's general mount block into a lifecycle function with an explicit disposer. It owns the deadline, sequential reads, visibility stop and cleanup. Ordinary Plus entry performs its one revalidation. Preview entry retains its chosen scenario. The worker's separate preparation budget belongs to checkout. Wire the live/preview lifecycle at their composition point, then remove the product page's `isPreview` branch for network activity.
3. Remove repeated checkout-status groupings across the markup and store when the same presentation decision now has an owner. Leave local concerns such as copy feedback and delayed button progress near their elements. Move relevant tests with the behaviors; retain integrated popup handoff and worker restart cases.
4. Update [architecture](architecture.md) and [Plus integration](plus-integration.md) wherever their owner names or flows changed. Mark implemented slices with their entry points and verification. Keep the previous implementation record linked separately.

**Readability acceptance:** To change the expired-payment CTA, edit the purchase section. To change the payment-return stop rule, edit its lifecycle function. Neither change requires editing account admission or receipt code. The page outline shows the structure of the UI without embedding a polling protocol.

**Verify:** Check popup and full surfaces, keyboard/focus restoration, loading and delayed progress, ready/unknown/expired checkout, paused sales with an existing attempt, and return-page hide/unmount. Follow [UI studio guidance](ui-studio.md) and the owner's current computer-use permissions. Identify any installed-browser acceptance still outstanding for popup closure, real sign-in or payment return.

## Handoff and final review

Use the repository's Node version and Yarn Classic. During implementation run the relevant existing tests and lint edited source. Run `yarn verify` for a completed handoff that changes shared contracts or cross-module behavior. Use `yarn check:svelte` and rendered checks for UI work. Record actual results in the work queue. Product invariants and test commands are supporting evidence; the architectural review is a separate check:

- Trace Buy from the worker dispatch. Point to the single decision for trial versus an existing purchase, and to the one place that confirms access after Completed.
- Trace a paid settings write. Identify the local authorization read and, separately, the only path that can apply an all-profile downgrade.
- Starting from an open panel, identify the owner of the verified snapshot, last action feedback, worker progress and focused control.
- For each extraction, identify the old branch, optional field, callback or duplicate decision that was deleted. If the same decision still has to be understood in both places, finish consolidating it before marking that slice complete.
