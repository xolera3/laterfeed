<script lang="ts">
  import type { SettingsStore } from '../stores/settings.svelte';
  import { clampWatchedThreshold } from '../formatters';

  const { store }: { store: SettingsStore } = $props();

  let draggingThreshold = $state<number | null>(null);
  const threshold = $derived(draggingThreshold ?? store.settings.filterWatchedThreshold);

  function handleFilterAdsChange(e: Event) {
    const checked = (e.target as HTMLInputElement).checked;
    store.updateSetting('filterAds', checked);
    store.save();
  }

  function handleFilterWatchedChange(e: Event) {
    const checked = (e.target as HTMLInputElement).checked;
    store.updateSetting('filterWatched', checked);
    store.save();
  }

  function handleThresholdInput(e: Event) {
    draggingThreshold = parseInt((e.target as HTMLInputElement).value, 10);
  }

  function handleThresholdChange(e: Event) {
    const val = (e.target as HTMLInputElement).value;
    const clamped = clampWatchedThreshold(val);
    store.updateSetting('filterWatchedThreshold', clamped);
    draggingThreshold = null;
    store.save();
  }
</script>

<section class="settings-group">
  <div class="group-header">
    <h2>Content Filters</h2>
  </div>

  <div class="setting-item">
    <div class="setting-info">
      <label for="filter-ads">Filter Ads & Promotions</label>
      <span class="description">Hide promotional cards and ad slots</span>
    </div>
    <div class="setting-control">
      <label class="switch">
        <input
          type="checkbox"
          id="filter-ads"
          aria-label="Toggle Filter Ads and Promotions"
          checked={store.settings.filterAds}
          onchange={handleFilterAdsChange}
        />
        <span class="slider"></span>
      </label>
    </div>
  </div>

  <div class="setting-item setting-item-column">
    <div class="setting-item-row">
      <div class="setting-info">
        <label for="filter-watched">Filter Watched Videos</label>
        <span class="description">Hide videos past a certain watch threshold</span>
      </div>
      <div class="setting-control">
        <label class="switch">
          <input
            type="checkbox"
            id="filter-watched"
            aria-label="Toggle Filter Watched Videos"
            checked={store.settings.filterWatched}
            onchange={handleFilterWatchedChange}
          />
          <span class="slider"></span>
        </label>
      </div>
    </div>
    <div
      id="filter-watched-slider-container"
      class="slider-container"
      class:disabled-container={!store.settings.filterWatched}
    >
      <label for="filter-watched-threshold" class="slider-label">Threshold</label>
      <input
        type="range"
        id="filter-watched-threshold"
        class="custom-range slider-input"
        min="1"
        max="100"
        aria-label="Filter watched threshold"
        value={threshold}
        disabled={!store.settings.filterWatched}
        oninput={handleThresholdInput}
        onchange={handleThresholdChange}
      />
      <span id="watched-threshold-value" class="range-value-label">{threshold}%</span>
    </div>
  </div>
</section>
