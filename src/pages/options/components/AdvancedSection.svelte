<script lang="ts">
  import { getSettingsContext } from '../stores/settings.svelte';
  import {
    clampMaxVideos,
    clampSyncInterval,
    clampFullSyncInterval,
    MIN_SYNC_INTERVAL,
    MAX_SYNC_INTERVAL,
    MIN_FULL_SYNC_INTERVAL,
    MAX_FULL_SYNC_INTERVAL,
    MIN_MAX_VIDEOS,
    MAX_MAX_VIDEOS,
  } from '../formatters';
  import { MAX_VIDEOS_PRESETS, SYNC_INTERVAL_PRESETS, FULL_SYNC_INTERVAL_PRESETS } from '../constants';
  import PresetSelectInput from './PresetSelectInput.svelte';
  import { getPlusContext } from '../plus/flow';
  import { FREE_SYNC_LIMIT, settingRequiresPlus } from '../../../shared/plusSettings';

  const store = getSettingsContext();
  const plus = getPlusContext();
  const freeVideoPresets = MAX_VIDEOS_PRESETS.filter((preset) => !settingRequiresPlus('maxVideos', preset.value));
  const plusVideoPresets = MAX_VIDEOS_PRESETS.filter((preset) => settingRequiresPlus('maxVideos', preset.value));
  const needsLargeSyncAccess = $derived(plus?.initialized === true && !plus.hasAccess);

  function handleSyncIntervalChange(val: string) {
    store.updateSetting('syncInterval', val);
    void store.save();
  }

  function handleMaxVideosChange(val: number) {
    if (settingRequiresPlus('maxVideos', val) && plus && !plus.hasAccess) {
      plus.request();
      return;
    }
    store.updateSetting('maxVideos', val);
    void store.save();
  }

  function handleFullSyncIntervalChange(val: string) {
    store.updateSetting('fullSyncInterval', val);
    void store.save();
  }

  function handleScrollTopRowWithWheelChange(event: Event & { currentTarget: HTMLInputElement }) {
    store.updateSetting('scrollTopRowWithWheel', event.currentTarget.checked);
    void store.save();
  }

  function handleShowNotificationsChange(event: Event & { currentTarget: HTMLInputElement }) {
    store.updateSetting('showNotifications', event.currentTarget.checked);
    void store.save();
  }
</script>

