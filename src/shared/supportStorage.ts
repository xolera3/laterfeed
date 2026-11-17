/** Validate optional support data at its persisted loading boundary. */
import * as v from 'valibot';
import { readLocalStorage } from './storageAccess';
import { SUPPORT_LOG_LIMIT, SupportCaptureSchema, SupportRecordSchema, type SupportCapture } from './supportDiagnostics';

export async function loadSupportCapture(): Promise<SupportCapture | null> {
  const raw = await readLocalStorage(['supportCapture']);
  return raw.supportCapture == null ? null : v.parse(SupportCaptureSchema, raw.supportCapture);
}

export async function loadSupportReport() {
  const raw = await readLocalStorage(['supportCapture', 'supportLogs']);
  const capture = raw.supportCapture == null ? null : v.parse(SupportCaptureSchema, raw.supportCapture);
  const logs = raw.supportLogs ?? [];
  const records = v.parse(v.array(SupportRecordSchema), Array.isArray(logs) ? logs.slice(-SUPPORT_LOG_LIMIT) : logs);
  return { capture, records, limit: SUPPORT_LOG_LIMIT, coverage: 'bounded-best-effort' as const };
}
