/** Filter all extension output with `[WL`, or one module with `[WL:Bridge]`. */
import { createLogEntry } from './logFormatter';
import type { LogEntry } from './logContracts';
import type { DiagnosticDetails, SupportEntry } from './supportDiagnostics';
import { SUPPORT_DETAIL_LIMITS, SUPPORT_ERROR_STACK_LIMIT, SUPPORT_EVENT_LIMIT } from './supportDiagnostics';

type LogMethod = (...args: unknown[]) => void;
type LogSink = (entry: SupportEntry) => void;
let sink: LogSink | undefined;
const noop: LogMethod = () => {};

function reportCaptureFailure(error: unknown): void {
  try { console.warn('[WL:Diagnostics] Could not capture a log entry', error); }
  catch { /* A page-controlled console can fail too; preserve native rendering. */ }
}

function boundDetails(details: DiagnosticDetails): DiagnosticDetails {
  return Object.fromEntries(Object.entries(details).slice(0, SUPPORT_DETAIL_LIMITS.entries).map(([key, value]) => [
    key.slice(0, SUPPORT_DETAIL_LIMITS.key), typeof value === 'string' ? value.slice(0, SUPPORT_DETAIL_LIMITS.value)
      : typeof value === 'number' && !Number.isFinite(value) ? null : value,
  ]));
}

/** Entry points supply the recorder; the logger never owns IPC or storage. */
export function configureLogging(recorder?: LogSink): void { sink = recorder; }
export function isDebugLoggingEnabled(): boolean {
  return !!sink || (typeof __DEV__ !== 'undefined' && __DEV__);
}

export interface Logger {
  log: (...args: unknown[]) => void;
  info: (...args: unknown[]) => void;
  debug: (...args: unknown[]) => void;
  warn: (...args: unknown[]) => void;
  error: (...args: unknown[]) => void;
  event: (event: string, details?: DiagnosticDetails) => void;
  withContext: (context: string) => Logger;
}

export function createLogger(context?: string): Logger {
  const prefix = context ? `[WL:${context}]` : '[WL:App]';
  const bound = {
    log: console.log.bind(console, prefix), info: console.info.bind(console, prefix),
    debug: console.debug.bind(console, prefix), warn: console.warn.bind(console, prefix),
    error: console.error.bind(console, prefix),
  };
  function record(level: LogEntry['level'], args: unknown[], event = 'log', details?: DiagnosticDetails): void {
    if (!sink) return;
    try {
      const error = args.find((arg): arg is Error => arg instanceof Error);
      sink({ ...createLogEntry(context ?? 'App', level, ...args), event: event.slice(0, SUPPORT_EVENT_LIMIT), ...(details ? { details: boundDetails(details) } : {}),
        ...(error ? { error: { name: typeof error.name === 'string' ? error.name.slice(0, 100) : 'Error',
          ...(typeof error.stack === 'string' ? { stack: error.stack.slice(0, SUPPORT_ERROR_STACK_LIMIT) } : {}) } } : {}),
      });
    } catch (error) {
      // A recorder/formatting failure cannot escape a domain or rendering boundary.
      reportCaptureFailure(error);
    }
  }
  // Outside recording, return direct console bindings to retain DevTools call sites.
  const wrapped = {
    log: (...args: unknown[]) => { bound.log(...args); record('info', args); },
    info: (...args: unknown[]) => { bound.info(...args); record('info', args); },
    debug: (...args: unknown[]) => { bound.debug(...args); record('debug', args); },
    warn: (...args: unknown[]) => { bound.warn(...args); record('warn', args); },
    error: (...args: unknown[]) => { bound.error(...args); record('error', args); },
  };
  return {
    get log() { return sink ? wrapped.log : bound.log; },
    get info() { return sink ? wrapped.info : bound.info; },
    get debug() { return isDebugLoggingEnabled() ? (sink ? wrapped.debug : bound.debug) : noop; },
    get warn() { return sink ? wrapped.warn : bound.warn; },
    get error() { return sink ? wrapped.error : bound.error; },
    event(event, details) {
      if (!isDebugLoggingEnabled()) return;
      try {
        bound.debug(event, details ?? {});
        record('debug', [event], event, details);
      } catch (error) { reportCaptureFailure(error); }
    },
    withContext: (subContext: string) =>
      createLogger(context ? `${context}:${subContext}` : subContext),
  };
}

/** Default shared logger instance; prefer a module context for new call sites. */
export const logger: Logger = createLogger();
