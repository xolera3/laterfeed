import { describe, expect, it } from 'vitest';
import { acceptPageBridgeData } from './pageBridgeData';
import { DEFAULT_SETTINGS, type BridgePayload } from '../../shared/types';

function payload(): BridgePayload {
  return { videos: [], settings: { ...DEFAULT_SETTINGS }, cachePlaylistId: 'WL', cacheStatus: 'ready',
    cacheOwnerSessionIndex: 0, cacheOwnerDelegatedSessionId: undefined };
}

describe('page settings snapshot', () => {
  it('applies changed display settings only to a new document', () => {
    const first = acceptPageBridgeData(null, payload());
    const incoming = payload();
    incoming.settings = { ...incoming.settings, enabled: false, horizontalTopRow: true, displayMode: 'first-row-and-mixed' };
    incoming.videos = [{ id: 'new', title: 'New', thumbnailUrl: 'https://example.com/image.jpg' }];
    const current = acceptPageBridgeData(first, incoming);
    expect(current.settings).toBe(first.settings);
    expect(current.videos).toBe(incoming.videos);
    expect(acceptPageBridgeData(null, incoming).settings).toBe(incoming.settings);
  });

  it('does not put a changed playlist cache under old playlist commands', () => {
    const first = payload();
    const incoming = payload();
    incoming.settings.playlistId = 'PLdifferent';
    incoming.videos = [{ id: 'different', title: 'Different playlist', thumbnailUrl: 'https://example.com/image.jpg' }];
    expect(acceptPageBridgeData(first, incoming)).toBe(first);
    expect(acceptPageBridgeData(null, incoming)).toBe(incoming);
  });

  it('keeps the previous playlist and its cards together until reload after Watch Later syncs', () => {
    const previous = { ...payload(), cachePlaylistId: 'PLprevious', cacheStatus: 'pending-sync' } satisfies BridgePayload;
    previous.videos = [{ id: 'previous', title: 'Previous playlist', thumbnailUrl: 'https://example.com/image.jpg' }];
    const unresolved = { ...payload(), cachePlaylistId: null };
    expect(acceptPageBridgeData(unresolved, previous).videos).toBe(previous.videos);
    const synced = payload();
    expect(acceptPageBridgeData(previous, synced)).toBe(previous);
    expect(acceptPageBridgeData(null, synced)).toBe(synced);
  });
});


it('adopts another account settings even when the previous document selected a different playlist', () => {
  const first = payload();
  first.settingsAccountId = 'profile-a||';
  first.settings.playlistId = 'PLpersonal';
  const incoming = payload();
  incoming.settingsAccountId = 'profile-b||';
  incoming.settings.enabled = false;
  expect(acceptPageBridgeData(first, incoming)).toBe(incoming);
});
