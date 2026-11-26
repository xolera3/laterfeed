import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LaterFeedIdentity } from './identity';
import type { IdentitySession, IdentityStore } from './identityStore';
import type { ApiError, ApiResult, LaterFeedApi } from '../../shared/laterfeedApi';
import { logger } from '../../shared/logger';
import { StorageAccessError } from '../../shared/storageAccess';
const origin = 'https://api.example.test';
const returnUri = 'https://extension.chromiumapp.org/';
const subjectId = '253a0f76-ae95-4c19-b903-02b2463e5a11';
let saved: IdentitySession | null;
let store: IdentityStore;
const api = {
  origin,
  createAuthAttempt: vi.fn<LaterFeedApi['createAuthAttempt']>(),
  exchangeCode: vi.fn<LaterFeedApi['exchangeCode']>(),
  getSession: vi.fn<LaterFeedApi['getSession']>(),
  renewSession: vi.fn<LaterFeedApi['renewSession']>(),
  revokeSession: vi.fn<LaterFeedApi['revokeSession']>(),
};
const launch = vi.fn<(details: chrome.identity.WebAuthFlowDetails) => Promise<string | undefined>>();
const notify = vi.fn(async () => { });
const browser = { getRedirectURL: () => returnUri, launchWebAuthFlow: launch };
let service: LaterFeedIdentity;
const session = (): IdentitySession => ({ accessToken: 'private-bearer', subjectId, expiresAt: '2027-01-01T12:00:00Z', renewAfter: 180, account: { email: 'alex@example.com' } });
const attempt = () => ({ authorizationUrl: `${origin}/v1/auth/google?attempt=one`, expiresAt: '2026-11-04T12:10:00Z' });
const clientState = () => api.createAuthAttempt.mock.calls.at(-1)?.[0].clientState ?? '';
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-04T12:00:00Z'));
  vi.resetAllMocks();
  saved = null;
  store = {
    load: async () => structuredClone(saved),
    save: async (value) => { saved = structuredClone(value); },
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
  api.createAuthAttempt.mockResolvedValue({ ok: true, value: attempt() });
  api.exchangeCode.mockResolvedValue({ ok: true, value: session() });
  api.getSession.mockResolvedValue({ ok: true, value: { subjectId, account: session().account, renewAfter: session().renewAfter } });
  api.revokeSession.mockResolvedValue({ ok: true, value: undefined });
  launch.mockImplementation(async () => `${returnUri}?code=handoff&state=${clientState()}`);
  service = new LaterFeedIdentity(api, store, browser, notify);
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
describe('LaterFeed identity workflow', () => {
  it('accepts a null display email', async () => {
    api.exchangeCode.mockResolvedValueOnce({ ok: true, value: { ...session(), account: { email: null } } });
    expect(await service.handle('LATERFEED_SIGN_IN')).toMatchObject({ ok: true, state: { account: { subjectId, email: null } } });
    expect(saved?.account.email).toBeNull();
  });

  it.each(['updated@example.com', null])('persists display email changes (%s) across worker restart', async (email) => {
    saved = session();
    api.getSession.mockResolvedValueOnce({ ok: true, value: { subjectId, account: { email }, renewAfter: session().renewAfter } });
    await service.handle('LATERFEED_AUTH_STATE');
    expect(saved).toEqual({ ...session(), account: { email } });
    api.getSession.mockResolvedValueOnce({ ok: false, error: { kind: 'network' } });
    const restarted = new LaterFeedIdentity(api, store, browser, notify);
    expect(await restarted.handle('LATERFEED_AUTH_STATE')).toMatchObject({ ok: false, error: 'unavailable', state: { account: { email } } });
  });

  it('rejects a session check for another subject without updating the saved account', async () => {
    saved = session();
    api.getSession.mockResolvedValueOnce({ ok: true, value: { subjectId: '67182f60-baf4-48dc-8bb0-9675f2567288', account: { email: 'other@example.com' }, renewAfter: 1 } });
    expect(await service.handle('LATERFEED_AUTH_STATE')).toMatchObject({ ok: false, error: 'invalid-response' });
    expect(saved).toEqual(session());
  });

  it('ignores a delayed check after logout and login to another account', async () => {
    saved = session();
    let finish: ((result: Awaited<ReturnType<LaterFeedApi['getSession']>>) => void) | undefined;
    api.getSession.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const checking = service.handle('LATERFEED_AUTH_STATE');
    await vi.waitFor(() => expect(api.getSession).toHaveBeenCalledOnce());
    await service.handle('LATERFEED_SIGN_OUT');
    const replacement = { ...session(), accessToken: 'replacement', subjectId: '67182f60-baf4-48dc-8bb0-9675f2567288', account: { email: 'new@example.com' } };
    api.exchangeCode.mockResolvedValueOnce({ ok: true, value: replacement });
    await service.handle('LATERFEED_SIGN_IN');
    finish?.({ ok: true, value: { subjectId, account: { email: 'old@example.com' }, renewAfter: 1 } });
    expect(await checking).toMatchObject({ state: { account: { subjectId: replacement.subjectId, email: replacement.account.email } } });
    expect(saved?.accessToken).toBe('replacement');
  });

  it.each([new Error('The user did not approve access.'), { message: 'User cancelled or denied access.' }])('keeps cancellation distinct from failure (%#)', async (cancellation) => {
    launch.mockRejectedValueOnce(cancellation);
    expect(await service.handle('LATERFEED_SIGN_IN')).toEqual({ ok: false, error: 'cancelled' });
    expect(saved).toBeNull();
    expect(api.exchangeCode).not.toHaveBeenCalled();
  });

  it('performs S256 handoff, persists the bearer and returns only public account data', async () => {
    const result = await service.handle('LATERFEED_SIGN_IN');
    const input = api.createAuthAttempt.mock.calls[0][0];
    const exchange = api.exchangeCode.mock.calls[0][0];
    expect(exchange.codeVerifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(input.clientState).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(input.clientState).not.toBe(exchange.codeVerifier);
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(exchange.codeVerifier)));
    const challenge = btoa(String.fromCharCode(...digest)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
    expect(input).toEqual({ returnUri, codeChallenge: challenge, clientState: clientState() });
    expect(exchange.code).toBe('handoff');
    expect(launch).toHaveBeenCalledWith({ interactive: true, url: attempt().authorizationUrl });
    expect(saved).toEqual({ ...session(), plus: { activationPending: true, snapshot: null, checkout: null } });
    expect(JSON.stringify(result)).not.toContain('private-bearer');
    expect(notify).toHaveBeenCalledOnce();
  });

  it.each([
    (state: string) => `${returnUri}?code=one&state=${state}&state=${state}`,
    (state: string) => `${returnUri}?code=one&code=two&state=${state}`,
    () => `${returnUri}?code=one&state=wrong`,
    (state: string) => `https://evil.test/?code=one&state=${state}`,
    (state: string) => `${returnUri}wrong?code=one&state=${state}`,
    (state: string) => `${returnUri}?state=${state}`,
    (state: string) => `${returnUri}?code=&state=${state}`,
    (state: string) => `${returnUri}?code=one&state=${state}#token`,
  ])('rejects a malformed or mismatched callback before exchange (%#)', async (callback) => {
    launch.mockImplementationOnce(async () => callback(clientState()));
    expect(await service.handle('LATERFEED_SIGN_IN')).toEqual({ ok: false, error: 'invalid-response' });
    expect(api.exchangeCode).not.toHaveBeenCalled();
  });

  it.each(['Authorization page could not be loaded.', 'Browser error with sensitive URL'])('does not expose browser failure text (%s)', async (message) => {
    const warning = vi.spyOn(logger, 'warn').mockImplementation(() => { });
    launch.mockRejectedValueOnce(new Error(message));
    expect(await service.handle('LATERFEED_SIGN_IN')).toEqual({ ok: false, error: 'browser-authorization-failed' });
    expect(warning).toHaveBeenCalledExactlyOnceWith('LaterFeed browser authorization failed before receiving a sign-in callback');
    expect((await service.handle('LATERFEED_SIGN_IN')).ok).toBe(true);
  });

  it('bounds browser waiting and ignores a late callback', async () => {
    vi.useFakeTimers();
    let finish: ((value: string) => void) | undefined;
    launch.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const login = service.handle('LATERFEED_SIGN_IN');
    await vi.waitFor(() => expect(launch).toHaveBeenCalledOnce());
    await vi.advanceTimersByTimeAsync(10 * 60000);
    expect(await login).toEqual({ ok: false, error: 'expired' });
    finish?.(`${returnUri}?code=late&state=${clientState()}`);
    await Promise.resolve();
    expect(api.exchangeCode).not.toHaveBeenCalled();
  });

  it('blocks concurrent interactive operations while allowing public state reads', async () => {
    let finish: ((value: string) => void) | undefined;
    launch.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const login = service.handle('LATERFEED_SIGN_IN');
    await vi.waitFor(() => expect(launch).toHaveBeenCalledOnce());
    expect(await service.handle('LATERFEED_SIGN_IN')).toEqual({ ok: false, error: 'busy' });
    expect(await service.handle('LATERFEED_SIGN_OUT')).toEqual({ ok: false, error: 'busy' });
    expect(await service.handle('LATERFEED_AUTH_STATE')).toMatchObject({ state: { busy: true } });
    finish?.(`${returnUri}?code=one&state=${clientState()}`);
    expect((await login).ok).toBe(true);
  });

  it('does not retry an exchange whose committed response may have been lost', async () => {
    api.exchangeCode.mockResolvedValueOnce({ ok: false, error: { kind: 'network' } });
    expect(await service.handle('LATERFEED_SIGN_IN')).toEqual({ ok: false, error: 'unavailable' });
    expect(api.exchangeCode).toHaveBeenCalledOnce();
    expect(saved).toBeNull();
  });

  it.each<[ApiError, string]>([
    [{ kind: 'rejected', status: 400 }, 'rejected'], [{ kind: 'unauthorized', status: 401 }, 'unavailable'],
    [{ kind: 'rejected', status: 413 }, 'rejected'], [{ kind: 'rate-limited', status: 429 }, 'rate-limited'],
    [{ kind: 'offline' }, 'offline'], [{ kind: 'server', status: 503 }, 'unavailable'], [{ kind: 'invalid-response' }, 'invalid-response'],
  ])('maps a failed authentication attempt (%j) without saving or retrying', async (error, code) => {
    api.createAuthAttempt.mockResolvedValueOnce({ ok: false, error });
    expect(await service.handle('LATERFEED_SIGN_IN')).toEqual({ ok: false, error: code });
    expect(api.createAuthAttempt).toHaveBeenCalledOnce();
    expect(launch).not.toHaveBeenCalled();
    expect(saved).toBeNull();
  });

  it('accepts a valid attempt when the server clock is ahead', async () => {
    api.createAuthAttempt.mockResolvedValueOnce({ ok: true, value: { ...attempt(), expiresAt: '2026-11-04T12:10:30Z' } });
    expect((await service.handle('LATERFEED_SIGN_IN')).ok).toBe(true);
  });

  it('distinguishes storage failure from an unexpected implementation failure', async () => {
    vi.spyOn(store, 'save').mockRejectedValueOnce(new StorageAccessError('storage-io-failed', 'Unavailable'));
    expect(await service.handle('LATERFEED_SIGN_IN')).toEqual({ ok: false, error: 'storage' });
    vi.spyOn(store, 'load').mockRejectedValueOnce(new TypeError('Defect'));
    expect(await service.handle('LATERFEED_AUTH_STATE')).toEqual({ ok: false, error: 'failed' });
  });

  it('rejects a foreign authorization origin', async () => {
    api.createAuthAttempt.mockResolvedValueOnce({ ok: true, value: { ...attempt(), authorizationUrl: 'https://evil.test/' } });
    expect(await service.handle('LATERFEED_SIGN_IN')).toEqual({ ok: false, error: 'invalid-response' });
    expect(launch).not.toHaveBeenCalled();
  });

  it('treats a locally expired session as signed out without API calls while preserving stored state', async () => {
    saved = session();
    vi.setSystemTime(new Date('2027-01-02T12:00:00Z'));
    expect(await service.handle('LATERFEED_AUTH_STATE')).toMatchObject({ ok: true, state: { account: null } });
    expect(saved).toEqual(session());
    expect(api.renewSession).not.toHaveBeenCalled();
    expect(api.getSession).not.toHaveBeenCalled();
    expect(launch).not.toHaveBeenCalled();
  });

  it('treats a revoked session as signed out without starting login', async () => {
    saved = session();
    api.getSession.mockResolvedValueOnce({ ok: false, error: { kind: 'unauthorized', status: 401 } });
    expect(await service.handle('LATERFEED_AUTH_STATE')).toMatchObject({ ok: true, state: { account: null } });
    expect(saved).toBeNull();
    expect(api.getSession).toHaveBeenCalledExactlyOnceWith(session().accessToken);
    expect(launch).not.toHaveBeenCalled();
  });

  it('uses the server window from the latest status check to decide when to renew', async () => {
    saved = session();
    const renewAfter = 120;
    const due = Date.parse(saved.expiresAt) - renewAfter * 60_000;
    const expiresAt = '2027-03-25T12:00:00Z';
    const status = { subjectId, account: saved.account, renewAfter };
    api.getSession.mockResolvedValue({ ok: true, value: status });
    await service.handle('LATERFEED_AUTH_STATE');
    expect(saved?.renewAfter).toBe(renewAfter);
    vi.setSystemTime(due - 1);
    await service.handle('LATERFEED_AUTH_STATE');
    expect(api.renewSession).not.toHaveBeenCalled();
    vi.setSystemTime(due);
    await service.handle('LATERFEED_AUTH_STATE', 'verify-only');
    expect(api.renewSession).not.toHaveBeenCalled();
    api.renewSession.mockResolvedValueOnce({ ok: true, value: { expiresAt, renewAfter: session().renewAfter } });
    expect(await service.handle('LATERFEED_AUTH_STATE')).toMatchObject({ ok: true, state: { account: { expiresAt } } });
    expect(saved).toEqual({ ...session(), expiresAt, renewAfter });
    await service.handle('LATERFEED_AUTH_STATE');
    expect(api.renewSession).toHaveBeenCalledExactlyOnceWith(session().accessToken);
    expect(api.getSession).toHaveBeenCalledTimes(5);
  });

  it('retains the bearer after a failed renewal and recovers before the local deadline, without retrying after expiry', async () => {
    saved = session();
    const originalExpiry = Date.parse(saved.expiresAt);
    vi.setSystemTime(originalExpiry - 60_000);
    api.renewSession.mockResolvedValueOnce({ ok: false, error: { kind: 'network' } });
    expect(await service.handle('LATERFEED_AUTH_STATE')).toMatchObject({ ok: false, error: 'unavailable' });
    expect(saved).toEqual(session());
    expect(api.renewSession).toHaveBeenCalledOnce();
    vi.setSystemTime(originalExpiry - 30_000);
    const expiresAt = '2027-03-25T12:00:00Z';
    api.renewSession.mockResolvedValueOnce({ ok: true, value: { expiresAt, renewAfter: session().renewAfter } });
    expect(await service.handle('LATERFEED_AUTH_STATE')).toMatchObject({ ok: true, state: { account: { expiresAt } } });
    expect(api.renewSession.mock.calls).toEqual([[session().accessToken], [session().accessToken]]);
    vi.setSystemTime(Date.parse(expiresAt) + 60_000);
    expect(await service.handle('LATERFEED_AUTH_STATE')).toMatchObject({ ok: true, state: { account: null } });
    expect(api.renewSession).toHaveBeenCalledTimes(2);
    expect(launch).not.toHaveBeenCalled();
  });

  it('does not resurrect a signed-out session after a delayed renewal', async () => {
    saved = session();
    vi.setSystemTime(Date.parse(saved.expiresAt) - 60_000);
    let finish: ((result: Awaited<ReturnType<LaterFeedApi['renewSession']>>) => void) | undefined;
    api.renewSession.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const check = service.handle('LATERFEED_AUTH_STATE');
    await vi.waitFor(() => expect(api.renewSession).toHaveBeenCalledOnce());
    await service.handle('LATERFEED_SIGN_OUT');
    finish?.({ ok: true, value: { expiresAt: '2027-03-25T12:00:00Z', renewAfter: 10 } });
    expect(await check).toMatchObject({ ok: true, state: { account: null } });
    expect(saved).toBeNull();
  });

  it('verifies a saved session in a new service and preserves it through an outage', async () => {
    saved = session();
    const restarted = new LaterFeedIdentity(api, store, browser, notify);
    expect(await restarted.handle('LATERFEED_AUTH_STATE')).toMatchObject({ state: { account: { subjectId } } });
    expect(api.getSession).toHaveBeenCalledExactlyOnceWith('private-bearer');
    api.getSession.mockResolvedValueOnce({ ok: false, error: { kind: 'server', status: 503 } });
    expect(await restarted.handle('LATERFEED_AUTH_STATE')).toMatchObject({ ok: false, error: 'unavailable', state: { account: { subjectId } } });
    expect(saved).toEqual(session());
  });

  it.each([true, false])('does not resurrect a logged-out session after a delayed check (%s)', async (active) => {
    saved = session();
    let finish: ((result: Awaited<ReturnType<LaterFeedApi['getSession']>>) => void) | undefined;
    api.getSession.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const check = service.handle('LATERFEED_AUTH_STATE');
    await vi.waitFor(() => expect(api.getSession).toHaveBeenCalledOnce());
    await service.handle('LATERFEED_SIGN_OUT');
    finish?.(active ? { ok: true, value: { subjectId, account: session().account, renewAfter: session().renewAfter } } : { ok: false, error: { kind: 'unauthorized', status: 401 } });
    expect(await check).toMatchObject({ state: { account: null } });
    expect(saved).toBeNull();
  });

  it.each<ApiResult<void>>([{ ok: true, value: undefined }, { ok: false, error: { kind: 'unauthorized', status: 401 } }])('clears the saved credential after confirmed revocation (%j)', async (result) => {
    saved = session();
    api.revokeSession.mockResolvedValueOnce(result);
    expect(await service.handle('LATERFEED_SIGN_OUT')).toMatchObject({ ok: true, state: { account: null } });
    expect(api.revokeSession).toHaveBeenCalledExactlyOnceWith('private-bearer');
    expect(saved).toBeNull();
  });

  it('keeps an uncertain logout available for explicit retry', async () => {
    saved = session();
    api.revokeSession.mockResolvedValueOnce({ ok: false, error: { kind: 'network' } });
    expect(await service.handle('LATERFEED_SIGN_OUT')).toEqual({ ok: false, error: 'unavailable' });
    expect(saved).toEqual(session());
    expect(api.getSession).toHaveBeenCalledOnce();
  });

  it('confirms a lost revocation reply with one session check', async () => {
    saved = session();
    api.revokeSession.mockResolvedValueOnce({ ok: false, error: { kind: 'network' } });
    api.getSession.mockResolvedValueOnce({ ok: false, error: { kind: 'unauthorized', status: 401 } });
    expect(await service.handle('LATERFEED_SIGN_OUT')).toMatchObject({ ok: true, state: { account: null } });
    expect(api.revokeSession).toHaveBeenCalledOnce();
    expect(api.getSession).toHaveBeenCalledOnce();
    expect(saved).toBeNull();
  });

  it.each<ApiError>([{ kind: 'offline' }, { kind: 'rate-limited', status: 429 }, { kind: 'rejected', status: 403 }, { kind: 'invalid-response' }])('stops on $kind without confirming or discarding the session', async (error) => {
    saved = session();
    api.revokeSession.mockResolvedValueOnce({ ok: false, error });
    expect(await service.handle('LATERFEED_SIGN_OUT')).toEqual({ ok: false, error: error.kind });
    expect(api.getSession).not.toHaveBeenCalled();
    expect(saved).toEqual(session());
    expect((await service.handle('LATERFEED_SIGN_OUT')).ok).toBe(true);
  });

  it('revokes a locally expired bearer and preserves it if the outcome is uncertain', async () => {
    saved = session();
    vi.setSystemTime(new Date('2027-01-02T12:00:00Z'));
    api.revokeSession.mockResolvedValueOnce({ ok: false, error: { kind: 'network' } });
    expect(await service.handle('LATERFEED_SIGN_OUT')).toMatchObject({ ok: false, error: 'unavailable' });
    expect(saved).toEqual(session());
    expect(api.revokeSession).toHaveBeenCalledExactlyOnceWith(session().accessToken);
    expect(await service.handle('LATERFEED_SIGN_OUT')).toMatchObject({ ok: true, state: { account: null } });
    expect(saved).toBeNull();
  });

  it('reports offline when browser authorization fails without internet', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    launch.mockRejectedValueOnce(new Error('Authorization page could not be loaded.'));
    expect(await service.handle('LATERFEED_SIGN_IN')).toEqual({ ok: false, error: 'offline' });
    vi.unstubAllGlobals();
  });

  it('leaves authentication unavailable without configuration', async () => {
    const disabled = new LaterFeedIdentity(null, store, browser, notify);
    expect(await disabled.handle('LATERFEED_AUTH_STATE')).toMatchObject({ state: { configured: false, account: null } });
    expect(await disabled.handle('LATERFEED_SIGN_IN')).toEqual({ ok: false, error: 'unconfigured' });
    expect(api.createAuthAttempt).not.toHaveBeenCalled();
    expect(launch).not.toHaveBeenCalled();
  });
});
