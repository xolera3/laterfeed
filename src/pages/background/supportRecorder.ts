/** Sole writer of optional support keys. Ordinary syncLogs are independent. */
import { removeLocalStorage, writeLocalStorage } from '../../shared/storageAccess';
import {
  SUPPORT_LOG_LIMIT,
  type AppendSupportLog, type SupportCapture,
} from '../../shared/supportDiagnostics';
import { loadSupportCapture, loadSupportReport } from '../../shared/supportStorage';

let queue: Promise<unknown> = Promise.resolve();
let pending = 0;
const rateLimits = new Map<number, { since: number; count: number }>();

function enqueue<T>(operation: () => Promise<T>): Promise<T> {
  const next = queue.then(operation);
  queue = next.catch(() => {}); // Each caller owns rejection; later work stays usable.
  return next;
}

export function controlSupportRecording(action: 'start' | 'stop' | 'clear'): Promise<SupportCapture | null> {
  return enqueue(async () => {
    if (action === 'clear') {
      await removeLocalStorage(['supportCapture', 'supportLogs']);
      return null;
    }
    if (action === 'start') {
      const capture: SupportCapture = { status: 'recording', id: crypto.randomUUID(), startedAt: Date.now() };
      await writeLocalStorage({ supportCapture: capture, supportLogs: [] });
      rateLimits.clear();
      return capture;
    }
    const capture = await loadSupportCapture();
    if (capture?.status !== 'recording') return capture;
    const stopped: SupportCapture = { ...capture, status: 'stopped', stoppedAt: Date.now() };
    await writeLocalStorage({ supportCapture: stopped });
    return stopped;
  });
}

export async function appendSupportLog(message: AppendSupportLog, tabId?: number): Promise<boolean> {
  // Limit page-origin traffic before storage I/O. The queued write also rechecks Stop/Clear.
  if (pending >= 50) return false;
  const key = tabId ?? (message.source === 'worker' ? -1 : -2);
  const now = Date.now();
  let bucket = rateLimits.get(key);
  if (!bucket || now - bucket.since >= 10_000) {
    if (rateLimits.size >= 64) {
      const first = rateLimits.keys().next().value;
      if (first !== undefined) rateLimits.delete(first);
    }
    bucket = { since: now, count: 0 };
    rateLimits.set(key, bucket);
  }
  if (++bucket.count > 60) return false;
  const capture = await loadSupportCapture();
  if (capture?.status !== 'recording' || capture.id !== message.captureId || pending >= 50) return false;
  pending++;
  return enqueue(async () => {
    const report = await loadSupportReport();
    if (report.capture?.status !== 'recording' || report.capture.id !== message.captureId) return false;
    const record = { ...message.entry, captureId: message.captureId, contextId: message.contextId,
      source: message.source, receivedAt: Date.now(), ...(tabId === undefined ? {} : { tabId }) };
    await writeLocalStorage({ supportLogs: [...report.records, record].slice(-SUPPORT_LOG_LIMIT) });
    return true;
  }).finally(() => { pending--; });
}
