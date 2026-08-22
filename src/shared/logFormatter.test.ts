import { describe, it, expect } from 'vitest';
import { createLogEntry } from './logFormatter';

describe('createLogEntry', () => {
  it('creates basic LogEntry with primitive string message', () => {
    const entry = createLogEntry('Sync', 'info', 'Sync completed successfully');

    expect(entry.context).toBe('Sync');
    expect(entry.level).toBe('info');
    expect(entry.message).toBe('Sync completed successfully');
    expect(typeof entry.timestamp).toBe('string');
  });

  it('extracts error message from Error object', () => {
    const err = new Error('Network timeout');
    err.stack = 'Error: Network timeout\n    at sync.ts:12:34';

    const entry = createLogEntry('Network', 'error', 'Request failed:', err);

    expect(entry.context).toBe('Network');
    expect(entry.level).toBe('error');
    expect(entry.message).toBe('Request failed: Network timeout');
  });

  it('handles multiple mixed arguments including numbers and booleans', () => {
    const entry = createLogEntry('Alarms', 'warn', 'Alarm fired after', 5, 'attempts, success:', false);

    expect(entry.message).toBe('Alarm fired after 5 attempts, success: false');
  });

  it('handles non-Error objects gracefully', () => {
    const entry = createLogEntry('DOM', 'debug', 'Node descriptor', { configurable: true });

    expect(entry.message).toBe('Node descriptor [object Object]');
  });
});
