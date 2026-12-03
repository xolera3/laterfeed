import * as v from 'valibot';
import type { LaterFeedPlusState, PlusError } from './laterfeedPlus';
import type { LaterFeedAccountAction } from './laterfeedMessages';
export type { LaterFeedAuthAction } from './laterfeedMessages';

const AccountProgressSchema = v.picklist(['signing-in', 'signing-out', 'checking-access', 'preparing-payment', 'checking-payment']);
export type LaterFeedAccountProgress = v.InferOutput<typeof AccountProgressSchema>;
/** Transient change-event metadata, not a saved operation or recovery record. */
export const LaterFeedProgressSignalSchema = v.object({ progress: AccountProgressSchema });

/** The same session fields are normalized on exchange and at the storage boundary. */
export const LaterFeedSessionSchema = v.object({
  accessToken: v.pipe(v.string(), v.minLength(1), v.maxLength(4096)),
  expiresAt: v.pipe(v.string(), v.isoTimestamp()),
  renewAfter: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(2_147_483_647)),
  subjectId: v.pipe(v.string(), v.uuid()),
  account: v.object({ email: v.nullable(v.string()) }),
});
/** Public identity IPC state. The stored bearer is never included in UI/bridge replies. */
export interface LaterFeedAuthState {
  configured: boolean;
  account: { subjectId: string; expiresAt: string; email: string | null } | null;
  busy: boolean;
  progress?: LaterFeedAccountProgress;
  plus?: LaterFeedPlusState;
}

export type LaterFeedAuthError = 'unconfigured' | 'busy' | 'cancelled' | 'browser-authorization-failed' | 'invalid-response' | 'expired' | 'rejected' | 'rate-limited' | 'offline' | 'unavailable' | 'storage' | 'failed';
export type LaterFeedAuthResult = (
  | { ok: true; state: LaterFeedAuthState }
  | { ok: false; error: LaterFeedAuthError; state?: LaterFeedAuthState }
) & { action?: LaterFeedAccountAction; plusError?: PlusError; accessFailure?: boolean };

export const LATERFEED_AUTH_CHANGED_KEY = 'laterfeedAuthChanged';
