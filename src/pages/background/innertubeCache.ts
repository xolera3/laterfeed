import type { Types } from 'youtubei.js/web';
import { logger } from '../../shared/logger';

const INNERTUBE_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
export const INNERTUBE_CONTEXT_CACHE_KEY = 'innertube_context_cache';

interface CachedContextRecord {
  data: string;
  cachedAt: number;
}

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

export class InnertubeStorageCache implements Types.ICache {
  cache_dir = '';

  async get(key: string): Promise<ArrayBuffer | undefined> {
    try {
      const res = await chrome.storage.local.get(INNERTUBE_CONTEXT_CACHE_KEY);
      const record = res[INNERTUBE_CONTEXT_CACHE_KEY] as CachedContextRecord | undefined;
      if (!record) {
        return undefined;
      }

      if (typeof record.data !== 'string' || typeof record.cachedAt !== 'number') {
        logger.warn('Corrupt Innertube context cache structure, removing record.');
        await this.remove(key);
        return undefined;
      }

      if (Date.now() - record.cachedAt > INNERTUBE_CACHE_TTL_MS) {
        await this.remove(key);
        return undefined;
      }

      return base64ToBuffer(record.data);
    } catch (err) {
      logger.warn('Failed to read Innertube context cache, falling back to network:', err);
      await this.remove(key);
      return undefined;
    }
  }

  async set(_key: string, value: ArrayBuffer): Promise<void> {
    try {
      const record: CachedContextRecord = {
        data: bufferToBase64(value),
        cachedAt: Date.now(),
      };
      await chrome.storage.local.set({ [INNERTUBE_CONTEXT_CACHE_KEY]: record });
    } catch (err) {
      logger.warn('Failed to write Innertube context cache:', err);
    }
  }

  async remove(_key?: string): Promise<void> {
    try {
      await chrome.storage.local.remove(INNERTUBE_CONTEXT_CACHE_KEY);
    } catch {
      // Ignore errors
    }
  }
}

export async function clearInnertubeContextCache(): Promise<void> {
  await new InnertubeStorageCache().remove();
}
