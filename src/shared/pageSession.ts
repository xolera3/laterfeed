import * as v from 'valibot';
import { SessionInfoSchema } from './schemas';

/** Document identity can precede the ytcfg routing details needed by background sync. */
export const PageSessionInfoSchema = v.object({
  ...SessionInfoSchema.entries,
  routingReady: v.boolean(),
});

export type PageSessionInfo = v.InferOutput<typeof PageSessionInfoSchema>;
