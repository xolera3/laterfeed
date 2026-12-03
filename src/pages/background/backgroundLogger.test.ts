import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { bgLogger } from './backgroundLogger';
import * as storage from '../../shared/storage';

describe('backgroundLogger', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.stubGlobal('__DEV__', false);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('logs info messages to console without dispatching to storage', () => {
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
    const appendSpy = vi.spyOn(storage, 'appendSyncLog').mockResolvedValue();

    bgLogger.info('Sync', 'Sync started');

    expect(infoSpy).toHaveBeenCalledWith('[WL:Sync]', 'Sync started');
    expect(appendSpy).not.toHaveBeenCalled();
  });

  it('logs debug messages to console without dispatching to storage', () => {
    const debugSpy = vi.spyOn(console, 'debug').mockImplementation(() => {});
    const appendSpy = vi.spyOn(storage, 'appendSyncLog').mockResolvedValue();

    bgLogger.debug('Commands', 'Test debug message');

    expect(debugSpy).toHaveBeenCalledWith('[WL:Commands]', 'Test debug message');
    expect(appendSpy).not.toHaveBeenCalled();
  });

  it('logs warn messages to console and dispatches to storage with formatted error message', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const appendSpy = vi.spyOn(storage, 'appendSyncLog').mockResolvedValue();

    const testError = new Error('Rate limited');

    bgLogger.warn('Sync', 'Quick sync warning', testError);

    expect(warnSpy).toHaveBeenCalledWith('[WL:Sync]', 'Quick sync warning', testError);
    expect(appendSpy).toHaveBeenCalledTimes(1);
    expect(appendSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        level: 'warn',
        context: 'Sync',
        message: 'Quick sync warning - Error: Rate limited',
      }),
    );
  });

  it('logs error messages to console and dispatches to storage with error message', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const appendSpy = vi.spyOn(storage, 'appendSyncLog').mockResolvedValue();

    const testError = new TypeError('Cannot read property of undefined');

    bgLogger.error('SyncRunner', 'Full sync failed', testError);

    expect(errorSpy).toHaveBeenCalledWith('[WL:SyncRunner]', 'Full sync failed', testError);
    expect(appendSpy).toHaveBeenCalledTimes(1);
    expect(appendSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        level: 'error',
        context: 'SyncRunner',
        message: 'Full sync failed - TypeError: Cannot read property of undefined',
      }),
    );
  });

  it('handles non-Error error parameters gracefully', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const appendSpy = vi.spyOn(storage, 'appendSyncLog').mockResolvedValue();

    bgLogger.error('Network', 'Fetch failed', 'HTTP 500');

    expect(errorSpy).toHaveBeenCalledWith('[WL:Network]', 'Fetch failed', 'HTTP 500');
    expect(appendSpy).toHaveBeenCalledTimes(1);
    expect(appendSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        level: 'error',
        context: 'Network',
        message: 'Fetch failed - HTTP 500',
      }),
    );
  });
});
