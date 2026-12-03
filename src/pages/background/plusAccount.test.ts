import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as v from 'valibot';
import { CompactSign, exportJWK, generateKeyPair } from 'jose';
import vectors from '../../shared/fixtures/access-vectors.json';
import { ReceiptKeySchema, createPlusReceiptVerifier, type ReceiptClaims } from '../../shared/plusAccess';
import type { AccessSnapshot } from '../../shared/laterfeedPlus';
import type { ApiError, ApiResult, CheckoutStatus, LaterFeedApi } from '../../shared/laterfeedApi';
import type { IdentitySession, IdentityStore } from './identityStore';
import { LaterFeedIdentity } from './identity';
import { hasPlusAccess, handleLaterFeedAccount, initializeLaterFeedAccess, LaterFeedAccount, PLUS_EXPIRY_ALARM, SESSION_RENEWAL_ALARM } from './plusAccount';
import type { LaterFeedAccountProgress, LaterFeedAuthResult } from '../../shared/laterfeedAuth';
const key = v.parse(ReceiptKeySchema, vectors.publicJwk);
const verifyReceipt = createPlusReceiptVerifier({ allowDevelopmentReceipts: true, keys: [key] });
const checkedAt = new Date(vectors.verifyAt * 1000).toISOString();
const endsAt = new Date(vectors.expiresAt * 1000).toISOString();
let saved: IdentitySession | null;
let store: IdentityStore;
const api = {
  getAccess: vi.fn<LaterFeedApi['getAccess']>(), activateTrial: vi.fn<LaterFeedApi['activateTrial']>(),
  createCheckout: vi.fn<LaterFeedApi['createCheckout']>(), getCheckout: vi.fn<LaterFeedApi['getCheckout']>(),
};
const open = vi.fn(async (_url: string) => { });
const changed = vi.fn(async () => { });
const notify = vi.fn<(progress?: LaterFeedAccountProgress) => Promise<void>>(async () => { });
const setRenewalAlarm = vi.fn(async (_when: number | null) => {});
const openPage = vi.fn(async () => { });
const session = (): IdentitySession => ({ accessToken: 'private-bearer', subjectId: vectors.subjectId, expiresAt: '2027-01-01T00:00:00Z', renewAfter: 14 * 24 * 60, account: { email: 'alex@example.com' } });
const identity = { handle: vi.fn<LaterFeedIdentity['handle']>() };
const snapshot = (basis: 'trial' | 'paid' | 'manual' | 'revoked' = 'trial'): AccessSnapshot => ({
  subjectId: vectors.subjectId, entitlementId: vectors.entitlementId,
  version: { epoch: 1, revision: basis === 'revoked' ? 2 : 1 },
  plan: basis === 'revoked' ? 'free' : 'plus', state: basis === 'revoked' ? 'revoked' : 'active',
  reason: basis === 'revoked' ? 'purchase_refunded' : 'entitled', basis: basis === 'revoked' ? [] : [basis],
  checkedAt, trial: { eligible: false, startedAt: checkedAt, endsAt, policyRevision: 'test' },
  receipt: basis === 'trial' ? vectors.receipt : basis === 'paid' ? vectors.paidReceipt : basis === 'manual' ? vectors.manualReceipt : vectors.revokedReceipt,
});
function account(auth: Pick<LaterFeedIdentity, 'handle'> = identity): LaterFeedAccount {
  return new LaterFeedAccount(api, verifyReceipt, store, auth, open, changed, notify, openPage, false, setRenewalAlarm);
}
const attemptId = '253a0f76-ae95-4c19-b903-02b2463e5a11';
const continuation = { key: 'saved-purchase-key-123456', attemptId };
function checkoutStatus(paymentOutcome: CheckoutStatus['paymentOutcome'] = 'Unconfirmed', state: CheckoutStatus['state'] = 'Ready'): CheckoutStatus {
  return { attemptId, state, paymentOutcome, offer: { group: 'test', amountMinor: 1000, currency: 'USD' },
    checkoutUrl: paymentOutcome === 'Unconfirmed' && state === 'Ready' ? 'https://www.creem.io/test/payment' : null };
}
function savedPlus(checkout: NonNullable<IdentitySession['plus']>['checkout'] = null): IdentitySession {
  return { ...session(), plus: { activationPending: false, snapshot: snapshot(), checkout } };
}
function expectNoApiCalls(): void {
  for (const call of Object.values(api)) expect(call).not.toHaveBeenCalled();
}
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(vectors.verifyAt * 1000));
  vi.resetAllMocks();
  vi.stubGlobal('chrome', { runtime: { getURL: (path: string) => `chrome-extension://laterfeed/${path}` } });
  saved = null;
  store = {
    load: async () => saved, save: async (value) => { saved = value; },
    updateStatusIfCurrent: async (token, { account, renewAfter }) => {
      if (saved?.accessToken === token) saved = { ...saved, account, renewAfter };
    },
    updateRenewalIfCurrent: async (token, renewal) => {
      if (saved?.accessToken === token && Date.parse(renewal.expiresAt) >= Date.parse(saved.expiresAt)) saved = { ...saved, ...renewal };
    },
    removeIfCurrent: async token => { if (saved?.accessToken === token) saved = null; },
    updatePlusIfCurrent: async (token, plus) => {
      if (saved?.accessToken !== token) return false;
      saved = { ...saved, plus };
      return true;
    },
  };
  identity.handle.mockImplementation(async (action) => {
    if (action === 'LATERFEED_SIGN_IN') saved = { ...session(), plus: { activationPending: true, snapshot: null, checkout: null } };
    if (action === 'LATERFEED_SIGN_OUT') saved = null;
    return { ok: true, state: { configured: true, busy: false, account: saved ? { subjectId: saved.subjectId, expiresAt: saved.expiresAt, email: saved.account.email } : null } };
  });
  api.getAccess.mockResolvedValue({ ok: true, value: snapshot() });
  api.activateTrial.mockResolvedValue({ ok: true, value: snapshot() });
  api.createCheckout.mockResolvedValue({ ok: true, value: checkoutStatus() });
  api.getCheckout.mockResolvedValue({ ok: true, value: checkoutStatus() });
  open.mockResolvedValue(undefined);
  changed.mockResolvedValue(undefined);
  notify.mockResolvedValue(undefined);
  openPage.mockResolvedValue(undefined);
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
describe('LaterFeed account workflow', () => {
  it('wires the development build to IPC and authorization and clears an old expiry alarm on startup', async () => {
    const clear = vi.fn(async (_name: string) => true);
    const get = vi.fn(async () => { throw new Error('Development access must not read identity storage'); });
    vi.stubGlobal('__LATERFEED_DEV_PLUS__', true);
    vi.stubGlobal('chrome', { alarms: { clear }, storage: { local: { get } } });
    await initializeLaterFeedAccess();
    expect(clear.mock.calls).toEqual([[PLUS_EXPIRY_ALARM], [SESSION_RENEWAL_ALARM]]);
    expect(await hasPlusAccess()).toBe(true);
    expect(await handleLaterFeedAccount('LATERFEED_PLUS_REFRESH')).toMatchObject({ state: { plus: { access: 'development' } } });
    expect(get).not.toHaveBeenCalled();
  });

  it('grants development access without reading or changing a saved account, calling services or downgrading settings', async () => {
    saved = { ...savedPlus(continuation), plus: { activationPending: false, snapshot: snapshot('revoked'), checkout: continuation } };
    const previous = structuredClone(saved);
    const load = vi.spyOn(store, 'load');
    const service = new LaterFeedAccount(null, null, store, identity, open, changed, notify, openPage, true);
    for (const action of ['LATERFEED_AUTH_STATE', 'LATERFEED_PLUS_REFRESH', 'LATERFEED_ACCOUNT_UPDATE', 'LATERFEED_CHECKOUT_STATE',
      'LATERFEED_SIGN_IN', 'LATERFEED_SIGN_OUT', 'LATERFEED_CHECKOUT', 'LATERFEED_CHECKOUT_RESTART'] as const) {
      expect(await service.handle(action, true)).toMatchObject({ ok: true, state: {
        configured: false, busy: false, account: null,
        plus: { access: 'development', checkout: 'none' },
      } });
      expect(await service.hasPlusAccess()).toBe(true);
    }
    expect(load).not.toHaveBeenCalled();
    expect(saved).toEqual(previous);
    expect(identity.handle).not.toHaveBeenCalled();
    expect(changed).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
    expect(openPage).not.toHaveBeenCalled();
    expectNoApiCalls();
  });

  it.each(['trial', 'paid', 'manual', 'revoked', 'expired', 'invalid', 'mismatched', 'anonymous'] as const)(
    'uses the same cached %s access decision for UI and background authorization without API or identity calls', async basis => {
      if (basis !== 'anonymous') {
        const access = snapshot(basis === 'paid' || basis === 'manual' || basis === 'revoked' ? basis : 'trial');
        if (basis === 'expired') vi.setSystemTime(new Date(vectors.expiresAt * 1000));
        if (basis === 'invalid') access.receipt = `${vectors.receipt}invalid`;
        if (basis === 'mismatched') access.plan = 'free';
        saved = { ...session(), plus: { activationPending: false, snapshot: access, checkout: null } };
      }
      const service = account();
      const allowed = ['trial', 'paid', 'manual'].includes(basis);
      expect(await service.hasPlusAccess()).toBe(allowed);
      const result = await service.handle('LATERFEED_AUTH_STATE');
      expect(result.state?.plus?.access !== undefined && result.state.plus.access !== 'free').toBe(allowed);
      expect(identity.handle).not.toHaveBeenCalled();
      expectNoApiCalls();
      if (basis === 'expired' || basis === 'revoked') {
        expect(changed).toHaveBeenCalledWith(expect.any(Object), true);
      }
    },
  );

  it.each([
    { action: 'LATERFEED_SIGN_IN', popup: false },
    { action: 'LATERFEED_CHECKOUT', popup: false },
    { action: 'LATERFEED_CHECKOUT', popup: true },
  ] as const)('publishes the actual stage during $action (popup handoff: $popup)', async ({ action, popup }) => {
    let finishAuth: (result: LaterFeedAuthResult) => void = () => { throw new Error('Sign-in did not start'); };
    let finishAccess: (result: ApiResult<AccessSnapshot>) => void = () => { throw new Error('Access check did not start'); };
    let finishCheckout: (result: ApiResult<CheckoutStatus>) => void = () => { throw new Error('Checkout did not start'); };
    identity.handle.mockImplementationOnce(() => new Promise(resolve => { finishAuth = resolve; }));
    api.activateTrial.mockImplementationOnce(() => new Promise(resolve => { finishAccess = resolve; }));
    api.createCheckout.mockImplementationOnce(() => new Promise(resolve => { finishCheckout = resolve; }));
    const service = account();
    const pending = service.handle(action, popup);
    await vi.waitFor(() => expect(identity.handle).toHaveBeenCalledWith('LATERFEED_SIGN_IN'));
    for (const read of ['LATERFEED_AUTH_STATE', 'LATERFEED_ACCOUNT_UPDATE'] as const) {
      expect(await service.handle(read)).toMatchObject({ state: { busy: true, progress: 'signing-in' } });
    }
    expect(api.createCheckout).not.toHaveBeenCalled();
    if (popup) expect(openPage).toHaveBeenCalledOnce();
    saved = { ...session(), plus: { activationPending: true, snapshot: null, checkout: null } };
    finishAuth({ ok: true, state: { configured: true, busy: false, account: null } });
    await vi.waitFor(() => expect(api.activateTrial).toHaveBeenCalledOnce());
    expect(await service.handle('LATERFEED_ACCOUNT_UPDATE')).toMatchObject({ state: { busy: true, progress: 'checking-access' } });
    finishAccess({ ok: true, value: snapshot() });
    if (action === 'LATERFEED_CHECKOUT') {
      await vi.waitFor(() => expect(api.createCheckout).toHaveBeenCalledOnce());
      expect(await service.handle('LATERFEED_AUTH_STATE')).toMatchObject({ state: { busy: true, progress: 'preparing-payment' } });
      finishCheckout({ ok: true, value: checkoutStatus() });
    }
    await pending;
    expect(await service.handle('LATERFEED_ACCOUNT_UPDATE')).toMatchObject({ state: { busy: false } });
    expect(notify.mock.calls).toEqual(action === 'LATERFEED_SIGN_IN'
      ? [['signing-in'], ['checking-access'], []]
      : [['signing-in'], ['checking-access'], ['preparing-payment'], []]);
  });

  it.each(['LATERFEED_AUTH_STATE', 'LATERFEED_PLUS_REFRESH', 'LATERFEED_CHECKOUT_STATE', 'LATERFEED_ACCOUNT_UPDATE'] as const)('leaves an anonymous installation unchanged on %s', async (action) => {
    expect(await account().handle(action)).toMatchObject({ state: { account: null, plus: { access: 'free', checkout: 'none' } } });
    expect(changed).not.toHaveBeenCalled();
    expectNoApiCalls();
    expect(saved).toBeNull();
  });

  it('reports actual logout when settings reset fails and retries only on explicit action', async () => {
    saved = savedPlus();
    changed.mockRejectedValueOnce(new Error('Unavailable'));
    const service = account();
    expect(await service.handle('LATERFEED_SIGN_OUT')).toMatchObject({ plusError: 'settings-reset', state: { account: null } });
    expect(saved).toBeNull();
    expect(await service.handle('LATERFEED_AUTH_STATE')).toMatchObject({ state: { account: null } });
    expect(changed).toHaveBeenCalledOnce();
    const restarted = account();
    expect((await restarted.handle('LATERFEED_RETRY_SETTINGS_RESET')).plusError).toBeUndefined();
    expect(changed).toHaveBeenCalledTimes(2);
    expect(identity.handle).toHaveBeenCalledExactlyOnceWith('LATERFEED_SIGN_OUT');
  });

  it('does not reset settings or sign out a newly signed-in account on stale cleanup retry', async () => {
    saved = savedPlus();
    changed.mockRejectedValueOnce(new Error('Unavailable'));
    const service = account();
    expect((await service.handle('LATERFEED_SIGN_OUT')).plusError).toBe('settings-reset');
    await service.handle('LATERFEED_SIGN_IN');
    changed.mockClear();
    identity.handle.mockClear();
    expect(await service.handle('LATERFEED_RETRY_SETTINGS_RESET')).toMatchObject({ state: { plus: { access: 'trial' } } });
    expect(identity.handle).not.toHaveBeenCalled();
    expect(changed).not.toHaveBeenCalled();
  });

  it('schedules renewal before a short session expires even when the receipt lasts longer', async () => {
    const now = Date.now();
    saved = { ...savedPlus(), expiresAt: new Date(now + 60_000).toISOString() };
    const service = account();
    await service.handle('LATERFEED_PLUS_REFRESH');
    expect(setRenewalAlarm).toHaveBeenCalledExactlyOnceWith(now + 30_000);
    expect(changed).toHaveBeenCalledWith(expect.objectContaining({ exp: vectors.expiresAt }), true);
    await service.handle('LATERFEED_SIGN_OUT');
    expect(setRenewalAlarm).toHaveBeenLastCalledWith(null);
  });

  it('retries a failed renewal across worker activations and returns to the normal schedule', async () => {
    const now = Date.now();
    const initial = { ...savedPlus(), expiresAt: new Date(now + 150_000).toISOString() };
    saved = initial;
    const renewSession = vi.fn<LaterFeedApi['renewSession']>()
      .mockResolvedValueOnce({ ok: false, error: { kind: 'network' } })
      .mockResolvedValueOnce({ ok: false, error: { kind: 'timeout' } })
      .mockResolvedValueOnce({ ok: true, value: { expiresAt: new Date(now + 367_500).toISOString(), renewAfter: 2 } });
    const getSession = vi.fn<LaterFeedApi['getSession']>().mockResolvedValue({ ok: false, error: { kind: 'server', status: 503 } });
    const wake = () => account(new LaterFeedIdentity({
      origin: 'https://api.example.test', renewSession, getSession,
      createAuthAttempt: vi.fn(), exchangeCode: vi.fn(), revokeSession: vi.fn(),
    }, store, { getRedirectURL: vi.fn(), launchWebAuthFlow: vi.fn() }, notify))
      .handle('LATERFEED_PLUS_REFRESH', false, 'renewal-alarm');

    expect(await wake()).toEqual(expect.objectContaining({ ok: false, error: 'unavailable', state: expect.any(Object) }));
    expect(saved).toEqual(initial);
    expect(setRenewalAlarm).toHaveBeenLastCalledWith(now + 37_500);
    vi.setSystemTime(now + 37_500);
    await wake();
    expect(setRenewalAlarm).toHaveBeenLastCalledWith(now + 67_500);
    vi.setSystemTime(now + 67_500);
    await wake();
    expect(saved?.expiresAt).toBe(new Date(now + 367_500).toISOString());
    expect(saved?.renewAfter).toBe(2);
    expect(setRenewalAlarm).toHaveBeenLastCalledWith(now + 247_500);
    expect(renewSession.mock.calls).toEqual(Array.from({ length: 3 }, () => [initial.accessToken]));
    expect(getSession).toHaveBeenCalledOnce();
  });

  it.each([
    { remaining: 150_000, error: { kind: 'rate-limited', status: 429 }, wait: 37_500 },
    { remaining: 150_000, retryAfter: 90_000, error: { kind: 'rate-limited', status: 429 }, wait: 90_000 },
    { remaining: 150_000, retryAfter: 140_000, error: { kind: 'rate-limited', status: 429 }, wait: null },
    { remaining: 50_000, error: { kind: 'server', status: 503 }, wait: null },
    { remaining: 14 * 24 * 60 * 60_000, error: { kind: 'server', status: 503 }, wait: 60 * 60_000 },
    { remaining: 150_000, error: { kind: 'unauthorized', status: 401 }, wait: null },
    { remaining: 150_000, error: { kind: 'rejected', status: 404 }, wait: undefined },
  ] satisfies { remaining: number; error: ApiError; retryAfter?: number; wait: number | null | undefined }[])(
    'plans the next alarm for $error.kind with $remaining ms left and Retry-After $retryAfter', async ({ remaining, error, retryAfter, wait }) => {
      const now = Date.now();
      saved = { ...savedPlus(), expiresAt: new Date(now + remaining).toISOString() };
      const auth = new LaterFeedIdentity({
        origin: 'https://api.example.test', getSession: vi.fn(), createAuthAttempt: vi.fn(), exchangeCode: vi.fn(), revokeSession: vi.fn(),
        renewSession: async () => ({ ok: false, error: retryAfter === undefined ? error : { ...error, retryAt: now + retryAfter } }),
      }, store, { getRedirectURL: vi.fn(), launchWebAuthFlow: vi.fn() }, notify);

      const result = await account(auth).handle('LATERFEED_PLUS_REFRESH', false, 'renewal-alarm');
      expect(result).not.toHaveProperty('renewal');
      if (wait === undefined) expect(setRenewalAlarm).not.toHaveBeenCalled();
      else expect(setRenewalAlarm).toHaveBeenCalledExactlyOnceWith(wait === null ? null : now + wait);
      if (error.kind === 'unauthorized') expect(saved).toBeNull();
      else expect(saved).not.toBeNull();
    },
  );

  it('checks identity on the alarm while trial activation stays pending', async () => {
    const now = Date.now();
    saved = { ...session(), expiresAt: new Date(now + 300_000).toISOString(), plus: { activationPending: true, snapshot: null, checkout: null } };
    await account().handle('LATERFEED_PLUS_REFRESH', false, 'renewal-alarm');
    expect(identity.handle).toHaveBeenCalledExactlyOnceWith('LATERFEED_AUTH_STATE');
    expect(setRenewalAlarm).toHaveBeenCalledExactlyOnceWith(now + 150_000);
    expect(saved?.plus?.activationPending).toBe(true);
    expectNoApiCalls();
  });

  it('keeps a receipt on a renewal outage inside the window and recovers the same bearer on the next Plus refresh', async () => {
    const initial = { ...savedPlus(continuation), expiresAt: new Date(Date.now() + 60_000).toISOString() };
    saved = initial;
    const expiresAt = new Date(Date.now() + 90 * 24 * 60 * 60_000).toISOString();
    const renewSession = vi.fn<LaterFeedApi['renewSession']>()
      .mockResolvedValueOnce({ ok: false, error: { kind: 'network' } })
      .mockResolvedValueOnce({ ok: true, value: { expiresAt, renewAfter: initial.renewAfter } });
    const browser = { getRedirectURL: vi.fn(), launchWebAuthFlow: vi.fn() };
    const auth = new LaterFeedIdentity({
      origin: 'https://api.example.test', renewSession,
      getSession: async () => ({ ok: true, value: { subjectId: initial.subjectId, account: initial.account, renewAfter: initial.renewAfter } }),
      createAuthAttempt: vi.fn(), exchangeCode: vi.fn(), revokeSession: vi.fn(),
    }, store, browser, notify);
    const service = account(auth);
    expect(await service.handle('LATERFEED_PLUS_REFRESH', false, 'renewal-alarm')).toMatchObject({
      ok: false, error: 'unavailable', state: { plus: { access: 'trial', checkout: 'saved' } },
    });
    expect(saved).toEqual(initial);
    expect(api.getAccess).not.toHaveBeenCalled();
    expect(setRenewalAlarm).toHaveBeenCalledWith(Date.now() + 30_000);
    expect(await service.handle('LATERFEED_PLUS_REFRESH')).toMatchObject({
      ok: true, state: { account: { expiresAt }, plus: { access: 'trial', checkout: 'saved' } },
    });
    expect(renewSession.mock.calls).toEqual([[initial.accessToken], [initial.accessToken]]);
    expect(api.getAccess).toHaveBeenCalledExactlyOnceWith(initial.accessToken);
    expect(setRenewalAlarm).toHaveBeenLastCalledWith(Date.parse(expiresAt) - 14 * 24 * 60 * 60_000);
    expect(browser.launchWebAuthFlow).not.toHaveBeenCalled();
  });

  it('preserves a valid receipt without API calls when the session has already expired locally', async () => {
    const initial = { ...savedPlus(continuation), expiresAt: new Date(Date.now() - 1).toISOString() };
    saved = initial;
    const renewSession = vi.fn<LaterFeedApi['renewSession']>();
    const getSession = vi.fn<LaterFeedApi['getSession']>();
    const auth = new LaterFeedIdentity({
      origin: 'https://api.example.test', renewSession, getSession,
      createAuthAttempt: vi.fn(), exchangeCode: vi.fn(), revokeSession: vi.fn(),
    }, store, { getRedirectURL: vi.fn(), launchWebAuthFlow: vi.fn() }, notify);
    const service = account(auth);
    expect(await service.handle('LATERFEED_AUTH_STATE')).toMatchObject({
      ok: true, state: { account: null, plus: { access: 'trial', checkout: 'saved' } },
    });
    expect(await service.handle('LATERFEED_PLUS_REFRESH')).toMatchObject({
      ok: true, state: { account: null, plus: { access: 'trial', checkout: 'saved' } },
    });
    expect(saved).toEqual(initial);
    expect(renewSession).not.toHaveBeenCalled();
    expect(getSession).not.toHaveBeenCalled();
    expectNoApiCalls();
    expect(setRenewalAlarm).toHaveBeenCalledExactlyOnceWith(null);
  });

  it('runs a session alarm after an in-flight checkout status read without renewing on each poll', async () => {
    saved = savedPlus(continuation);
    let finish: ((status: ApiResult<CheckoutStatus>) => void) | undefined;
    api.getCheckout.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const service = account();
    const status = service.handle('LATERFEED_CHECKOUT_STATE');
    await vi.waitFor(() => expect(api.getCheckout).toHaveBeenCalledOnce());
    const renewal = service.handle('LATERFEED_PLUS_REFRESH', false, 'renewal-alarm');
    expect(identity.handle).toHaveBeenCalledExactlyOnceWith('LATERFEED_AUTH_STATE', 'verify-only');
    finish?.({ ok: true, value: checkoutStatus() });
    await status;
    await renewal;
    expect(identity.handle.mock.calls).toEqual([['LATERFEED_AUTH_STATE', 'verify-only'], ['LATERFEED_AUTH_STATE']]);
  });

  it('downgrades and notifies when identity verification removes a saved session', async () => {
    saved = savedPlus();
    identity.handle.mockImplementationOnce(async () => { saved = null; return { ok: true, state: { configured: true, account: null, busy: false } }; });
    await account().handle('LATERFEED_PLUS_REFRESH');
    expect(changed).toHaveBeenCalledExactlyOnceWith(null, true);
    expect(notify).toHaveBeenCalledOnce();
  });

  it('removes only the checked session, downgrades and notifies on unauthorized access', async () => {
    saved = savedPlus();
    api.getAccess.mockResolvedValueOnce({ ok: false, error: { kind: 'unauthorized', status: 401 } });
    expect(await account().handle('LATERFEED_PLUS_REFRESH')).toMatchObject({ plusError: 'signed-out', state: { account: null, plus: { access: 'free' } } });
    expect(changed).toHaveBeenCalledExactlyOnceWith(null, true);
    expect(notify).toHaveBeenCalledOnce();
  });

  it('publishes the latest checkout read instead of an older ready result', async () => {
    saved = savedPlus(continuation);
    const service = account();
    await service.handle('LATERFEED_CHECKOUT');
    expect(await service.handle('LATERFEED_AUTH_STATE')).toMatchObject({ state: { plus: { checkout: 'ready' } } });
    expect(await service.handle('LATERFEED_PLUS_REFRESH')).toMatchObject({ state: { plus: { checkout: 'ready' } } });
    api.getCheckout.mockResolvedValueOnce({ ok: true, value: checkoutStatus('Expired') });
    await service.handle('LATERFEED_CHECKOUT_STATE');
    expect(await service.handle('LATERFEED_ACCOUNT_UPDATE')).toMatchObject({ action: 'LATERFEED_CHECKOUT_STATE', state: { plus: { checkout: 'expired' } } });
    expect(api.getCheckout).toHaveBeenCalledTimes(2);
  });

  it.each(['failed', 'unavailable'])('preserves a %s purchase outcome through an unchanged account read', async (outcome) => {
    saved = savedPlus(continuation);
    api.getCheckout.mockResolvedValueOnce(outcome === 'failed' ? { ok: true, value: checkoutStatus('Unconfirmed', 'Failed') } : { ok: false, error: { kind: 'network' } });
    const service = account();
    await service.handle('LATERFEED_CHECKOUT');
    await service.handle('LATERFEED_AUTH_STATE');
    const update = await service.handle('LATERFEED_ACCOUNT_UPDATE');
    expect(update.plusError).toBe(outcome === 'failed' ? undefined : 'checkout-unavailable');
    expect(update).toMatchObject({ action: 'LATERFEED_CHECKOUT', state: { plus: { checkout: outcome === 'failed' ? 'failed' : 'saved' } } });
  });

  it.each(['subject', 'key'] as const)('does not reuse purchase feedback after the checkout %s changes', async changedField => {
    saved = savedPlus(continuation);
    const service = account();
    await service.handle('LATERFEED_CHECKOUT');
    api.getCheckout.mockResolvedValueOnce({ ok: false, error: { kind: 'network' } });
    await service.handle('LATERFEED_CHECKOUT_STATE');
    expect((await service.handle('LATERFEED_ACCOUNT_UPDATE')).plusError).toBe('checkout-unavailable');
    const subjectId = changedField === 'subject' ? attemptId : vectors.subjectId;
    const checkout = changedField === 'key' ? { ...continuation, key: 'other-purchase-key' } : continuation;
    saved = { ...session(), subjectId, plus: { activationPending: false, snapshot: null, checkout } };
    const update = await service.handle('LATERFEED_ACCOUNT_UPDATE');
    expect(update.plusError).toBeUndefined();
    expect(update).toMatchObject({ state: { account: { subjectId }, plus: { checkout: 'saved' } } });
  });

  it('does not replay the error of an ordinary refresh after access succeeds', async () => {
    saved = savedPlus();
    const service = account();
    api.getAccess.mockResolvedValueOnce({ ok: false, error: { kind: 'network' } });
    expect((await service.handle('LATERFEED_PLUS_REFRESH')).plusError).toBe('unavailable');
    expect((await service.handle('LATERFEED_PLUS_REFRESH')).plusError).toBeUndefined();
    expect((await service.handle('LATERFEED_ACCOUNT_UPDATE')).plusError).toBeUndefined();
  });

  it('clears sign-in access feedback when a later refresh successfully activates trial', async () => {
    const service = account();
    api.activateTrial.mockResolvedValue({ ok: false, error: { kind: 'server', status: 503 } });
    expect((await service.handle('LATERFEED_SIGN_IN')).plusError).toBe('unavailable');
    expect((await service.handle('LATERFEED_ACCOUNT_UPDATE')).plusError).toBe('unavailable');
    api.activateTrial.mockResolvedValue({ ok: true, value: snapshot() });
    expect(await service.handle('LATERFEED_PLUS_REFRESH')).toMatchObject({ state: { plus: { access: 'trial' } } });
    const update = await service.handle('LATERFEED_ACCOUNT_UPDATE');
    expect(update.state?.plus?.access).toBe('trial');
    expect(update.plusError).toBeUndefined();
  });

  it('opens a persistent Plus page before authentication and continues the purchase once', async () => {
    const service = account();
    openPage.mockImplementationOnce(async () => {
      expect(identity.handle).not.toHaveBeenCalled();
      expect(await service.handle('LATERFEED_AUTH_STATE')).toMatchObject({ state: { busy: true } });
    });
    expect(await service.handle('LATERFEED_CHECKOUT', true)).toMatchObject({ state: { plus: { checkout: 'ready' } } });
    expect(openPage).toHaveBeenCalledOnce();
    expect(identity.handle).toHaveBeenCalledExactlyOnceWith('LATERFEED_SIGN_IN');
    expect(api.createCheckout).toHaveBeenCalledOnce();
    expect(open).toHaveBeenCalledOnce();
    expect(await service.handle('LATERFEED_ACCOUNT_UPDATE')).toMatchObject({ action: 'LATERFEED_CHECKOUT', state: { plus: { checkout: 'ready' } } });
  });

  it('stops before authentication if the full page cannot open', async () => {
    openPage.mockRejectedValueOnce(new Error('No tab'));
    expect(await account().handle('LATERFEED_CHECKOUT', true)).toMatchObject({ plusError: 'checkout', state: { plus: {  } } });
    expect(identity.handle).not.toHaveBeenCalled();
    expectNoApiCalls();
  });

  it.each([true, false])('waits behind an access read before signing out (%s)', async (success) => {
    saved = savedPlus();
    let finish: ((result: ApiResult<AccessSnapshot>) => void) | undefined;
    api.getAccess.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const service = account();
    const refresh = service.handle('LATERFEED_PLUS_REFRESH');
    await vi.waitFor(() => expect(api.getAccess).toHaveBeenCalledOnce());
    const logout = service.handle('LATERFEED_SIGN_OUT');
    expect(identity.handle).not.toHaveBeenCalledWith('LATERFEED_SIGN_OUT');
    finish?.(success ? { ok: true, value: snapshot() } : { ok: false, error: { kind: 'server', status: 503 } });
    await refresh;
    expect(await logout).toMatchObject({ state: { account: null, plus: { access: 'free' } } });
    expect(saved).toBeNull();
  });

  it.each(['Pending', 'Unknown', 'Ready', 'Failed'] as const)('reads a saved %s attempt without creating or opening payment', async (state) => {
    saved = savedPlus(continuation);
    api.getCheckout.mockResolvedValueOnce({ ok: true, value: checkoutStatus('Unconfirmed', state) });
    expect(await account().handle('LATERFEED_CHECKOUT_STATE')).toMatchObject({ state: { plus: { checkout: state.toLowerCase() } } });
    expect(api.getCheckout).toHaveBeenCalledExactlyOnceWith('private-bearer', attemptId, { timeoutMs: 8000 });
    expect(api.createCheckout).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
    expect(notify.mock.calls).toEqual([['checking-payment'], []]);
  });

  it('recovers an unknown POST result using the saved key without opening payment', async () => {
    saved = savedPlus({ ...continuation, attemptId: null });
    await account().handle('LATERFEED_CHECKOUT_STATE');
    expect(api.createCheckout).toHaveBeenCalledExactlyOnceWith('private-bearer', continuation.key, { timeoutMs: 8000, returnOrigin: 'chrome-extension://laterfeed/' });
    expect(saved?.plus?.checkout).toEqual(continuation);
    expect(open).not.toHaveBeenCalled();
  });

  it.each(['Expired', 'Failed'] as const)('replaces a confirmed %s attempt only after explicit restart', async (terminal) => {
    saved = savedPlus(continuation);
    api.getCheckout.mockResolvedValue({ ok: true, value: checkoutStatus(terminal === 'Expired' ? 'Expired' : 'Unconfirmed', terminal === 'Failed' ? 'Failed' : 'Ready') });
    api.createCheckout.mockImplementationOnce(async (_token, newKey) => {
      expect(newKey).not.toBe(continuation.key);
      expect(saved?.plus?.checkout).toEqual({ key: newKey, attemptId: null });
      return { ok: true, value: { ...checkoutStatus(), attemptId: '353a0f76-ae95-4c19-b903-02b2463e5a11' } };
    });
    const service = account();
    await service.handle('LATERFEED_CHECKOUT');
    expect(saved?.plus?.checkout).toEqual(continuation);
    expect(api.createCheckout).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
    expect(await service.handle('LATERFEED_CHECKOUT_RESTART')).toMatchObject({ state: { plus: { checkout: 'ready' } } });
    expect(api.createCheckout).toHaveBeenCalledOnce();
    expect(open).toHaveBeenCalledOnce();
  });

  it.each(['Unconfirmed', 'Completed'] as const)('refuses to replace an attempt that is now %s', async (outcome) => {
    saved = savedPlus(continuation);
    api.getCheckout.mockResolvedValueOnce({ ok: true, value: checkoutStatus(outcome) });
    await account().handle('LATERFEED_CHECKOUT_RESTART');
    expect(api.createCheckout).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
  });

  it.each(['trial', 'paid', 'manual', 'revoked'] as const)('completes checkout and verifies %s access independently', async (basis) => {
    saved = { ...savedPlus(continuation), plus: { activationPending: false, snapshot: null, checkout: continuation } };
    api.getCheckout.mockResolvedValueOnce({ ok: true, value: checkoutStatus('Completed') });
    api.getAccess.mockResolvedValueOnce({ ok: true, value: snapshot(basis) });
    expect(await account().handle('LATERFEED_CHECKOUT_STATE')).toMatchObject({ state: { plus: { checkout: 'completed', access: basis === 'trial' ? 'trial' : basis === 'revoked' ? 'free' : 'purchased' } } });
    expect(saved?.plus?.checkout).toBeNull();
    expect(saved?.plus?.snapshot?.receipt).toBe(snapshot(basis).receipt);
    expect(open).not.toHaveBeenCalled();
  });

  it.each(['paid', 'manual'] as const)('does not infer saved checkout completion from account-wide %s access', async (basis) => {
    saved = { ...session(), plus: { activationPending: false, snapshot: null, checkout: continuation } };
    api.getAccess.mockResolvedValueOnce({ ok: true, value: snapshot(basis) });
    expect(await account().handle('LATERFEED_PLUS_REFRESH')).toMatchObject({ state: { plus: { access: 'purchased' } } });
    expect(saved?.plus?.checkout).toEqual(continuation);
  });

  it('checks a completed payment without activating a pending trial', async () => {
    saved = { ...session(), plus: { activationPending: true, snapshot: null, checkout: continuation } };
    api.getCheckout.mockResolvedValueOnce({ ok: true, value: checkoutStatus('Completed') });
    api.getAccess.mockResolvedValueOnce({ ok: true, value: snapshot('paid') });
    const service = account();
    expect(await service.handle('LATERFEED_CHECKOUT_STATE')).toMatchObject({ state: { plus: { access: 'purchased', checkout: 'completed' } } });
    expect(saved?.plus?.checkout).toBeNull();
    expect(saved?.plus?.activationPending).toBe(true);
    expect(api.activateTrial).not.toHaveBeenCalled();
    api.activateTrial.mockResolvedValueOnce({ ok: true, value: snapshot('paid') });
    await service.handle('LATERFEED_PLUS_REFRESH');
    expect(saved?.plus?.activationPending).toBe(false);
  });

  it.each(['paid', 'revoked'] as const)('keeps a completed checkout across worker restart until %s access is verified', async basis => {
    saved = { ...session(), plus: { activationPending: false, snapshot: null, checkout: continuation } };
    api.getCheckout.mockResolvedValue({ ok: true, value: checkoutStatus('Completed') });
    api.getAccess.mockResolvedValue({ ok: false, error: { kind: 'server', status: 503 } });
    expect(await account().handle('LATERFEED_CHECKOUT_STATE')).toMatchObject({ plusError: 'unavailable',
      state: { plus: { access: 'free', checkout: 'saved' } },
    });
    expect(saved?.plus?.checkout).toEqual(continuation);
    const restarted = account();
    expect(await restarted.handle('LATERFEED_CHECKOUT')).toMatchObject({ plusError: 'unavailable',
      state: { plus: { access: 'free', checkout: 'saved' } },
    });
    expect(saved?.plus?.checkout).toEqual(continuation);
    expect(api.createCheckout).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
    api.getAccess.mockResolvedValue({ ok: true, value: snapshot(basis) });
    expect(await restarted.handle('LATERFEED_CHECKOUT_STATE')).toMatchObject({
      state: { plus: { access: basis === 'paid' ? 'purchased' : 'free', checkout: 'completed' } },
    });
    expect(api.getCheckout.mock.calls.map(([, id]) => id)).toEqual([attemptId, attemptId]);
    expect(saved?.plus?.checkout).toBeNull();
    expect(saved?.plus?.snapshot?.receipt).toBe(snapshot(basis).receipt);
  });

  it('does not start a new checkout when an ordinary access read is temporarily unavailable', async () => {
    saved = savedPlus();
    api.getAccess.mockResolvedValue({ ok: false, error: { kind: 'server', status: 503 } });
    expect(await account().handle('LATERFEED_CHECKOUT')).toMatchObject({ plusError: 'unavailable', state: { plus: {  } } });
    expect(saved?.plus?.checkout).toBeNull();
    expect(api.createCheckout).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
  });

  it('rejects a checkout reply for a different attempt', async () => {
    saved = savedPlus(continuation);
    api.getCheckout.mockResolvedValueOnce({ ok: true, value: { ...checkoutStatus(), attemptId: '353a0f76-ae95-4c19-b903-02b2463e5a11' } });
    expect(await account().handle('LATERFEED_CHECKOUT_STATE')).toMatchObject({ plusError: 'invalid-response', state: { plus: {  } } });
    expect(saved?.plus?.checkout).toEqual(continuation);
  });

  it('does not apply checkout status to a replacement session', async () => {
    saved = savedPlus(continuation);
    api.getCheckout.mockImplementationOnce(async () => {
      saved = { ...session(), accessToken: 'replacement' };
      return { ok: true, value: checkoutStatus('Expired') };
    });
    expect(await account().handle('LATERFEED_CHECKOUT_STATE')).toMatchObject({ plusError: 'signed-out', state: { plus: {  } } });
    expect(saved?.plus).toBeUndefined();
  });

  it('checks preparation briefly and never polls payment after ready', async () => {
    vi.useFakeTimers();
    saved = savedPlus();
    api.createCheckout.mockResolvedValueOnce({ ok: true, value: checkoutStatus('Unconfirmed', 'Pending') });
    const purchase = account().handle('LATERFEED_CHECKOUT');
    await vi.waitFor(() => expect(api.createCheckout).toHaveBeenCalledOnce());
    await vi.advanceTimersByTimeAsync(750);
    expect(await purchase).toMatchObject({ state: { plus: { checkout: 'ready' } } });
    await vi.advanceTimersByTimeAsync(60000);
    expect(api.getCheckout).toHaveBeenCalledOnce();
    expect(open).toHaveBeenCalledOnce();
  });

  it('limits preparation to three further reads with the remaining shared budget', async () => {
    vi.useFakeTimers();
    saved = savedPlus();
    api.createCheckout.mockResolvedValueOnce({ ok: true, value: checkoutStatus('Unconfirmed', 'Pending') });
    api.getCheckout.mockResolvedValue({ ok: true, value: checkoutStatus('Unconfirmed', 'Unknown') });
    const purchase = account().handle('LATERFEED_CHECKOUT');
    await vi.waitFor(() => expect(api.createCheckout).toHaveBeenCalledOnce());
    await vi.advanceTimersByTimeAsync(5250);
    expect(await purchase).toMatchObject({ state: { plus: { checkout: 'unknown' } } });
    expect(api.getCheckout.mock.calls.map(([, , options]) => options.timeoutMs)).toEqual([7250, 5750, 2750]);
    expect(open).not.toHaveBeenCalled();
  });

  it.each<[ApiError, string]>([
    [{ kind: 'rejected', status: 400 }, 'checkout-rejected'], [{ kind: 'rate-limited', status: 429 }, 'rate-limited'],
    [{ kind: 'offline' }, 'offline'], [{ kind: 'server', status: 503 }, 'checkout-unavailable'], [{ kind: 'network' }, 'checkout-unavailable'],
    [{ kind: 'timeout' }, 'checkout-timeout'], [{ kind: 'invalid-response' }, 'invalid-response'],
  ])('keeps the checkout key on %j without retrying creation', async (error, code) => {
    saved = savedPlus();
    api.createCheckout.mockResolvedValueOnce({ ok: false, error });
    expect(await account().handle('LATERFEED_CHECKOUT')).toMatchObject({ plusError: code, state: { plus: { checkout: 'saved' } } });
    expect(api.createCheckout).toHaveBeenCalledOnce();
    expect(api.getCheckout).not.toHaveBeenCalled();
    expect(saved?.plus?.checkout?.key).toBeTruthy();
    expect(open).not.toHaveBeenCalled();
  });

  it('replays the saved checkout key after a lost response', async () => {
    saved = savedPlus();
    api.createCheckout.mockResolvedValueOnce({ ok: false, error: { kind: 'network' } });
    await account().handle('LATERFEED_CHECKOUT');
    const firstKey = saved?.plus?.checkout?.key;
    await account().handle('LATERFEED_CHECKOUT');
    expect(api.createCheckout.mock.calls.map(([, key]) => key)).toEqual([firstKey, firstKey]);
    expect(open).toHaveBeenCalledExactlyOnceWith('https://www.creem.io/test/payment');
  });

  it.each(['LATERFEED_CHECKOUT', 'LATERFEED_CHECKOUT_STATE'] as const)('clears only a key the server declined during a pause (%s)', async action => {
    const noAttempt = { ...continuation, attemptId: null };
    saved = savedPlus(action === 'LATERFEED_CHECKOUT_STATE' ? noAttempt : null);
    api.createCheckout.mockResolvedValueOnce({ ok: false, error: { kind: 'checkout-paused', status: 503 } });
    const service = account();
    expect(await service.handle(action)).toMatchObject({ plusError: 'checkout-paused', state: { plus: { checkout: 'none' } } });
    expect(saved?.plus?.checkout).toBeNull();
    expect(api.createCheckout).toHaveBeenCalledOnce();
    if (action === 'LATERFEED_CHECKOUT_STATE') expect(api.createCheckout.mock.calls[0]?.[1]).toBe(continuation.key);
    expect(api.getCheckout).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
  });

  it('continues a saved attempt if POST replay succeeds while new purchases are paused', async () => {
    saved = savedPlus({ ...continuation, attemptId: null });
    const service = account();
    expect(await service.handle('LATERFEED_CHECKOUT_STATE')).toMatchObject({ state: { plus: { checkout: 'ready' } } });
    expect(saved?.plus?.checkout).toEqual(continuation);
    expect(api.createCheckout.mock.calls.map(([, key]) => key)).toEqual([continuation.key]);
    expect(open).not.toHaveBeenCalled();
    await service.handle('LATERFEED_CHECKOUT');
    expect(api.getCheckout).toHaveBeenCalledOnce();
    expect(api.createCheckout).toHaveBeenCalledOnce();
    expect(open).toHaveBeenCalledOnce();
  });

  it('starts trial only after sign-in and returns no credential or receipt', async () => {
    const result = await account().handle('LATERFEED_SIGN_IN');
    expect(result).toMatchObject({ state: { plus: { access: 'trial', accessEndsAt: endsAt } } });
    expect(api.activateTrial).toHaveBeenCalledExactlyOnceWith('private-bearer');
    expect(saved?.plus?.activationPending).toBe(false);
    expect(JSON.stringify(result)).not.toContain('private-bearer');
    expect(JSON.stringify(result)).not.toContain(vectors.receipt);
  });

  it('reads existing access without starting trial or notifying in a loop', async () => {
    saved = session();
    const service = account();
    await service.handle('LATERFEED_PLUS_REFRESH');
    await service.handle('LATERFEED_PLUS_REFRESH');
    expect(api.getAccess).toHaveBeenCalledTimes(2);
    expect(api.activateTrial).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledOnce();
  });

  it('retains the activation marker after two transient failures and recovers after restart', async () => {
    api.activateTrial.mockResolvedValue({ ok: false, error: { kind: 'network' } });
    expect(await account().handle('LATERFEED_SIGN_IN')).toMatchObject({ plusError: 'unavailable', state: { account: { email: 'alex@example.com' }, plus: {  } } });
    expect(api.activateTrial).toHaveBeenCalledTimes(2);
    expect(saved?.plus?.activationPending).toBe(true);
    api.activateTrial.mockResolvedValue({ ok: true, value: snapshot() });
    await account().handle('LATERFEED_AUTH_STATE');
    expect(saved?.plus?.activationPending).toBe(true);
    expect(api.activateTrial).toHaveBeenCalledTimes(2);
    await account().handle('LATERFEED_PLUS_REFRESH');
    expect(saved?.plus?.activationPending).toBe(false);
    expect(api.getAccess).not.toHaveBeenCalled();
  });

  it.each<ApiError>([{ kind: 'offline' }, { kind: 'rate-limited', status: 429 }, { kind: 'invalid-response' }, { kind: 'rejected', status: 400 }])('does not retry trial on $kind', async (error) => {
    api.activateTrial.mockResolvedValueOnce({ ok: false, error });
    await account().handle('LATERFEED_SIGN_IN');
    expect(api.activateTrial).toHaveBeenCalledOnce();
    expect(saved?.plus?.activationPending).toBe(true);
  });

  it('rejects unsigned active access without clearing the activation marker', async () => {
    api.activateTrial.mockResolvedValueOnce({ ok: true, value: { ...snapshot(), receipt: null } });
    expect(await account().handle('LATERFEED_SIGN_IN')).toMatchObject({ plusError: 'invalid-response', state: { plus: {  } } });
    expect(saved?.plus?.activationPending).toBe(true);
  });

  it('accepts a signed trial when the local clock is behind its issue time and enforces expiry', async () => {
    const receipt = await verifyReceipt(vectors.receipt, vectors.subjectId);
    vi.setSystemTime((receipt.iat - 9 * 60 * 60) * 1000);
    const service = account();
    expect(await service.handle('LATERFEED_SIGN_IN')).toMatchObject({ ok: true, state: {
      account: { email: 'alex@example.com' }, plus: { access: 'trial', accessEndsAt: endsAt },
    } });
    expect(saved?.plus?.activationPending).toBe(false);
    expect(await service.hasPlusAccess()).toBe(true);
    vi.setSystemTime(vectors.expiresAt * 1000);
    expect(await service.hasPlusAccess()).toBe(false);
  });

  it('preserves a cached revocation when an older active receipt arrives signed by the next key', async () => {
    const { privateKey, publicKey } = await generateKeyPair('ES256');
    const nextKey = v.parse(ReceiptKeySchema, { ...await exportJWK(publicKey), kid: 'rotation-test' });
    const verifyRotatedReceipt = createPlusReceiptVerifier({ allowDevelopmentReceipts: true, keys: [key, nextKey] });
    const active = await verifyReceipt(vectors.receipt, vectors.subjectId);
    const revoked = await verifyReceipt(vectors.revokedReceipt, vectors.subjectId);
    const sign = (claims: ReceiptClaims) => new CompactSign(new TextEncoder().encode(JSON.stringify(claims)))
      .setProtectedHeader({ alg: 'ES256', typ: 'laterfeed-access+jwt', kid: nextKey.kid }).sign(privateKey);
    const newRevocation = await sign(revoked);
    api.getAccess.mockResolvedValueOnce({ ok: true, value: { ...snapshot(), receipt: await sign(active) } })
      .mockResolvedValueOnce({ ok: true, value: { ...snapshot('revoked'), receipt: newRevocation } });
    saved = { ...session(), plus: { activationPending: false, snapshot: snapshot('revoked'), checkout: null } };
    const service = new LaterFeedAccount(api, verifyRotatedReceipt, store, identity, open, changed, notify, openPage);
    expect(await service.handle('LATERFEED_PLUS_REFRESH')).toMatchObject({ plusError: 'invalid-response', state: { plus: { access: 'free' } } });
    expect(saved?.plus?.snapshot?.receipt).toBe(vectors.revokedReceipt);
    expect(await service.handle('LATERFEED_PLUS_REFRESH')).toMatchObject({ state: { plus: { access: 'free' } } });
    expect(saved?.plus?.snapshot?.receipt).toBe(newRevocation);
  });

  it('preserves signed access through an outage and downgrades at expiry', async () => {
    saved = savedPlus();
    api.getAccess.mockResolvedValue({ ok: false, error: { kind: 'network' } });
    expect(await account().handle('LATERFEED_PLUS_REFRESH')).toMatchObject({ plusError: 'unavailable', state: { plus: { access: 'trial' } } });
    expect(changed).not.toHaveBeenCalled();
    vi.setSystemTime(new Date(vectors.expiresAt * 1000));
    expect(await account().handle('LATERFEED_PLUS_REFRESH')).toMatchObject({ state: { plus: { access: 'free', ended: true } } });
    expect(changed).toHaveBeenCalledWith(expect.objectContaining({ state: 'active' }), true);
  });

  it('accepts a same-version refund as the fallback trial ends and permits another purchase', async () => {
    const { privateKey, publicKey } = await generateKeyPair('ES256');
    const receiptKey = v.parse(ReceiptKeySchema, { ...await exportJWK(publicKey), kid: 'refund-test' });
    const verify = createPlusReceiptVerifier({ allowDevelopmentReceipts: true, keys: [key, receiptKey] });
    const revoked = await verifyReceipt(vectors.revokedReceipt, vectors.subjectId);
    const sign = (iat: number) => new CompactSign(new TextEncoder().encode(JSON.stringify({ ...revoked, revision: 1, iat })))
      .setProtectedHeader({ alg: 'ES256', typ: 'laterfeed-access+jwt', kid: receiptKey.kid }).sign(privateKey);
    const refund: AccessSnapshot = { ...snapshot('revoked'), version: { epoch: 1, revision: 1 }, receipt: await sign(vectors.expiresAt) };
    const earlyRefund = { ...refund, receipt: await sign(vectors.expiresAt - 1) };
    const service = new LaterFeedAccount(api, verify, store, identity, open);
    saved = savedPlus();
    vi.setSystemTime((vectors.expiresAt - 1) * 1000);
    api.getAccess.mockResolvedValueOnce({ ok: true, value: earlyRefund });
    expect(await service.handle('LATERFEED_PLUS_REFRESH')).toMatchObject({ plusError: 'invalid-response', state: { plus: { access: 'trial' } } });
    vi.setSystemTime(vectors.expiresAt * 1000);
    api.getAccess.mockResolvedValueOnce({ ok: true, value: refund });
    expect(await service.handle('LATERFEED_PLUS_REFRESH')).toMatchObject({ state: { plus: { access: 'free' } } });
    api.getAccess.mockResolvedValueOnce({ ok: true, value: snapshot() });
    expect(await service.handle('LATERFEED_PLUS_REFRESH')).toMatchObject({ plusError: 'invalid-response', state: { plus: { access: 'free' } } });
    api.getAccess.mockResolvedValueOnce({ ok: true, value: refund });
    expect(await service.handle('LATERFEED_CHECKOUT')).toMatchObject({ state: { plus: { access: 'free', checkout: 'ready' } } });
    expect(open).toHaveBeenCalledOnce();
  });

  it('keeps accepting unsigned Free after ordinary trial expiry', async () => {
    saved = savedPlus();
    vi.setSystemTime(vectors.expiresAt * 1000);
    api.getAccess.mockResolvedValueOnce({ ok: true, value: { ...snapshot(), plan: 'free', state: 'none',
      reason: 'trial_expired', basis: [], receipt: null } });
    expect(await account().handle('LATERFEED_PLUS_REFRESH')).toMatchObject({ state: { plus: { access: 'free', ended: true } } });
    expect(saved?.plus?.snapshot?.receipt).toBe(vectors.receipt);
  });

  it.each(['paid', 'manual'] as const)('uses current %s expiry in account updates while preserving checkout feedback', async basis => {
    const access = snapshot(basis);
    const claims = await verifyReceipt(basis === 'paid' ? vectors.paidReceipt : vectors.manualReceipt, vectors.subjectId);
    const expiry = (claims.exp ?? 0) * 1000;
    saved = { ...session(), plus: { activationPending: false, snapshot: access, checkout: continuation } };
    api.getCheckout.mockResolvedValueOnce({ ok: true, value: checkoutStatus('Unconfirmed', 'Failed') });
    const service = account();
    await service.handle('LATERFEED_CHECKOUT_STATE');
    api.getAccess.mockResolvedValue({ ok: false, error: { kind: 'offline' } });
    vi.setSystemTime(expiry - 1);
    expect(await service.handle('LATERFEED_ACCOUNT_UPDATE')).toMatchObject({
      state: { plus: { access: 'purchased', accessEndsAt: new Date(expiry).toISOString(), checkout: 'failed' } },
    });
    expect(await service.hasPlusAccess()).toBe(true);
    notify.mockClear();
    vi.setSystemTime(expiry);
    expect(await service.hasPlusAccess()).toBe(false);
    await service.handle('LATERFEED_PLUS_REFRESH', false, 'expiry-alarm');
    expect(notify).toHaveBeenCalledExactlyOnceWith();
    expect(await service.handle('LATERFEED_ACCOUNT_UPDATE')).toMatchObject({
      action: 'LATERFEED_CHECKOUT_STATE', state: { plus: { access: 'free', ended: true, checkout: 'failed' } },
    });
  });

  it.each([
    { action: 'LATERFEED_CHECKOUT_STATE', outcome: 'Unconfirmed', state: 'Ready', checkout: 'ready' },
    { action: 'LATERFEED_CHECKOUT_STATE', outcome: 'Unconfirmed', state: 'Pending', checkout: 'pending' },
    { action: 'LATERFEED_CHECKOUT_STATE', outcome: 'Unconfirmed', state: 'Unknown', checkout: 'unknown' },
    { action: 'LATERFEED_CHECKOUT_STATE', outcome: 'Unconfirmed', state: 'Failed', checkout: 'failed' },
    { action: 'LATERFEED_CHECKOUT_STATE', outcome: 'Expired', state: 'Ready', checkout: 'expired' },
    { action: 'LATERFEED_CHECKOUT', outcome: 'Unconfirmed', state: 'Ready', checkout: 'ready' },
    { action: 'LATERFEED_CHECKOUT_RESTART', outcome: 'Unconfirmed', state: 'Ready', checkout: 'ready' },
  ] as const)('reconciles expiry during $action ending in $checkout without a panel retry', async ({ action, outcome, state, checkout }) => {
    saved = savedPlus(continuation);
    vi.setSystemTime(vectors.expiresAt * 1000 - 1000);
    const service = account();
    // Establish access/deadline before the checkout read, as on an initialized Settings page.
    await service.handle('LATERFEED_AUTH_STATE');
    let finish: (result: ApiResult<CheckoutStatus>) => void = () => { throw new Error('Checkout did not start'); };
    const checkoutApi = action === 'LATERFEED_CHECKOUT_RESTART' ? api.createCheckout : api.getCheckout;
    if (action === 'LATERFEED_CHECKOUT_RESTART') {
      api.getCheckout.mockResolvedValueOnce({ ok: true, value: checkoutStatus('Expired') });
    }
    checkoutApi.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const pending = service.handle(action);
    await vi.waitFor(() => expect(checkoutApi).toHaveBeenCalledOnce());
    changed.mockClear();
    const accessCalls = api.getAccess.mock.calls.length;
    vi.setSystemTime(vectors.expiresAt * 1000);
    // The one-shot background alarm cannot enter the busy account service.
    expect(await service.handle('LATERFEED_PLUS_REFRESH')).toEqual({ ok: false, error: 'busy' });
    finish({ ok: true, value: checkoutStatus(outcome, state) });
    expect(await pending).toMatchObject({ state: { plus: { access: 'free', ended: true, checkout } } });
    expect(changed).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ exp: vectors.expiresAt }), true);
    expect(api.getAccess).toHaveBeenCalledTimes(accessCalls);
    expect(open).toHaveBeenCalledTimes(action === 'LATERFEED_CHECKOUT_STATE' ? 0 : 1);
    expect(await service.handle('LATERFEED_ACCOUNT_UPDATE')).toMatchObject({ action, state: { plus: { access: 'free', checkout } } });
  });

  it('does not downgrade unexpired access after reading a saved checkout', async () => {
    saved = savedPlus(continuation);
    expect(await account().handle('LATERFEED_CHECKOUT_STATE')).toMatchObject({ state: { plus: { access: 'trial', checkout: 'ready' } } });
    expect(changed).not.toHaveBeenCalled();
    expect(api.getAccess).not.toHaveBeenCalled();
  });

  it('keeps newly purchased access when checkout completion crosses the trial deadline', async () => {
    const { privateKey, publicKey } = await generateKeyPair('ES256');
    const receiptKey = v.parse(ReceiptKeySchema, { ...await exportJWK(publicKey), kid: 'expiry-test' });
    const trialClaims = await verifyReceipt(vectors.receipt, vectors.subjectId);
    const sign = (claims: ReceiptClaims) => new CompactSign(new TextEncoder().encode(JSON.stringify(claims)))
      .setProtectedHeader({ alg: 'ES256', typ: 'laterfeed-access+jwt', kid: receiptKey.kid }).sign(privateKey);
    const trial = { ...snapshot(), receipt: await sign(trialClaims) };
    const paid = { ...snapshot('paid'), version: { epoch: 1, revision: 2 },
      receipt: await sign({ ...trialClaims, revision: 2, basis: ['paid'], exp: vectors.expiresAt + 60 }) };
    saved = { ...session(), plus: { activationPending: false, snapshot: trial, checkout: continuation } };
    api.getAccess.mockResolvedValueOnce({ ok: true, value: trial }).mockResolvedValueOnce({ ok: true, value: paid });
    vi.setSystemTime(vectors.expiresAt * 1000 - 1000);
    const verifyTestReceipt = createPlusReceiptVerifier({ allowDevelopmentReceipts: true, keys: [receiptKey] });
    const service = new LaterFeedAccount(api, verifyTestReceipt, store, identity, open, changed, notify, openPage);
    await service.handle('LATERFEED_PLUS_REFRESH');
    changed.mockClear();
    let finish: (result: ApiResult<CheckoutStatus>) => void = () => { throw new Error('Checkout did not start'); };
    api.getCheckout.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const pending = service.handle('LATERFEED_CHECKOUT_STATE');
    await vi.waitFor(() => expect(api.getCheckout).toHaveBeenCalledOnce());
    vi.setSystemTime(vectors.expiresAt * 1000);
    expect(await service.handle('LATERFEED_PLUS_REFRESH')).toEqual({ ok: false, error: 'busy' });
    finish({ ok: true, value: checkoutStatus('Completed') });
    expect(await pending).toMatchObject({ state: { plus: { access: 'purchased', checkout: 'completed' } } });
    expect(changed).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ revision: 2, basis: ['paid'] }), true);
    expect(saved?.plus?.snapshot).toEqual(paid);
    expect(saved?.plus?.checkout).toBeNull();
  });

  it('does not downgrade a replacement session when an expiring checkout finishes', async () => {
    saved = savedPlus(continuation);
    vi.setSystemTime(vectors.expiresAt * 1000 - 1000);
    const replacement = { ...session(), accessToken: 'replacement',
      plus: { activationPending: false, snapshot: snapshot('paid'), checkout: null } };
    api.getCheckout.mockImplementationOnce(async () => {
      vi.setSystemTime(vectors.expiresAt * 1000);
      saved = replacement;
      return { ok: true, value: checkoutStatus() };
    });
    expect(await account().handle('LATERFEED_CHECKOUT_STATE')).toMatchObject({ plusError: 'signed-out', state: { plus: { access: 'purchased' } } });
    expect(saved).toEqual(replacement);
    expect(changed).not.toHaveBeenCalled();
  });

  it('does not apply delayed access to a replacement session', async () => {
    saved = session();
    api.getAccess.mockImplementationOnce(async () => { saved = { ...session(), accessToken: 'replacement' }; return { ok: true, value: snapshot() }; });
    await account().handle('LATERFEED_PLUS_REFRESH');
    expect(saved?.plus).toBeUndefined();
    expect(changed).not.toHaveBeenCalled();
  });

  it('keeps checkout available while trial activation is temporarily unavailable', async () => {
    saved = { ...session(), plus: { activationPending: true, snapshot: null, checkout: null } };
    api.activateTrial.mockResolvedValue({ ok: false, error: { kind: 'server', status: 503 } });
    expect(await account().handle('LATERFEED_CHECKOUT')).toMatchObject({ state: { plus: { access: 'free', checkout: 'ready' } } });
    expect(saved?.plus?.activationPending).toBe(true);
  });

  it.each(['paid', 'manual'] as const)('avoids a redundant purchase for %s access', async (basis) => {
    saved = session();
    api.getAccess.mockResolvedValueOnce({ ok: true, value: snapshot(basis) });
    expect(await account().handle('LATERFEED_CHECKOUT')).toMatchObject({ state: { plus: { access: 'purchased' } } });
    expect(api.createCheckout).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
  });

  it('does not call trial or checkout after cancellation', async () => {
    identity.handle.mockResolvedValueOnce({ ok: false, error: 'cancelled' });
    expect(await account().handle('LATERFEED_SIGN_IN')).toMatchObject({ ok: false, error: 'cancelled' });
    expectNoApiCalls();
  });
});
