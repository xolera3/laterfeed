import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as v from 'valibot';
import vectors from '../../shared/fixtures/access-vectors.json';
import { ReceiptKeySchema } from '../../shared/plusAccess';
import type { AccessSnapshot } from '../../shared/laterfeedPlus';
import type { IdentitySession, IdentityStore } from './identityStore';
import { LaterFeedAccount } from './plusAccount';
import type { LaterFeedAuthAction, LaterFeedAuthResult } from '../../shared/laterfeedAuth';

const origin = 'https://api.example.test';
const key = v.parse(ReceiptKeySchema, vectors.publicJwk);
const checkedAt = new Date(vectors.verifyAt * 1000).toISOString();
const endsAt = new Date(vectors.expiresAt * 1000).toISOString();
let saved: IdentitySession | null;
let store: IdentityStore;
const request = vi.fn<typeof fetch>();
const open = vi.fn(async (_url: string) => {});
const changed = vi.fn(async () => {});
const notify = vi.fn(async () => {});
const openPage = vi.fn(async () => {});
const session = (): IdentitySession => ({ accessToken: 'private-bearer', subjectId: vectors.subjectId, expiresAt: '2027-01-01T00:00:00Z', account: { email: 'alex@example.com' } });
const identity = { handle: vi.fn<(action: LaterFeedAuthAction) => Promise<LaterFeedAuthResult>>() };
const snapshot = (basis: 'trial' | 'paid' | 'manual' | 'revoked' = 'trial'): AccessSnapshot => ({
  subjectId: vectors.subjectId, entitlementId: vectors.entitlementId,
  version: { epoch: 1, revision: basis === 'revoked' ? 2 : 1 },
  plan: basis === 'revoked' ? 'free' : 'plus', state: basis === 'revoked' ? 'revoked' : 'active',
  reason: basis === 'revoked' ? 'purchase_refunded' : 'entitled', basis: basis === 'revoked' ? [] : [basis],
  checkedAt,
  trial: { eligible: false, startedAt: checkedAt, endsAt, policyRevision: 'test' },
  receipt: basis === 'trial' ? vectors.receipt : basis === 'paid' ? vectors.paidReceipt : basis === 'manual' ? vectors.manualReceipt : vectors.revokedReceipt,
});
function account(): LaterFeedAccount { return new LaterFeedAccount(origin, key, store, identity, request, open, changed, notify, openPage); }

