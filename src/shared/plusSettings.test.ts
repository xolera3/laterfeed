import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from './schemas';
import type { AccountSettings } from './types';
import { FREE_SYNC_LIMIT, resetPaidAccountSettings } from './plusSettings';

describe('resetPaidAccountSettings', () => {
  it('resets Plus-only settings across active and inactive profiles while preserving free settings and names', () => {
    const state: AccountSettings = {
      version: 1,
      profiles: {
        'yt:active-account': {
          name: 'Active account',
          settings: {
            ...DEFAULT_SETTINGS,
            enabled: false,
            displayMode: 'full-feed',
            playlistId: 'PL_paid',
            maxVideos: 2000,
            syncInterval: '45',
            fullSyncInterval: '2880',
            previousDisplayMode: 'mixed',
            horizontalTopRow: true,
            videoOrder: 'shuffle',
            filterAds: true,
            filterWatched: true,
            filterWatchedThreshold: 73,
          },
        },
        'yt:inactive-account': {
          name: 'Inactive account',
          settings: {
            ...DEFAULT_SETTINGS,
            displayMode: 'mixed',
            playlistId: 'PL_old',
            maxVideos: 300,
            horizontalTopRow: true,
            videoOrder: 'shuffle',
          },
        },
        'yt:free-account': {
          settings: {
            ...DEFAULT_SETTINGS,
            displayMode: 'first-row-and-mixed',
            maxVideos: FREE_SYNC_LIMIT,
          },
        },
      },
    };
    const original = structuredClone(state);

    const result = resetPaidAccountSettings(state);

    expect(result).toEqual({
      version: 1,
      profiles: {
        'yt:active-account': {
          name: 'Active account',
          settings: {
            ...state.profiles['yt:active-account'].settings,
            displayMode: DEFAULT_SETTINGS.displayMode,
            playlistId: DEFAULT_SETTINGS.playlistId,
            maxVideos: DEFAULT_SETTINGS.maxVideos,
            horizontalTopRow: DEFAULT_SETTINGS.horizontalTopRow,
          },
        },
        'yt:inactive-account': {
          name: 'Inactive account',
          settings: {
            ...state.profiles['yt:inactive-account'].settings,
            playlistId: DEFAULT_SETTINGS.playlistId,
            horizontalTopRow: false,
          },
        },
        'yt:free-account': state.profiles['yt:free-account'],
      },
    });
    expect(result.profiles['yt:active-account'].settings.enabled).toBe(false);
    expect(result.profiles['yt:active-account'].settings.horizontalTopRow).toBe(false);
    expect(state).toEqual(original);
    expect(result).not.toBe(state);
    expect(result.profiles).not.toBe(state.profiles);
  });

  it('is idempotent', () => {
    const state: AccountSettings = {
      version: 1,
      profiles: {
        'yt:account': {
          settings: { ...DEFAULT_SETTINGS, playlistId: 'PL_paid', maxVideos: FREE_SYNC_LIMIT + 1 },
        },
      },
    };

    const once = resetPaidAccountSettings(state);

    expect(resetPaidAccountSettings(once)).toEqual(once);
  });
});
