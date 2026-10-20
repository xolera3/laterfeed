import * as v from 'valibot';
import { AppSettingsSchema, DEFAULT_SETTINGS } from '../../../shared/schemas';
import { logger } from '../../../shared/logger';

export const FREE_SYNC_LIMIT = DEFAULT_SETTINGS.maxVideos;
export const PREVIEW_STORAGE_KEY = 'laterfeed.plus-ui-preview.v1';

const PendingChangeSchema = v.variant('key', [
  v.object({ key: v.literal('displayMode'), value: v.literal('full-feed'), previous: AppSettingsSchema.entries.displayMode }),
  v.object({ key: v.literal('playlistId'), value: v.string(), previous: v.string() }),
  v.object({ key: v.literal('maxVideos'), value: AppSettingsSchema.entries.maxVideos, previous: v.number() }),
]);

const PreviewStateSchema = v.object({
  settings: AppSettingsSchema,
  access: v.picklist(['free', 'purchased', 'trial', 'temporary']),
  pending: v.nullable(PendingChangeSchema),
  feature: v.nullable(v.picklist(['displayMode', 'playlistId', 'maxVideos'])),
  phase: v.picklist(['offer', 'checkout', 'restore', 'complete', 'unavailable', 'not-found']),
});

export type PendingPlusChange = v.InferOutput<typeof PendingChangeSchema>;
export type PlusPreviewState = v.InferOutput<typeof PreviewStateSchema>;

export function createPreviewState(): PlusPreviewState {
  return { settings: { ...DEFAULT_SETTINGS }, access: 'free', pending: null, feature: null, phase: 'offer' };
}

/** Preview data is isolated from extension storage and parsed as a long-lived config. */
export function readPreviewState(): PlusPreviewState {
  try {
    const raw = localStorage.getItem(PREVIEW_STORAGE_KEY);
    return raw ? v.parse(PreviewStateSchema, JSON.parse(raw)) : createPreviewState();
  } catch (error) {
    logger.error('Failed to read Plus UI preview state', error);
    return createPreviewState();
  }
}

export function writePreviewState(state: PlusPreviewState): boolean {
  try {
    localStorage.setItem(PREVIEW_STORAGE_KEY, JSON.stringify(v.parse(PreviewStateSchema, state)));
    return true;
  } catch (error) {
    logger.error('Failed to save Plus UI preview state', error);
    return false;
  }
}
