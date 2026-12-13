import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSettings, SessionInfo } from '../../shared/types';
import * as storage from '../../shared/storage';
import * as sync from './sync';
import * as alarms from './alarms';
import { runAccountOperation } from './accountOperations';
import { bgLogger } from './backgroundLogger';
import { cancelActiveSync, cancelRequestedSync, runSingleSync } from './syncRunner';

vi.mock('./sync', () => ({
  syncWatchLaterQuick: vi.fn(),
  syncWatchLaterFull: vi.fn(),
}));

vi.mock('../../shared/storage', () => ({
  clearSyncProgress: vi.fn(() => Promise.resolve()),
  loadSessionInfo: vi.fn(),
  loadLastOpportunisticAttemptTime: vi.fn(async () => null),
  saveLastOpportunisticAttemptTime: vi.fn(async () => {}),
  loadSettings: vi.fn(),
  loadSyncMeta: vi.fn(),
  saveSyncMeta: vi.fn(),
  saveSyncProgress: vi.fn(() => Promise.resolve()),
}));

vi.mock('./backgroundLogger', () => ({
  bgLogger: {
    error: vi.fn(),
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
  },
}));

vi.mock('./alarms', () => ({
  setupFullSyncAlarm: vi.fn(() => Promise.resolve()),
  setupQuickSyncAlarm: vi.fn(() => Promise.resolve()),
  scheduleFullSyncRetry: vi.fn(() => Promise.resolve(true)),
  clearFullSyncRetryAlarm: vi.fn(() => Promise.resolve()),
  MAX_TRANSIENT_RETRIES: 3,
}));

const settings: AppSettings = {
  enabled: true,
  syncInterval: '30',
  fullSyncInterval: '1440',
  maxVideos: 500,
  displayMode: 'first-row',
  previousDisplayMode: 'first-row',
  horizontalTopRow: false,
  scrollTopRowWithWheel: true,
  showNotifications: true,
  videoOrder: 'default',
  filterAds: false,
  filterWatched: false,
  filterWatchedThreshold: 80,
  playlistId: 'WL',
  archivePlaylistId: '',
  archivePlaylistTitle: '',
};

const signedInSession: SessionInfo = { sessionIndex: 0, dataSyncId: 'account-a||' };

