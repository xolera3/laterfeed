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
      ? getPlaylistDisplayName(archivePlaylistId, store.settings.archivePlaylistTitle)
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
      store.showToast('Liked playlists cannot be used as an archive target', true);
      return;
    }
    if (!canMoveBetweenPlaylists(store.settings.playlistId, nextId)) {
      store.showToast('Archive playlist must differ from your synced playlist', true);
      return;
    }
    await store.saveArchivePlaylistId(nextId);
  }
</script>

<section class="settings-group">
  <div class="group-header">
    <h2>Archive Playlist</h2>
  </div>
  <p class="section-intro">Archive videos from video cards in one click. Leave empty to hide.</p>

  <PlaylistCardField
    playlistId={archivePlaylistId}
    displayName={archiveDisplayName}
    inputId="archive-playlist-id"
    inputAriaLabel="Archive playlist ID or URL"
    inputPlaceholder="Paste playlist URL or ID"
    emptyLabel="Add playlist URL or ID to enable"
    cardTitle="Click to set archive playlist ID or URL"
    editTitle="Edit archive playlist"
    disabled={!store.canEdit}
    extractId={extractOptionalPlaylistId}
    onSave={saveArchivePlaylist}
  />

  {#if sourceIsLiked}
    <p class="archive-note">Moving videos is unavailable while syncing a Liked playlist.</p>
  {:else if sourceIsReadOnly}
    <p class="archive-note">Moving videos is unavailable for a read-only playlist.</p>
  {:else if sameAsSource}
    <p class="archive-note">Archive playlist matches your synced playlist — choose another to enable moving.</p>
  {/if}
</section>

<style>
.archive-note {
    font-size: var(--text-xs);
    color: var(--text-muted);
    margin: 0;
}
</style>
