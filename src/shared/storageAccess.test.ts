import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let access: typeof import('./storageAccess');
let sendMessage: ReturnType<typeof vi.fn>;
let get: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  vi.resetModules();
  sendMessage = vi.fn(async () => ({ status: 'ready', version: 1 }));
  get = vi.fn(async () => ({ storageSchemaVersion: 1, settings: { enabled: true } }));
  vi.stubGlobal('chrome', {
    runtime: { sendMessage },
    storage: { local: { get, set: vi.fn(), remove: vi.fn() } },
  });
  access = await import('./storageAccess');
});
afterEach(() => vi.useRealTimers());

describe('client storage access', () => {
  it('shares the readiness handshake and reads data with its schema metadata', async () => {
    await Promise.all([access.readLocalStorage(['settings']), access.readLocalStorage(['accountSettings'])]);
    expect(sendMessage).toHaveBeenCalledOnce();
    expect(sendMessage).toHaveBeenCalledWith({ type: 'GET_STORAGE_STATUS', storageSchemaVersion: 1 });
    expect(get).toHaveBeenCalledWith(['settings', 'storageSchemaVersion', 'storageMigration']);
  });

  it('does not read data before readiness resolves', async () => {
    let finish: ((value: unknown) => void) | undefined;
    sendMessage.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const pending = access.readLocalStorage(['settings']);
    await Promise.resolve();
    expect(get).not.toHaveBeenCalled();
    finish?.({ status: 'ready', version: 1 });
    await pending;
    expect(get).toHaveBeenCalledOnce();
  });

  it.each([
    { storageSchemaVersion: 2 },
    { storageSchemaVersion: 1, storageMigration: { pending: true } },
  ])('rejects a stale read even before its storage notification is delivered: %j', async metadata => {
    get.mockResolvedValue({ settings: { enabled: true }, ...metadata });
    await expect(access.readLocalStorage(['settings'])).rejects.toMatchObject({ code: 'client-version-mismatch' });
  });

  it('rechecks failed readiness without automatically retrying initialization', async () => {
    sendMessage.mockResolvedValue({ status: 'error', code: 'storage-io-failed', message: 'Disk failure' });
    await expect(access.requestStorageReady()).rejects.toThrow('Disk failure');
    await expect(access.requestStorageReady()).rejects.toThrow('Disk failure');
    expect(sendMessage.mock.calls.map(([message]) => message.type)).toEqual(['GET_STORAGE_STATUS', 'GET_STORAGE_STATUS']);
    sendMessage.mockResolvedValue({ status: 'ready', version: 1 });
    await access.requestStorageReady(true);
    expect(sendMessage).toHaveBeenLastCalledWith({ type: 'RETRY_STORAGE_INITIALIZATION', storageSchemaVersion: 1 });
  });

  it('lets an existing client read after another context explicitly recovers storage', async () => {
    let recovered = false;
    sendMessage.mockImplementation(async (message: { type: string }) => {
      if (message.type === 'RETRY_STORAGE_INITIALIZATION') recovered = true;
      return recovered ? { status: 'ready', version: 1 }
        : { status: 'error', code: 'storage-io-failed', message: 'Disk failure' };
    });
    await expect(access.readLocalStorage(['settings'])).rejects.toThrow('Disk failure');
    expect(get).not.toHaveBeenCalled();

    // Each options/content context has its own module state and readiness cache.
    vi.resetModules();
    const optionsAccess = await import('./storageAccess');
    await optionsAccess.requestStorageReady(true);
    await expect(access.readLocalStorage(['settings'])).resolves.toMatchObject({ settings: { enabled: true } });
    expect(sendMessage.mock.calls.map(([message]) => message.type)).toEqual([
      'GET_STORAGE_STATUS', 'RETRY_STORAGE_INITIALIZATION', 'GET_STORAGE_STATUS',
    ]);
  });

  it('does not discard a newer Retry when an older handshake fails', async () => {
    let rejectFirst: (error: Error) => void = () => {};
    let finishRetry: (value: unknown) => void = () => {};
    sendMessage.mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectFirst = reject; }))
      .mockImplementationOnce(() => new Promise(resolve => { finishRetry = resolve; }));
    const first = expect(access.requestStorageReady()).rejects.toThrow('Old handshake failed');
    const retry = access.requestStorageReady(true);
    rejectFirst(new Error('Old handshake failed'));
    await first;
    expect(access.requestStorageReady()).toBe(retry);
    finishRetry({ status: 'ready', version: 1 });
    await retry;
    expect(sendMessage).toHaveBeenCalledTimes(2);
  });

  it('bounds the client wait without cancelling background initialization', async () => {
    vi.useFakeTimers();
    sendMessage.mockImplementation(() => new Promise(() => {}));
    const pending = expect(access.requestStorageReady()).rejects.toMatchObject({ code: 'readiness-timeout' });
    await vi.advanceTimersByTimeAsync(5_000);
    await pending;
    expect(get).not.toHaveBeenCalled();
    sendMessage.mockResolvedValue({ status: 'ready', version: 1 });
    await expect(access.readLocalStorage(['settings'])).resolves.toMatchObject({ settings: { enabled: true } });
  });

  it('rejects malformed or future readiness responses', async () => {
    sendMessage.mockResolvedValue({ status: 'ready', version: 2 });
    await expect(access.readLocalStorage(['settings'])).rejects.toThrow();
    expect(get).not.toHaveBeenCalled();
  });

  it('classifies a browser read rejection as an I/O failure without changing readiness', async () => {
    get.mockRejectedValueOnce(new Error('Disk unavailable'));
    await expect(access.readLocalStorage(['settings'])).rejects.toMatchObject({ code: 'storage-io-failed' });
    await expect(access.readLocalStorage(['settings'])).resolves.toMatchObject({ settings: { enabled: true } });
    expect(sendMessage).toHaveBeenCalledOnce();
  });

  it('prevents direct client writes even after a successful handshake', async () => {
    await access.requestStorageReady();
    await expect(access.writeLocalStorage({ settings: {} })).rejects.toMatchObject({ code: 'client-version-mismatch' });
    await expect(access.removeLocalStorage('settings')).rejects.toThrow();
    expect(chrome.storage.local.set).not.toHaveBeenCalled();
    expect(chrome.storage.local.remove).not.toHaveBeenCalled();
  });

  it('uses the background initializer for both reads and writes without an IPC cycle', async () => {
    const initialize = vi.fn(async () => {});
    access.configureStorageAccess(initialize);
    await access.readLocalStorage(['settings']);
    await access.writeLocalStorage({ settings: {} });
    expect(sendMessage).not.toHaveBeenCalled();
    expect(initialize).toHaveBeenCalledTimes(2);
    expect(get).toHaveBeenCalledWith(['settings']);
  });
});