describe('syncRunner cancellation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(storage.loadSettings).mockResolvedValue(settings);
    vi.mocked(storage.loadSessionInfo).mockResolvedValue(signedInSession);
    vi.mocked(storage.loadSyncMeta).mockResolvedValue({ cachedVideoCount: 0, syncedPlaylistId: 'WL' });
  });

  it('creates and forwards a controller signal for every sync run', async () => {
    let receivedSignal: AbortSignal | undefined;
    vi.mocked(sync.syncWatchLaterQuick).mockImplementation(async (_onProgress, options) => {
      receivedSignal = options.signal;
      return { freshCount: 2, totalCached: 5 };
    });

    await expect(runSingleSync('quick', 'manual')).resolves.toMatchObject({ ok: true });

    expect(receivedSignal).toBeDefined();
    expect(receivedSignal!.aborted).toBe(false);
  });

  it('tags progress with the profile captured at sync startup', async () => {
    vi.mocked(sync.syncWatchLaterQuick).mockImplementation(async reportProgress => {
      await reportProgress?.({ type: 'quick', phase: 'fetching', fetched: 20, total: 20, page: 1, startedAt: 1000 });
      return { freshCount: 20, totalCached: 20 };
    });
    await runSingleSync('quick', 'manual');
    expect(storage.saveSyncProgress).toHaveBeenCalledWith(expect.objectContaining({ dataSyncId: signedInSession.dataSyncId }));
  });

  it('aborts an active sync and reports it as cancelled', async () => {
    let receivedSignal: AbortSignal | undefined;
    vi.mocked(sync.syncWatchLaterQuick).mockImplementation(
      (_onProgress, options) => new Promise((_, reject) => {
        receivedSignal = options.signal;
        options.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
      }),
    );

    const result = runSingleSync('quick', 'manual');
    await vi.waitFor(() => expect(receivedSignal).toBeDefined());
    await cancelActiveSync();

    await expect(result).resolves.toEqual({ ok: false, syncType: 'quick', error: 'Sync aborted' });
    expect(receivedSignal!.aborted).toBe(true);
  });

  it('keeps another profile’s sync running during cache removal', async () => {
    const fetch = Promise.withResolvers<{ freshCount: number; totalCached: number }>();
    vi.mocked(sync.syncWatchLaterQuick).mockReturnValueOnce(fetch.promise);
    const result = runSingleSync('quick', 'manual', signedInSession.dataSyncId);
    await vi.waitFor(() => expect(sync.syncWatchLaterQuick).toHaveBeenCalledOnce());

    await cancelActiveSync('account-b||');
    fetch.resolve({ freshCount: 1, totalCached: 1 });
    await expect(result).resolves.toMatchObject({ ok: true });
  });

  it('cancels only the displayed run for the matching account without scheduling a retry', async () => {
    const runId = crypto.randomUUID();
    vi.mocked(sync.syncWatchLaterFull).mockImplementationOnce(async (_limit, _progress, { signal }) => {
      return new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
      });
    });
    const result = runSingleSync('full', 'manual', signedInSession.dataSyncId, runId);
    await vi.waitFor(() => expect(sync.syncWatchLaterFull).toHaveBeenCalledOnce());
    await expect(cancelRequestedSync('account-b||', runId)).resolves.toBe(false);
    await expect(cancelRequestedSync('account-a||', crypto.randomUUID())).resolves.toBe(false);
    await expect(cancelRequestedSync('account-a||', runId)).resolves.toBe(true);
    await expect(result).resolves.toMatchObject({ ok: false, cancelled: true });
    expect(alarms.scheduleFullSyncRetry).not.toHaveBeenCalled();
    expect(storage.clearSyncProgress).toHaveBeenCalledOnce();
  });

  it('lets a sync that entered the saving phase complete', async () => {
    const runId = crypto.randomUUID();
    const commit = Promise.withResolvers<{ videoCount: number }>();
    vi.mocked(sync.syncWatchLaterFull).mockImplementationOnce(async (_limit, progress) => {
      await progress?.({ type: 'full', phase: 'saving', fetched: 20, total: 500, page: 1, startedAt: 1000 });
      return commit.promise;
    });
    const result = runSingleSync('full', 'manual', signedInSession.dataSyncId, runId);
    await vi.waitFor(() => expect(storage.saveSyncProgress).toHaveBeenCalledWith(expect.objectContaining({ runId, phase: 'saving' })));
    await expect(cancelRequestedSync('account-a||', runId)).resolves.toBe(false);
    commit.resolve({ videoCount: 20 });
    await expect(result).resolves.toMatchObject({ ok: true, videoCount: 20 });
  });

  it('lets a queued account switch drain a saving sync without recreating that profile’s alarms', async () => {
    const commit = Promise.withResolvers<{ videoCount: number }>();
    const switchStarted = Promise.withResolvers<void>();
    vi.mocked(sync.syncWatchLaterFull).mockImplementationOnce(async (_limit, progress) => {
      await progress?.({ type: 'full', phase: 'saving', fetched: 20, total: 500, page: 1, startedAt: 1000 });
      return commit.promise;
    });
    const result = runSingleSync('full', 'manual', signedInSession.dataSyncId);
    await vi.waitFor(() => expect(storage.saveSyncProgress).toHaveBeenCalledWith(expect.objectContaining({ phase: 'saving' })));
    const switched = runAccountOperation(async () => {
      switchStarted.resolve();
      await cancelActiveSync();
      vi.mocked(storage.loadSessionInfo).mockResolvedValue({ sessionIndex: 1, dataSyncId: 'account-b||' });
    });
    await switchStarted.promise;
    commit.resolve({ videoCount: 20 });

    await switched;
    await expect(result).resolves.toMatchObject({ ok: true, videoCount: 20 });
    expect(alarms.setupFullSyncAlarm).not.toHaveBeenCalled();
    expect(alarms.setupQuickSyncAlarm).not.toHaveBeenCalled();
  });

  it('aborts sync with tab-required message when sessionIndex is undefined', async () => {
    vi.mocked(storage.loadSessionInfo).mockResolvedValue({ sessionIndex: undefined });

    const result = await runSingleSync('quick', 'manual');
    expect(result).toEqual({
      ok: false,
      syncType: 'quick',
      error: 'Sync aborted: Please open or refresh YouTube to get started.',
    });
  });

  it('aborts sync with logged-out message when sessionIndex is null', async () => {
    vi.mocked(storage.loadSessionInfo).mockResolvedValue({ sessionIndex: null });

    const result = await runSingleSync('quick', 'manual');
    expect(result).toEqual({
      ok: false,
      syncType: 'quick',
      error: 'Sync aborted: You are not logged into YouTube.',
    });
  });

  it('skips quick sync when playlistId does not match syncedPlaylistId', async () => {
    vi.mocked(storage.loadSettings).mockResolvedValue({ ...settings, playlistId: 'PL_custom' });
    vi.mocked(storage.loadSyncMeta).mockResolvedValue({ cachedVideoCount: 10, syncedPlaylistId: 'WL' });

    const result = await runSingleSync('quick', 'manual');
    expect(result).toEqual({
      ok: false,
      syncType: 'quick',
      error: 'Sync skipped: Playlist changed, full sync required',
    });
    expect(sync.syncWatchLaterQuick).not.toHaveBeenCalled();
  });

  it('rejects a stale account request before fetching', async () => {
    const result = await runSingleSync('quick', 'manual', 'account-b||');
    expect(result).toEqual({ ok: false, syncType: 'quick', error: 'Sync skipped: Switch to this YouTube account first' });
    expect(sync.syncWatchLaterQuick).not.toHaveBeenCalled();
  });

  it('blocks legacy sessions until their stable account identity is known', async () => {
    vi.mocked(storage.loadSessionInfo).mockResolvedValue({ sessionIndex: 0 });
    const result = await runSingleSync('quick', 'manual');
    expect(result.ok).toBe(false);
    expect(sync.syncWatchLaterQuick).not.toHaveBeenCalled();
  });

  it('full sync preempts in-flight quick sync instead of being rejected', async () => {
    let quickResolve: (() => void) | undefined;
    vi.mocked(sync.syncWatchLaterQuick).mockImplementation(
      (_onProgress, options) => new Promise((resolve, reject) => {
        quickResolve = () => resolve({ freshCount: 2, totalCached: 5 });
        options.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
      }),
    );
    vi.mocked(sync.syncWatchLaterFull).mockResolvedValue({ videoCount: 100 });

    // Start a quick sync (use 'manual' trigger to avoid chrome.tabs.query in canRunSync)
    const quickResult = runSingleSync('quick', 'manual');
    await vi.waitFor(() => expect(quickResolve).toBeDefined());

    // Now request a full sync — it should preempt the quick sync
    const fullResult = await runSingleSync('full', 'manual');

    // Quick sync should have been aborted
    const quickOutcome = await quickResult;
    expect(quickOutcome).toEqual({ ok: false, syncType: 'quick', error: 'Sync aborted' });

    // Full sync should have succeeded
    expect(fullResult).toEqual({ ok: true, syncType: 'full', videoCount: 100 });
    expect(sync.syncWatchLaterFull).toHaveBeenCalled();
  });

  it('rejects quick sync when full sync is already running', async () => {
    let fullResolve: (() => void) | undefined;
    vi.mocked(sync.syncWatchLaterFull).mockImplementation(
      () => new Promise((resolve) => {
        fullResolve = () => resolve({ videoCount: 100 });
      }),
    );

    // Start a full sync
    const fullResult = runSingleSync('full', 'manual');
    await vi.waitFor(() => expect(fullResolve).toBeDefined());

    // Quick sync should be rejected (full has priority, not the other way around)
    const quickResult = await runSingleSync('quick', 'manual');
    expect(quickResult).toEqual({
      ok: false,
      syncType: 'quick',
      error: 'Another sync is already running',
    });

    // Clean up: resolve the full sync
    fullResolve!();
    await fullResult;
  });
});

