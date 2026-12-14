<script lang="ts">
  import { canMoveBetweenPlaylists, isSystemLikedPlaylist } from '../../../shared/schemas';
  import { getSettingsContext, type SettingsStore } from '../stores/settings.svelte';
  import { extractOptionalPlaylistId, getPlaylistDisplayName } from '../formatters';
  import PlaylistCardField from './PlaylistCardField.svelte';

  interface Props {
    store?: SettingsStore;
  }

  const props: Props = $props();
  const store = $derived(props.store ?? getSettingsContext());

  const archivePlaylistId = $derived(store.settings.archivePlaylistId);
  const sourceIsLiked = $derived(isSystemLikedPlaylist(store.settings.playlistId));
  const sourceIsReadOnly = $derived(
    store.settings.playlistId === store.syncMeta.syncedPlaylistId
    && store.syncMeta.syncedPlaylistEditable === false
  );
  const sameAsSource = $derived(
    archivePlaylistId !== '' && !canMoveBetweenPlaylists(store.settings.playlistId, archivePlaylistId)
  );
  const archiveDisplayName = $derived(
    archivePlaylistId
      ? getPlaylistDisplayName(
          archivePlaylistId,
          store.settings.archivePlaylistTitle || store.getKnownPlaylistTitle(archivePlaylistId),
        )
      : ''
  );

  async function saveArchivePlaylist(nextId: string) {
    if (!nextId) {
      await store.saveArchivePlaylistId('');
      return;
    }
    if (/^https?:\/\//i.test(nextId) || nextId.length > 256) {
      store.showToast('Paste a YouTube playlist URL or ID', true);
      return;
    }
    if (isSystemLikedPlaylist(nextId)) {
      store.showToast('Liked playlists cannot be used as a destination', true);
      return;
    }
    if (!canMoveBetweenPlaylists(store.settings.playlistId, nextId)) {
      store.showToast('Destination playlist must differ from your synced playlist', true);
      return;
    }
    await store.saveArchivePlaylistId(nextId);
  }
</script>

<section class="settings-group">
  <div class="group-header">
    <h2>Video Actions</h2>
  </div>
  <p class="section-intro">Button on YouTube cards to move saved videos to another playlist. Leave empty to hide.</p>

  <PlaylistCardField
    playlistId={archivePlaylistId}
    displayName={archiveDisplayName}
    inputId="archive-playlist-id"
    inputAriaLabel="Destination playlist ID or URL"
    inputPlaceholder="Paste playlist URL or ID"
    emptyLabel="Add a destination playlist"
    cardTitle="Click to set destination playlist ID or URL"
    editTitle="Edit destination playlist"
    disabled={!store.canEdit}
    picker={{
      mode: 'destination',
      sourcePlaylistId: store.settings.playlistId,
      playlists: store.userPlaylists,
      status: store.userPlaylistsStatus,
      error: store.userPlaylistsError,
      canRefresh: store.selectedAccountIsActive,
      onOpen: () => { void store.loadUserPlaylists(); },
      onRefresh: () => { void store.loadUserPlaylists({ force: true }); },
    }}
    extractId={extractOptionalPlaylistId}
    onSave={saveArchivePlaylist}
  />

  {#if sourceIsLiked}
    <p class="archive-note">Moving videos is unavailable while syncing a Liked playlist.</p>
  {:else if sourceIsReadOnly}
    <p class="archive-note">Moving videos is unavailable for a read-only playlist.</p>
  {:else if sameAsSource}
    <p class="archive-note">Destination playlist matches your synced playlist — choose another to enable moving.</p>
  {/if}
</section>

<style>
.archive-note {
    font-size: var(--text-xs);
    color: var(--text-muted);
    margin: 0;
}
</style>
