import * as v from 'valibot';
import { readLocalStorage, writeLocalStorage, removeLocalStorage } from '../../shared/storageAccess';
import { PlusSessionSchema, type PlusSession } from '../../shared/laterfeedPlus';
import { LaterFeedSessionSchema } from '../../shared/laterfeedAuth';
import { formatValidationIssues } from '../../shared/logFormatter';
import { logger } from '../../shared/logger';

export const IDENTITY_STORAGE_KEY = 'laterfeedSession';
export type IdentitySession = v.InferOutput<typeof LaterFeedSessionSchema> & { plus?: PlusSession };
const StoredSessionSchema = v.object({
  version: v.literal(1), origin: v.string(), session: v.object({ ...LaterFeedSessionSchema.entries, plus: v.optional(PlusSessionSchema) }),
});

export interface IdentityStore {
  load(): Promise<IdentitySession | null>;
  save(session: IdentitySession): Promise<void>;
  updateStatusIfCurrent(accessToken: string, status: Pick<IdentitySession, 'account' | 'renewAfter'>): Promise<void>;
  updateRenewalIfCurrent(accessToken: string, renewal: Pick<IdentitySession, 'expiresAt' | 'renewAfter'>): Promise<void>;
  removeIfCurrent(accessToken: string): Promise<void>;
  updatePlusIfCurrent(accessToken: string, plus: PlusSession): Promise<boolean>;
}

/** Background owns writes; the ordinary local area remains readable by our content scripts. */
export function createIdentityStore(origin: string): IdentityStore {
  let writes: Promise<void> = Promise.resolve();
  function write(operation: () => Promise<void>): Promise<void> {
    const next = writes.then(operation);
    // The caller owns the failure; keep later writes usable after a failed one.
    writes = next.catch(() => {});
    return next;
  }

  async function clearIfStillInvalid(): Promise<void> {
    try {
      const current = (await readLocalStorage([IDENTITY_STORAGE_KEY]))[IDENTITY_STORAGE_KEY];
      if (current !== undefined && !v.safeParse(StoredSessionSchema, current).success) {
        await removeLocalStorage(IDENTITY_STORAGE_KEY);
      }
    } catch (error) {
      logger.warn('Could not clear invalid LaterFeed session', error);
    }
  }

  async function readNormalized(scheduleCleanup: boolean): Promise<IdentitySession | null> {
    const raw = (await readLocalStorage([IDENTITY_STORAGE_KEY]))[IDENTITY_STORAGE_KEY];
    if (raw === undefined) return null;
    const result = v.safeParse(StoredSessionSchema, raw);
    if (!result.success) {
      logger.warn('Saved LaterFeed session is invalid or incompatible; treating as signed out', formatValidationIssues(result.issues));
      if (scheduleCleanup) {
        // Serialize cleanup behind queued writes so a concurrent save() is never erased.
        await write(clearIfStillInvalid);
      } else {
        await clearIfStillInvalid();
      }
      return null;
    }
    // A different configured API must never receive this server's bearer.
    return result.output.origin === origin ? result.output.session : null;
  }

  const load = (): Promise<IdentitySession | null> => readNormalized(true);
  const persist = (session: IdentitySession) => writeLocalStorage({
    [IDENTITY_STORAGE_KEY]: { version: 1, origin, session },
  });
  return {
    load,
    save: session => write(() => persist(session)),
    updatePlusIfCurrent: async (accessToken, plus) => {
      let updated = false;
      await write(async () => {
        const current = await readNormalized(false);
        if (current?.accessToken !== accessToken) return;
        await persist({ ...current, plus });
        updated = true;
      });
      return updated;
    },
    updateStatusIfCurrent: (accessToken, { account, renewAfter }) => write(async () => {
      const current = await readNormalized(false);
      if (current?.accessToken !== accessToken) return;
      if (current.account.email !== account.email || current.renewAfter !== renewAfter) {
        await persist({ ...current, account, renewAfter });
      }
    }),
    updateRenewalIfCurrent: (accessToken, { expiresAt, renewAfter }) => write(async () => {
      const current = await readNormalized(false);
      if (current?.accessToken !== accessToken) return;
      const extension = Date.parse(expiresAt) - Date.parse(current.expiresAt);
      if (extension > 0) {
        await persist({ ...current, expiresAt, renewAfter });
      } else if (extension === 0 && current.renewAfter !== renewAfter) {
        await persist({ ...current, renewAfter });
      }
    }),
    removeIfCurrent: accessToken => write(async () => {
      if ((await readNormalized(false))?.accessToken === accessToken) await removeLocalStorage(IDENTITY_STORAGE_KEY);
    }),
  };
}
