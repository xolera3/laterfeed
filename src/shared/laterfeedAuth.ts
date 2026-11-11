import type { LaterFeedPlusState } from './laterfeedPlus';
import type { LaterFeedAccountAction } from './laterfeedMessages';
export type { LaterFeedAuthAction } from './laterfeedMessages';
/** Public identity IPC state. The stored bearer is never included in UI/bridge replies. */
export interface LaterFeedAuthState {
  configured: boolean;
  account: { subjectId: string; expiresAt: string; email: string | null } | null;
  busy: boolean;
  plus?: LaterFeedPlusState;
}

export type LaterFeedAuthError = 'unconfigured' | 'busy' | 'cancelled' | 'invalid-response' | 'expired' | 'rejected' | 'rate-limited' | 'unavailable' | 'storage' | 'failed';
export type LaterFeedAuthResult = (
  | { ok: true; state: LaterFeedAuthState }
  | { ok: false; error: LaterFeedAuthError; state?: LaterFeedAuthState }
) & { action?: LaterFeedAccountAction };

export const LATERFEED_AUTH_CHANGED_KEY = 'laterfeedAuthChanged';
