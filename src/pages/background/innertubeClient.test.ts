// @vitest-environment node

import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ClientType, Innertube } from 'youtubei.js/web';
import { createWatchLaterClient } from './innertubeClient';
import { DEFAULT_SETTINGS } from '../../shared/schemas';
import * as storage from '../../shared/storage';
import { runAccountOperation } from './accountOperations';
import { handleSessionReport } from './sessionCoordinator';
import { cancelActiveSync, runSingleSync } from './syncRunner';
import { isTransientSyncError } from './syncErrorClassifier';
import { scheduleFullSyncRetry } from './alarms';
import { getEffectiveClientVersion } from './remoteConfig';

vi.mock('./remoteConfig', () => ({
  getEffectiveClientVersion: vi.fn(async () => 'test-version'),
  fetchRemoteConfig: vi.fn(async () => ({})),
}));
vi.mock('../../shared/authCookies', () => ({ findSapisidCookie: vi.fn(async () => ({ value: 'test' })) }));
vi.mock('../../shared/storage', () => ({
  loadSessionInfo: vi.fn(async () => ({ sessionIndex: 0, dataSyncId: 'account-a' })),
  loadSettings: vi.fn(async () => ({ ...DEFAULT_SETTINGS })),
  loadSyncMeta: vi.fn(async () => ({ syncedPlaylistId: 'WL', cachedVideoCount: 0 })),
  loadCachedVideos: vi.fn(async () => []),
  saveSyncResult: vi.fn(async () => {}),
  saveSyncMeta: vi.fn(async () => {}),
  saveSyncProgress: vi.fn(async () => {}),
  clearSyncProgress: vi.fn(async () => {}),
  resetAccountSession: vi.fn(async () => {}),
}));
vi.mock('./innertubeCache', async importOriginal => ({
  ...await importOriginal<typeof import('./innertubeCache')>(),
  clearInnertubeContextCache: vi.fn(async () => {}),
}));
vi.mock('./backgroundLogger', () => ({ bgLogger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('./alarms', () => ({
  setupFullSyncAlarm: vi.fn(), setupQuickSyncAlarm: vi.fn(),
  clearFullSyncRetryAlarm: vi.fn(), scheduleFullSyncRetry: vi.fn(),
  clearAllAlarms: vi.fn(), setupAlarms: vi.fn(), syncAlarmsOnSettingsChange: vi.fn(),
  MAX_TRANSIENT_RETRIES: 3,
}));
vi.mock('./plusAccount', () => ({ hasPlusAccess: vi.fn(async () => true) }));

const nativeFetch = globalThis.fetch;
const createInnertube = Innertube.create.bind(Innertube);

let server: Server;
let origin: string;
let headersReceived: ReturnType<typeof Promise.withResolvers<void>>;

beforeEach(async () => {
  vi.clearAllMocks();
  headersReceived = Promise.withResolvers<void>();
  server = createServer((request, response) => {
    if (request.url === '/redirect') {
      response.writeHead(302, { Location: '/complete' }).end();
    } else if (request.url === '/empty') {
      response.writeHead(204).end();
    } else if (request.url === '/complete') {
      response.writeHead(201, 'Created', { 'Content-Type': 'application/json', 'X-Test': 'preserved' });
      response.end('{"complete":true}');
    } else if (request.url === '/error') {
      response.writeHead(503, 'Service Unavailable', { 'Content-Type': 'text/plain' });
      response.end('upstream unavailable');
    } else {
      response.writeHead(request.url === '/stall-error' ? 503 : 200, { 'Content-Type': 'application/json' });
      response.write('{"partial":');
      // Deliberately leave the body open; only native fetch abort or teardown closes it.
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing localhost port');
  origin = `http://127.0.0.1:${address.port}`;

  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const response = await nativeFetch(input, init);
    headersReceived.resolve();
    return response;
  });
  // Keep the real library client and fetch consumer; isolate session discovery/cache.
  vi.spyOn(Innertube, 'create').mockImplementation(options => createInnertube({
    ...options,
    generate_session_locally: true,
    enable_session_cache: false,
    cache: undefined,
    visitor_data: 'test-visitor',
    user_agent: 'test-agent',
    timezone: 'UTC',
  }));
});

afterEach(async () => {
  vi.useRealTimers();
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  await cancelActiveSync();
  await runAccountOperation(async () => {});
  vi.restoreAllMocks();
});

async function getFetch(signal = new AbortController().signal) {
  const client = await createWatchLaterClient(
    'SAPISID=test', { sessionIndex: 0, dataSyncId: 'account-a' }, 'WL', signal,
  );
  return client.session.http.fetch_function;
}

describe('Innertube response lifecycle', () => {
  it('uses the configured MWEB and WEB versions from remote config', async () => {
    const clientVersion = '2.20261117.01.00';
    vi.mocked(getEffectiveClientVersion).mockResolvedValueOnce(clientVersion);
    const mwebClient = await createWatchLaterClient(
      'SAPISID=test', { sessionIndex: 0, dataSyncId: 'account-a' }, 'WL', new AbortController().signal,
    );
    expect(mwebClient.session.client_version).toBe(clientVersion);

    vi.mocked(getEffectiveClientVersion).mockResolvedValueOnce(clientVersion);
    const webClient = await createWatchLaterClient(
      'SAPISID=test', { sessionIndex: 0, dataSyncId: 'account-a' }, undefined, new AbortController().signal, ClientType.WEB,
    );
    expect(webClient.session.client_version).toBe(clientVersion);
  });

  it('cancels a native response body after headers when the sync is aborted', async () => {
    const controller = new AbortController();
    const fetcher = await getFetch(controller.signal);
    const response = await fetcher(`${origin}/stall`);
    const body = response.json().catch((error: unknown) => error);
    controller.abort();
    expect(vi.mocked(fetch).mock.calls[0][1]?.signal?.aborted).toBe(true);
    await expect(body).resolves.toMatchObject({ name: 'AbortError' });
  });

  it.each(['init', 'Request'] as const)('keeps the %s request signal connected during body reading', async source => {
    const controller = new AbortController();
    const fetcher = await getFetch();
    const input = source === 'Request'
      ? new Request(`${origin}/stall`, { signal: controller.signal })
      : `${origin}/stall`;
    const response = await fetcher(input, source === 'init' ? { signal: controller.signal } : undefined);
    const body = response.json().catch((error: unknown) => error);
    controller.abort();
    expect(vi.mocked(fetch).mock.calls[0][1]?.signal?.aborted).toBe(true);
    await expect(body).resolves.toMatchObject({ name: 'AbortError' });
  });

  it.each(['/stall', '/stall-error'])('times out native body consumption after headers at %s', async path => {
    const deadline = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal);
    const fetcher = await getFetch();
    const response = await fetcher(`${origin}${path}`);
    // Exercise both library body consumers: success JSON and HTTP error text.
    const body = (response.ok ? response.json() : response.text()).catch((error: unknown) => error);
    const reason = new DOMException('The operation timed out', 'TimeoutError');
    deadline.abort(reason);
    const error: unknown = await body;
    expect(timeout).toHaveBeenCalledExactlyOnceWith(30_000);
    expect(error).toBe(reason);
    expect(isTransientSyncError(error)).toBe(true);
  });

  it('preserves an already-aborted sync signal', async () => {
    const controller = new AbortController();
    controller.abort();
    const fetcher = await getFetch(controller.signal);
    await expect(fetcher(`${origin}/stall`)).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('preserves complete JSON, headers, status and redirected URL', async () => {
    const fetcher = await getFetch();
    const response = await fetcher(`${origin}/redirect`);
    expect(response.url).toBe(`${origin}/complete`);
    expect(response.redirected).toBe(true);
    expect(response.status).toBe(201);
    expect(response.statusText).toBe('Created');
    expect(response.headers.get('X-Test')).toBe('preserved');
    await expect(response.json()).resolves.toEqual({ complete: true });
  });

  it('preserves HTTP error status and text for the library', async () => {
    const fetcher = await getFetch();
    const response = await fetcher(`${origin}/error`);
    expect(response.ok).toBe(false);
    expect(response.status).toBe(503);
    await expect(response.text()).resolves.toBe('upstream unavailable');
  });

  it('handles a response with no body', async () => {
    const fetcher = await getFetch();
    const response = await fetcher(`${origin}/empty`);
    expect(response.status).toBe(204);
    expect(response.body).toBeNull();
    await expect(response.text()).resolves.toBe('');
  });

  it('releases sync cancellation and the account queue after headers without committing cache', async () => {
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const response = await nativeFetch(`${origin}/stall`, {
        method: input instanceof Request ? input.method : init?.method,
        ...init,
      });
      headersReceived.resolve();
      return response;
    });
    const sync = runSingleSync('quick', 'manual', 'account-a');
    await headersReceived.promise;
    // Wait for the library to start consuming the response, beyond fetch's headers stage.
    await new Promise<void>(resolve => setImmediate(resolve));
    const transition = handleSessionReport({ sessionIndex: null });
    let followerExecuted = false;
    const follower = runAccountOperation(async () => {
      followerExecuted = true;
      expect(storage.clearSyncProgress).toHaveBeenCalled();
      expect(storage.resetAccountSession).toHaveBeenCalledWith({ sessionIndex: null });
    });
    await vi.waitFor(() => expect(vi.mocked(fetch).mock.calls[0][1]?.signal?.aborted).toBe(true));
    await expect(sync).resolves.toEqual({ ok: false, syncType: 'quick', error: 'Sync aborted' });
    await expect(transition).resolves.toEqual({ status: 'logged_out' });
    await follower;
    expect(followerExecuted).toBe(true);
    expect(storage.saveSyncResult).not.toHaveBeenCalled();
  });

  it('finishes a full sync body timeout, schedules a transient retry and releases the queue', async () => {
    const deadline = new AbortController();
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal);
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const response = await nativeFetch(`${origin}/stall`, {
        method: input instanceof Request ? input.method : init?.method,
        ...init,
      });
      headersReceived.resolve();
      return response;
    });
    const sync = runSingleSync('full', 'manual', 'account-a');
    await headersReceived.promise;
    await new Promise<void>(resolve => setImmediate(resolve));
    deadline.abort(new DOMException('The operation timed out', 'TimeoutError'));
    await expect(sync).resolves.toEqual({ ok: false, syncType: 'full', error: 'The operation timed out' });
    await expect(runAccountOperation(async () => 'available')).resolves.toBe('available');
    expect(storage.saveSyncResult).not.toHaveBeenCalled();
    expect(storage.clearSyncProgress).toHaveBeenCalled();
    expect(scheduleFullSyncRetry).toHaveBeenCalledExactlyOnceWith('account-a', 1);
  });
});
