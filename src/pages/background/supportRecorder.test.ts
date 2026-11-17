import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureStorageAccess } from '../../shared/storageAccess';
import { loadSupportReport } from '../../shared/supportStorage';
import type { AppendSupportLog } from '../../shared/supportDiagnostics';

let data: Record<string, unknown>;
let set: ReturnType<typeof vi.fn<(values: Record<string, unknown>) => Promise<void>>>;
let recorder: typeof import('./supportRecorder');
const contextId = '58dc656b-2b0c-41c8-9365-123456789abc';
const timestamp = '2026-11-17T12:00:00.000Z';

function message(captureId: string, event = 'bridge-posted'): AppendSupportLog {
  return { type: 'APPEND_SUPPORT_LOG', captureId, contextId, source: 'page', entry: {
    timestamp, context: 'Bridge', level: 'debug', event, message: event, details: { offeredCount: 20 },
  } };
}

beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.setSystemTime(Date.parse(timestamp));
  data = { settings: { enabled: true }, cachedVideos: [{ id: 'keep' }], syncLogs: [{ message: 'keep error' }] };
  set = vi.fn(async values => { Object.assign(data, structuredClone(values)); });
  vi.stubGlobal('chrome', { storage: { local: {
    get: async (keys: string[]) => Object.fromEntries(keys.filter(key => key in data).map(key => [key, structuredClone(data[key])])),
    set,
    remove: async (keys: string[]) => { for (const key of keys) delete data[key]; },
  } } });
  // readLocalStorage is shared by the statically imported reader and fresh writer.
  configureStorageAccess(async () => {});
  const access = await import('../../shared/storageAccess');
  access.configureStorageAccess(async () => {});
  recorder = await import('./supportRecorder');
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('support recording', () => {
  it('is off initially; Start/Stop/Clear preserve settings, cache and ordinary errors', async () => {
    const protectedData = structuredClone(data);
    expect((await loadSupportReport()).capture).toBeNull();
    const capture = await recorder.controlSupportRecording('start');
    if (!capture) throw new Error('Missing capture');
    expect(await recorder.appendSupportLog(message(capture.id), 7)).toBe(true);
    const stopped = await recorder.controlSupportRecording('stop');
    expect(stopped?.status).toBe('stopped');
    const report = await loadSupportReport();
    expect(report.records).toEqual([expect.objectContaining({ source: 'page', tabId: 7, contextId,
      event: 'bridge-posted', details: { offeredCount: 20 }, timestamp })]);
    expect(await recorder.appendSupportLog(message(capture.id), 7)).toBe(false);
    await recorder.controlSupportRecording('clear');
    expect(data).toEqual(protectedData);
  });

  it('preserves a stopped report and recording policy across worker restart', async () => {
    const capture = await recorder.controlSupportRecording('start');
    if (!capture) throw new Error('Missing capture');
    await recorder.appendSupportLog(message(capture.id), 7);
    vi.resetModules();
    const access = await import('../../shared/storageAccess');
    access.configureStorageAccess(async () => {});
    const restarted = await import('./supportRecorder');
    expect(await restarted.appendSupportLog(message(capture.id, 'feed-processed'), 7)).toBe(true);
    await restarted.controlSupportRecording('stop');
    vi.resetModules();
    const reader = await import('../../shared/supportStorage');
    (await import('../../shared/storageAccess')).configureStorageAccess(async () => {});
    expect((await reader.loadSupportReport()).records).toHaveLength(2);
    expect((await reader.loadSupportReport()).capture?.status).toBe('stopped');
  });

  it('does not resurrect an in-flight recording after Clear, or admit an old capture into a new Start', async () => {
    const capture = await recorder.controlSupportRecording('start');
    if (!capture) throw new Error('Missing capture');
    let release: (() => void) | undefined;
    set.mockImplementationOnce(async values => {
      await new Promise<void>(resolve => { release = resolve; });
      Object.assign(data, values);
    });
    const append = recorder.appendSupportLog(message(capture.id), 7);
    await vi.waitFor(() => expect(release).toBeDefined());
    const clear = recorder.controlSupportRecording('clear');
    release?.();
    await append;
    await clear;
    expect(data.supportLogs).toBeUndefined();
    const next = await recorder.controlSupportRecording('start');
    expect(next?.id).not.toBe(capture.id);
    expect(await recorder.appendSupportLog(message(capture.id), 7)).toBe(false);
    expect(data.supportLogs).toEqual([]);
  });

  it('rechecks queued admission after Stop and keeps later appends usable after a write failure', async () => {
    const capture = await recorder.controlSupportRecording('start');
    if (!capture) throw new Error('Missing capture');
    const append = recorder.appendSupportLog(message(capture.id), 7);
    const stop = recorder.controlSupportRecording('stop');
    await stop;
    expect(await append).toBe(false);
    const next = await recorder.controlSupportRecording('start');
    if (!next) throw new Error('Missing capture');
    set.mockRejectedValueOnce(new Error('disk failure'));
    await expect(recorder.appendSupportLog(message(next.id), 7)).rejects.toThrow('Extension storage');
    expect(await recorder.appendSupportLog(message(next.id), 7)).toBe(true);
  });

  it('retains ordered repeated events without displacing errors and rate-limits bursts', async () => {
    const capture = await recorder.controlSupportRecording('start');
    if (!capture) throw new Error('Missing capture');
    for (let index = 0; index < 205; index++) {
      vi.advanceTimersByTime(200);
      expect(await recorder.appendSupportLog(message(capture.id, `event-${index}`), 7)).toBe(true);
    }
    const report = await loadSupportReport();
    expect(report.records).toHaveLength(200);
    expect(report.records[0].event).toBe('event-5');
    expect(report.records.at(-1)?.event).toBe('event-204');
    expect(data.syncLogs).toEqual([{ message: 'keep error' }]);
    for (let index = 0; index < 60; index++) await recorder.appendSupportLog(message(capture.id), 8);
    expect(await recorder.appendSupportLog(message(capture.id), 8)).toBe(false);
  });
});
