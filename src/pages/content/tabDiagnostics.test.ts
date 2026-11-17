import { afterEach, describe, expect, it, vi } from 'vitest';
import { TAB_DIAGNOSTICS_REQUEST_EVENT, TAB_DIAGNOSTICS_RESPONSE_EVENT, emit } from '../../shared/bridge';
import { parseLogEventDetail, requestPageDiagnostics } from './tabDiagnostics';

afterEach(() => {
  vi.useRealTimers();
});

describe('tab diagnostics relay', () => {
  it('returns a normalized page snapshot with only grid flags and no private target data', async () => {
    const response = {
      status: 'ok',
      experiments: {
        rich_grid_min_item_width: 310,
        enable_ai_companion: true,
        kevlar_private_experiment: 'secret',
      },
      bridge: true,
      videoCount: 20,
      row: { state: 'visible', attached: true, cardCount: 6 },
      cacheStatus: 'ready',
      mode: 'full-feed',
      horizontal: true,
      feedTargetPresent: true,
      nativeChip: false,
      offset: 7,
      targetId: 'private-target-id',
      videoIds: ['private-video-id'],
    };
    const listener = (event: Event) => {
      if (event instanceof CustomEvent) emit(TAB_DIAGNOSTICS_RESPONSE_EVENT, response);
    };
    document.addEventListener(TAB_DIAGNOSTICS_REQUEST_EVENT, listener, { once: true });
    const result = await requestPageDiagnostics();
    document.removeEventListener(TAB_DIAGNOSTICS_REQUEST_EVENT, listener);

    expect(result).toEqual({
      status: 'ok', experiments: { rich_grid_min_item_width: 310, enable_ai_companion: true },
      bridge: true, cacheStatus: 'ready', mode: 'full-feed', horizontal: true,
      feedTargetPresent: true, nativeChip: false, offset: 7,
      videoCount: 20, row: { state: 'visible', attached: true, cardCount: 6 },
    });
    expect(JSON.stringify(result)).not.toMatch(/private|secret|videoIds/i);
  });

  it('distinguishes malformed page responses from a missing relay response', async () => {
    const malformed = (event: Event) => {
      if (event instanceof CustomEvent) {
        document.dispatchEvent(new CustomEvent(TAB_DIAGNOSTICS_RESPONSE_EVENT, { detail: '{"status":"ok","experiments":{}}' }));
      }
    };
    document.addEventListener(TAB_DIAGNOSTICS_REQUEST_EVENT, malformed, { once: true });
    expect(await requestPageDiagnostics()).toEqual({ status: 'invalid_response' });

    vi.useFakeTimers();
    const pending = requestPageDiagnostics(200);
    await vi.advanceTimersByTimeAsync(200);
    expect(await pending).toEqual({ status: 'timeout' });
  });

  it('keeps a valid empty experiment set distinct from relay failure', async () => {
    const response = {
      status: 'ok', experiments: {}, bridge: false, cacheStatus: null, mode: null,
      horizontal: null, feedTargetPresent: false, nativeChip: false, offset: 0,
      videoCount: null, row: { state: 'not-selected', attached: false, cardCount: 0 },
    };
    const listener = () => emit(TAB_DIAGNOSTICS_RESPONSE_EVENT, response);
    document.addEventListener(TAB_DIAGNOSTICS_REQUEST_EVENT, listener, { once: true });
    expect(await requestPageDiagnostics()).toEqual(response);
    document.removeEventListener(TAB_DIAGNOSTICS_REQUEST_EVENT, listener);
  });

  it('rejects giant serialized log events before JSON parsing or forwarding', () => {
    expect(parseLogEventDetail(' '.repeat(32 * 1024 + 1))).toBeNull();
    expect(parseLogEventDetail('{"timestamp":"2026-10-23T18:00:00.000Z","level":"error","context":"Feed","message":"ok"}'))
      .toEqual({ timestamp: '2026-10-23T18:00:00.000Z', level: 'error', context: 'Feed', message: 'ok' });
  });

  it('normalizes support page entries while rejecting nested raw payloads and malformed envelopes', () => {
    const entry = { timestamp: '2026-11-17T12:00:00.000Z', context: 'Bridge', level: 'debug',
      event: 'bridge-posted', message: 'bridge-posted', details: { count: 20 }, rawPayload: 'private' };
    const payload = { kind: 'support', captureId: '58dc656b-2b0c-41c8-9365-123456789abc', entry, source: 'worker' };
    const normalized = parseLogEventDetail(JSON.stringify(payload));
    expect(normalized).toMatchObject({ kind: 'support', entry: { event: 'bridge-posted', details: { count: 20 } } });
    expect(JSON.stringify(normalized)).not.toMatch(/rawPayload|private|worker/);
    expect(parseLogEventDetail(JSON.stringify({ ...payload, entry: { ...entry, details: { payload: { videos: [] } } } }))).toBeNull();
  });
});
