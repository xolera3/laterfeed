import * as v from 'valibot';
import { TAB_DIAGNOSTICS_REQUEST_EVENT, TAB_DIAGNOSTICS_RESPONSE_EVENT, emit } from '../../shared/bridge';
import { LogEntrySchema } from '../../shared/schemas';
import { PageDiagnosticsResultSchema, type PageDiagnosticsResult } from '../../shared/tabDiagnostics';
import { PageSupportLogSchema } from '../../shared/supportDiagnostics';

const MAX_EVENT_DETAIL_LENGTH = 32 * 1024;

/** Requests one bounded page-world snapshot; page input is normalized before use. */
export function requestPageDiagnostics(timeoutMs = 200): Promise<PageDiagnosticsResult> {
  return new Promise((resolve) => {
    let resolved = false;
    const finish = (result: PageDiagnosticsResult) => {
      if (resolved) return;
      resolved = true;
      clearTimeout(timer);
      document.removeEventListener(TAB_DIAGNOSTICS_RESPONSE_EVENT, handleResponse);
      resolve(result);
    };
    const handleResponse = (event: Event) => {
      const detail: unknown = (event as CustomEvent<unknown>).detail;
      if (typeof detail !== 'string' || detail.length > MAX_EVENT_DETAIL_LENGTH) {
        finish({ status: 'invalid_response' });
        return;
      }
      let raw: unknown;
      try {
        raw = JSON.parse(detail);
      } catch {
        finish({ status: 'invalid_response' });
        return;
      }
      const parsed = v.safeParse(PageDiagnosticsResultSchema, raw);
      finish(parsed.success ? parsed.output : { status: 'invalid_response' });
    };

    const timer = setTimeout(() => finish({ status: 'timeout' }), timeoutMs);
    document.addEventListener(TAB_DIAGNOSTICS_RESPONSE_EVENT, handleResponse, { once: true });
    try {
      emit(TAB_DIAGNOSTICS_REQUEST_EVENT, {});
    } catch {
      finish({ status: 'error' });
    }
  });
}

/** Rejects oversized or malformed page log events before forwarding them to storage. */
export function parseLogEventDetail(detail: unknown) {
  if (typeof detail !== 'string' || detail.length > MAX_EVENT_DETAIL_LENGTH) return null;
  try {
    const parsed = v.safeParse(v.union([PageSupportLogSchema, LogEntrySchema]), JSON.parse(detail));
    return parsed.success ? parsed.output : null;
  } catch {
    return null;
  }
}

