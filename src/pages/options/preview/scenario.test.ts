import { beforeEach, describe, expect, it, vi } from 'vitest';
import { applyPreviewQuery } from './scenario';
import { createPreviewState, PREVIEW_ACCOUNTS, readPreviewState, writePreviewState } from '../plus/previewState';

beforeEach(() => localStorage.clear());

describe('preview URL fixtures', () => {
  it.each(['free', 'trial', 'purchased', 'ended'])('replays the explicit %s scenario on each entry', scenario => {
    writePreviewState(createPreviewState('purchased'));
    expect(applyPreviewQuery(new URLSearchParams({ scenario, profile: 'work' }))).toBe(true);
    const state = readPreviewState();
    expect(state.access).toBe(scenario === 'ended' ? 'free' : scenario);
    expect(state.selectedAccountId).toBe(PREVIEW_ACCOUNTS[1].id);
    if (scenario === 'ended') {
      expect(state.phase).toBe('ended');
      expect(state.syncMeta.syncedPlaylistId).toBe('PL_PREVIEW_LIBRARY');
      for (const profile of Object.values(state.accountSettings.profiles)) {
        expect(profile.settings).toMatchObject({ playlistId: 'WL', maxVideos: 500, horizontalTopRow: false });
      }
    }
  });

  it('preserves saved data when reset parameters are absent or invalid', () => {
    const state = createPreviewState('trial');
    writePreviewState(state);
    const write = vi.spyOn(Storage.prototype, 'setItem');
    try {
      applyPreviewQuery(new URLSearchParams());
      applyPreviewQuery(new URLSearchParams('scenario=admin&profile=unknown'));
      expect(readPreviewState()).toEqual(state);
      expect(write).not.toHaveBeenCalled();
    } finally { write.mockRestore(); }
  });

  it('changes only the selected profile when no scenario is requested', () => {
    const state = createPreviewState('trial');
    writePreviewState(state);
    applyPreviewQuery(new URLSearchParams('profile=work'));
    expect(readPreviewState()).toEqual({ ...state, selectedAccountId: PREVIEW_ACCOUNTS[1].id });
  });
});
