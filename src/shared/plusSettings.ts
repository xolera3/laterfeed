import { DEFAULT_SETTINGS } from './schemas';
import type { AccountSettings } from './types';

export const FREE_SYNC_LIMIT = DEFAULT_SETTINGS.maxVideos;

/** Removes Plus-only settings from every stored account profile without mutating the input. */
export function resetPaidAccountSettings(state: AccountSettings): AccountSettings {
  const profiles: AccountSettings['profiles'] = {};

  for (const key of Object.keys(state.profiles)) {
    const profile = state.profiles[key];
    const settings = profile.settings;
    profiles[key] = {
      ...profile,
      settings: {
        ...settings,
        displayMode: settings.displayMode === 'full-feed'
          ? DEFAULT_SETTINGS.displayMode
          : settings.displayMode,
        playlistId: DEFAULT_SETTINGS.playlistId,
        horizontalTopRow: DEFAULT_SETTINGS.horizontalTopRow,
        maxVideos: settings.maxVideos > FREE_SYNC_LIMIT
          ? DEFAULT_SETTINGS.maxVideos
          : settings.maxVideos,
      },
    };
  }

  return { ...state, profiles };
}
