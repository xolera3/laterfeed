import type { LaterFeedPlusState } from './laterfeedPlus';
/** Public identity IPC state. The stored bearer is never included in UI/bridge replies. */
export interface LaterFeedAuthState {
  configured: boolean;
  account: { subjectId: string; expiresAt: string; email: string | null } | null;
  busy: boolean;
  plus?: LaterFeedPlusState;
}

export type LaterFeedAuthAction = 'LATERFEED_AUTH_STATE' | 'LATERFEED_SIGN_IN' | 'LATERFEED_SIGN_OUT';
export type LaterFeedAuthError = 'unconfigured' | 'busy' | 'cancelled' | 'invalid-response' | 'expired' | 'rejected' | 'rate-limited' | 'unavailable' | 'storage' | 'failed';
export type LaterFeedAuthResult =
  | { ok: true; state: LaterFeedAuthState }
  | { ok: false; error: LaterFeedAuthError; state?: LaterFeedAuthState };

export const LATERFEED_AUTH_CHANGED_KEY = 'laterfeedAuthChanged';
