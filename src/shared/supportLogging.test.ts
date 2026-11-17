import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureLogging, createLogger } from './logger';
import { initSupportLogging } from './supportLogging';
import { loadSupportCapture } from './supportStorage';
import type { SupportCapture } from './supportDiagnostics';

vi.mock('./supportStorage', () => ({ loadSupportCapture: vi.fn(async () => null) }));
const capture: SupportCapture = { status: 'recording', id: '58dc656b-2b0c-41c8-9365-123456789abc', startedAt: 1 };
let changed: (changes: Record<string, chrome.storage.StorageChange>, area: string) => void;
let remove: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('__DEV__', false);
  configureLogging();
  vi.spyOn(console, 'debug').mockImplementation(() => {});
  remove = vi.fn();
  vi.stubGlobal('chrome', { storage: { onChanged: {
    addListener: (listener: typeof changed) => { changed = listener; }, removeListener: remove,
  } } });
  vi.mocked(loadSupportCapture).mockResolvedValue(null);
});
afterEach(() => { configureLogging(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('support logging context', () => {
  it('does not send logs while off; propagates live Start/Stop and removes its listener', async () => {
    const deliver = vi.fn();
    const page = vi.fn();
    const connection = initSupportLogging('isolated', deliver, page);
    await Promise.resolve();
    const log = createLogger('Bridge');
    log.event('bridge-posted', { offeredCount: 20 });
    expect(deliver).not.toHaveBeenCalled();
    changed({ supportCapture: { newValue: capture } }, 'local');
    log.event('bridge-posted', { offeredCount: 20 });
    expect(deliver).toHaveBeenLastCalledWith(expect.objectContaining({
      source: 'isolated', captureId: capture.id,
      entry: expect.objectContaining({ event: 'bridge-posted', details: { offeredCount: 20 } }),
    }));
    connection.forwardPage({ timestamp: new Date().toISOString(), level: 'debug', context: 'Feed', event: 'feed-processed', message: 'feed' }, capture.id);
    expect(deliver).toHaveBeenLastCalledWith(expect.objectContaining({ source: 'page', captureId: capture.id }));
    changed({ supportCapture: { newValue: { ...capture, status: 'stopped', stoppedAt: 2 } } }, 'local');
    deliver.mockClear();
    log.event('after-stop');
    connection.forwardPage({ timestamp: new Date().toISOString(), level: 'debug', context: 'Feed', event: 'late', message: 'late' }, capture.id);
    expect(deliver).not.toHaveBeenCalled();
    expect(page).toHaveBeenLastCalledWith(null);
    connection.dispose();
    expect(remove).toHaveBeenCalledWith(changed);
  });

  it('does not let an initial delayed read override a newer Stop/Clear', async () => {
    let resolve: (capture: SupportCapture | null) => void = () => {};
    vi.mocked(loadSupportCapture).mockReturnValue(new Promise(done => { resolve = done; }));
    const deliver = vi.fn();
    const connection = initSupportLogging('options', deliver);
    changed({ supportCapture: { newValue: undefined } }, 'local');
    resolve(capture);
    await Promise.resolve();
    createLogger('Options').debug('late initial read');
    expect(deliver).not.toHaveBeenCalled();
    connection.dispose();
  });

  it('normalizes invalid persisted policy to off without changing domain storage', async () => {
    const deliver = vi.fn();
    const connection = initSupportLogging('isolated', deliver);
    await Promise.resolve();
    changed({ supportCapture: { newValue: { status: 'recording', id: 'bad' } } }, 'local');
    createLogger('Bridge').event('test');
    expect(deliver).not.toHaveBeenCalled();
    connection.dispose();
  });
});
