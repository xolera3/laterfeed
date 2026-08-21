<script lang="ts">
  import type { SettingsStore } from '../stores/settings.svelte';
  import { clampMaxVideos } from '../formatters';

  const { store }: { store: SettingsStore } = $props();

  function handlePlaylistIdChange(e: Event) {
    const val = (e.target as HTMLInputElement).value;
    store.updateSetting('playlistId', val.trim() || 'WL');
    store.save();
  }

  function handleMaxVideosChange(e: Event) {
    const val = (e.target as HTMLSelectElement).value;
    store.updateSetting('maxVideos', val === 'custom' ? 'custom' : parseInt(val, 10));
    if (val !== 'custom') {
      store.save();
    }
  }

  function handleCustomMaxVideosChange(e: Event) {
    const val = (e.target as HTMLInputElement).value;
    store.updateSetting('maxVideos', clampMaxVideos(val));
    store.save();
  }

  function handleFullSyncIntervalChange(e: Event) {
    const val = parseInt((e.target as HTMLSelectElement).value, 10);
    store.updateSetting('fullSyncInterval', val);
    store.save();
  }
</script>

<section class="settings-group">
  <details class="advanced-settings">
    <summary>
      <h2>Advanced Settings</h2>
    </summary>
    <div class="advanced-settings-content">
      <div class="setting-item vertical-mobile">
        <div class="setting-info">
          <div class="label-with-tooltip">
            <label for="playlist-id">Playlist ID</label>
            <span class="info-tooltip-trigger" tabindex="0" aria-label="Where to find Playlist ID">
              <svg viewBox="0 0 24 24" class="tooltip-icon" aria-hidden="true">
                <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/>
                <line x1="12" y1="11" x2="12" y2="16" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
                <circle cx="12" cy="8.5" r="1" fill="currentColor"/>
              </svg>
              <span class="tooltip-bubble">Find the ID in your YouTube playlist URL after "list=" (e.g. youtube.com/playlist?list=PLxxxx)</span>
            </span>
          </div>
          <span class="description">Target playlist ID (Default: WL for Watch Later)</span>
        </div>
        <div class="setting-control">
          <input type="text" id="playlist-id" placeholder="WL" class="text-input playlist-id-input" autocomplete="off" spellcheck="false" aria-label="Target Playlist ID" value={store.settings.playlistId === 'WL' ? '' : store.settings.playlistId} onchange={handlePlaylistIdChange}>
        </div>
      </div>

      <div class="setting-item vertical-mobile">
        <div class="setting-info">
          <label for="max-videos-preset">Videos to cache</label>
          <span class="description">Maximum videos saved during Full Sync. Shorts and unplayable items are excluded.</span>
        </div>
        <div class="setting-control max-videos-control">
          <select id="max-videos-preset" class="custom-select" aria-label="Videos to cache" value={store.settings.maxVideos === 'custom' || typeof store.settings.maxVideos === 'number' && ![50, 100, 200, 500, 1000, 2000, 5000].includes(store.settings.maxVideos) ? 'custom' : store.settings.maxVideos} onchange={handleMaxVideosChange}>
            <option value="50">50 videos</option>
            <option value="100">100 videos</option>
            <option value="200">200 videos</option>
            <option value="500">500 videos (Default)</option>
            <option value="1000">1000 videos</option>
            <option value="2000">2000 videos</option>
            <option value="5000">5000 videos</option>
            <option value="custom">Custom…</option>
          </select>
          <div id="custom-max-videos-wrapper" class="custom-interval-wrapper" class:hidden={store.settings.maxVideos !== 'custom' && (typeof store.settings.maxVideos === 'number' && [50, 100, 200, 500, 1000, 2000, 5000].includes(store.settings.maxVideos))}>
            <input type="number" id="max-videos" min="20" max="5000" placeholder="500" class="custom-input" inputmode="numeric" autocomplete="off" aria-label="Custom Maximum Videos to cache" value={typeof store.settings.maxVideos === 'number' && ![50, 100, 200, 500, 1000, 2000, 5000].includes(store.settings.maxVideos) ? store.settings.maxVideos : ''} onchange={handleCustomMaxVideosChange}>
            <span class="input-unit">videos</span>
          </div>
        </div>
      </div>

      <div class="setting-item vertical-mobile">
        <div class="setting-info">
          <label for="full-sync-interval">Full sync every</label>
          <span class="description">Deep refresh frequency for larger playlist drift</span>
        </div>
        <div class="setting-control">
          <select id="full-sync-interval" class="custom-select" aria-label="Full sync interval" value={store.settings.fullSyncInterval} onchange={handleFullSyncIntervalChange}>
            <option value="60">Every 1 hour</option>
            <option value="360">Every 6 hours</option>
            <option value="720">Every 12 hours</option>
            <option value="1440">Every 24 hours (Default)</option>
            <option value="2880">Every 2 days</option>
            <option value="10080">Every 7 days</option>
          </select>
        </div>
      </div>
    </div>
  </details>
</section>
