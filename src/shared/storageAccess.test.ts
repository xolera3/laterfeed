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
  it('takes the zero-IPC fast path when local storage already matches CURRENT_STORAGE_VERSION', async () => {
    const result = await access.readLocalStorage(['settings']);
    expect(result).toMatchObject({ settings: { enabled: true }, storageSchemaVersion: 1 });
    expect(get).toHaveBeenCalledWith(['settings', 'storageSchemaVersion']);
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('falls back to the background readiness handshake when storageSchemaVersion is absent or mismatched', async () => {
    get
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({ storageSchemaVersion: 1, settings: { enabled: true } });
    const result = await access.readLocalStorage(['settings']);
    expect(sendMessage).toHaveBeenCalledOnce();
    expect(sendMessage).toHaveBeenCalledWith({ type: 'GET_STORAGE_STATUS', storageSchemaVersion: 1 });
    expect(result).toMatchObject({ settings: { enabled: true } });
  });

  it('rejects a read if storageSchemaVersion still mismatches after readiness resolves', async () => {
    get.mockResolvedValue({ settings: { enabled: true }, storageSchemaVersion: 2 });
    await expect(access.readLocalStorage(['settings'])).rejects.toMatchObject({ code: 'client-version-mismatch' });
  });

  it('shares concurrent readiness handshakes', async () => {
    let finish: ((value: unknown) => void) | undefined;
    sendMessage.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const first = access.requestStorageReady();
    const second = access.requestStorageReady();
    expect(first).toBe(second);
    finish?.({ status: 'ready', version: 1 });
    await Promise.all([first, second]);
    expect(sendMessage).toHaveBeenCalledOnce();
  });

  it('rechecks failed readiness without automatically retrying initialization', async () => {
    sendMessage.mockResolvedValue({ status: 'error', code: 'storage-io-failed', message: 'Disk failure', stage: 'io' });
    await expect(access.requestStorageReady()).rejects.toMatchObject({ message: 'Disk failure', stage: 'io' });
    await expect(access.requestStorageReady()).rejects.toThrow('Disk failure');
    expect(sendMessage.mock.calls.map(([message]) => message.type)).toEqual(['GET_STORAGE_STATUS', 'GET_STORAGE_STATUS']);
    sendMessage.mockResolvedValue({ status: 'ready', version: 1 });
    await access.requestStorageReady(true);
    expect(sendMessage).toHaveBeenLastCalledWith({ type: 'RETRY_STORAGE_INITIALIZATION', storageSchemaVersion: 1 });
  });

  it('sends RESET_STORAGE_DATA and updates readiness on explicit reset', async () => {
    sendMessage.mockResolvedValueOnce({ status: 'error', code: 'invalid-storage', message: 'Broken', stage: 'preferences' })
      .mockResolvedValueOnce({ status: 'ready', version: 1 });
    await expect(access.requestStorageReady()).rejects.toMatchObject({ code: 'invalid-storage', stage: 'preferences' });
    await expect(access.requestStorageReset()).resolves.toBeUndefined();
    expect(sendMessage).toHaveBeenLastCalledWith({ type: 'RESET_STORAGE_DATA', storageSchemaVersion: 1 });
  });

  it('lets an existing client read after another context explicitly recovers storage', async () => {
    let recovered = false;
    get.mockImplementation(async () => recovered ? { storageSchemaVersion: 1, settings: { enabled: true } } : {});
    sendMessage.mockImplementation(async (message: { type: string }) => {
      if (message.type === 'RETRY_STORAGE_INITIALIZATION') recovered = true;
      return recovered ? { status: 'ready', version: 1 }
        : { status: 'error', code: 'storage-io-failed', message: 'Disk failure' };
    });
    await expect(access.readLocalStorage(['settings'])).rejects.toThrow('Disk failure');

    // Each options/content context has its own module state and readiness cache.
    vi.resetModules();
    const optionsAccess = await import('./storageAccess');
    await optionsAccess.requestStorageReady(true);
    await expect(access.readLocalStorage(['settings'])).resolves.toMatchObject({ settings: { enabled: true } });
    expect(sendMessage.mock.calls.map(([message]) => message.type)).toEqual([
      'GET_STORAGE_STATUS', 'RETRY_STORAGE_INITIALIZATION',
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
    sendMessage.mockResolvedValue({ status: 'ready', version: 1 });
    await expect(access.readLocalStorage(['settings'])).resolves.toMatchObject({ settings: { enabled: true } });
  });

  it('rejects malformed or future readiness responses', async () => {
    get.mockResolvedValue({});
    sendMessage.mockResolvedValue({ status: 'ready', version: 3 });
    await expect(access.readLocalStorage(['settings'])).rejects.toThrow();
  });

  it('classifies a browser read rejection as an I/O failure without breaking later reads', async () => {
    get.mockRejectedValueOnce(new Error('Disk unavailable'));
    await expect(access.readLocalStorage(['settings'])).rejects.toMatchObject({ code: 'storage-io-failed' });
    await expect(access.readLocalStorage(['settings'])).resolves.toMatchObject({ settings: { enabled: true } });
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

  it('reports version and background error details in readStorageMetadata', async () => {
    get.mockResolvedValue({ storageSchemaVersion: 2 });
    sendMessage.mockResolvedValue({ status: 'error', code: 'unsupported-version', message: 'Newer', stage: 'schema-version' });
    expect(await access.readStorageMetadata()).toEqual({
      supportedVersion: 1,
      storedVersion: 2,
      status: 'error',
      errorCode: 'unsupported-version',
      errorStage: 'schema-version',
    });
  });
});