describe('syncRunner full sync error classification and retry handling', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(storage.loadSettings).mockResolvedValue(settings);
    vi.mocked(storage.loadSessionInfo).mockResolvedValue(signedInSession);
    vi.mocked(storage.loadSyncMeta).mockResolvedValue({ cachedVideoCount: 0, syncedPlaylistId: 'WL' });
  });

  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ['quick', sync.syncWatchLaterQuick, 'NetworkError when attempting to fetch resource.'],
    ['full', sync.syncWatchLaterFull, 'Failed to fetch'],
  ] as const)('explains an offline %s sync failure and logs the browser error', async (type, perform, browserMessage) => {
    vi.stubGlobal('navigator', { onLine: false });
    const error = new TypeError(browserMessage);
    vi.mocked(perform).mockRejectedValue(error);

    await expect(runSingleSync(type, 'manual')).resolves.toEqual({
      ok: false, syncType: type, error: 'No internet connection.',
    });
    expect(bgLogger.error).toHaveBeenCalledWith('Sync', expect.stringContaining(`${type} sync FAILED`), error);
    if (type === 'full') expect(alarms.scheduleFullSyncRetry).toHaveBeenCalledWith(signedInSession.dataSyncId, 1);
  });

  it('schedules transient retry on network drop (TypeError Failed to fetch)', async () => {
    vi.stubGlobal('navigator', { onLine: true });
    vi.mocked(sync.syncWatchLaterFull).mockRejectedValue(new TypeError('Failed to fetch'));

    const result = await runSingleSync('full', 'manual');

    expect(result).toEqual({ ok: false, syncType: 'full', error: 'Failed to fetch' });
    expect(storage.saveSyncMeta).toHaveBeenCalledWith(
      expect.objectContaining({ fullSyncFailureCount: 1 }), signedInSession.dataSyncId,
    );
    expect(alarms.scheduleFullSyncRetry).toHaveBeenCalledWith(signedInSession.dataSyncId, 1);
    expect(alarms.clearFullSyncRetryAlarm).not.toHaveBeenCalled();
  });

  it('schedules transient retry on HTTP 429 Too Many Requests', async () => {
    vi.mocked(sync.syncWatchLaterFull).mockRejectedValue(
      new Error('Request to https://www.youtube.com/v1/browse failed with status code 429'),
    );

    const result = await runSingleSync('full', 'manual');

    expect(result.ok).toBe(false);
    expect(storage.saveSyncMeta).toHaveBeenCalledWith(
      expect.objectContaining({ fullSyncFailureCount: 1 }), signedInSession.dataSyncId,
    );
    expect(alarms.scheduleFullSyncRetry).toHaveBeenCalledWith(signedInSession.dataSyncId, 1);
  });

  it('aborts retry sequence and clears retry alarm on fatal error (HTTP 404)', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    vi.mocked(storage.loadSyncMeta).mockResolvedValue({
      cachedVideoCount: 10,
      syncedPlaylistId: 'WL',
      fullSyncFailureCount: 2,
    });
    vi.mocked(sync.syncWatchLaterFull).mockRejectedValue(
      new Error('Request to https://www.youtube.com/v1/browse failed with status code 404'),
    );

    const result = await runSingleSync('full', 'manual');

    expect(result).toMatchObject({ ok: false, error: expect.stringContaining('status code 404') });
    // Failure count is reset to 0
    expect(storage.saveSyncMeta).toHaveBeenCalledWith(
      expect.objectContaining({ fullSyncFailureCount: 0 }), signedInSession.dataSyncId,
    );
    // Pending retry alarm is cleared
    expect(alarms.clearFullSyncRetryAlarm).toHaveBeenCalled();
    // No new retry is scheduled
    expect(alarms.scheduleFullSyncRetry).not.toHaveBeenCalled();
  });

  it('resets failure count and clears retry alarm when retry budget is exhausted', async () => {
    vi.mocked(storage.loadSyncMeta).mockResolvedValue({
      cachedVideoCount: 10,
      syncedPlaylistId: 'WL',
      fullSyncFailureCount: 3, // already at max 3 retries
    });
    vi.mocked(sync.syncWatchLaterFull).mockRejectedValue(new TypeError('Failed to fetch'));

    const result = await runSingleSync('full', 'manual');

    expect(result.ok).toBe(false);
    // New count would be 4 > MAX_TRANSIENT_RETRIES (3) -> resets to 0
    expect(storage.saveSyncMeta).toHaveBeenCalledWith(
      expect.objectContaining({ fullSyncFailureCount: 0 }), signedInSession.dataSyncId,
    );
    expect(alarms.clearFullSyncRetryAlarm).toHaveBeenCalled();
    expect(alarms.scheduleFullSyncRetry).not.toHaveBeenCalled();
  });

  it('reschedules full and quick alarms with intervals saved during Full Sync', async () => {
    const fetch = Promise.withResolvers<{ videoCount: number }>();
    vi.mocked(sync.syncWatchLaterFull).mockReturnValueOnce(fetch.promise);
    const result = runSingleSync('full', 'manual');
    await vi.waitFor(() => expect(sync.syncWatchLaterFull).toHaveBeenCalledOnce());
    const updatedSettings = { ...settings, syncInterval: '5', fullSyncInterval: '720' };
    await runAccountOperation(async () => { vi.mocked(storage.loadSettings).mockResolvedValue(updatedSettings); });
    fetch.resolve({ videoCount: 50 });

    await expect(result).resolves.toEqual({ ok: true, syncType: 'full', videoCount: 50 });
    expect(alarms.setupFullSyncAlarm).toHaveBeenCalledExactlyOnceWith(signedInSession.dataSyncId, updatedSettings, expect.any(Object), true);
    expect(alarms.setupQuickSyncAlarm).toHaveBeenCalledExactlyOnceWith(signedInSession.dataSyncId, updatedSettings, expect.any(Object));
    expect(alarms.clearFullSyncRetryAlarm).toHaveBeenCalledExactlyOnceWith(signedInSession.dataSyncId);
  });

  it('keeps a committed full sync successful when alarm rescheduling fails', async () => {
    const error = new Error('Chrome alarm API failed');
    vi.mocked(storage.loadSyncMeta).mockResolvedValue({
      cachedVideoCount: 50,
      syncedPlaylistId: 'WL',
      fullSyncFailureCount: 2,
    });
    vi.mocked(sync.syncWatchLaterFull).mockResolvedValue({ videoCount: 50 });
    vi.mocked(alarms.setupFullSyncAlarm).mockRejectedValueOnce(error);

    const result = await runSingleSync('full', 'manual');

    expect(result).toEqual({ ok: true, syncType: 'full', videoCount: 50 });
    expect(alarms.setupQuickSyncAlarm).toHaveBeenCalledWith(signedInSession.dataSyncId, settings, expect.any(Object));
    expect(storage.saveSyncMeta).not.toHaveBeenCalled();
    expect(alarms.scheduleFullSyncRetry).not.toHaveBeenCalled();
    expect(bgLogger.error).toHaveBeenCalledWith(
      'Alarms', 'Could not schedule the next full sync after a successful full sync', error,
    );
  });

  it('does not record failure or schedule retry when sync was aborted via signal', async () => {
    vi.mocked(sync.syncWatchLaterFull).mockImplementation(
      (_maxVideos, _progress, options) =>
        new Promise((_resolve, reject) => {
          options?.signal?.addEventListener('abort', () => {
            reject(new Error('Aborted'));
          });
        }),
    );

    const syncPromise = runSingleSync('full', 'manual');
    await vi.waitFor(() => expect(sync.syncWatchLaterFull).toHaveBeenCalled());
    await cancelActiveSync();
    const result = await syncPromise;

    expect(result.ok).toBe(false);
    expect(storage.saveSyncMeta).not.toHaveBeenCalled();
    expect(alarms.scheduleFullSyncRetry).not.toHaveBeenCalled();
  });
});


