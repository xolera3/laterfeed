import { describe, expect, it, vi } from 'vitest';
import { loadPlusOffer } from './offer';

const offer = {
  group: 'tier2', plan: 'plus', billingType: 'one_time', amountMinor: 1234,
  currency: 'USD', trialDurationDays: 14,
};

describe('public Plus offer boundary', () => {
  it('loads and normalizes the anonymous offer without credentials or a price reservation', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ ...offer, futureField: true }));
    expect(await loadPlusOffer('https://api.example.test', request)).toEqual({ status: 'ready', offer });
    expect(request).toHaveBeenCalledExactlyOnceWith('https://api.example.test/v1/checkouts/offer', {
      method: 'GET', credentials: 'omit', redirect: 'error', cache: 'no-store', signal: expect.any(AbortSignal),
    });
  });

  it('does not make a request in an unconfigured build', async () => {
    const request = vi.fn<typeof fetch>();
    expect(await loadPlusOffer(null, request)).toEqual({ status: 'unavailable', reason: 'unconfigured' });
    expect(request).not.toHaveBeenCalled();
  });

  it.each([
    { plan: 'free' }, { billingType: 'subscription' }, { currency: 'EUR' },
    { amountMinor: 1.5 }, { amountMinor: 0 }, { amountMinor: Number.MAX_SAFE_INTEGER + 1 },
    { trialDurationDays: 0 }, { trialDurationDays: 2.5 }, { trialDurationDays: undefined }, { group: '' },
  ])('rejects invalid service terms: %j', async invalid => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ ...offer, ...invalid }));
    expect(await loadPlusOffer('https://api.example.test', request))
      .toEqual({ status: 'unavailable', reason: 'invalid-response' });
  });

  it('rejects malformed JSON without a fallback price', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(new Response('<html>Unavailable</html>'));
    expect(await loadPlusOffer('https://api.example.test', request))
      .toEqual({ status: 'unavailable', reason: 'invalid-response' });
  });

  it.each([429, 503, 404])('surfaces HTTP %s without automatic retries', async status => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status }));
    expect(await loadPlusOffer('https://api.example.test', request))
      .toEqual({ status: 'unavailable', reason: status === 429 ? 'rate-limited' : 'unavailable' });
    expect(request).toHaveBeenCalledOnce();
  });

  it.each(['TypeError', 'TimeoutError'])('surfaces %s without invented terms or automatic retry', async name => {
    const request = vi.fn<typeof fetch>().mockRejectedValue(new DOMException('Request failed', name));
    expect(await loadPlusOffer('https://api.example.test', request))
      .toEqual({ status: 'unavailable', reason: 'unavailable' });
    expect(request).toHaveBeenCalledOnce();
  });
});
