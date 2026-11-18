import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureStorageAccess } from '../../shared/storageAccess';
import { createIdentityStore, IDENTITY_STORAGE_KEY } from './identityStore';

const origin = 'https://api.example.test';
const session = { accessToken: 'private-bearer', subjectId: '253a0f76-ae95-4c19-b903-02b2463e5a11', expiresAt: '2026-11-05T12:00:00Z', account: { email: 'alex@example.com' } };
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
    await store.updateAccountIfCurrent(session.accessToken, { email: 'updated@example.com' });
    expect((await store.load())?.plus).toEqual(plus);
    await store.save({ ...session, accessToken: 'new-token' });
    expect(await store.updatePlusIfCurrent(session.accessToken, plus)).toBe(false);
    expect((await store.load())?.plus).toBeUndefined();
  });
  it('extends only the checked session without rolling back newer Plus or expiry data', async () => {
    const store = createIdentityStore(origin);
    await store.save(session);
    const plus = { activationPending: false, snapshot: null, checkout: { key: 'latest-checkout', attemptId: null } };
    const expiresAt = '2026-11-20T12:00:00Z';
    await Promise.all([store.updatePlusIfCurrent(session.accessToken, plus), store.extendExpiryIfCurrent(session.accessToken, expiresAt)]);
    await store.extendExpiryIfCurrent(session.accessToken, '2026-11-19T13:00:00+01:00');
    expect(await store.load()).toEqual({ ...session, expiresAt, plus });
    await store.save({ ...session, accessToken: 'replacement' });
    await store.extendExpiryIfCurrent(session.accessToken, expiresAt);
    await createIdentityStore('https://other.example.test').extendExpiryIfCurrent('replacement', expiresAt);
    expect(await store.load()).toEqual({ ...session, accessToken: 'replacement' });
    await store.removeIfCurrent('replacement');
    await store.extendExpiryIfCurrent('replacement', expiresAt);
    expect(await store.load()).toBeNull();
  });
  it('persists display changes and null without changing the bearer or unrelated data', async () => {
    const store = createIdentityStore(origin);
    await store.save(session);
    await store.updateAccountIfCurrent(session.accessToken, { email: 'changed@example.com' });
    expect(await createIdentityStore(origin).load()).toEqual({ ...session, account: { email: 'changed@example.com' } });
    await store.updateAccountIfCurrent(session.accessToken, { email: null });
    expect(await createIdentityStore(origin).load()).toEqual({ ...session, account: { email: null } });
    set.mockClear();
    await store.updateAccountIfCurrent(session.accessToken, { email: null });
    expect(set).not.toHaveBeenCalled();
    expect(data.settings).toEqual({ enabled: true });
    expect(data.cachedVideos).toEqual(['unchanged']);
  });

  it('does not resurrect a removed session or overwrite a replacement with old display data', async () => {
    const store = createIdentityStore(origin);
    await store.save(session);
    await Promise.all([store.removeIfCurrent(session.accessToken), store.updateAccountIfCurrent(session.accessToken, { email: 'stale@example.com' })]);
    expect(await store.load()).toBeNull();
    const replacement = { ...session, accessToken: 'new-token', account: { email: 'new@example.com' } };
    await Promise.all([store.save(replacement), store.updateAccountIfCurrent(session.accessToken, { email: 'stale@example.com' })]);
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
  ])('rejects invalid/future persisted documents without rewriting them', async document => {
    data[IDENTITY_STORAGE_KEY] = document;
    await expect(createIdentityStore(origin).load()).rejects.toMatchObject({ code: 'invalid-storage' });
    expect(set).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    expect(data[IDENTITY_STORAGE_KEY]).toEqual(document);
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
