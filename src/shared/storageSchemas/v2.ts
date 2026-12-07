/** Profile-specific cache keys introduced by storage version 2. */
export const PROFILE_VIDEOS_PREFIX = 'cachedVideos:yt:';
const PROFILE_SYNC_META_PREFIX = 'syncMeta:yt:';

export type ProfileVideosKey = `${typeof PROFILE_VIDEOS_PREFIX}${string}`;
export type ProfileSyncMetaKey = `${typeof PROFILE_SYNC_META_PREFIX}${string}`;

export function profileVideosKey(dataSyncId: string): ProfileVideosKey {
  return `${PROFILE_VIDEOS_PREFIX}${dataSyncId}`;
}

export function profileSyncMetaKey(dataSyncId: string): ProfileSyncMetaKey {
  return `${PROFILE_SYNC_META_PREFIX}${dataSyncId}`;
}
