/** Small support-log contract, independent of feed/domain decisions. */
import * as v from 'valibot';
import { LogEntrySchema } from './logContracts';

export const SUPPORT_LOG_LIMIT = 200;
export const SUPPORT_ERROR_STACK_LIMIT = 4_000;
export const SUPPORT_EVENT_LIMIT = 100;
export const SUPPORT_DETAIL_LIMITS = { entries: 20, key: 60, value: 500 } as const;
const Id = v.pipe(v.string(), v.uuid());
const Time = v.pipe(v.number(), v.integer(), v.minValue(0));
const DiagnosticDetailsSchema = v.pipe(v.record(
  v.pipe(v.string(), v.maxLength(SUPPORT_DETAIL_LIMITS.key)),
  v.union([v.pipe(v.string(), v.maxLength(SUPPORT_DETAIL_LIMITS.value)), v.pipe(v.number(), v.finite()), v.boolean(), v.null()]),
), v.maxEntries(SUPPORT_DETAIL_LIMITS.entries));
export type DiagnosticDetails = v.InferOutput<typeof DiagnosticDetailsSchema>;

const SupportEntrySchema = v.object({
  ...LogEntrySchema.entries,
  event: v.pipe(v.string(), v.maxLength(SUPPORT_EVENT_LIMIT)),
  details: v.optional(DiagnosticDetailsSchema),
  error: v.optional(v.object({
    name: v.pipe(v.string(), v.maxLength(100)),
    stack: v.optional(v.pipe(v.string(), v.maxLength(SUPPORT_ERROR_STACK_LIMIT))),
  })),
});
export type SupportEntry = v.InferOutput<typeof SupportEntrySchema>;
export const SupportCaptureSchema = v.variant('status', [
  v.object({ status: v.literal('recording'), id: Id, startedAt: Time }),
  v.object({ status: v.literal('stopped'), id: Id, startedAt: Time, stoppedAt: Time }),
]);
export type SupportCapture = v.InferOutput<typeof SupportCaptureSchema>;

export const AppendSupportLogSchema = v.object({
  type: v.literal('APPEND_SUPPORT_LOG'), captureId: Id, contextId: Id,
  source: v.picklist(['worker', 'isolated', 'page', 'options']), entry: SupportEntrySchema,
});
export type AppendSupportLog = v.InferOutput<typeof AppendSupportLogSchema>;
export const SupportRecordSchema = v.object({
  ...SupportEntrySchema.entries,
  captureId: Id, contextId: Id, source: AppendSupportLogSchema.entries.source,
  receivedAt: Time, tabId: v.optional(v.pipe(v.number(), v.integer())),
});
export type SupportRecord = v.InferOutput<typeof SupportRecordSchema>;
export const SupportControlSchema = v.object({
  type: v.literal('CONTROL_SUPPORT_RECORDING'), action: v.picklist(['start', 'stop', 'clear']),
});
export const PageSupportLogSchema = v.object({ kind: v.literal('support'), captureId: Id, entry: SupportEntrySchema });
export const ConfigurePageLoggingSchema = v.object({ captureId: v.nullable(Id) });
