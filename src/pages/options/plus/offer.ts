import type { LaterFeedApi, PlusOffer } from '../../../shared/laterfeedApi';

export type PlusOfferState =
  | { status: 'loading' }
  | { status: 'ready'; offer: PlusOffer }
  | { status: 'unavailable'; reason: 'unconfigured' | 'offline' | 'unavailable' | 'rate-limited' | 'invalid-response' };

/** Map the anonymous API outcome to presentation state; never invent offer terms. */
export async function loadPlusOffer(api: Pick<LaterFeedApi, 'getOffer'> | null): Promise<Exclude<PlusOfferState, { status: 'loading' }>> {
  if (!api) return { status: 'unavailable', reason: 'unconfigured' };
  const result = await api.getOffer();
  if (result.ok) return { status: 'ready', offer: result.value };
  const kind = result.error.kind;
  return { status: 'unavailable', reason: kind === 'offline' || kind === 'rate-limited' || kind === 'invalid-response' ? kind : 'unavailable' };
}
