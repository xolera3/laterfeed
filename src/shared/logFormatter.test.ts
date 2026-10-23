import { describe, it, expect } from 'vitest';
import { createLogEntry } from './logFormatter';
import { LogEntrySchema } from './schemas';
import * as v from 'valibot';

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
    expect(entry.message).toBe('Request failed: Error: Network timeout');
  });

  it('handles multiple mixed arguments including numbers and booleans', () => {
    const entry = createLogEntry('Alarms', 'warn', 'Alarm fired after', 5, 'attempts, success:', false);

    expect(entry.message).toBe('Alarm fired after 5 attempts, success: false');
  });

  it('describes generic objects without serializing their contents', () => {
    const entry = createLogEntry('DOM', 'debug', 'Node descriptor', { configurable: true });

    expect(entry.message).toBe('Node descriptor [object]');
  });

  it('bounds context and message and retains the Error name', () => {
    const entry = createLogEntry('c'.repeat(200), 'error', 'm'.repeat(3_000), new TypeError('failure'));

    expect(entry.context).toHaveLength(100);
    expect(entry.message).toHaveLength(2_000);
    expect(entry.message).toContain('TypeError: failure');
  });

  it('keeps long Error messages within the schema limit when a prefix has no room', () => {
    const entry = createLogEntry('Sync', 'error', 'prefix', new Error('x'.repeat(1_992)));

    expect(entry.message.length).toBeLessThanOrEqual(2_000);
    expect(v.is(LogEntrySchema, entry)).toBe(true);
  });
});
