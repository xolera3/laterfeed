import * as v from 'valibot';
import { StorageAccessError } from '../../shared/storageAccess';
import {
  AccountSettingsSchema, AppSettingsSchema, CachedVideoSchema, DataSyncIdSchema, SessionInfoSchema, SyncMetaSchema,
} from '../../shared/storageSchemas/v1';
import { PROFILE_VIDEOS_PREFIX, profileSyncMetaKey, profileVideosKey } from '../../shared/storageSchemas/v2';
import type { StorageMigrationStep } from './storageMigrationRunner';

const VideosSchema = v.array(CachedVideoSchema);
const SourceSchema = v.object({
  settings: AppSettingsSchema,
  accountSettings: AccountSettingsSchema,
  sessionInfo: SessionInfoSchema,
  cachedVideos: VideosSchema,
  syncMeta: SyncMetaSchema,
});
const DestinationSchema = v.record(v.string(), v.unknown());

export const storageMigrationV2: StorageMigrationStep = {
  fromVersion: 1,
  toVersion: 2,
  readKeys: Object.keys(SourceSchema.entries),
  removeKeys: ['cachedVideos', 'syncMeta'],
  prepare(source) {
    const { sessionInfo, cachedVideos, syncMeta } = v.parse(SourceSchema, source);
    if (typeof sessionInfo.sessionIndex === 'number' && sessionInfo.dataSyncId) {
      return {
        [profileVideosKey(sessionInfo.dataSyncId)]: cachedVideos,
        [profileSyncMetaKey(sessionInfo.dataSyncId)]: syncMeta,
      };
    }

    // Version 1 wiped the cache when committing a signed-out or uninitialized session.
    if (cachedVideos.length || syncMeta.cachedVideoCount || syncMeta.lastQuickSyncTime || syncMeta.lastFullSyncTime) {
      throw new StorageAccessError('invalid-storage', 'The version-1 video cache has no verified owner.');
    }
    return {};
  },
  parse(input) {
    const data = v.parse(DestinationSchema, input);
    const keys = Object.keys(data);
    if (keys.length === 0) return {};
    const videosKey = keys.find(key => key.startsWith(PROFILE_VIDEOS_PREFIX));
    if (keys.length !== 2 || !videosKey) {
      throw new StorageAccessError('invalid-storage', 'The version-2 cache migration must contain one profile snapshot.');
    }
    const dataSyncId = v.parse(DataSyncIdSchema, videosKey.slice(PROFILE_VIDEOS_PREFIX.length));
    const metaKey = profileSyncMetaKey(dataSyncId);
    return {
      [videosKey]: v.parse(VideosSchema, data[videosKey]),
      [metaKey]: v.parse(SyncMetaSchema, data[metaKey]),
    };
  },
};
