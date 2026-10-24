<script lang="ts">
  import { getSettingsContext } from '../stores/settings.svelte';
  import type { DisplayMode } from '../../../shared/types';
  import { DISPLAY_MODE_CARDS } from '../constants';
  import CheckIcon from '../icons/CheckIcon.svelte';
  import DisplayModeDiagram from './DisplayModeDiagram.svelte';

  const store = getSettingsContext();
  const selectedMode = $derived(store.settings.displayMode);

  function handleModeSelect(mode: DisplayMode) {
    store.updateSetting('displayMode', mode);
    void store.save();
  }

  function handleShuffleChange(e: Event) {
    const checked = (e.target as HTMLInputElement).checked;
    store.updateSetting('videoOrder', checked ? 'shuffle' : 'default');
    void store.save();
  }

  function handleHorizontalChange(e: Event) {
    if (!(e.currentTarget instanceof HTMLInputElement)) return;
    store.updateSetting('horizontalTopRow', e.currentTarget.checked);
    void store.save();
  }
</script>

<section class="settings-group">
  <div class="group-header">
    <h2>Homepage Display Mode</h2>
  </div>
  <p class="section-intro">Choose how saved videos blend into your feed. Reload YouTube to apply homepage changes.</p>

  <div class="display-mode-grid display-mode-grid-4" role="radiogroup" aria-label="Display Mode Selection">
    {#each DISPLAY_MODE_CARDS as card (card.mode)}
      <label
        class="mode-card"
        class:selected={selectedMode === card.mode}
        data-mode={card.mode}
        title={card.mode === 'full-feed' ? `${card.desc} (Shortcut: Alt + Shift + W)` : card.desc}
      >
        <input
          type="radio"
          name="displayMode"
          class="visually-hidden"
          value={card.mode}
          checked={selectedMode === card.mode}
          onchange={() => handleModeSelect(card.mode)}
        />
        <div class="mode-card-header">
          <h3>{card.label}</h3>
          <div class="card-select-indicator" aria-hidden="true">
            <CheckIcon />
          </div>
        </div>
        <div class="mode-preview-svg" aria-hidden="true">
          <DisplayModeDiagram mode={card.mode} />
        </div>
        <p class="mode-card-desc">{card.desc}</p>
      </label>
    {/each}
  </div>

  {#if selectedMode === 'first-row' || selectedMode === 'first-row-and-mixed'}
    <div class="setting-item shuffle-option-row">
      <div class="setting-info">
        <label for="horizontal-top-row">Scrollable Top Row</label>
        <span class="description">Browse more saved videos without leaving the top row.</span>
      </div>
      <div class="setting-control">
        <label class="switch">
          <input type="checkbox" id="horizontal-top-row" checked={store.settings.horizontalTopRow} onchange={handleHorizontalChange} />
          <span class="slider"></span>
        </label>
      </div>
    </div>
  {/if}

  <div class="setting-item shuffle-option-row">
    <div class="setting-info">
      <label for="shuffle-mode">Shuffle Video Order</label>
      <span class="description">Randomize video order across all display modes</span>
    </div>
    <div class="setting-control">
      <label class="switch">
        <input
          type="checkbox"
          id="shuffle-mode"
          aria-label="Toggle Shuffle Video Order"
          checked={store.settings.videoOrder === 'shuffle'}
          onchange={handleShuffleChange}
        />
        <span class="slider"></span>
      </label>
    </div>
  </div>
</section>

<style>
.display-mode-grid {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 12px;
}

.display-mode-grid-4 {
    grid-template-columns: repeat(2, 1fr);
}

.mode-card {
    background-color: var(--bg-color);
    border: 1px solid var(--border-color);
    border-radius: var(--radius-md);
    padding: 16px;
    cursor: pointer;
    display: flex;
    flex-direction: column;
    gap: 10px;
    transition: border-color var(--transition-fast), background-color var(--transition-fast), transform var(--transition-fast);
    outline: none;
    position: relative;
}

.mode-card:hover {
    border-color: var(--border-hover);
    background-color: var(--card-bg);
}

.mode-card:active {
    transform: scale(0.98);
}

.mode-card.selected {
    border-color: var(--accent-blue);
    background-color: rgba(var(--accent-blue-rgb), 0.06);
}

.mode-card:focus-visible,
.mode-card:has(input:focus-visible) {
    border-color: var(--accent-blue);
    outline: 2px solid var(--border-focus);
    outline-offset: 2px;
}

.mode-card-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
}

.mode-card h3 {
    font-size: 14px;
    font-weight: 500;
    color: var(--text-main);
    margin: 0;
    line-height: 1.2;
    overflow-wrap: break-word;
    word-break: break-word;
}

.card-select-indicator {
    width: 18px;
    height: 18px;
    border-radius: 50%;
    border: 1px solid var(--border-color);
    color: transparent;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    transition: background-color var(--transition-fast), border-color var(--transition-fast), color var(--transition-fast);
}

.card-select-indicator :global(svg) {
    width: 12px;
    height: 12px;
}

.mode-card.selected .card-select-indicator {
    background-color: var(--accent-blue);
    border-color: var(--accent-blue);
    color: var(--text-main);
}

.mode-preview-svg {
    width: 100%;
    max-width: 144px;
    aspect-ratio: 136 / 76;
    height: auto;
    background: transparent;
    display: flex;
    align-items: center;
    justify-content: center;
    margin: 0 auto;
    padding: 2px 0;
}

.mode-preview-svg :global(svg) {
    width: 100%;
    height: 100%;
    display: block;
}

.mode-card-desc {
    font-size: 13px;
    color: var(--text-muted);
    line-height: 1.4;
    margin: 0;
    overflow-wrap: break-word;
    word-break: break-word;
    text-wrap: pretty;
}

.shuffle-option-row {
    margin-top: 6px;
}

@media (max-width: 600px) {
    .display-mode-grid {
        grid-template-columns: 1fr;
        gap: 8px;
    }

    .mode-card {
        display: grid;
        grid-template-columns: minmax(0, 1fr) 90px 20px;
        grid-template-rows: auto auto;
        align-items: center;
        column-gap: 12px;
        row-gap: 3px;
        padding: 12px 14px;
        min-width: 0;
    }

    .mode-card-header {
        display: contents;
    }

    .mode-card-header h3 {
        grid-column: 1;
        grid-row: 1;
        font-size: 13.5px;
        font-weight: 500;
        margin: 0;
    }

    .mode-card-desc {
        grid-column: 1;
        grid-row: 2;
        font-size: var(--text-xs);
        color: var(--text-muted);
        line-height: 1.35;
        margin: 0;
    }

    .mode-preview-svg {
        grid-column: 2;
        grid-row: 1 / span 2;
        width: 90px;
        height: auto;
        aspect-ratio: 136 / 76;
        max-width: 90px;
        margin: 0;
        padding: 0;
    }

    .card-select-indicator {
        grid-column: 3;
        grid-row: 1 / span 2;
        align-self: center;
        justify-self: end;
    }
}

@media (max-width: 600px) and (max-height: 640px) {
    .display-mode-grid {
        gap: 6px;
    }

    .mode-card {
        padding-block: 8px;
    }

    .shuffle-option-row {
        margin-top: 4px;
    }
}
</style>
