import type { Types } from 'youtubei.js/web';
import { logger } from '../../shared/logger';
import { readLocalStorage, writeLocalStorage, removeLocalStorage, requireBackgroundStorageAccess } from '../../shared/storageAccess';

const INNERTUBE_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
export const INNERTUBE_CONTEXT_CACHE_KEY = 'innertube_context_cache';

interface CachedContextRecord {
  data: string;
  cachedAt: number;
}

type CachedContextRecords = Record<string, CachedContextRecord>;

function bufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

function isCachedContextRecord(value: unknown): value is CachedContextRecord {
  if (!value || typeof value !== 'object') return false;
  return 'data' in value
    && typeof value.data === 'string'
    && 'cachedAt' in value
    && typeof value.cachedAt === 'number';
}

function isCachedContextRecords(value: unknown): value is CachedContextRecords {
  return !!value
    && typeof value === 'object'
    && !Array.isArray(value)
    && Object.values(value).every(isCachedContextRecord);
}

async function loadCachedContextRecords(): Promise<CachedContextRecords> {
  const result = await readLocalStorage([INNERTUBE_CONTEXT_CACHE_KEY]);
  const value = result[INNERTUBE_CONTEXT_CACHE_KEY];
  if (value === undefined) return {};

  if (isCachedContextRecords(value)) return value;

  logger.warn('Corrupt or legacy Innertube context cache structure, removing record.');
  await removeLocalStorage(INNERTUBE_CONTEXT_CACHE_KEY);
  return {};
}

/** Read-only summary: diagnostics must not expire or repair the live cache. */
export async function getInnertubeCacheSummary() {
  const result = await readLocalStorage([INNERTUBE_CONTEXT_CACHE_KEY]);
  const value: unknown = result[INNERTUBE_CONTEXT_CACHE_KEY];
  if (value === undefined) return { entryCount: 0 };
  if (!isCachedContextRecords(value)) throw new Error('Invalid Innertube cache format');
  const records = Object.values(value);
  if (records.some(record => !Number.isFinite(record.cachedAt))) {
    throw new Error('Invalid Innertube cache timestamp');
  }
  const now = Date.now();
  const ages = records.map(record => now - record.cachedAt);
  return {
    entryCount: records.length,
    oldestAgeMs: ages.length ? Math.max(...ages) : undefined,
    newestAgeMs: ages.length ? Math.min(...ages) : undefined,
  };
}

async function saveCachedContextRecords(records: CachedContextRecords): Promise<void> {
  if (Object.keys(records).length === 0) {
    await removeLocalStorage(INNERTUBE_CONTEXT_CACHE_KEY);
    return;
  }
  await writeLocalStorage({ [INNERTUBE_CONTEXT_CACHE_KEY]: records });
}

export class InnertubeStorageCache implements Types.ICache {
  cache_dir = '';

  async get(key: string): Promise<ArrayBuffer | undefined> {
    await requireBackgroundStorageAccess();
    try {
      const records = await loadCachedContextRecords();
      const record = records[key];
      if (!record) {
        return undefined;
      }

      if (Date.now() - record.cachedAt > INNERTUBE_CACHE_TTL_MS) {
        delete records[key];
        await saveCachedContextRecords(records);
        return undefined;
      }

      return base64ToBuffer(record.data);
    } catch (err) {
      logger.warn('Failed to read Innertube context cache, falling back to network:', err);
      await this.remove(key);
      return undefined;
    }
  }

  async set(key: string, value: ArrayBuffer): Promise<void> {
    await requireBackgroundStorageAccess();
    try {
      const records = await loadCachedContextRecords();
      records[key] = {
        data: bufferToBase64(value),
        cachedAt: Date.now(),
      };
      await saveCachedContextRecords(records);
    } catch (err) {
      logger.warn('Failed to write Innertube context cache:', err);
    }
  }

  async remove(key?: string): Promise<void> {
    await requireBackgroundStorageAccess();
    try {
      if (!key) {
        await removeLocalStorage(INNERTUBE_CONTEXT_CACHE_KEY);
        return;
      }

      const records = await loadCachedContextRecords();
      if (!(key in records)) return;
      delete records[key];
      await saveCachedContextRecords(records);
    } catch (err) {
      logger.warn('Failed to remove Innertube context cache:', err);
    }
  }
}

export async function clearInnertubeContextCache(): Promise<void> {
  await new InnertubeStorageCache().remove();
}
