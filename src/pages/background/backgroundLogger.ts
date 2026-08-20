import { logger } from '../../shared/logger';
import { appendSyncLog } from '../../shared/storage';
import type { LogEntry } from '../../shared/types';

/**
 * Unified logger for the background service worker.
 * Bridges standard console logging with persistent UI-visible storage logs.
 */
class BackgroundLogger {
  private logEvent(level: LogEntry['level'], context: string, message: string, error?: unknown): void {
    const timestamp = new Date().toISOString();
    
    // 1. Log to console for developer tools
    if (error) {
      logger[level](message, error);
    } else {
      logger[level](message);
    }
    
    // 2. Format error and dispatch to storage for user-facing Options page
    const formattedMessage = error 
      ? `${message} - ${error instanceof Error ? error.message : String(error)}`
      : message;

    const entry = {
      timestamp,
      level,
      context,
      message: formattedMessage,
    };

    // warn/error go to storage for user-facing Options page
    if (level === 'warn' || level === 'error') {
      appendSyncLog(entry);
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
