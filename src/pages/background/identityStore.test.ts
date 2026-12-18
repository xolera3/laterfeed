import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureStorageAccess } from '../../shared/storageAccess';
import { createIdentityStore, IDENTITY_STORAGE_KEY } from './identityStore';

const origin = 'https://api.example.test';
const session = { accessToken: 'private-bearer', subjectId: '253a0f76-ae95-4c19-b903-02b2463e5a11', expiresAt: '2026-11-05T12:00:00Z', renewAfter: 90, account: { email: 'alex@example.com' } };
let data: Record<string, unknown>;
const set = vi.fn(async (values: Record<string, unknown>) => { Object.assign(data, structuredClone(values)); });
const remove = vi.fn(async (key: string) => { delete data[key]; });

beforeEach(() => {
  data = { settings: { enabled: true }, cachedVideos: ['unchanged'] };
  vi.clearAllMocks();
  configureStorageAccess(async () => {});
  vi.stubGlobal('chrome', { storage: { local: {
    get: vi.fn(async (keys: string[]) => Object.fromEntries(keys.map(key => [key, structuredClone(data[key])]))),
    set, remove,
  } } });
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('LaterFeed session in local storage', () => {
  it('preserves activation and checkout recovery when display data changes and rejects stale access writes', async () => {
    const store = createIdentityStore(origin);
    const plus = { activationPending: true, snapshot: null, checkout: { key: 'pending-key', attemptId: null } };
    await store.save({ ...session, plus });
    await store.updateStatusIfCurrent(session.accessToken, { account: { email: 'updated@example.com' }, renewAfter: 30 });
    expect((await store.load())?.plus).toEqual(plus);
    await store.save({ ...session, accessToken: 'new-token' });
    expect(await store.updatePlusIfCurrent(session.accessToken, plus)).toBe(false);
    expect((await store.load())?.plus).toBeUndefined();
  });
  it('updates only the checked session without rolling back newer Plus, expiry or window data', async () => {
    const store = createIdentityStore(origin);
    await store.save(session);
    const plus = { activationPending: false, snapshot: null, checkout: { key: 'latest-checkout', attemptId: null } };
    const expiresAt = '2026-11-20T12:00:00Z';
    await Promise.all([store.updatePlusIfCurrent(session.accessToken, plus), store.updateRenewalIfCurrent(session.accessToken, { expiresAt, renewAfter: 60 })]);
    await store.updateRenewalIfCurrent(session.accessToken, { expiresAt: '2026-11-19T13:00:00+01:00', renewAfter: 1 });
    expect(await store.load()).toEqual({ ...session, expiresAt, renewAfter: 60, plus });
    await store.updateRenewalIfCurrent(session.accessToken, { expiresAt, renewAfter: 45 });
    expect(await store.load()).toEqual({ ...session, expiresAt, renewAfter: 45, plus });
    await store.save({ ...session, accessToken: 'replacement' });
    await store.updateRenewalIfCurrent(session.accessToken, { expiresAt, renewAfter: 60 });
    await createIdentityStore('https://other.example.test').updateRenewalIfCurrent('replacement', { expiresAt, renewAfter: 60 });
    expect(await store.load()).toEqual({ ...session, accessToken: 'replacement' });
    await store.removeIfCurrent('replacement');
    await store.updateRenewalIfCurrent('replacement', { expiresAt, renewAfter: 60 });
    expect(await store.load()).toBeNull();
  });
  it('persists display changes and null without changing the bearer or unrelated data', async () => {
    const store = createIdentityStore(origin);
    await store.save(session);
    await store.updateStatusIfCurrent(session.accessToken, { account: { email: 'changed@example.com' }, renewAfter: 30 });
    expect(await createIdentityStore(origin).load()).toEqual({ ...session, renewAfter: 30, account: { email: 'changed@example.com' } });
    await store.updateStatusIfCurrent(session.accessToken, { account: { email: null }, renewAfter: 30 });
    expect(await createIdentityStore(origin).load()).toEqual({ ...session, renewAfter: 30, account: { email: null } });
    set.mockClear();
    await store.updateStatusIfCurrent(session.accessToken, { account: { email: null }, renewAfter: 30 });
    expect(set).not.toHaveBeenCalled();
    expect(data.settings).toEqual({ enabled: true });
    expect(data.cachedVideos).toEqual(['unchanged']);
  });

  it('does not resurrect a removed session or overwrite a replacement with old display data', async () => {
    const store = createIdentityStore(origin);
    await store.save(session);
    await Promise.all([store.removeIfCurrent(session.accessToken), store.updateStatusIfCurrent(session.accessToken, { account: { email: 'stale@example.com' }, renewAfter: 1 })]);
    expect(await store.load()).toBeNull();
    const replacement = { ...session, accessToken: 'new-token', account: { email: 'new@example.com' } };
    await Promise.all([store.save(replacement), store.updateStatusIfCurrent(session.accessToken, { account: { email: 'stale@example.com' }, renewAfter: 1 })]);
    expect(await store.load()).toEqual(replacement);
  });

  it('reads without writing and saves only the session document', async () => {
    const store = createIdentityStore(origin);
    expect(await store.load()).toBeNull();
    expect(set).not.toHaveBeenCalled();
    await store.save(session);
    expect(data[IDENTITY_STORAGE_KEY]).toEqual({ version: 1, origin, session });
    set.mockClear();
    expect(await createIdentityStore(origin).load()).toEqual(session);
    expect(set).not.toHaveBeenCalled();
    expect(data.settings).toEqual({ enabled: true });
    expect(data.cachedVideos).toEqual(['unchanged']);
  });

  it('does not expose or clear a different server’s credential', async () => {
    await createIdentityStore(origin).save(session);
    const other = createIdentityStore('https://other.example.test');
    expect(await other.load()).toBeNull();
    await other.removeIfCurrent(session.accessToken);
    expect(await createIdentityStore(origin).load()).toEqual(session);
  });

  it.each([
    { version: 2, origin, session },
    { version: 1, origin, session: { ...session, expiresAt: 'invalid' } },
    { version: 1, origin, session: { ...session, account: undefined } },
    { version: 1, origin, session: { ...session, renewAfter: undefined } },
  ])('treats invalid/future persisted documents as signed out and clears them without deadlocking sign-in', async document => {
    data[IDENTITY_STORAGE_KEY] = document;
    const store = createIdentityStore(origin);
    expect(await store.load()).toBeNull();
    expect(remove).toHaveBeenCalledWith(IDENTITY_STORAGE_KEY);
    expect(data[IDENTITY_STORAGE_KEY]).toBeUndefined();
    expect(data.settings).toEqual({ enabled: true });
    // Subsequent sign-in save works cleanly.
    await store.save(session);
    expect(await store.load()).toEqual(session);
  });

  it('does not erase a concurrently saved valid session while clearing a stale invalid record', async () => {
    data[IDENTITY_STORAGE_KEY] = { version: 99, origin, session };
    const store = createIdentityStore(origin);
    const [loaded] = await Promise.all([store.load(), store.save(session)]);
    expect(loaded).toBeNull();
    expect(await store.load()).toEqual(session);
  });

  it('keeps a newly saved token when a stale session check tries to clear the previous one', async () => {
    const store = createIdentityStore(origin);
    await store.save(session);
    await Promise.all([store.save({ ...session, accessToken: 'new-token' }), store.removeIfCurrent(session.accessToken)]);
    expect((await store.load())?.accessToken).toBe('new-token');
    await store.removeIfCurrent('new-token');
    expect(await store.load()).toBeNull();
    expect(data.settings).toEqual({ enabled: true });
  });

  it('propagates an IO failure without poisoning the next write', async () => {
    const store = createIdentityStore(origin);
    set.mockRejectedValueOnce(new Error('disk unavailable'));
    await expect(store.save(session)).rejects.toMatchObject({ code: 'storage-io-failed' });
    await store.save(session);
    expect(await store.load()).toEqual(session);
  });
});
