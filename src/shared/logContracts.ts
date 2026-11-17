import * as v from 'valibot';

export const LOG_CONTEXT_MAX_LENGTH = 100;
export const LOG_MESSAGE_MAX_LENGTH = 2_000;

export const LogEntrySchema = v.object({
  timestamp: v.pipe(v.string(), v.maxLength(40), v.regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/)),
  level: v.picklist(['debug', 'info', 'warn', 'error']),
  context: v.pipe(v.string(), v.maxLength(LOG_CONTEXT_MAX_LENGTH)),
  message: v.pipe(v.string(), v.maxLength(LOG_MESSAGE_MAX_LENGTH)),
  count: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(1_000_000))),
});
export type LogEntry = v.InferOutput<typeof LogEntrySchema>;
