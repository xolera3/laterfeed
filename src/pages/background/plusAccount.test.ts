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
function account(): LaterFeedAccount { return new LaterFeedAccount(origin, key, store, identity, request, open, changed, notify); }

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
afterEach(() => vi.useRealTimers());

describe('live LaterFeed account workflow', () => {
  it('owns the whole purchase continuation from sign-in to checkout independently of the popup', async () => {
    request.mockImplementation(async url => String(url).endsWith('/trial') ? Response.json(snapshot())
      : Response.json({ attemptId: '253a0f76-ae95-4c19-b903-02b2463e5a11', state: 'Pending', offer: { group: 'test', amountMinor: 1000, currency: 'USD' }, checkoutUrl: null }));
    expect(await account().handle('LATERFEED_CHECKOUT')).toMatchObject({ ok: true, state: { plus: { access: 'trial', checkout: 'pending' } } });
    expect(identity.handle).toHaveBeenCalledExactlyOnceWith('LATERFEED_SIGN_IN');
    expect(request.mock.calls.map(([url]) => String(url))).toEqual([`${origin}/v1/trial`, `${origin}/v1/checkouts`]);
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
      return Response.json({ attemptId: '253a0f76-ae95-4c19-b903-02b2463e5a11', state: 'Ready', offer: { group: 'test', amountMinor: 1000, currency: 'USD' }, checkoutUrl: 'https://www.creem.io/test/payment' });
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
      : Response.json({ attemptId: '253a0f76-ae95-4c19-b903-02b2463e5a11', state: 'Pending', offer: { group: 'test', amountMinor: 1000, currency: 'USD' }, checkoutUrl: null }));
    expect(await account().handle('LATERFEED_CHECKOUT')).toMatchObject({ ok: true, state: { plus: { access: 'free', checkout: 'pending' } } });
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