const attemptId = '253a0f76-ae95-4c19-b903-02b2463e5a11';
const continuation = { key: 'saved-purchase-key-123456', attemptId };
function checkoutStatus(paymentOutcome: 'Unconfirmed' | 'Completed' | 'Expired' = 'Unconfirmed', state: 'Pending' | 'Unknown' | 'Ready' | 'Failed' = 'Ready') {
  return { attemptId, state, paymentOutcome, offer: { group: 'test', amountMinor: 1000, currency: 'USD' },
    checkoutUrl: paymentOutcome === 'Unconfirmed' && state === 'Ready' ? 'https://www.creem.io/test/payment' : null };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(vectors.verifyAt * 1000));
  vi.clearAllMocks();
  saved = null;
  store = {
    load: async () => saved,
    save: async value => { saved = value; },
    updateAccountIfCurrent: async (token, value) => { if (saved?.accessToken === token) saved = { ...saved, account: value }; },
    removeIfCurrent: async token => { if (saved?.accessToken === token) saved = null; },
    updatePlusIfCurrent: async (token, plus) => {
      if (saved?.accessToken !== token) return false;
      saved = { ...saved, plus };
      return true;
    },
  };
  identity.handle.mockImplementation(async action => {
    if (action === 'LATERFEED_SIGN_IN') saved = { ...session(), plus: { activationPending: true, snapshot: null, checkout: null } };
    if (action === 'LATERFEED_SIGN_OUT') saved = null;
    return { ok: true, state: { configured: true, busy: false, account: saved ? { subjectId: saved.subjectId, expiresAt: saved.expiresAt, email: saved.account.email } : null } };
  });
  request.mockReset().mockImplementation(async () => Response.json(snapshot()));
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('live LaterFeed account workflow', () => {
  it.each(['LATERFEED_AUTH_STATE', 'LATERFEED_PLUS_REFRESH', 'LATERFEED_CHECKOUT_STATE', 'LATERFEED_ACCOUNT_UPDATE'] as const)(
    'leaves an anonymous installation unchanged on %s without attempting a downgrade', async action => {
      expect(await account().handle(action)).toMatchObject({ ok: true, state: {
        account: null, plus: { access: 'free', error: null, checkout: 'none' },
      } });
      expect(changed).not.toHaveBeenCalled();
      expect(request).not.toHaveBeenCalled();
      expect(saved).toBeNull();
    },
  );

  it('reports actual signed-out state when settings cleanup fails and retries only on explicit action', async () => {
    saved = { ...session(), plus: { activationPending: false, snapshot: snapshot(), checkout: null } };
    changed.mockRejectedValueOnce(new Error('storage unavailable'));
    const service = account();
    expect(await service.handle('LATERFEED_SIGN_OUT')).toMatchObject({ ok: true, state: {
      account: null, plus: { access: 'free', error: 'settings-reset' },
    } });
    expect(saved).toBeNull();
    expect(await service.handle('LATERFEED_AUTH_STATE')).toMatchObject({ ok: true, state: {
      account: null, plus: { access: 'free', error: null },
    } });
    expect(changed).toHaveBeenCalledOnce();
    expect(await service.handle('LATERFEED_SIGN_OUT')).toMatchObject({ ok: true, state: {
      account: null, plus: { access: 'free', error: null },
    } });
    expect(changed).toHaveBeenCalledTimes(2);
    expect(changed).toHaveBeenLastCalledWith(null, true);
  });

  it('still downgrades when verification removes a previously saved Plus session', async () => {
    saved = { ...session(), plus: { activationPending: false, snapshot: snapshot(), checkout: null } };
    identity.handle.mockImplementationOnce(async () => {
      saved = null;
      return { ok: true, state: { configured: true, account: null, busy: false } };
    });
    expect(await account().handle('LATERFEED_AUTH_STATE')).toMatchObject({ state: { account: null, plus: { access: 'free' } } });
    expect(changed).toHaveBeenCalledExactlyOnceWith(null, true);
    expect(notify).toHaveBeenCalledOnce();
  });

  it('publishes the latest checkout read instead of replaying an older ready result', async () => {
    saved = { ...session(), plus: { activationPending: false, snapshot: snapshot(), checkout: continuation } };
    request.mockImplementation(async url => Response.json(String(url).endsWith('/access') ? snapshot() : checkoutStatus()));
    const service = account();
    await service.handle('LATERFEED_CHECKOUT');
    request.mockResolvedValue(Response.json(checkoutStatus('Expired')));
    await service.handle('LATERFEED_CHECKOUT_STATE');
    const reads = request.mock.calls.length;
    expect(await service.handle('LATERFEED_ACCOUNT_UPDATE')).toMatchObject({
      action: 'LATERFEED_CHECKOUT_STATE', state: { plus: { checkout: 'expired' } },
    });
    expect(request).toHaveBeenCalledTimes(reads);
  });

  it.each(['failed', 'unavailable'])('preserves a %s purchase outcome through an unchanged account read', async outcome => {
    saved = { ...session(), plus: { activationPending: false, snapshot: snapshot(), checkout: continuation } };
    request.mockImplementation(async url => {
      if (String(url).endsWith('/access')) return Response.json(snapshot());
      if (outcome === 'unavailable') throw new TypeError('Offline');
      return Response.json(checkoutStatus('Unconfirmed', 'Failed'));
    });
    const service = account();
    await service.handle('LATERFEED_CHECKOUT');
    await service.handle('LATERFEED_AUTH_STATE');
    expect(await service.handle('LATERFEED_ACCOUNT_UPDATE')).toMatchObject({ action: 'LATERFEED_CHECKOUT', state: { plus: {
      checkout: outcome === 'failed' ? 'failed' : 'saved', error: outcome === 'failed' ? null : 'checkout-unavailable',
    } } });
  });

  it('notifies other panels when the access endpoint removes the saved session', async () => {
    saved = { ...session(), plus: { activationPending: false, snapshot: snapshot(), checkout: null } };
    request.mockResolvedValue(new Response(null, { status: 401 }));
    expect(await account().handle('LATERFEED_AUTH_STATE')).toMatchObject({
      state: { account: null, plus: { access: 'free', error: 'signed-out' } },
    });
    expect(changed).toHaveBeenCalledExactlyOnceWith(null, true);
    expect(notify).toHaveBeenCalledOnce();
  });

  it.each([false, true])('distinguishes an activation body transport failure from malformed JSON (%s)', async malformed => {
    const response = new Response(null);
    vi.spyOn(response, 'json').mockRejectedValue(malformed ? new SyntaxError('Malformed JSON') : new TypeError('Body interrupted'));
    request.mockResolvedValueOnce(response).mockResolvedValue(Response.json(snapshot()));
    expect(await account().handle('LATERFEED_SIGN_IN')).toMatchObject({ state: { plus: {
      access: malformed ? 'free' : 'trial', error: malformed ? 'invalid-response' : null,
    } } });
    expect(request).toHaveBeenCalledTimes(malformed ? 1 : 2);
  });

  it('opens a persistent Plus page before sign-in and continues the original purchase once', async () => {
    request.mockImplementation(async url => Response.json(String(url).endsWith('/trial') ? snapshot() : checkoutStatus()));
    const service = account();
    openPage.mockImplementationOnce(async () => {
      expect(identity.handle).not.toHaveBeenCalled();
      expect(await service.handle('LATERFEED_AUTH_STATE')).toMatchObject({ state: { busy: true } });
    });
    expect(await service.handle('LATERFEED_CHECKOUT', true)).toMatchObject({ state: { plus: { checkout: 'ready' } } });
    expect(openPage).toHaveBeenCalledOnce();
    expect(identity.handle).toHaveBeenCalledExactlyOnceWith('LATERFEED_SIGN_IN');
    expect(open).toHaveBeenCalledOnce();
    expect(request.mock.calls.filter(([, init]) => init?.method === 'POST' && init.body !== '{}')).toHaveLength(1);
    expect(await service.handle('LATERFEED_ACCOUNT_UPDATE')).toMatchObject({
      action: 'LATERFEED_CHECKOUT', state: { plus: { checkout: 'ready' } },
    });
    expect(identity.handle).toHaveBeenCalledOnce();
  });

  it('does not start authentication or payment if the full page cannot open', async () => {
    openPage.mockRejectedValueOnce(new Error('tab unavailable'));
    expect(await account().handle('LATERFEED_CHECKOUT', true)).toMatchObject({ state: { plus: { error: 'checkout' } } });
    expect(identity.handle).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
    expect(saved).toBeNull();
  });

  it.each([200, 503])('waits for an ongoing access check before signing out, including a failed read (%s)', async status => {
    saved = { ...session(), plus: { activationPending: false, snapshot: snapshot(), checkout: null } };
    let finish: ((response: Response) => void) | undefined;
    request.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const service = account();
    const refresh = service.handle('LATERFEED_PLUS_REFRESH');
    await vi.waitFor(() => expect(request).toHaveBeenCalledOnce());
    const logout = service.handle('LATERFEED_SIGN_OUT');
    expect(identity.handle).not.toHaveBeenCalledWith('LATERFEED_SIGN_OUT');
    finish?.(status === 200 ? Response.json(snapshot()) : new Response(null, { status }));
    await refresh;
    expect(await logout).toMatchObject({ ok: true, state: { account: null, plus: { access: 'free' } } });
    expect(saved).toBeNull();
    expect(changed).toHaveBeenLastCalledWith(null, true);
  });

  it.each(['Pending', 'Unknown', 'Ready', 'Failed'] as const)('reads a saved %s attempt after reopening without opening a tab or creating a purchase', async state => {
    saved = { ...session(), plus: { activationPending: false, snapshot: snapshot(), checkout: continuation } };
    request.mockResolvedValue(Response.json(checkoutStatus('Unconfirmed', state)));
    expect(await account().handle('LATERFEED_CHECKOUT_STATE')).toMatchObject({ state: { plus: { checkout: state.toLowerCase(), error: null } } });
    expect(request).toHaveBeenCalledExactlyOnceWith(`${origin}/v1/checkouts/${attemptId}`, expect.not.objectContaining({ method: 'POST' }));
    expect(open).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it('recovers an unknown POST result with the persisted key without opening payment', async () => {
    saved = { ...session(), plus: { activationPending: false, snapshot: snapshot(), checkout: { ...continuation, attemptId: null } } };
    request.mockResolvedValue(Response.json(checkoutStatus()));
    await account().handle('LATERFEED_CHECKOUT_STATE');
    expect(request).toHaveBeenCalledExactlyOnceWith(`${origin}/v1/checkouts`, expect.objectContaining({ method: 'POST', body: JSON.stringify({ idempotencyKey: continuation.key }) }));
    expect(saved?.plus?.checkout).toEqual(continuation);
    expect(open).not.toHaveBeenCalled();
  });

  it('keeps an expired attempt until an explicit restart, then persists a new key before POST', async () => {
    saved = { ...session(), plus: { activationPending: false, snapshot: snapshot(), checkout: continuation } };
    request.mockImplementation(async (url, init) => {
      if (String(url).endsWith('/access')) return Response.json(snapshot());
      if (init?.method === 'POST') {
        expect(saved?.plus?.checkout?.attemptId).toBeNull();
        expect(saved?.plus?.checkout?.key).not.toBe(continuation.key);
        expect(JSON.parse(String(init.body))).toEqual({ idempotencyKey: saved?.plus?.checkout?.key });
        return Response.json({ ...checkoutStatus(), attemptId: '353a0f76-ae95-4c19-b903-02b2463e5a11' });
      }
      return Response.json(checkoutStatus('Expired'));
    });
    expect(await account().handle('LATERFEED_CHECKOUT')).toMatchObject({ state: { plus: { checkout: 'expired', error: null } } });
    expect(saved?.plus?.checkout).toEqual(continuation);
    expect(open).not.toHaveBeenCalled();
    expect(await account().handle('LATERFEED_CHECKOUT_RESTART')).toMatchObject({ state: { plus: { checkout: 'ready', error: null } } });
    expect(request.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
    expect(open).toHaveBeenCalledOnce();
  });

  it.each(['Unconfirmed', 'Completed'] as const)('refuses to replace a checkout that is now %s', async outcome => {
    saved = { ...session(), plus: { activationPending: false, snapshot: snapshot(), checkout: continuation } };
    request.mockImplementation(async url => Response.json(String(url).endsWith('/access') ? snapshot() : checkoutStatus(outcome)));
    await account().handle('LATERFEED_CHECKOUT_RESTART');
    expect(request.mock.calls.every(([, init]) => init?.method !== 'POST')).toBe(true);
    expect(open).not.toHaveBeenCalled();
  });

  it.each(['trial', 'paid', 'manual', 'revoked'] as const)('finishes a completed checkout and reads signed %s access without opening payment', async basis => {
    saved = { ...session(), plus: { activationPending: false, snapshot: null, checkout: continuation } };
    request.mockImplementation(async url => Response.json(String(url).endsWith('/access') ? snapshot(basis) : checkoutStatus('Completed')));
    expect(await account().handle('LATERFEED_CHECKOUT_STATE')).toMatchObject({ state: { plus: { checkout: 'completed', access: basis === 'trial' ? 'trial' : basis === 'revoked' ? 'free' : 'purchased', error: null } } });
    expect(saved?.plus?.checkout).toBeNull();
    expect(saved?.plus?.snapshot?.receipt).toBe(snapshot(basis).receipt);
    expect(open).not.toHaveBeenCalled();
  });

  it.each(['paid', 'manual'] as const)('reads account-wide %s access without treating it as completion of the saved checkout', async basis => {
    saved = { ...session(), plus: { activationPending: false, snapshot: null, checkout: continuation } };
    request.mockResolvedValue(Response.json(snapshot(basis)));
    expect(await account().handle('LATERFEED_AUTH_STATE')).toMatchObject({ state: { plus: { access: 'purchased' } } });
    expect(saved?.plus?.checkout).toEqual(continuation);
    expect(request).toHaveBeenCalledOnce();
  });

  it('never grants access from Completed when access verification is unavailable', async () => {
    saved = { ...session(), plus: { activationPending: false, snapshot: null, checkout: continuation } };
    request.mockImplementation(async url => String(url).endsWith('/access') ? new Response(null, { status: 503 }) : Response.json(checkoutStatus('Completed')));
    expect(await account().handle('LATERFEED_CHECKOUT_STATE')).toMatchObject({ state: { plus: { access: 'free', error: 'unavailable' } } });
    expect(saved?.plus?.checkout).toBeNull();
    expect(open).not.toHaveBeenCalled();
  });

  it('does not apply checkout status to a replacement session', async () => {
    saved = { ...session(), plus: { activationPending: false, snapshot: null, checkout: continuation } };
    request.mockImplementation(async () => {
      saved = { ...session(), accessToken: 'replacement' };
      return Response.json(checkoutStatus('Expired'));
    });
    expect(await account().handle('LATERFEED_CHECKOUT_STATE')).toMatchObject({ state: { plus: { error: 'signed-out' } } });
    expect(saved?.plus).toBeUndefined();
    expect(open).not.toHaveBeenCalled();
  });

  it.each([
    { ...checkoutStatus('Expired'), checkoutUrl: 'https://www.creem.io/test/payment' },
    { ...checkoutStatus(), paymentOutcome: 'Unsupported' },
    { ...checkoutStatus(), attemptId: '353a0f76-ae95-4c19-b903-02b2463e5a11' },
    { ...checkoutStatus(), checkoutUrl: 'http://www.creem.io/test/payment' },
  ])('rejects inconsistent or untrusted checkout replies without replacing the saved purchase', async status => {
    saved = { ...session(), plus: { activationPending: false, snapshot: null, checkout: continuation } };
    request.mockResolvedValue(Response.json(status));
    expect(await account().handle('LATERFEED_CHECKOUT_STATE')).toMatchObject({ state: { plus: { error: 'invalid-response' } } });
    expect(saved?.plus?.checkout).toEqual(continuation);
    expect(open).not.toHaveBeenCalled();
  });

  it('owns the whole purchase continuation from sign-in to checkout independently of the popup', async () => {
    vi.useFakeTimers();
    request.mockImplementation(async url => String(url).endsWith('/trial') ? Response.json(snapshot())
      : Response.json({ attemptId: '253a0f76-ae95-4c19-b903-02b2463e5a11', state: 'Pending', paymentOutcome: 'Unconfirmed', offer: { group: 'test', amountMinor: 1000, currency: 'USD' }, checkoutUrl: null }));
    const purchase = account().handle('LATERFEED_CHECKOUT');
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2));
    await vi.advanceTimersByTimeAsync(5_250);
    expect(await purchase).toMatchObject({ ok: true, state: { plus: { access: 'trial', checkout: 'pending' } } });
    expect(identity.handle).toHaveBeenCalledExactlyOnceWith('LATERFEED_SIGN_IN');
    expect(request.mock.calls.map(([url]) => String(url))).toEqual([
      `${origin}/v1/trial`, `${origin}/v1/checkouts`, ...Array.from({ length: 3 }, () => `${origin}/v1/checkouts/${attemptId}`),
    ]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(request).toHaveBeenCalledTimes(5);
    expect(open).not.toHaveBeenCalled();
  });

  it('opens payment as soon as preparation becomes ready and stops checking', async () => {
    vi.useFakeTimers();
    saved = { ...session(), plus: { activationPending: false, snapshot: snapshot(), checkout: null } };
    request.mockImplementation(async (url, init) => Response.json(String(url).endsWith('/access') ? snapshot()
      : init?.method === 'POST' ? checkoutStatus('Unconfirmed', 'Pending') : checkoutStatus()));
    const purchase = account().handle('LATERFEED_CHECKOUT');
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2));
    await vi.advanceTimersByTimeAsync(750);
    expect(await purchase).toMatchObject({ state: { plus: { checkout: 'ready' } } });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(request).toHaveBeenCalledTimes(3);
    expect(open).toHaveBeenCalledOnce();
  });

  it.each([400, 403, 404, 429, 503])('stops preparation checks on HTTP %s and keeps the attempt for an explicit retry', async status => {
    saved = { ...session(), plus: { activationPending: false, snapshot: snapshot(), checkout: null } };
    request.mockImplementation(async url => String(url).endsWith('/access') ? Response.json(snapshot()) : new Response(null, { status }));
    expect(await account().handle('LATERFEED_CHECKOUT')).toMatchObject({ state: { plus: {
      error: status === 429 ? 'rate-limited' : status < 500 ? 'checkout-rejected' : 'checkout-unavailable', checkout: 'saved',
    } } });
    expect(request).toHaveBeenCalledTimes(2);
    expect(saved?.plus?.checkout?.key).toBeTruthy();
    expect(open).not.toHaveBeenCalled();
  });

  it.each(['request', 'body'])('bounds a stalled checkout %s to eight seconds and keeps its key without automatically replaying POST', async stage => {
    vi.useFakeTimers();
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(delayMs => {
      const controller = new AbortController();
      setTimeout(() => controller.abort(), delayMs);
      return controller.signal;
    });
    saved = { ...session(), plus: { activationPending: false, snapshot: snapshot(), checkout: null } };
    request.mockImplementation(async (url, init) => {
      if (String(url).endsWith('/access')) return Response.json(snapshot());
      const stalled = () => new Promise<never>((_, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('deadline')), { once: true });
      });
      if (stage === 'request') return stalled();
      const response = new Response(null);
      vi.spyOn(response, 'json').mockImplementation(stalled);
      return response;
    });
    const purchase = account().handle('LATERFEED_CHECKOUT');
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2));
    await vi.advanceTimersByTimeAsync(8_000);
    expect(await purchase).toMatchObject({ state: { plus: { error: 'checkout-timeout', checkout: 'saved' } } });
    expect(saved?.plus?.checkout?.key).toBeTruthy();
    expect(saved?.plus?.checkout?.attemptId).toBeNull();
    expect(request).toHaveBeenCalledTimes(2);
    expect(open).not.toHaveBeenCalled();
  });

  it('replaces a Failed attempt only after explicit retry with a new persisted key', async () => {
    saved = { ...session(), plus: { activationPending: false, snapshot: snapshot(), checkout: continuation } };
    request.mockImplementation(async (url, init) => {
      if (String(url).endsWith('/access')) return Response.json(snapshot());
      if (init?.method !== 'POST') return Response.json(checkoutStatus('Unconfirmed', 'Failed'));
      expect(saved?.plus?.checkout?.key).not.toBe(continuation.key);
      return Response.json({ ...checkoutStatus(), attemptId: '353a0f76-ae95-4c19-b903-02b2463e5a11' });
    });
    const service = account();
    expect(await service.handle('LATERFEED_CHECKOUT')).toMatchObject({ state: { plus: { checkout: 'failed' } } });
    expect(saved?.plus?.checkout).toEqual(continuation);
    expect(open).not.toHaveBeenCalled();
    expect(await service.handle('LATERFEED_CHECKOUT_RESTART')).toMatchObject({ state: { plus: { checkout: 'ready' } } });
    expect(request.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
  });

  it('does not retry rate-limited trial activation', async () => {
    request.mockResolvedValue(new Response(null, { status: 429 }));
    expect(await account().handle('LATERFEED_SIGN_IN')).toMatchObject({ ok: true, state: { plus: { error: 'rate-limited' } } });
    expect(request).toHaveBeenCalledOnce();
    expect(saved?.plus?.activationPending).toBe(true);
  });
  it('starts trial after explicit sign-in, persists the signed result and returns no credentials', async () => {
    const result = await account().handle('LATERFEED_SIGN_IN');
    expect(result).toMatchObject({ ok: true, state: { plus: { access: 'trial', trialEndsAt: endsAt } } });
    expect(request).toHaveBeenCalledExactlyOnceWith(`${origin}/v1/trial`, expect.objectContaining({ method: 'POST', body: '{}', credentials: 'omit', redirect: 'error' }));
    expect(saved?.plus?.activationPending).toBe(false);
    expect(saved?.plus?.snapshot?.receipt).toBe(vectors.receipt);
    expect(JSON.stringify(result)).not.toContain('private-bearer');
    expect(JSON.stringify(result)).not.toContain(vectors.receipt);
  });

  it.each(['paid', 'manual'] as const)('gets existing %s access through the same sign-in without a Restore action', async basis => {
    request.mockResolvedValue(Response.json(snapshot(basis)));
    expect(await account().handle('LATERFEED_SIGN_IN')).toMatchObject({ ok: true, state: { plus: { access: 'purchased' } } });
    expect(request).toHaveBeenCalledOnce();
    expect(open).not.toHaveBeenCalled();
  });

  it('reads existing access without starting a trial or notifying other panels in a loop', async () => {
    saved = session();
    await account().handle('LATERFEED_AUTH_STATE');
    expect(request).toHaveBeenCalledExactlyOnceWith(`${origin}/v1/access`, expect.not.objectContaining({ method: 'POST' }));
    expect(notify).toHaveBeenCalledOnce();
    await account().handle('LATERFEED_AUTH_STATE');
    expect(notify).toHaveBeenCalledOnce();
  });

  it('retains successful sign-in and its activation marker after two transient failures, then recovers after restart', async () => {
    request.mockRejectedValue(new Error('offline'));
    expect(await account().handle('LATERFEED_SIGN_IN')).toMatchObject({ ok: true, state: { account: { email: 'alex@example.com' }, plus: { access: 'free', error: 'unavailable' } } });
    expect(request).toHaveBeenCalledTimes(2);
    expect(saved?.plus?.activationPending).toBe(true);
    request.mockResolvedValue(Response.json(snapshot()));
    expect(await account().handle('LATERFEED_AUTH_STATE')).toMatchObject({ ok: true, state: { plus: { access: 'trial' } } });
    expect(saved?.plus?.activationPending).toBe(false);
    expect(request.mock.calls.every(([url]) => String(url).endsWith('/trial'))).toBe(true);
  });

  it('rejects unsigned active access and retains the activation marker without transient retries', async () => {
    request.mockResolvedValue(Response.json({ ...snapshot(), receipt: null }));
    expect(await account().handle('LATERFEED_SIGN_IN')).toMatchObject({ ok: true, state: { plus: { access: 'free', error: 'invalid-response' } } });
    expect(request).toHaveBeenCalledOnce();
    expect(saved?.plus?.activationPending).toBe(true);
  });

  it('persists revocation and rejects an older signed active reply after reopening', async () => {
    saved = { ...session(), plus: { activationPending: false, snapshot: snapshot('revoked'), checkout: null } };
    expect(await account().handle('LATERFEED_PLUS_REFRESH')).toMatchObject({ ok: true, state: { plus: { access: 'free', error: 'invalid-response' } } });
    expect(saved?.plus?.snapshot?.receipt).toBe(vectors.revokedReceipt);
  });

  it('preserves a valid signed receipt through an outage, but downgrades at expiry', async () => {
    saved = { ...session(), plus: { activationPending: false, snapshot: snapshot(), checkout: null } };
    request.mockRejectedValue(new Error('offline'));
    expect(await account().handle('LATERFEED_PLUS_REFRESH')).toMatchObject({ ok: true, state: { plus: { access: 'trial', error: 'unavailable' } } });
    expect(changed).not.toHaveBeenCalled();
    vi.setSystemTime(new Date(vectors.expiresAt * 1000));
    expect(await account().handle('LATERFEED_PLUS_REFRESH')).toMatchObject({ ok: true, state: { plus: { access: 'free', ended: true } } });
    expect(changed).toHaveBeenCalledWith(expect.objectContaining({ state: 'active' }), true);
  });

  it('does not apply a delayed reply to a replacement session', async () => {
    saved = session();
    request.mockImplementation(async () => {
      saved = { ...session(), accessToken: 'replacement', subjectId: '253a0f76-ae95-4c19-b903-02b2463e5a11' };
      return Response.json(snapshot());
    });
    await account().handle('LATERFEED_PLUS_REFRESH');
    expect(saved?.accessToken).toBe('replacement');
    expect(saved?.plus).toBeUndefined();
    expect(changed).not.toHaveBeenCalled();
  });

  it('replays a saved checkout key after response loss and opens only a server-returned URL', async () => {
    saved = { ...session(), plus: { activationPending: false, snapshot: snapshot(), checkout: null } };
    const keys: unknown[] = [];
    request.mockImplementation(async (url, init) => {
      if (!String(url).endsWith('/checkouts')) return Response.json(snapshot());
      keys.push(JSON.parse(String(init?.body)));
      if (keys.length === 1) throw new Error('lost response');
      return Response.json({ attemptId: '253a0f76-ae95-4c19-b903-02b2463e5a11', state: 'Ready', paymentOutcome: 'Unconfirmed', offer: { group: 'test', amountMinor: 1000, currency: 'USD' }, checkoutUrl: 'https://www.creem.io/test/payment' });
    });
    await account().handle('LATERFEED_CHECKOUT');
    expect(saved?.plus?.checkout?.key).toBeTruthy();
    expect(open).not.toHaveBeenCalled();
    expect(await account().handle('LATERFEED_CHECKOUT')).toMatchObject({ ok: true, state: { plus: { access: 'trial', checkout: 'ready' } } });
    expect(keys[0]).toEqual(keys[1]);
    expect(open).toHaveBeenCalledExactlyOnceWith('https://www.creem.io/test/payment');
  });

  it('keeps checkout available when trial activation is temporarily unavailable', async () => {
    saved = { ...session(), plus: { activationPending: true, snapshot: null, checkout: null } };
    request.mockImplementation(async url => String(url).endsWith('/trial') ? new Response(null, { status: 503 })
      : Response.json(checkoutStatus()));
    expect(await account().handle('LATERFEED_CHECKOUT')).toMatchObject({ ok: true, state: { plus: { access: 'free', checkout: 'ready' } } });
    expect(saved?.plus?.activationPending).toBe(true);
  });

  it('does not offer an unnecessary new checkout to a paid account', async () => {
    saved = session();
    request.mockResolvedValue(Response.json(snapshot('paid')));
    expect(await account().handle('LATERFEED_CHECKOUT')).toMatchObject({ ok: true, state: { plus: { access: 'purchased' } } });
    expect(request).toHaveBeenCalledOnce();
    expect(open).not.toHaveBeenCalled();
  });

  it('cancellation before authentication never requests trial or checkout', async () => {
    identity.handle.mockResolvedValue({ ok: false, error: 'cancelled' });
    expect(await account().handle('LATERFEED_SIGN_IN')).toMatchObject({ ok: false, error: 'cancelled' });
    expect(request).not.toHaveBeenCalled();
  });
});
