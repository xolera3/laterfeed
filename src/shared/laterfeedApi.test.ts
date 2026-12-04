import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LaterFeedApi, type CheckoutStatus } from './laterfeedApi';
import type { AccessSnapshot } from './laterfeedPlus';
import vectors from './fixtures/access-vectors.json';
import { logger } from './logger';
const origin = 'https://api.example.test';
const token = 'private-bearer';
const attemptId = '253a0f76-ae95-4c19-b903-02b2463e5a11';
const request = vi.fn<typeof fetch>();
const api = new LaterFeedApi(origin, request);
const session = { accessToken: token, subjectId: vectors.subjectId, expiresAt: '2027-01-01T00:00:00Z', renewAfter: 180, account: { email: 'alex@example.com' } };
const offer = { group: 'tier2', plan: 'plus', billingType: 'one_time', amountMinor: 1234, currency: 'USD', trialDurationDays: 14, checkoutAvailable: true };
const checkout: CheckoutStatus = { attemptId, state: 'Ready', paymentOutcome: 'Unconfirmed',
  offer: { group: 'tier2', amountMinor: 1234, currency: 'USD' }, checkoutUrl: 'https://www.creem.io/test/payment' };
const snapshot: AccessSnapshot = {
  subjectId: vectors.subjectId, entitlementId: vectors.entitlementId, version: { epoch: 1, revision: 1 },
  plan: 'plus', state: 'active', reason: 'entitled', basis: ['trial'], receipt: vectors.receipt,
  checkedAt: new Date(vectors.verifyAt * 1000).toISOString(),
  trial: { eligible: false, startedAt: null, endsAt: new Date(vectors.expiresAt * 1000).toISOString(), policyRevision: 'test' },
};
beforeEach(() => request.mockReset());
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
describe('LaterFeed HTTP and DTO boundary', () => {
  it('reports the schema issues in an invalid session without logging its field values', async () => {
    const warning = vi.spyOn(logger, 'warn').mockImplementation(() => {});
    request.mockResolvedValueOnce(Response.json({ ...session, expiresAt: token, renewAfter: session.account.email }));
    expect(await api.exchangeCode({ code: 'code', codeVerifier: 'verifier' })).toEqual({ ok: false, error: { kind: 'invalid-response' } });
    expect(warning).toHaveBeenCalledExactlyOnceWith('LaterFeed API response validation failed',
      'expiresAt: iso_timestamp, renewAfter: number (expected number)');
  });

  it('loads the anonymous offer without credentials and strips unknown response fields', async () => {
    request.mockResolvedValueOnce(Response.json({ ...offer, futureField: true }));
    expect(await api.getOffer()).toEqual({ ok: true, value: offer });
    expect(request).toHaveBeenCalledExactlyOnceWith(`${origin}/v1/checkouts/offer`, {
      method: 'GET', headers: {}, credentials: 'omit', redirect: 'error', cache: 'no-store', signal: expect.any(AbortSignal),
    });
  });

  it('loads the anonymous announcement with a short deadline and accepts an empty slot', async () => {
    const deadline = vi.spyOn(AbortSignal, 'timeout');
    const announcement = { id: 'sync-incident', title: 'Watch Later sync may fail', body: 'We are investigating.' };
    request.mockResolvedValueOnce(Response.json({ announcement: { ...announcement, extra: true } }));
    expect(await api.getAnnouncement()).toEqual({ ok: true, value: { announcement } });
    expect(request).toHaveBeenCalledExactlyOnceWith(`${origin}/v1/extension/announcement`, {
      method: 'GET', headers: {}, credentials: 'omit', redirect: 'error', cache: 'no-store', signal: expect.any(AbortSignal),
    });
    expect(deadline).toHaveBeenCalledWith(3_000);
    request.mockResolvedValueOnce(Response.json({ announcement: null }));
    expect(await api.getAnnouncement()).toEqual({ ok: true, value: { announcement: null } });
  });

  it.each([{}, { announcement: { id: ' ', title: 'Title', body: 'Body' } },
    { announcement: { id: 'sync-incident', title: 'Title', body: 'a'.repeat(241) } },
  ])('rejects invalid announcement payloads', async payload => {
    request.mockResolvedValueOnce(Response.json(payload));
    expect(await api.getAnnouncement()).toEqual({ ok: false, error: { kind: 'invalid-response' } });
  });

  it('loads anonymous remote config with browser HTTP caching and accepts null override', async () => {
    const deadline = vi.spyOn(AbortSignal, 'timeout');
    request.mockResolvedValueOnce(Response.json({ innertube: { clientVersion: ' 2.20260901.00.00 ', extra: true }, future: 1 }));
    expect(await api.getRemoteConfig()).toEqual({ ok: true, value: { innertube: { clientVersion: '2.20260901.00.00' } } });
    expect(request).toHaveBeenCalledExactlyOnceWith(`${origin}/v1/extension/config`, {
      method: 'GET', headers: {}, credentials: 'omit', redirect: 'error', cache: 'default', signal: expect.any(AbortSignal),
    });
    expect(deadline).toHaveBeenCalledWith(3_000);
    request.mockResolvedValueOnce(Response.json({ innertube: { clientVersion: null } }));
    expect(await api.getRemoteConfig({ cache: 'no-cache' })).toEqual({ ok: true, value: { innertube: { clientVersion: null } } });
    expect(request).toHaveBeenLastCalledWith(`${origin}/v1/extension/config`, {
      method: 'GET', headers: {}, credentials: 'omit', redirect: 'error', cache: 'no-cache', signal: expect.any(AbortSignal),
    });
  });

  it.each([
    {},
    { innertube: null },
    { innertube: {} },
    { innertube: { clientVersion: '' } },
    { innertube: { clientVersion: '   ' } },
    { innertube: { clientVersion: 'a'.repeat(65) } },
    { innertube: { clientVersion: '2.20260901\n00' } },
    { innertube: { clientVersion: 123 } },
  ])('rejects invalid remote config payloads: %j', async payload => {
    request.mockResolvedValueOnce(Response.json(payload));
    expect(await api.getRemoteConfig()).toEqual({ ok: false, error: { kind: 'invalid-response' } });
  });

  it('calls global fetch without binding it to the client', async () => {
    vi.stubGlobal('fetch', request);
    request.mockResolvedValueOnce(Response.json(offer));
    const client = new LaterFeedApi(origin);
    expect((await client.getOffer()).ok).toBe(true);
    expect(request.mock.contexts).not.toContain(client);
  });

  it('serializes the authentication handoff and accepts a nullable display email', async () => {
    const attempt = { authorizationUrl: `${origin}/v1/auth/google?attempt=one`, expiresAt: '2027-01-01T00:00:00Z' };
    request.mockResolvedValueOnce(Response.json(attempt)).mockResolvedValueOnce(Response.json({ ...session, account: { email: null } }));
    const input = { returnUri: 'https://extension.chromiumapp.org/', codeChallenge: 'challenge', clientState: 'state' };
    expect(await api.createAuthAttempt(input)).toEqual({ ok: true, value: attempt });
    expect(await api.exchangeCode({ code: 'handoff', codeVerifier: 'verifier' })).toEqual({ ok: true, value: { ...session, account: { email: null } } });
    expect(request.mock.calls.map(([url, init]) => [url, init?.body])).toEqual([
      [`${origin}/v1/auth/attempts`, JSON.stringify(input)],
      [`${origin}/v1/auth/exchange`, JSON.stringify({ code: 'handoff', codeVerifier: 'verifier' })],
    ]);
    for (const [, init] of request.mock.calls)
      expect(init).toMatchObject({ method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'omit', redirect: 'error' });
  });

  it('reads and revokes sessions using only the supplied bearer', async () => {
    request.mockResolvedValueOnce(Response.json({ subjectId: session.subjectId, account: session.account, renewAfter: session.renewAfter })).mockResolvedValueOnce(new Response(null, { status: 204 }));
    expect(await api.getSession(token)).toEqual({ ok: true, value: { subjectId: session.subjectId, account: session.account, renewAfter: session.renewAfter } });
    expect(await api.revokeSession(token)).toEqual({ ok: true, value: undefined });
    expect(request).toHaveBeenLastCalledWith(`${origin}/v1/auth/session`, expect.objectContaining({ method: 'DELETE', headers: { Authorization: `Bearer ${token}` } }));
  });

  it('renews with the current bearer and no body, reading the returned expiry and renewal window', async () => {
    request.mockResolvedValueOnce(Response.json({ expiresAt: session.expiresAt, renewAfter: 15, ignored: true }));
    expect(await api.renewSession(token)).toEqual({ ok: true, value: { expiresAt: session.expiresAt, renewAfter: 15 } });
    expect(request).toHaveBeenCalledExactlyOnceWith(`${origin}/v1/auth/session/renew`, expect.objectContaining({
      method: 'POST', headers: { Authorization: `Bearer ${token}` }, credentials: 'omit', redirect: 'error',
    }));
    expect(request.mock.calls[0]?.[1]?.body).toBeUndefined();
  });

  it('rejects malformed renewal expiry and reports unauthorized without retrying', async () => {
    request.mockResolvedValueOnce(Response.json({ expiresAt: 'invalid', renewAfter: 15 })).mockResolvedValueOnce(new Response(null, { status: 401 }));
    expect(await api.renewSession(token)).toEqual({ ok: false, error: { kind: 'invalid-response' } });
    expect(await api.renewSession(token)).toEqual({ ok: false, error: { kind: 'unauthorized', status: 401 } });
    expect(request).toHaveBeenCalledTimes(2);
  });

  it.each([undefined, 0, -1, 1.5, '15'])('rejects an invalid renewal window (%s)', async renewAfter => {
    request.mockResolvedValueOnce(Response.json({ ...session, renewAfter }));
    expect(await api.renewSession(token)).toEqual({ ok: false, error: { kind: 'invalid-response' } });
  });

  it('reads both Retry-After formats and ignores a malformed header', async () => {
    const now = Date.parse('2026-11-21T13:00:00Z');
    vi.spyOn(Date, 'now').mockReturnValue(now);
    for (const value of ['120', new Date(now + 120_000).toUTCString()]) {
      request.mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'Retry-After': value } }));
      expect(await api.renewSession(token)).toEqual({ ok: false, error: { kind: 'rate-limited', status: 429, retryAt: now + 120_000 } });
    }
    request.mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'Retry-After': '1.5' } }));
    expect(await api.renewSession(token)).toEqual({ ok: false, error: { kind: 'rate-limited', status: 429 } });
  });

  it('leaves unauthorized revocation interpretation to the service and rejects unexpected success statuses', async () => {
    request.mockResolvedValueOnce(new Response(null, { status: 401 })).mockResolvedValueOnce(Response.json({}));
    expect(await api.revokeSession(token)).toEqual({ ok: false, error: { kind: 'unauthorized', status: 401 } });
    expect(await api.revokeSession(token)).toEqual({ ok: false, error: { kind: 'invalid-response' } });
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('normalizes access and trial DTOs without persisting or interpreting receipts', async () => {
    request.mockImplementation(async () => Response.json(snapshot));
    expect(await api.getAccess(token)).toEqual({ ok: true, value: snapshot });
    expect(await api.activateTrial(token)).toEqual({ ok: true, value: snapshot });
    expect(request).toHaveBeenLastCalledWith(`${origin}/v1/trial`, expect.objectContaining({ method: 'POST', body: '{}',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, credentials: 'omit', cache: 'no-store', redirect: 'error' }));
  });

  it('creates one checkout using the supplied key and reads the server attempt', async () => {
    request.mockImplementation(async () => Response.json(checkout));
    expect(await api.createCheckout(token, 'stable-key', { timeoutMs: 8000, returnOrigin: 'moz-extension://test-installation/' })).toEqual({ ok: true, value: checkout });
    expect(await api.getCheckout(token, attemptId, { timeoutMs: 2000 })).toEqual({ ok: true, value: checkout });
    expect(request.mock.calls.map(([url, init]) => [url, init?.method ?? 'GET', init?.body])).toEqual([
      [`${origin}/v1/checkouts`, 'POST', JSON.stringify({ idempotencyKey: 'stable-key', returnOrigin: 'moz-extension://test-installation/' })],
      [`${origin}/v1/checkouts/${attemptId}`, 'GET', undefined],
    ]);
    for (const [, init] of request.mock.calls)
      expect(init).toMatchObject({ credentials: 'omit', redirect: 'error', cache: 'no-store', signal: expect.any(AbortSignal) });
  });

  it('recognizes the pause problem only on checkout creation', async () => {
    const paused = () => Response.json({ error: 'checkout_unavailable' }, {
      status: 503, headers: { 'Content-Type': 'application/problem+json; charset=utf-8' },
    });
    request.mockResolvedValueOnce(paused()).mockResolvedValueOnce(paused());
    expect(await api.createCheckout(token, 'stable-key', { timeoutMs: 8000, returnOrigin: 'chrome-extension://laterfeed/' })).toEqual({
      ok: false, error: { kind: 'checkout-paused', status: 503 },
    });
    expect(await api.getCheckout(token, attemptId, { timeoutMs: 8000 })).toEqual({ ok: false, error: { kind: 'server', status: 503 } });
  });

  it.each([
    ['{"error":"checkout_dependency_unavailable"}', 'application/problem+json'],
    ['{"error":"checkout_unavailable"}', 'application/json'],
    ['invalid JSON', 'application/problem+json'],
  ])('keeps an ambiguous checkout 503 as a server failure (%s)', async (body, contentType) => {
    request.mockResolvedValueOnce(new Response(body, { status: 503, headers: { 'Content-Type': contentType } }));
    expect(await api.createCheckout(token, 'stable-key', { timeoutMs: 8000, returnOrigin: 'chrome-extension://laterfeed/' })).toEqual({
      ok: false, error: { kind: 'server', status: 503 },
    });
  });

  it.each([
    { plan: 'free' }, { billingType: 'subscription' }, { currency: 'EUR' }, { amountMinor: 1.5 },
    { amountMinor: 0 }, { amountMinor: Number.MAX_SAFE_INTEGER + 1 }, { trialDurationDays: 0 },
    { trialDurationDays: 2.5 }, { trialDurationDays: undefined }, { group: '' },
    { checkoutAvailable: undefined }, { checkoutAvailable: 'false' },
  ])('rejects invalid offer terms: %j', async (invalid) => {
    request.mockResolvedValueOnce(Response.json({ ...offer, ...invalid }));
    expect(await api.getOffer()).toEqual({ ok: false, error: { kind: 'invalid-response' } });
  });

  it.each([undefined, null, {}, { email: 42 }])('rejects an invalid exchange account (%j)', async (account) => {
    request.mockResolvedValueOnce(Response.json({ ...session, account }));
    expect(await api.exchangeCode({ code: 'one', codeVerifier: 'verifier' })).toEqual({ ok: false, error: { kind: 'invalid-response' } });
  });

  it.each([{ subjectId: 'invalid' }, { account: { email: 42 } }, { account: undefined }])('rejects invalid session status (%j)', async (invalid) => {
    request.mockResolvedValueOnce(Response.json({ subjectId: session.subjectId, account: session.account, renewAfter: session.renewAfter, ...invalid }));
    expect(await api.getSession(token)).toEqual({ ok: false, error: { kind: 'invalid-response' } });
  });

  it.each([
    { state: 'Unsupported' }, { paymentOutcome: 'Unsupported' }, { attemptId: 'invalid' },
    { checkoutUrl: null }, { paymentOutcome: 'Expired' }, { state: 'Failed' },
    { checkoutUrl: 'http://www.creem.io/payment' }, { checkoutUrl: 'https://user:secret@www.creem.io/payment' },
    { checkoutUrl: 'not a URL' },
  ])('rejects invalid or unsafe checkout replies (%j)', async (invalid) => {
    request.mockResolvedValueOnce(Response.json({ ...checkout, ...invalid }));
    expect(await api.getCheckout(token, attemptId, { timeoutMs: 8000 })).toEqual({ ok: false, error: { kind: 'invalid-response' } });
  });

  it.each(['Pending', 'Unknown', 'Failed'] as const)('accepts %s without a checkout URL', async (state) => {
    request.mockResolvedValueOnce(Response.json({ ...checkout, state, checkoutUrl: null }));
    expect(await api.getCheckout(token, attemptId, { timeoutMs: 8000 })).toMatchObject({ ok: true, value: { state, checkoutUrl: null } });
  });

  it.each(['Completed', 'Expired'] as const)('accepts %s independently of dispatch state', async (paymentOutcome) => {
    request.mockResolvedValueOnce(Response.json({ ...checkout, paymentOutcome, checkoutUrl: null }));
    expect(await api.getCheckout(token, attemptId, { timeoutMs: 8000 })).toMatchObject({ ok: true, value: { paymentOutcome, checkoutUrl: null } });
  });

  it.each([[400, 'rejected'], [401, 'unauthorized'], [403, 'rejected'], [404, 'rejected'], [413, 'rejected'], [429, 'rate-limited'], [500, 'server'], [503, 'server']] as const)('classifies HTTP %s without reading its body or retrying', async (status, kind) => {
    const response = new Response('not JSON', { status });
    const json = vi.spyOn(response, 'json');
    request.mockResolvedValueOnce(response);
    expect(await api.createCheckout(token, 'saved-key', { timeoutMs: 8000, returnOrigin: 'moz-extension://test-installation/' })).toEqual({ ok: false, error: { kind, status } });
    expect(json).not.toHaveBeenCalled();
    expect(request).toHaveBeenCalledOnce();
  });

  it.each(['fetch', 'body'] as const)('classifies a network failure during %s without retrying', async (stage) => {
    const response = Response.json({});
    vi.spyOn(response, 'json').mockRejectedValueOnce(new TypeError('Network body interrupted'));
    if (stage === 'fetch')
      request.mockRejectedValueOnce(new TypeError('Network'));
    else
      request.mockResolvedValueOnce(response);
    expect(await api.activateTrial(token)).toEqual({ ok: false, error: { kind: 'network' } });
    expect(request).toHaveBeenCalledOnce();
  });

  it.each(['fetch', 'body'] as const)('classifies a %s failure as offline when navigator.onLine is false', async (stage) => {
    vi.stubGlobal('navigator', { onLine: false });
    const response = Response.json({});
    vi.spyOn(response, 'json').mockRejectedValueOnce(new TypeError('Failed to fetch'));
    if (stage === 'fetch')
      request.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    else
      request.mockResolvedValueOnce(response);
    expect(await api.getOffer()).toEqual({ ok: false, error: { kind: 'offline' } });
    vi.unstubAllGlobals();
  });

  it('keeps malformed JSON distinct from transport failure', async () => {
    request.mockResolvedValueOnce(new Response('<html>Unavailable</html>'));
    expect(await api.getOffer()).toEqual({ ok: false, error: { kind: 'invalid-response' } });
  });

  it.each(['fetch', 'body'] as const)('bounds %s consumption with the same request deadline', async (stage) => {
    vi.useFakeTimers();
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(delayMs => {
      const controller = new AbortController();
      setTimeout(() => controller.abort(), delayMs);
      return controller.signal;
    });
    request.mockImplementationOnce(async (_url, init) => {
      const stalled = () => new Promise<never>((_, reject) => { init?.signal?.addEventListener('abort', () => reject(new DOMException('Deadline', 'AbortError')), { once: true }); });
      if (stage === 'fetch')
        return stalled();
      const response = new Response(null);
      vi.spyOn(response, 'json').mockImplementation(stalled);
      return response;
    });
    const pending = api.createCheckout(token, 'stable-key', { timeoutMs: 8000, returnOrigin: 'moz-extension://test-installation/' });
    await vi.advanceTimersByTimeAsync(8000);
    expect(await pending).toEqual({ ok: false, error: { kind: 'timeout' } });
    expect(request).toHaveBeenCalledOnce();
  });
});
