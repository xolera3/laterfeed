import type { LaterFeedApi, PlusOffer } from '../../../shared/laterfeedApi';

export type PlusOfferState = { checkoutPaused?: true } & (
  | { status: 'loading' }
  | { status: 'ready'; offer: Omit<PlusOffer, 'checkoutAvailable'> }
  | { status: 'unavailable'; reason: 'offline' | 'unavailable' | 'rate-limited' | 'invalid-response' });

/** Map the anonymous API outcome to presentation state; never invent offer terms. */
export async function loadPlusOffer(api: Pick<LaterFeedApi, 'getOffer'>): Promise<Exclude<PlusOfferState, { status: 'loading' }>> {
  const result = await api.getOffer();
  if (result.ok) {
    const { checkoutAvailable, ...offer } = result.value;
    return { status: 'ready', offer, checkoutPaused: checkoutAvailable ? undefined : true };
  }
  const kind = result.error.kind;
  return { status: 'unavailable', reason: kind === 'offline' || kind === 'rate-limited' || kind === 'invalid-response' ? kind : 'unavailable' };
}
