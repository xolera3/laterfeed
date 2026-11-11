import { getContext, setContext } from 'svelte';
import type { PlusOfferState } from './offer';
import type { LaterFeedPlusState } from '../../../shared/laterfeedPlus';
import type { LaterFeedAccountProgress } from '../../../shared/laterfeedAuth';

type PlusPhase = 'offer' | 'checkout' | 'complete' | 'unavailable' | 'ended';

/** Shared UI contract; the studio owns simulated access and persistence separately. */
export interface PlusFlow {
  readonly isPreview: boolean;
  readonly access: 'free' | 'purchased' | 'trial';
  readonly hasAccess: boolean;
  readonly canUseFullFeed: boolean;
  readonly canUseHorizontalTopRow: boolean;
  readonly canUsePlaylist: boolean;
  readonly canUseLargeSync: boolean;
  readonly account: { email: string | null } | null;
  readonly busy: boolean;
  readonly initialized: boolean;
  readonly cancelled: boolean;
  readonly serviceBusy: boolean;
  readonly progress: LaterFeedAccountProgress | null;
  readonly configured: boolean;
  readonly trialEndsAt: string | null;
  readonly checkoutStatus: LaterFeedPlusState['checkout'];
  readonly phase: PlusPhase;
  readonly error: string;
  readonly offerState: PlusOfferState;
  loadOffer(): Promise<void>;
  request(): void;
  checkout(surface: 'popup' | 'full'): Promise<void>;
  openFullView(): void;
  initialize(): Promise<void>;
  setupAccessListener(): () => void;
  signIn(): Promise<void>;
  signOut(): Promise<void>;
  refreshAccess(): Promise<void>;
  retry(surface: 'popup' | 'full'): Promise<void>;
  loadCheckout(): Promise<void>;
  restartCheckout(surface: 'popup' | 'full'): Promise<void>;
}

const PLUS_CONTEXT = Symbol('plus');

export function setPlusContext(flow: PlusFlow): void {
  setContext(PLUS_CONTEXT, flow);
}

export function getPlusContext(): PlusFlow | undefined {
  return getContext<PlusFlow | undefined>(PLUS_CONTEXT);
}
