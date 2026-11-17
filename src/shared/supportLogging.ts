/** Connect a context's logger to support recording, without delaying its startup. */
import * as v from 'valibot';
import { configureLogging, logger } from './logger';
import { withStorageVersion } from './storageAccess';
import { SupportCaptureSchema, type AppendSupportLog, type SupportCapture, type SupportEntry } from './supportDiagnostics';
import { loadSupportCapture } from './supportStorage';

/** Promise rejection is handled here, and never logged back into the recorder. */
function sendSupportLog(message: AppendSupportLog): void {
  void chrome.runtime.sendMessage(withStorageVersion(message)).then((response: unknown) => {
    if (typeof response === 'object' && response !== null && 'error' in response) {
      console.warn('[WL:Diagnostics] Support log was not saved', response.error);
    }
  }).catch((error: unknown) => {
    console.warn('[WL:Diagnostics] Could not send a support log', error);
  });
}

export function initSupportLogging(
  source: AppendSupportLog['source'],
  deliver: (message: AppendSupportLog) => void = sendSupportLog,
  onConfigure?: (captureId: string | null) => void,
) {
  const contextId = crypto.randomUUID();
  let captureId: string | null = null;
  let revision = 0;
  let disposed = false;
  const apply = (capture: SupportCapture | null) => {
    captureId = capture?.status === 'recording' ? capture.id : null;
    const activeId = captureId;
    configureLogging(activeId ? entry => deliver({ type: 'APPEND_SUPPORT_LOG', captureId: activeId, source, contextId, entry }) : undefined);
    onConfigure?.(captureId);
    if (captureId) logger.withContext('Diagnostics').event('recording-joined', { source });
  };
  const changed = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area !== 'local' || !changes.supportCapture) return;
    revision++;
    const raw: unknown = changes.supportCapture.newValue;
    const parsed = v.safeParse(v.nullish(SupportCaptureSchema), raw);
    apply(parsed.success ? parsed.output ?? null : null);
  };
  chrome.storage.onChanged.addListener(changed);
  const initialRevision = revision;
  void loadSupportCapture().then(capture => {
    if (!disposed && initialRevision === revision) apply(capture);
  }).catch((error: unknown) => {
    console.warn('[WL:Diagnostics] Support recording unavailable', error);
  });
  return {
    configurePage: () => onConfigure?.(captureId),
    forwardPage(entry: SupportEntry, id: string): void {
      if (id === captureId) deliver({ type: 'APPEND_SUPPORT_LOG', captureId: id, contextId, source: 'page', entry });
    },
    dispose(): void {
      disposed = true;
      chrome.storage.onChanged.removeListener(changed);
      configureLogging();
    },
  };
}
