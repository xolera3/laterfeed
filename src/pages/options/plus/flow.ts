import { getContext, setContext } from 'svelte';
import * as v from 'valibot';
import { AppSettingsSchema } from '../../../shared/schemas';
import type { PlusOfferState } from './offer';
import type { LaterFeedPlusState } from '../../../shared/laterfeedPlus';

export const PendingPlusChangeSchema = v.variant('key', [
  v.object({ key: v.literal('displayMode'), value: v.literal('full-feed'), previous: AppSettingsSchema.entries.displayMode }),
  v.object({ key: v.literal('horizontalTopRow'), value: v.literal(true), previous: v.boolean() }),
  v.object({ key: v.literal('playlistId'), value: v.string(), previous: v.string() }),
  v.object({ key: v.literal('maxVideos'), value: AppSettingsSchema.entries.maxVideos, previous: v.number() }),
]);

export type PendingPlusChange = v.InferOutput<typeof PendingPlusChangeSchema>;
type PlusServicePhase = 'offer' | 'checkout';
type PlusPhase = PlusServicePhase | 'complete' | 'unavailable' | 'ended';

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
  readonly configured: boolean;
  readonly trialEndsAt: string | null;
  readonly checkoutStatus: LaterFeedPlusState['checkout'];
  readonly phase: PlusPhase;
  readonly pending: { accountId: string; change: PendingPlusChange } | null;
  readonly error: string;
  readonly offerState: PlusOfferState;
  loadOffer(): Promise<void>;
  request(change?: PendingPlusChange): void;
  setPhase(phase: PlusPhase): void;
  startService(phase: 'checkout', surface: 'popup' | 'full'): void;
  openFullView(phase: PlusServicePhase): void;
  initialize(): Promise<void>;
  setupAccessListener(): () => void;
  signIn(): Promise<void>;
  signOut(): Promise<void>;
  refreshAccess(): Promise<void>;
  continueSelection(): boolean;
}

const PLUS_CONTEXT = Symbol('plus');

export function setPlusContext(flow: PlusFlow): void {
  setContext(PLUS_CONTEXT, flow);
}

export function getPlusContext(): PlusFlow | undefined {
  return getContext<PlusFlow | undefined>(PLUS_CONTEXT);
}
