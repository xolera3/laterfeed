<script lang="ts">
  import { getSettingsContext } from '../stores/settings.svelte';
  import { clampMaxVideos, clampFullSyncInterval } from '../formatters';
  import { MAX_VIDEOS_PRESETS, FULL_SYNC_INTERVAL_PRESETS } from '../constants';
  import PresetSelectInput from './PresetSelectInput.svelte';
  import InfoCircleIcon from '../icons/InfoCircleIcon.svelte';

  const store = getSettingsContext();

  function handlePlaylistIdChange(e: Event) {
    const target = e.target as HTMLInputElement;
    const finalVal = target.value.trim() || 'WL';
    
    // Prevent stale UI state if the normalized value equals the current store value
    target.value = finalVal === 'WL' ? '' : finalVal;
    
    store.updateSetting('playlistId', finalVal);
    store.save();
  }

  function handleMaxVideosChange(val: number) {
    store.updateSetting('maxVideos', val);
    store.save();
  }

  function handleFullSyncIntervalChange(val: string) {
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
            <button type="button" class="info-tooltip-trigger" aria-label="Where to find Playlist ID">
              <InfoCircleIcon class="tooltip-icon" />
              <span class="tooltip-bubble">Find the ID in your YouTube playlist URL after "list=" (e.g. youtube.com/playlist?list=PLxxxx)</span>
            </button>
          </div>
          <span class="description">Target playlist ID (Default: WL for Watch Later)</span>
        </div>
        <div class="setting-control">
          <input
            type="text"
            id="playlist-id"
            placeholder="WL"
            class="text-input playlist-id-input"
            autocomplete="off"
            spellcheck="false"
            aria-label="Target Playlist ID"
            value={store.settings.playlistId === 'WL' ? '' : store.settings.playlistId}
            onchange={handlePlaylistIdChange}
          />
        </div>
      </div>

      <PresetSelectInput
        id="max-videos-preset"
        label="Videos to cache"
        description="Maximum videos saved during Full Sync. Shorts and unplayable items are excluded."
        value={store.settings.maxVideos}
        presets={MAX_VIDEOS_PRESETS}
        allowCustom={true}
        customUnit="videos"
        customMin={20}
        customMax={5000}
        customPlaceholder="500"
        customInputId="max-videos"
        clampCustom={clampMaxVideos}
        onchange={handleMaxVideosChange}
      />

      <PresetSelectInput
        id="full-sync-interval"
        label="Full sync every"
        description="Deep refresh frequency for larger playlist drift"
        value={store.settings.fullSyncInterval}
        presets={FULL_SYNC_INTERVAL_PRESETS}
        allowCustom={true}
        customUnit="min"
        customMin={15}
        customMax={10080}
        customPlaceholder="Min…"
        customInputId="custom-full-sync-interval"
        clampCustom={clampFullSyncInterval}
        onchange={handleFullSyncIntervalChange}
      />
    </div>
  </details>
</section>
