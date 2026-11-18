import * as v from 'valibot';
import { readLocalStorage, writeLocalStorage, removeLocalStorage, StorageAccessError } from '../../shared/storageAccess';
import { PlusSessionSchema, type PlusSession } from '../../shared/laterfeedPlus';
import { LaterFeedSessionSchema } from '../../shared/laterfeedAuth';

export const IDENTITY_STORAGE_KEY = 'laterfeedSession';
export type IdentitySession = v.InferOutput<typeof LaterFeedSessionSchema> & { plus?: PlusSession };
const StoredSessionSchema = v.object({
  version: v.literal(1), origin: v.string(), session: v.object({ ...LaterFeedSessionSchema.entries, plus: v.optional(PlusSessionSchema) }),
});

export interface IdentityStore {
  load(): Promise<IdentitySession | null>;
  save(session: IdentitySession): Promise<void>;
  updateAccountIfCurrent(accessToken: string, account: IdentitySession['account']): Promise<void>;
  extendExpiryIfCurrent(accessToken: string, expiresAt: string): Promise<void>;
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
  async function load(): Promise<IdentitySession | null> {
    const raw = (await readLocalStorage([IDENTITY_STORAGE_KEY]))[IDENTITY_STORAGE_KEY];
    if (raw === undefined) return null;
    const result = v.safeParse(StoredSessionSchema, raw);
    if (!result.success) throw new StorageAccessError('invalid-storage', 'The saved LaterFeed session is invalid.');
    // A different configured API must never receive this server's bearer.
    return result.output.origin === origin ? result.output.session : null;
  }
  const persist = (session: IdentitySession) => writeLocalStorage({
    [IDENTITY_STORAGE_KEY]: { version: 1, origin, session },
  });
  return {
    load,
    save: session => write(() => persist(session)),
    updatePlusIfCurrent: async (accessToken, plus) => {
      let updated = false;
      await write(async () => {
        const current = await load();
        if (current?.accessToken !== accessToken) return;
        await persist({ ...current, plus });
        updated = true;
      });
      return updated;
    },
    updateAccountIfCurrent: (accessToken, account) => write(async () => {
      const current = await load();
      if (current?.accessToken === accessToken && current.account.email !== account.email) {
        await persist({ ...current, account });
      }
    }),
    extendExpiryIfCurrent: (accessToken, expiresAt) => write(async () => {
      const current = await load();
      if (current?.accessToken === accessToken && Date.parse(expiresAt) > Date.parse(current.expiresAt)) {
        await persist({ ...current, expiresAt });
      }
    }),
    removeIfCurrent: accessToken => write(async () => {
      if ((await load())?.accessToken === accessToken) await removeLocalStorage(IDENTITY_STORAGE_KEY);
    }),
  };
}
