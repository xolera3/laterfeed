import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { logger, createLogger } from './logger';

describe('logger', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('provides default methods for all logging levels with base prefix', () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
    const debugSpy = vi.spyOn(console, 'debug').mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    // Create fresh instance so spy binds to the mock
    const instance = createLogger();

    instance.log('test log');
    expect(logSpy).toHaveBeenCalledWith('[WL]', 'test log');

    instance.info('test info');
    expect(infoSpy).toHaveBeenCalledWith('[WL]', 'test info');

    instance.debug('test debug');
    expect(debugSpy).toHaveBeenCalledWith('[WL]', 'test debug');

    instance.warn('test warn');
    expect(warnSpy).toHaveBeenCalledWith('[WL]', 'test warn');

    instance.error('test error');
    expect(errorSpy).toHaveBeenCalledWith('[WL]', 'test error');
  });

  it('creates scoped loggers with context tags using createLogger', () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const syncLogger = createLogger('sync');

    syncLogger.log('syncing videos...');
    expect(logSpy).toHaveBeenCalledWith('[WL:sync]', 'syncing videos...');
  });

  it('creates nested scoped loggers using withContext', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const rootLogger = createLogger('background');
    const childLogger = rootLogger.withContext('storage');

    childLogger.warn('storage full');
    expect(warnSpy).toHaveBeenCalledWith('[WL:background:storage]', 'storage full');
  });

  it('allows direct spying on logger instance methods', () => {
    const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => {});

    logger.error('an error occurred');
    expect(errorSpy).toHaveBeenCalledWith('an error occurred');
  });
});
