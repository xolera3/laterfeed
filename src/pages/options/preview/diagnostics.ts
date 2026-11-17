/** Isolated support controls for the real Diagnostics UI; never uses extension APIs. */
import type { DiagnosticsControls } from '../diagnosticsControls';
import type { SupportCapture } from '../../../shared/supportDiagnostics';
import { SUPPORT_LOG_LIMIT } from '../../../shared/supportDiagnostics';

export function createPreviewDiagnostics(scenario: string | null): DiagnosticsControls {
  let capture: SupportCapture | null = scenario === 'recording' || scenario === 'stopped'
    ? { status: 'recording', id: crypto.randomUUID(), startedAt: Date.now() - 120_000 } : null;
  if (scenario === 'stopped' && capture) capture = { ...capture, status: 'stopped', stoppedAt: Date.now() - 30_000 };
  const listeners = new Set<() => void>();
  return {
    async read() {
      if (scenario === 'error') throw new Error('Preview recording unavailable');
      return capture;
    },
    async control(action) {
      if (scenario === 'error') throw new Error('Preview control unavailable');
      if (action === 'clear') capture = null;
      else if (action === 'start') capture = { status: 'recording', id: crypto.randomUUID(), startedAt: Date.now() };
      else if (capture?.status === 'recording') capture = { ...capture, status: 'stopped', stoppedAt: Date.now() };
      for (const changed of listeners) changed();
      return capture;
    },
    subscribe(changed) { listeners.add(changed); return () => listeners.delete(changed); },
    async generate() {
      return JSON.stringify({ schemaVersion: 2, preview: true, supportRecording: {
        capture, records: [], limit: SUPPORT_LOG_LIMIT, coverage: 'bounded-best-effort',
      } }, null, 2);
    },
  };
}
