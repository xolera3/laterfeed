import { describe, expect, it, vi } from 'vitest';
import { loadPlusOffer } from './offer';
import type { ApiError, LaterFeedApi } from '../../../shared/laterfeedApi';
const offer = { group: 'tier2', plan: 'plus', billingType: 'one_time', amountMinor: 1234, currency: 'USD', trialDurationDays: 14 } as const;
describe('Plus offer presentation', () => {
  it('renders API terms without a fallback price or trial duration', async () => {
    const getOffer = vi.fn<LaterFeedApi['getOffer']>().mockResolvedValue({ ok: true, value: offer });
    expect(await loadPlusOffer({ getOffer })).toEqual({ status: 'ready', offer });
    expect(getOffer).toHaveBeenCalledOnce();
  });

  it('keeps the offer unavailable in an unconfigured build', async () => {
    expect(await loadPlusOffer(null)).toEqual({ status: 'unavailable', reason: 'unconfigured' });
  });

  it.each<ApiError>([
    { kind: 'offline' }, { kind: 'network' }, { kind: 'timeout' }, { kind: 'server', status: 503 },
    { kind: 'rejected', status: 404 }, { kind: 'unauthorized', status: 401 },
    { kind: 'rate-limited', status: 429 }, { kind: 'invalid-response' },
  ])('maps $kind without retrying', async (error) => {
    const getOffer = vi.fn<LaterFeedApi['getOffer']>().mockResolvedValue({ ok: false, error });
    expect(await loadPlusOffer({ getOffer })).toEqual({ status: 'unavailable',
      reason: error.kind === 'offline' || error.kind === 'rate-limited' || error.kind === 'invalid-response' ? error.kind : 'unavailable' });
    expect(getOffer).toHaveBeenCalledOnce();
  });
});
