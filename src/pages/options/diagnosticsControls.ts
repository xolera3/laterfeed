import * as v from 'valibot';
import { SupportCaptureSchema, type SupportCapture } from '../../shared/supportDiagnostics';
import { loadSupportCapture } from '../../shared/supportStorage';
import { withStorageVersion } from '../../shared/storageAccess';
import { generateDiagnosticsPayload } from './diagnostics';

export interface DiagnosticsControls {
  read: () => Promise<SupportCapture | null>;
  control: (action: 'start' | 'stop' | 'clear') => Promise<SupportCapture | null>;
  subscribe: (changed: () => void) => () => void;
  generate: () => Promise<string>;
}

export const diagnosticsControls: DiagnosticsControls = {
  read: loadSupportCapture,
  async control(action) {
    const response: unknown = await chrome.runtime.sendMessage(withStorageVersion({ type: 'CONTROL_SUPPORT_RECORDING', action }));
    const parsed = v.safeParse(v.object({ ok: v.literal(true), capture: v.nullable(SupportCaptureSchema) }), response);
    if (!parsed.success) throw new Error('Support recording could not be updated. Try again.');
    return parsed.output.capture;
  },
  subscribe(changed) {
    const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'local' && changes.supportCapture) changed();
    };
    chrome.storage.onChanged.addListener(listener);
    return () => chrome.storage.onChanged.removeListener(listener);
  },
  generate: generateDiagnosticsPayload,
};
