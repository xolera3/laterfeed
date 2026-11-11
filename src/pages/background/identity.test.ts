import * as v from 'valibot';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LaterFeedIdentity } from './identity';
import type { IdentitySession, IdentityStore } from './identityStore';
import { logger } from '../../shared/logger';

const origin = 'https://api.example.test';
const returnUri = 'https://extension.chromiumapp.org/';
const subjectId = '253a0f76-ae95-4c19-b903-02b2463e5a11';
let saved: IdentitySession | null;
let attemptInput: { returnUri: string; codeChallenge: string; clientState: string };
let store: IdentityStore;
const request = vi.fn<typeof fetch>();
const launch = vi.fn<(details: chrome.identity.WebAuthFlowDetails) => Promise<string | undefined>>();
const notify = vi.fn(async () => {});
let service: LaterFeedIdentity;
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const session = (): IdentitySession => ({ accessToken: 'private-bearer', subjectId, expiresAt: '2026-11-05T12:00:00Z', account: { email: 'alex@example.com' } });
function exchangeResponse(body: unknown): void {
  const original = request.getMockImplementation();
  request.mockImplementation(async (url, init) => {
    if (String(url).endsWith('/exchange')) return response(body);
    if (!original) throw new Error('Missing mock HTTP handler');
    return original(url, init);
  });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-04T12:00:00Z'));
  vi.clearAllMocks();
  saved = null;
  store = {
    updatePlusIfCurrent: async (token, plus) => {
      if (saved?.accessToken !== token) return false;
      saved = { ...saved, plus };
      return true;
    },
    load: async () => structuredClone(saved),
    save: async session => { saved = structuredClone(session); },
    updateAccountIfCurrent: async (token, account) => {
      if (saved?.accessToken === token) saved = { ...saved, account };
    },
    removeIfCurrent: async token => { if (saved?.accessToken === token) saved = null; },
  };
  request.mockReset();
  request.mockImplementation(async (url, init) => {
    if (String(url).endsWith('/attempts')) {
      attemptInput = v.parse(v.object({ returnUri: v.string(), codeChallenge: v.string(), clientState: v.string() }), JSON.parse(String(init?.body)));
      return response({ authorizationUrl: `${origin}/v1/auth/google?attempt=one`, expiresAt: '2026-11-04T12:10:00Z' });
    }
    if (String(url).endsWith('/exchange')) return response(session());
    if (init?.method === 'DELETE') return new Response(null, { status: 204 });
    return response({ subjectId, account: session().account });
  });
  launch.mockReset();
  launch.mockImplementation(async () => `${returnUri}?code=handoff&state=${attemptInput.clientState}`);
  service = new LaterFeedIdentity(origin, store, { getRedirectURL: () => returnUri, launchWebAuthFlow: launch }, request, notify);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('LaterFeed identity boundary', () => {
  it('calls the global fetch without binding it to the identity service', async () => {
    vi.stubGlobal('fetch', request);
    const browserService = new LaterFeedIdentity(origin, store, { getRedirectURL: () => returnUri, launchWebAuthFlow: launch }, undefined, notify);
    expect((await browserService.handle('LATERFEED_SIGN_IN')).ok).toBe(true);
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.contexts).not.toContain(browserService);
  });

  it('accepts a null display email without rejecting sign-in', async () => {
    exchangeResponse({ ...session(), account: { email: null } });
    expect(await service.handle('LATERFEED_SIGN_IN')).toMatchObject({ ok: true, state: { account: { subjectId, email: null } } });
    expect(saved?.account.email).toBeNull();
  });

  it.each([undefined, null, {}, { email: 42 }])('rejects an invalid exchange account without saving it (%#)', async account => {
    exchangeResponse({ ...session(), account });
    expect(await service.handle('LATERFEED_SIGN_IN')).toEqual({ ok: false, error: 'invalid-response' });
    expect(saved).toBeNull();
  });

  it.each(['updated@example.com', null])('persists the current server display email, including its removal (%s)', async email => {
    saved = session();
    request.mockResolvedValueOnce(response({ subjectId, account: { email } }));
    expect(await service.handle('LATERFEED_AUTH_STATE')).toMatchObject({ ok: true, state: { account: { subjectId, email } } });
    expect(saved).toEqual({ ...session(), account: { email } });
    request.mockRejectedValueOnce(new Error('offline after worker restart'));
    const restarted = new LaterFeedIdentity(origin, store, { getRedirectURL: () => returnUri, launchWebAuthFlow: launch }, request, notify);
    expect(await restarted.handle('LATERFEED_AUTH_STATE')).toMatchObject({ ok: false, error: 'unavailable', state: { account: { email } } });
  });

  it.each([
    { subjectId: '67182f60-baf4-48dc-8bb0-9675f2567288', account: { email: 'other@example.com' } },
    { subjectId, account: { email: 42 } },
    { subjectId },
  ])('preserves saved account data when session verification returns an invalid contract (%#)', async body => {
    saved = session();
    request.mockResolvedValueOnce(response(body));
    expect(await service.handle('LATERFEED_AUTH_STATE')).toMatchObject({ ok: false, error: 'invalid-response', state: { account: { subjectId, email: session().account.email } } });
    expect(saved).toEqual(session());
  });

  it('ignores display data from a delayed check after logout and login to another account', async () => {
    saved = session();
    let finish: ((response: Response) => void) | undefined;
    request.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const check = service.handle('LATERFEED_AUTH_STATE');
    await vi.waitFor(() => expect(request).toHaveBeenCalledOnce());
    await service.handle('LATERFEED_SIGN_OUT');
    const replacement = { ...session(), accessToken: 'new-bearer', subjectId: '67182f60-baf4-48dc-8bb0-9675f2567288', account: { email: 'new@example.com' } };
    exchangeResponse(replacement);
    expect((await service.handle('LATERFEED_SIGN_IN')).ok).toBe(true);
    finish?.(response({ subjectId, account: { email: 'old@example.com' } }));
    expect(await check).toMatchObject({ ok: true, state: { account: { subjectId: replacement.subjectId, email: replacement.account.email } } });
    expect(saved).toEqual({ ...replacement, plus: { activationPending: true, snapshot: null, checkout: null } });
  });

  it.each([new Error('The user did not approve access.'), { message: 'User cancelled or denied access.' }])('stays signed out when login is cancelled after logout (%#)', async cancellation => {
    saved = session();
    await service.handle('LATERFEED_SIGN_OUT');
    launch.mockRejectedValueOnce(cancellation);
    expect(await service.handle('LATERFEED_SIGN_IN')).toEqual({ ok: false, error: 'cancelled' });
    expect(await service.handle('LATERFEED_AUTH_STATE')).toMatchObject({ ok: true, state: { account: null } });
  });

  it('performs S256 handoff, persists the bearer and returns only public account data', async () => {
    const result = await service.handle('LATERFEED_SIGN_IN');
    expect(result).toEqual({ ok: true, state: { configured: true, busy: false, account: { subjectId, expiresAt: session().expiresAt, email: session().account.email } } });
    expect(saved).toEqual({ ...session(), plus: { activationPending: true, snapshot: null, checkout: null } });
    const attemptCall = request.mock.calls[0];
    const input: unknown = JSON.parse(String(attemptCall[1]?.body));
    const verifier = v.parse(v.object({ codeVerifier: v.string() }), JSON.parse(String(request.mock.calls[1][1]?.body))).codeVerifier;
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(attemptInput.clientState).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(attemptInput.clientState).not.toBe(verifier);
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
    const challenge = btoa(String.fromCharCode(...digest)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
    expect(input).toEqual({ returnUri, codeChallenge: challenge, clientState: attemptInput.clientState });
    expect(request.mock.calls[1][1]?.body).toBe(JSON.stringify({ code: 'handoff', codeVerifier: verifier }));
    expect(launch).toHaveBeenCalledWith({ interactive: true, url: `${origin}/v1/auth/google?attempt=one` });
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
  ])('rejects malformed or mismatched callback before exchange (%#)', async callback => {
    launch.mockImplementationOnce(async () => callback(attemptInput.clientState ?? ''));
    expect(await service.handle('LATERFEED_SIGN_IN')).toEqual({ ok: false, error: 'invalid-response' });
    expect(request).toHaveBeenCalledTimes(1);
    expect(saved).toBeNull();
  });

  it.each(['Authorization page could not be loaded.', 'Browser error with sensitive URL'])('reports browser failure without exposing its text and allows a fresh attempt (%s)', async message => {
    const warning = vi.spyOn(logger, 'warn').mockImplementation(() => {});
    launch.mockRejectedValueOnce(new Error(message));
    expect(await service.handle('LATERFEED_SIGN_IN')).toEqual({ ok: false, error: 'failed' });
    expect(warning).toHaveBeenCalledExactlyOnceWith('LaterFeed browser authorization failed; check service auth logs, cookies and device/server time');
    expect((await service.handle('LATERFEED_SIGN_IN')).ok).toBe(true);
    warning.mockRestore();
  });

  it('releases a stalled browser flow at the server deadline and ignores its late callback', async () => {
    vi.useFakeTimers();
    let finish: ((value: string) => void) | undefined;
    launch.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const login = service.handle('LATERFEED_SIGN_IN');
    await vi.waitFor(() => expect(launch).toHaveBeenCalledOnce());
    const state = attemptInput.clientState;
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(await login).toEqual({ ok: false, error: 'expired' });
    finish?.(`${returnUri}?code=late&state=${state}`);
    await Promise.resolve();
    expect(saved).toBeNull();
    expect(request).toHaveBeenCalledOnce();
  });

  it('blocks concurrent interactive operations while allowing public state reads', async () => {
    let finish: ((value: string) => void) | undefined;
    launch.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const login = service.handle('LATERFEED_SIGN_IN');
    await vi.waitFor(() => expect(launch).toHaveBeenCalledOnce());
    expect(await service.handle('LATERFEED_SIGN_IN')).toEqual({ ok: false, error: 'busy' });
    expect(await service.handle('LATERFEED_SIGN_OUT')).toEqual({ ok: false, error: 'busy' });
    expect(await service.handle('LATERFEED_AUTH_STATE')).toMatchObject({ ok: true, state: { busy: true } });
    finish?.(`${returnUri}?code=one&state=${attemptInput.clientState}`);
    expect((await login).ok).toBe(true);
  });

  it('does not retry an exchange whose committed response may have been lost', async () => {
    const original = request.getMockImplementation();
    request.mockImplementation(async (url, init) => {
      if (String(url).endsWith('/exchange')) throw new Error('network lost after server commit');
      if (!original) throw new Error('Missing mock HTTP handler');
      return original(url, init);
    });
    expect(await service.handle('LATERFEED_SIGN_IN')).toEqual({ ok: false, error: 'unavailable' });
    expect(request).toHaveBeenCalledTimes(2);
    expect(saved).toBeNull();
  });

  it.each([400, 401, 413, 429, 500, 503])('handles HTTP %s without assuming a JSON problem body or retrying', async status => {
    request.mockResolvedValueOnce(new Response(null, { status }));
    expect(await service.handle('LATERFEED_SIGN_IN')).toEqual({ ok: false,
      error: status === 429 ? 'rate-limited' : status === 400 || status === 413 ? 'rejected' : 'unavailable' });
    expect(launch).not.toHaveBeenCalled();
    expect(request).toHaveBeenCalledOnce();
  });

  it('accepts a valid attempt when the server clock is ahead', async () => {
    const original = request.getMockImplementation();
    request.mockImplementation(async (url, init) => {
      if (!original) throw new Error('Missing mock HTTP handler');
      const result = await original(url, init);
      if (String(url).endsWith('/attempts')) return response({ authorizationUrl: `${origin}/v1/auth/google?attempt=one`, expiresAt: '2026-11-04T12:10:30Z' });
      return result;
    });
    expect((await service.handle('LATERFEED_SIGN_IN')).ok).toBe(true);
    expect(launch).toHaveBeenCalledOnce();
  });

  it('reports storage errors without disguising unexpected failures as storage errors', async () => {
    const { StorageAccessError } = await import('../../shared/storageAccess');
    vi.spyOn(store, 'save').mockRejectedValueOnce(new StorageAccessError('storage-io-failed', 'Disk unavailable'));
    expect(await service.handle('LATERFEED_SIGN_IN')).toEqual({ ok: false, error: 'storage' });
    vi.spyOn(store, 'load').mockRejectedValueOnce(new TypeError('Unexpected implementation defect'));
    expect(await service.handle('LATERFEED_AUTH_STATE')).toEqual({ ok: false, error: 'failed' });
  });

  it('rejects a foreign authorization origin', async () => {
    request.mockResolvedValueOnce(response({ authorizationUrl: 'https://evil.test/v1/auth/google', expiresAt: '2026-11-04T12:10:00Z' }));
    expect(await service.handle('LATERFEED_SIGN_IN')).toEqual({ ok: false, error: 'invalid-response' });
    expect(launch).not.toHaveBeenCalled();
  });

  it('loads and verifies a persisted session in a new worker instance', async () => {
    await service.handle('LATERFEED_SIGN_IN');
    const restarted = new LaterFeedIdentity(origin, store, { getRedirectURL: () => returnUri, launchWebAuthFlow: launch }, request, notify);
    expect(await restarted.handle('LATERFEED_AUTH_STATE')).toMatchObject({ ok: true, state: { account: { subjectId } } });
    expect(request).toHaveBeenLastCalledWith(`${origin}/v1/auth/session`, expect.objectContaining({
      headers: { Authorization: 'Bearer private-bearer' }, credentials: 'omit', redirect: 'error', cache: 'no-store',
    }));
  });

  it.each(['expired', 'revoked'] as const)('treats an %s session as signed out without starting login', async mode => {
    saved = session();
    if (mode === 'expired') vi.setSystemTime(new Date('2026-11-06T12:00:00Z'));
    else request.mockResolvedValueOnce(new Response(null, { status: 401 }));
    expect(await service.handle('LATERFEED_AUTH_STATE')).toEqual({ ok: true, state: { configured: true, busy: false, account: null } });
    expect(saved).toEqual(mode === 'revoked' ? null : session());
    expect(launch).not.toHaveBeenCalled();
  });

  it('preserves the credential on a technical session-check failure', async () => {
    saved = session();
    request.mockResolvedValueOnce(new Response(null, { status: 503 }));
    expect(await service.handle('LATERFEED_AUTH_STATE')).toEqual({ ok: false, error: 'unavailable', state: { configured: true, busy: false, account: { subjectId, expiresAt: session().expiresAt, email: session().account.email } } });
    expect(saved).toEqual(session());
  });

  it.each([200, 401])('does not resurrect a logged-out session after a delayed GET returns %s', async status => {
    saved = session();
    let finish: ((response: Response) => void) | undefined;
    request.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const check = service.handle('LATERFEED_AUTH_STATE');
    await vi.waitFor(() => expect(request).toHaveBeenCalledOnce());
    await service.handle('LATERFEED_SIGN_OUT');
    finish?.(status === 200 ? response({ subjectId, account: session().account }) : new Response(null, { status }));
    expect(await check).toMatchObject({ ok: true, state: { account: null } });
    expect(saved).toBeNull();
  });

  it('revokes logout and clears only the identity document', async () => {
    saved = session();
    expect(await service.handle('LATERFEED_SIGN_OUT')).toEqual({ ok: true, state: { configured: true, busy: false, account: null } });
    expect(request).toHaveBeenCalledWith(`${origin}/v1/auth/session`, expect.objectContaining({ method: 'DELETE', headers: { Authorization: 'Bearer private-bearer' } }));
    expect(saved).toBeNull();
  });

  it('preserves a session when logout cannot be confirmed, allowing an explicit retry', async () => {
    saved = session();
    request.mockRejectedValueOnce(new Error('offline'));
    expect(await service.handle('LATERFEED_SIGN_OUT')).toEqual({ ok: false, error: 'unavailable' });
    expect(saved).toEqual(session());
  });

  it('reports rate-limited sign-out and permits a later retry without discarding the session', async () => {
    saved = session();
    request.mockResolvedValueOnce(new Response(null, { status: 429 }));
    expect(await service.handle('LATERFEED_SIGN_OUT')).toEqual({ ok: false, error: 'rate-limited' });
    expect(saved).toEqual(session());
    expect(await service.handle('LATERFEED_SIGN_OUT')).toMatchObject({ ok: true, state: { account: null } });
    expect(saved).toBeNull();
  });

  it('confirms sign-out with one session read after the DELETE reply is lost', async () => {
    saved = session();
    request.mockRejectedValueOnce(new Error('reply lost after commit'))
      .mockResolvedValueOnce(new Response(null, { status: 401 }));
    expect(await service.handle('LATERFEED_SIGN_OUT')).toMatchObject({ ok: true, state: { account: null } });
    expect(saved).toBeNull();
    expect(request.mock.calls.map(([, init]) => init?.method ?? 'GET')).toEqual(['DELETE', 'GET']);
  });

  it.each([200, 400, 403, 413])('does not retry a rejected or invalid sign-out response (%s)', async status => {
    saved = session();
    request.mockResolvedValueOnce(new Response(null, { status }));
    expect(await service.handle('LATERFEED_SIGN_OUT')).toEqual({ ok: false, error: status >= 400 ? 'rejected' : 'invalid-response' });
    expect(request).toHaveBeenCalledOnce();
    expect(saved).toEqual(session());
  });

  it('removes an expired record on explicit logout without a server request', async () => {
    saved = session();
    vi.setSystemTime(new Date('2026-11-06T12:00:00Z'));
    expect(await service.handle('LATERFEED_SIGN_OUT')).toMatchObject({ ok: true, state: { account: null } });
    expect(saved).toBeNull();
    expect(request).not.toHaveBeenCalled();
  });

  it('leaves auth unavailable without configuration and never launches a browser', async () => {
    const disabled = new LaterFeedIdentity(null, store, { getRedirectURL: () => returnUri, launchWebAuthFlow: launch }, request, notify);
    expect(await disabled.handle('LATERFEED_AUTH_STATE')).toEqual({ ok: true, state: { configured: false, account: null, busy: false } });
    expect(await disabled.handle('LATERFEED_SIGN_IN')).toEqual({ ok: false, error: 'unconfigured' });
    expect(request).not.toHaveBeenCalled();
    expect(launch).not.toHaveBeenCalled();
  });
});
