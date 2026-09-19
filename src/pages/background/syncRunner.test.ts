import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSettings, SessionInfo } from '../../shared/types';
import * as storage from '../../shared/storage';
import * as sync from './sync';
import { cancelActiveSync, runSingleSync } from './syncRunner';

vi.mock('./sync', () => ({
  syncWatchLaterQuick: vi.fn(),
  syncWatchLaterFull: vi.fn(),
}));

vi.mock('../../shared/storage', () => ({
  clearSyncProgress: vi.fn(() => Promise.resolve()),
  loadSessionInfo: vi.fn(),
  loadSettings: vi.fn(),
  loadSyncMeta: vi.fn(),
  saveSyncMeta: vi.fn(),
  saveSyncProgress: vi.fn(() => Promise.resolve()),
}));

vi.mock('./backgroundLogger', () => ({
  bgLogger: {
    error: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
  },
}));

vi.mock('./alarms', () => ({
  setupFullSyncAlarm: vi.fn(() => Promise.resolve()),
  setupQuickSyncAlarm: vi.fn(() => Promise.resolve()),
}));

const settings: AppSettings = {
  enabled: true,
  syncInterval: '30',
  fullSyncInterval: '1440',
  maxVideos: 500,
  displayMode: 'first-row',
  previousDisplayMode: 'first-row',
  videoOrder: 'default',
  filterAds: false,
  filterWatched: false,
  filterWatchedThreshold: 80,
  playlistId: 'WL',
};

const signedInSession: SessionInfo = { sessionIndex: 0 };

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
