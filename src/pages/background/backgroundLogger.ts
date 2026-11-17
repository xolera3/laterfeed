import { logger } from '../../shared/logger';
import { appendSyncLog } from '../../shared/storage';
import { createLogEntry } from '../../shared/logFormatter';
import type { LogEntry } from '../../shared/types';

/**
 * Unified logger for the background service worker.
 * Bridges standard console logging with persistent UI-visible storage logs.
 */
class BackgroundLogger {
  private logEvent(level: LogEntry['level'], context: string, message: string, error?: unknown): void {
    // 1. Log to console for developer tools
    if (error !== undefined) {
      logger.withContext(context)[level](message, error);
    } else {
      logger.withContext(context)[level](message);
    }
    
    // 2. warn/error go to storage for user-facing Options page
    if (level === 'warn' || level === 'error') {
      const entry = error !== undefined
        ? createLogEntry(context, level, `${message} -`, error)
        : createLogEntry(context, level, message);
      void appendSyncLog(entry).catch((appendError: unknown) => {
        // Storage failures are reported to the console without recursively logging to storage.
        logger.error('Failed to persist background log entry', appendError);
      });
    }
  }

  debug(context: string, message: string, error?: unknown): void {
    if (error !== undefined) {
      logger.withContext(context).debug(message, error);
    } else {
      logger.withContext(context).debug(message);
    }
  }

  info(context: string, message: string): void {
    this.logEvent('info', context, message);
  }

  warn(context: string, message: string, error?: unknown): void {
    this.logEvent('warn', context, message, error);
  }

  error(context: string, message: string, error?: unknown): void {
    this.logEvent('error', context, message, error);
  }
}

export const bgLogger = new BackgroundLogger();