describe('opportunistic Quick Sync by profile', () => {
  const accountB = 'account-b||';
  const now = 1_800_000_000_000;
  const attempts = new Map<string, number>();
  const cacheByProfile = new Map<string, number>();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(Date, 'now').mockReturnValue(now);
    attempts.clear();
    cacheByProfile.clear();
    vi.mocked(storage.loadSessionInfo).mockResolvedValue(signedInSession);
    vi.mocked(storage.loadSettings).mockResolvedValue(settings);
    vi.mocked(storage.loadSyncMeta).mockImplementation(async id => ({
      cachedVideoCount: 0, syncedPlaylistId: 'WL', lastQuickSyncTime: id ? cacheByProfile.get(id) : undefined,
    }));
    vi.mocked(storage.loadLastOpportunisticAttemptTime).mockImplementation(async id => attempts.get(id) ?? null);
    vi.mocked(storage.saveLastOpportunisticAttemptTime).mockImplementation(async (time, id) => { attempts.set(id, time); });
    vi.mocked(sync.syncWatchLaterQuick).mockResolvedValue({ freshCount: 0, totalCached: 0 });
  });

  afterEach(() => vi.restoreAllMocks());

  it('reschedules the quick alarm with the interval saved during tab-activation sync', async () => {
    const fetch = Promise.withResolvers<{ freshCount: number; totalCached: number }>();
    vi.mocked(sync.syncWatchLaterQuick).mockReturnValueOnce(fetch.promise);
    const result = runSingleSync('quick', 'tab-activation', signedInSession.dataSyncId);
    await vi.waitFor(() => expect(sync.syncWatchLaterQuick).toHaveBeenCalledOnce());
    const updatedSettings = { ...settings, syncInterval: '5' };
    await runAccountOperation(async () => { vi.mocked(storage.loadSettings).mockResolvedValue(updatedSettings); });
    fetch.resolve({ freshCount: 1, totalCached: 1 });

    await expect(result).resolves.toMatchObject({ ok: true });
    expect(alarms.setupQuickSyncAlarm).toHaveBeenCalledExactlyOnceWith(signedInSession.dataSyncId, updatedSettings, expect.any(Object));
  });

  it('keeps fresh caches usable on A → B → A without fetching or spending an attempt', async () => {
    cacheByProfile.set('account-a||', now - 60_000);
    cacheByProfile.set(accountB, now - 120_000);
    await expect(runSingleSync('quick', 'tab-activation', 'account-a||')).resolves.toMatchObject({ ok: false, error: 'Sync cache is fresh' });
    vi.mocked(storage.loadSessionInfo).mockResolvedValue({ sessionIndex: 1, dataSyncId: accountB });
    await expect(runSingleSync('quick', 'tab-activation', accountB)).resolves.toMatchObject({ ok: false, error: 'Sync cache is fresh' });
    vi.mocked(storage.loadSessionInfo).mockResolvedValue(signedInSession);
    await expect(runSingleSync('quick', 'tab-activation', 'account-a||')).resolves.toMatchObject({ ok: false, error: 'Sync cache is fresh' });
    expect(sync.syncWatchLaterQuick).not.toHaveBeenCalled();
    expect(attempts.size).toBe(0);
  });

  it('claims a stale attempt once per profile and only while that profile is active', async () => {
    cacheByProfile.set('account-a||', now - 31 * 60_000);
    await expect(runSingleSync('quick', 'tab-activation', 'account-a||')).resolves.toMatchObject({ ok: true });
    await expect(runSingleSync('quick', 'tab-activation', 'account-a||')).resolves.toMatchObject({ ok: false, error: 'Sync cooldown is active' });
    await expect(runSingleSync('quick', 'tab-activation', accountB)).resolves.toMatchObject({ ok: false });
    expect(attempts.has(accountB)).toBe(false);

    vi.mocked(storage.loadSessionInfo).mockResolvedValue({ sessionIndex: 1, dataSyncId: accountB });
    await expect(runSingleSync('full', 'retry', 'account-a||')).resolves.toMatchObject({ ok: false });
    await expect(runSingleSync('quick', 'tab-activation', accountB)).resolves.toMatchObject({ ok: true });

    expect(sync.syncWatchLaterFull).not.toHaveBeenCalled();
    expect(attempts).toEqual(new Map([['account-a||', now], [accountB, now]]));
    expect(sync.syncWatchLaterQuick).toHaveBeenCalledTimes(2);
    expect(sync.syncWatchLaterQuick).toHaveBeenLastCalledWith(expect.any(Function), expect.objectContaining({
      session: { sessionIndex: 1, dataSyncId: accountB },
    }));
  });
});
