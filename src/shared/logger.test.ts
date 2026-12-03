import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { logger, createLogger, configureLogging, setConsoleDebugEnabled } from './logger';
import * as v from 'valibot';
import { AppendSupportLogSchema } from './supportDiagnostics';

describe('logger', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    configureLogging();
    vi.stubGlobal('__DEV__', false);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    configureLogging();
    setConsoleDebugEnabled(true);
    vi.unstubAllGlobals();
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
    expect(logSpy).toHaveBeenCalledWith('[WL:App]', 'test log');

    instance.info('test info');
    expect(infoSpy).toHaveBeenCalledWith('[WL:App]', 'test info');

    instance.debug('test debug');
    expect(debugSpy).toHaveBeenCalledWith('[WL:App]', 'test debug');

    instance.warn('test warn');
    expect(warnSpy).toHaveBeenCalledWith('[WL:App]', 'test warn');

    instance.error('test error');
    expect(errorSpy).toHaveBeenCalledWith('[WL:App]', 'test error');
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

  it('prints debug events continuously and captures them only while recording', () => {
    const output = vi.spyOn(console, 'debug').mockImplementation(() => {});
    const records = vi.fn();
    const log = createLogger('Bridge');
    log.event('bridge-queued', { offeredCount: 0 });
    expect(output).toHaveBeenCalledWith('[WL:Bridge]', 'bridge-queued', { offeredCount: 0 });
    expect(records).not.toHaveBeenCalled();
    configureLogging(records);
    log.event('bridge-posted', { offeredCount: 20, dispatch: 12 });
    expect(records).toHaveBeenCalledWith(expect.objectContaining({
      context: 'Bridge', level: 'debug', event: 'bridge-posted', details: { offeredCount: 20, dispatch: 12 },
    }));
    configureLogging();
    log.debug('stopped');
    expect(output).toHaveBeenLastCalledWith('[WL:Bridge]', 'stopped');
    expect(records).toHaveBeenCalledTimes(1);
  });

  it('logs info events in release without recording and keeps their details when recording', () => {
    const output = vi.spyOn(console, 'info').mockImplementation(() => {});
    const debugOutput = vi.spyOn(console, 'debug').mockImplementation(() => {});
    const log = createLogger('Feed');
    const details = { modified: true };
    log.event('feed-processed', details, 'info');
    log.event('feed-replayed');
    expect(output).toHaveBeenCalledWith('[WL:Feed]', 'feed-processed', details);
    expect(debugOutput).toHaveBeenCalledWith('[WL:Feed]', 'feed-replayed', {});

    const record = vi.fn();
    configureLogging(record);
    log.event('feed-processed', details, 'info');
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ level: 'info', event: 'feed-processed', details }));
  });

  it('captures debug without printing it when console debug is disabled', () => {
    const output = vi.spyOn(console, 'debug').mockImplementation(() => {});
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const log = createLogger('Feed');
    setConsoleDebugEnabled(false);
    log.debug('trace');
    log.event('feed-replayed');
    log.event('feed-processed', { modified: true }, 'info');
    expect(info).toHaveBeenCalledWith('[WL:Feed]', 'feed-processed', { modified: true });
    expect(output).not.toHaveBeenCalled();

    const capture = vi.fn();
    configureLogging(capture);
    log.debug('trace');
    log.event('feed-replayed');
    expect(output).not.toHaveBeenCalled();
    expect(capture.mock.calls).toEqual([
      [expect.objectContaining({ level: 'debug', message: 'trace' })],
      [expect.objectContaining({ level: 'debug', event: 'feed-replayed' })],
    ]);
  });

  it('includes a bounded exception stack only in the explicit support sink', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const records = vi.fn();
    const log = createLogger('Sync');
    const failure = new Error('Request failed');
    failure.stack = 'stack'.repeat(2000);
    configureLogging(records);
    log.error('Sync failed', failure);
    expect(records).toHaveBeenCalledWith(expect.objectContaining({ error: { name: 'Error', stack: failure.stack.slice(0, 4000) } }));
  });

  it('normalizes arbitrary internal scalar details into a valid support envelope', () => {
    vi.spyOn(console, 'debug').mockImplementation(() => {});
    const id = '58dc656b-2b0c-41c8-9365-123456789abc';
    const records: unknown[] = [];
    configureLogging(entry => { records.push(entry); });
    createLogger('Sync').event('event'.repeat(100), { reason: 'x'.repeat(10_000), elapsed: NaN });
    const parsed = v.safeParse(AppendSupportLogSchema, { type: 'APPEND_SUPPORT_LOG', captureId: id,
      contextId: id, source: 'worker', entry: records[0] });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.output.entry.details).toEqual({ reason: 'x'.repeat(500), elapsed: null });
  });

  it('does not let a replaced page console turn a successful domain decision into failure', () => {
    vi.stubGlobal('__DEV__', true);
    vi.spyOn(console, 'debug').mockImplementation(() => { throw new Error('Page console failed'); });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(() => createLogger('Row').event('row-ready-for-display')).not.toThrow();
  });

  it('contains recorder failures', () => {
    vi.spyOn(console, 'debug').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const log = createLogger('Feed');
    configureLogging(() => { throw new Error('Disk unavailable'); });
    expect(() => log.event('feed-processed', { modified: true })).not.toThrow();
  });
});
