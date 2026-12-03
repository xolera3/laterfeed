import { getDotPath, type BaseIssue } from 'valibot';
import type { LogEntry } from './logContracts';
import { LOG_CONTEXT_MAX_LENGTH, LOG_MESSAGE_MAX_LENGTH } from './logContracts';

/** For schemas with declared field names, report the rules and paths without the rejected values. */
export function formatValidationIssues(issues: readonly BaseIssue<unknown>[]): string {
  return issues.map(issue => {
    const field = getDotPath(issue) ?? '(root)';
    return issue.expected === null ? `${field}: ${issue.type}` : `${field}: ${issue.type} (expected ${issue.expected})`;
  }).join(', ');
}

function describeArgument(value: unknown): string {
  if (value instanceof Error) {
    const name = typeof value.name === 'string' && value.name.trim() ? value.name.trim() : 'Error';
    return truncate(value.message ? `${name}: ${value.message}` : name, LOG_MESSAGE_MAX_LENGTH);
  }
  if (value === null) return 'null';
  if (typeof value === 'object') return '[object]';
  if (typeof value === 'function') return '[function]';
  return truncate(String(value), LOG_MESSAGE_MAX_LENGTH);
}

function truncate(value: string, maxLength: number): string {
  if (maxLength <= 0) return '';
  return value.length > maxLength ? `${value.slice(0, maxLength - 1)}…` : value;
}

/**
 * Normalizes log arguments into a safe, cloneable LogEntry object,
 * extracting messages from any Error instances or primitives.
 */
export function createLogEntry(
  context: string,
  level: LogEntry['level'],
  ...args: unknown[]
): LogEntry {
  const boundedArgs = args.slice(0, 20);
  const overflowNote = args.length > boundedArgs.length ? `[${args.length - boundedArgs.length} more arguments]` : '';
  const errorDescriptions = boundedArgs.filter((arg) => arg instanceof Error).map(describeArgument);
  const otherDescriptions = boundedArgs.filter((arg) => !(arg instanceof Error)).map(describeArgument);
  if (overflowNote) otherDescriptions.push(overflowNote);

  const combined = [...otherDescriptions, ...errorDescriptions].join(' ');
  let message = truncate(combined, LOG_MESSAGE_MAX_LENGTH);
  if (combined.length > LOG_MESSAGE_MAX_LENGTH && errorDescriptions.length > 0) {
    const errors = truncate(errorDescriptions.join(' '), LOG_MESSAGE_MAX_LENGTH - 1);
    const prefix = truncate(otherDescriptions.join(' '), LOG_MESSAGE_MAX_LENGTH - errors.length - 1);
    message = `${prefix} ${errors}`.trim();
  }

  return {
    timestamp: new Date().toISOString(),
    level,
    context: truncate(context, LOG_CONTEXT_MAX_LENGTH),
    message,
  };
}
