import { DEFAULT_SETTINGS } from './schemas';
import type { AccountSettings, AppSettings } from './types';

export const FREE_SYNC_LIMIT = DEFAULT_SETTINGS.maxVideos;

type PaidSettings = Pick<AppSettings, 'displayMode' | 'playlistId' | 'horizontalTopRow' | 'maxVideos'>;
const freeValue: { [K in keyof PaidSettings]: (value: PaidSettings[K]) => PaidSettings[K] } = {
  displayMode: value => value === 'full-feed' ? DEFAULT_SETTINGS.displayMode : value,
  playlistId: () => DEFAULT_SETTINGS.playlistId,
  horizontalTopRow: () => DEFAULT_SETTINGS.horizontalTopRow,
  maxVideos: value => value > FREE_SYNC_LIMIT ? FREE_SYNC_LIMIT : value,
};

export function settingRequiresPlus<K extends keyof PaidSettings>(key: K, value: PaidSettings[K]): boolean {
  return value !== freeValue[key](value);
}

export function resetPaidSettings(settings: AppSettings): AppSettings {
  return {
    ...settings,
    displayMode: freeValue.displayMode(settings.displayMode),
    playlistId: freeValue.playlistId(settings.playlistId),
    horizontalTopRow: freeValue.horizontalTopRow(settings.horizontalTopRow),
    maxVideos: freeValue.maxVideos(settings.maxVideos),
  };
}

export function settingsRequirePlus(settings: PaidSettings): boolean {
  return (Object.keys(freeValue) as (keyof PaidSettings)[])
    .some(key => settingRequiresPlus(key, settings[key]));
}

/** Removes Plus-only settings from every stored account profile without mutating the input. */
export function resetPaidAccountSettings(state: AccountSettings): AccountSettings {
  const profiles: AccountSettings['profiles'] = {};

  for (const key of Object.keys(state.profiles)) {
    const profile = state.profiles[key];
    profiles[key] = { ...profile, settings: resetPaidSettings(profile.settings) };
  }

  return { ...state, profiles };
}
