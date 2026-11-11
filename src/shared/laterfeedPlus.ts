import * as v from 'valibot';

const uuid = v.pipe(v.string(), v.uuid());
const timestamp = v.pipe(v.string(), v.isoTimestamp());
const versionNumber = v.pipe(v.number(), v.safeInteger(), v.minValue(1));
export const AccessSnapshotSchema = v.object({
  subjectId: uuid,
  entitlementId: v.nullable(uuid),
  version: v.nullable(v.object({ epoch: versionNumber, revision: versionNumber })),
  plan: v.picklist(['free', 'plus']),
  state: v.picklist(['none', 'active', 'revoked']),
  reason: v.picklist(['entitled', 'no_entitlement', 'trial_expired', 'purchase_refunded', 'operator_revoked']),
  basis: v.array(v.picklist(['trial', 'paid', 'manual'])),
  checkedAt: timestamp,
  trial: v.object({ eligible: v.boolean(), startedAt: v.nullable(timestamp), endsAt: v.nullable(timestamp), policyRevision: v.nullable(v.string()) }),
  receipt: v.nullable(v.string()),
});
export type AccessSnapshot = v.InferOutput<typeof AccessSnapshotSchema>;

export const CheckoutStatusSchema = v.pipe(v.object({
  attemptId: uuid,
  state: v.picklist(['Pending', 'Unknown', 'Ready', 'Failed']),
  offer: v.object({ group: v.string(), amountMinor: v.pipe(v.number(), v.safeInteger(), v.minValue(1)), currency: v.literal('USD') }),
  checkoutUrl: v.nullable(v.pipe(v.string(), v.url())),
  paymentOutcome: v.picklist(['Unconfirmed', 'Completed', 'Expired']),
}), v.check(status => (status.state === 'Ready' && status.paymentOutcome === 'Unconfirmed')
  ? status.checkoutUrl !== null : status.checkoutUrl === null, 'Checkout URL does not match payment state'));

/** Stored with the session: each field has a restart recovery consumer. */
export const PlusSessionSchema = v.object({
  activationPending: v.boolean(),
  snapshot: v.nullable(AccessSnapshotSchema),
  checkout: v.nullable(v.object({ key: v.string(), attemptId: v.nullable(uuid) })),
});
export type PlusSession = v.InferOutput<typeof PlusSessionSchema>;

/** Extension-owned UI state. Neither credentials nor signed receipts leave the worker. */
export interface LaterFeedPlusState {
  access: 'free' | 'trial' | 'purchased';
  trialEndsAt: string | null;
  ended: boolean;
  error: 'unconfigured' | 'unavailable' | 'invalid-response' | 'rate-limited' | 'signed-out' | 'checkout' | 'checkout-unavailable' | 'checkout-timeout' | 'checkout-rejected' | 'settings-reset' | null;
  checkout: 'none' | 'saved' | 'pending' | 'unknown' | 'ready' | 'failed' | 'expired' | 'completed';
}

export const EMPTY_PLUS_STATE: LaterFeedPlusState = { access: 'free', trialEndsAt: null, ended: false, error: null, checkout: 'none' };
