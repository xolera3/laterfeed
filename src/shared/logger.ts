/** Structured logging with [WL] prefix and bound DevTools call-site preservation. */

const PREFIX_BASE = 'WL';

export interface Logger {
  log: (...args: unknown[]) => void;
  info: (...args: unknown[]) => void;
  debug: (...args: unknown[]) => void;
  warn: (...args: unknown[]) => void;
  error: (...args: unknown[]) => void;
  withContext: (context: string) => Logger;
}

function formatPrefix(context?: string): string {
  return context ? `[${PREFIX_BASE}:${context}]` : `[${PREFIX_BASE}]`;
}

/**
 * Creates a logger instance with bound console methods to preserve call sites in DevTools.
 *
 * @param context Optional module or component name to include in prefix (e.g. '[WL:sync]').
 */
export function createLogger(context?: string): Logger {
  const prefix = formatPrefix(context);

  return {
    log: console.log.bind(console, prefix),
    info: console.info.bind(console, prefix),
    debug: console.debug.bind(console, prefix),
    warn: console.warn.bind(console, prefix),
    error: console.error.bind(console, prefix),
    withContext: (subContext: string) =>
      createLogger(context ? `${context}:${subContext}` : subContext),
  };
}

/** Default shared logger instance with base prefix '[WL]'. */
export const logger: Logger = createLogger();
