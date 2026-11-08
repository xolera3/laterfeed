import { getContext, setContext } from 'svelte';
import * as v from 'valibot';
import { AppSettingsSchema } from '../../../shared/schemas';
import type { PlusOfferState } from './offer';

export const PlusFeatureSchema = v.picklist(['displayMode', 'horizontalTopRow', 'playlistId', 'maxVideos']);
export const PlusServicePhaseSchema = v.picklist(['offer', 'checkout', 'restore']);
export const PendingPlusChangeSchema = v.variant('key', [
  v.object({ key: v.literal('displayMode'), value: v.literal('full-feed'), previous: AppSettingsSchema.entries.displayMode }),
  v.object({ key: v.literal('horizontalTopRow'), value: v.literal(true), previous: v.boolean() }),
  v.object({ key: v.literal('playlistId'), value: v.string(), previous: v.string() }),
  v.object({ key: v.literal('maxVideos'), value: AppSettingsSchema.entries.maxVideos, previous: v.number() }),
]);

export type PendingPlusChange = v.InferOutput<typeof PendingPlusChangeSchema>;
type PlusFeature = v.InferOutput<typeof PlusFeatureSchema> | null;
type PlusServicePhase = v.InferOutput<typeof PlusServicePhaseSchema>;
type PlusPhase = PlusServicePhase | 'complete' | 'unavailable' | 'not-found' | 'ended';

/** Shared UI contract; the studio owns simulated access and persistence separately. */
export interface PlusFlow {
  readonly isPreview: boolean;
  readonly access: 'free' | 'purchased' | 'trial';
  readonly hasAccess: boolean;
  readonly canUseFullFeed: boolean;
  readonly canUseHorizontalTopRow: boolean;
  readonly canUsePlaylist: boolean;
  readonly canUseLargeSync: boolean;
  readonly feature: PlusFeature;
  readonly phase: PlusPhase;
  readonly pending: { accountId: string; change: PendingPlusChange } | null;
  readonly error: string;
  readonly offerState: PlusOfferState;
  loadOffer(): Promise<void>;
  request(change?: PendingPlusChange, feature?: PlusFeature): void;
  setPhase(phase: PlusPhase): void;
  startService(phase: 'checkout' | 'restore', surface: 'popup' | 'full'): void;
  openFullView(phase: PlusServicePhase): void;
  continueSelection(): boolean;
}

const PLUS_CONTEXT = Symbol('plus');

export function setPlusContext(flow: PlusFlow): void {
  setContext(PLUS_CONTEXT, flow);
}

export function getPlusContext(): PlusFlow | undefined {
  return getContext<PlusFlow | undefined>(PLUS_CONTEXT);
}
