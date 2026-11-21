import type { BridgePayload } from '../../shared/types';

/** Feed settings apply on document reload; background sync settings remain live. */
export function acceptPageBridgeData(current: BridgePayload | null, incoming: BridgePayload): BridgePayload {
  if (!current || current.settingsAccountId !== incoming.settingsAccountId) return incoming;
  // A playlist edit may replace the shared cache before this tab is reloaded.
  // Keep the old playlist's data and commands together until then.
  if (incoming.settings.playlistId !== current.settings.playlistId) return current;
  if (current.cachePlaylistId !== null && incoming.cachePlaylistId !== null
    && incoming.cachePlaylistId !== current.cachePlaylistId) return current;
  return { ...incoming, settings: current.settings };
}