<section class="settings-group">
  <details class="advanced-settings">
    <summary class="advanced-summary">
      <div class="setting-info">
        <h2>Advanced Settings</h2>
        <span class="description">Sync, cache, and scroll behavior</span>
      </div>
      <svg
        class="disclosure-chevron"
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d="M6 9l6 6 6-6" />
      </svg>
    </summary>
    <div class="advanced-settings-content">


      <PresetSelectInput
        id="sync-interval"
        label="Quick Sync Interval"
        description="Background check frequency for playlist updates"
        value={store.settings.syncInterval}
        presets={SYNC_INTERVAL_PRESETS}
        allowCustom={true}
        customUnit="min"
        customMin={MIN_SYNC_INTERVAL}
        customMax={MAX_SYNC_INTERVAL}
        customPlaceholder="Min…"
        customInputId="custom-sync-interval"
        clampCustom={clampSyncInterval}
        onchange={handleSyncIntervalChange}
      />

      <PresetSelectInput
        id="full-sync-interval"
        label="Full Sync Interval"
        description="Deep refresh frequency for larger playlist drift"
        value={store.settings.fullSyncInterval}
        presets={FULL_SYNC_INTERVAL_PRESETS}
        allowCustom={true}
        customUnit="min"
        customMin={MIN_FULL_SYNC_INTERVAL}
        customMax={MAX_FULL_SYNC_INTERVAL}
        customPlaceholder="Min…"
        customInputId="custom-full-sync-interval"
        clampCustom={clampFullSyncInterval}
        onchange={handleFullSyncIntervalChange}
      />

      <PresetSelectInput
        id="max-videos-preset"
        label="Videos to cache"
        description="Maximum playable videos saved during Full Sync"
        value={store.settings.maxVideos}
        presets={needsLargeSyncAccess ? freeVideoPresets : MAX_VIDEOS_PRESETS}
        presetGroup={needsLargeSyncAccess ? { label: 'LaterFeed Plus', presets: plusVideoPresets } : undefined}
        allowCustom={true}
        customUnit="videos"
        customMin={MIN_MAX_VIDEOS}
        customMax={MAX_MAX_VIDEOS}
        customPlaceholder={String(FREE_SYNC_LIMIT)}
        customInputId="max-videos"
        clampCustom={clampMaxVideos}
        onchange={handleMaxVideosChange}
      />

      <div class="setting-item">
        <div class="setting-info">
          <label for="scroll-top-row-with-wheel">Scroll Top Row with Mouse Wheel</label>
          <span class="description" id="scroll-top-row-with-wheel-description">
            With this on, the wheel scrolls the row sideways. Turn it off to scroll the page instead. Hold <strong>Shift</strong> to scroll the row sideways. Reload YouTube to apply.
          </span>
        </div>
        <div class="setting-control">
          <label class="switch">
            <input
              type="checkbox"
              id="scroll-top-row-with-wheel"
              aria-describedby="scroll-top-row-with-wheel-description"
              checked={store.settings.scrollTopRowWithWheel}
              onchange={handleScrollTopRowWithWheelChange}
            />
            <span class="slider"></span>
          </label>
        </div>
      </div>

      <div class="setting-item">
        <div class="setting-info">
          <label for="show-notifications">Notifications</label>
          <span class="description" id="show-notifications-description">
            Show LaterFeed status messages on YouTube.
          </span>
        </div>
        <div class="setting-control">
          <label class="switch">
            <input
              type="checkbox"
              id="show-notifications"
              aria-describedby="show-notifications-description"
              checked={store.settings.showNotifications}
              onchange={handleShowNotificationsChange}
            />
            <span class="slider"></span>
          </label>
        </div>
      </div>
    </div>
  </details>
</section>

<style>
.advanced-settings summary {
    cursor: pointer;
    user-select: none;
    list-style: none;
}

.advanced-settings summary::-webkit-details-marker {
    display: none;
}

.advanced-settings summary::marker {
    display: none;
}

.advanced-summary {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 16px;
    width: 100%;
    padding: 0;
    background: transparent;
    border-radius: var(--radius-sm);
}

.advanced-summary:focus:not(:focus-visible) {
    outline: none;
}

.advanced-summary:focus-visible {
    outline: 2px solid var(--border-focus);
    outline-offset: 2px;
}

.advanced-summary h2 {
    font-size: var(--text-xl);
    font-weight: 600;
    letter-spacing: -0.15px;
    margin: 0;
    color: var(--text-main);
    line-height: 1.3;
}

.disclosure-chevron {
    color: var(--text-muted);
    opacity: 0.7;
    flex-shrink: 0;
    transition:
        color var(--transition-fast),
        opacity var(--transition-fast),
        transform var(--transition-smooth);
}

.advanced-summary:hover .disclosure-chevron {
    color: var(--text-main);
    opacity: 1;
    transform: translateY(2px);
}

.advanced-settings[open] .disclosure-chevron {
    transform: rotate(180deg);
}

.advanced-settings[open] .advanced-summary:hover .disclosure-chevron {
    transform: rotate(180deg) translateY(-2px);
}

.advanced-settings[open] .advanced-summary {
    border-bottom: 1px solid var(--border-color);
    padding-bottom: 10px;
    margin-bottom: 12px;
}

:global(:where(html.is-compact)) .advanced-summary h2 {
    font-size: var(--text-lg);
    letter-spacing: -0.1px;
}

:global(:where(html.is-compact)) .advanced-settings[open] .advanced-summary {
    padding-bottom: 8px;
    margin-bottom: 10px;
}

.advanced-settings-content {
    display: flex;
    flex-direction: column;
    gap: 14px;
}
</style>
