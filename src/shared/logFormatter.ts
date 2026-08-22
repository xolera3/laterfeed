import type { LogEntry } from './types';

/**
 * Normalizes log arguments into a safe, cloneable LogEntry object,
 * extracting messages from any Error instances or primitives.
 */
export function createLogEntry(
  context: string,
  level: LogEntry['level'],
  ...args: unknown[]
): LogEntry {
  const message = args
    .map((a) => (a instanceof Error ? a.message : String(a)))
    .join(' ');

  return {
    timestamp: new Date().toISOString(),
    level,
    context,
    message,
  };
}
