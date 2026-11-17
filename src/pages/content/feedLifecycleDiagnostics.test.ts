import { afterEach, describe, expect, it, vi } from 'vitest';
import { initFeedLifecycleDiagnostics, recordFeedDiagnostic } from './feedLifecycleDiagnostics';

afterEach(() => {
  window.__ytFeedDiagnostics?.stop();
  delete window.__ytFeedDiagnostics;
  vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals();
});

describe('explicit DEV feed diagnostics', () => {
  it('does no DOM work before Start or after Stop, and cancels follow-up timers', () => {
    vi.stubGlobal('__DEV__', true);
    vi.useFakeTimers();
    vi.spyOn(console, 'debug').mockImplementation(() => {});
    const query = vi.spyOn(document, 'querySelector');
    initFeedLifecycleDiagnostics();
    recordFeedDiagnostic('off');
    window.dispatchEvent(new Event('yt-navigate-finish'));
    expect(query).not.toHaveBeenCalled();
    window.__ytFeedDiagnostics?.start();
    window.dispatchEvent(new Event('yt-navigate-finish'));
    expect(query).toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(2);
    window.__ytFeedDiagnostics?.stop();
    expect(vi.getTimerCount()).toBe(0);
    query.mockClear();
    window.dispatchEvent(new Event('yt-navigate-finish'));
    recordFeedDiagnostic('off-again');
    expect(query).not.toHaveBeenCalled();
  });
});
