<script lang="ts">
  import type { SettingsStore } from '../stores/settings.svelte';
  import type { DisplayMode } from '../../../shared/types';
  import CheckIcon from '../icons/CheckIcon.svelte';
  import ShuffleIcon from '../icons/ShuffleIcon.svelte';
  import DisplayModeDiagram from './DisplayModeDiagram.svelte';

  const { store }: { store: SettingsStore } = $props();

  const selectedMode = $derived(store.settings.displayMode);

  const MODE_CARDS: { mode: DisplayMode; label: string; desc: string }[] = [
    { mode: 'first-row', label: 'Top Row', desc: 'Replace 1st row with your videos' },
    { mode: 'mixed', label: 'Mixed Feed', desc: 'Insert videos periodically as you scroll' },
    { mode: 'first-row-and-mixed', label: 'Top Row & Mixed', desc: 'Replace 1st row and insert as you scroll' },
    { mode: 'full-feed', label: 'Full Feed', desc: 'Replace the entire feed with your videos' },
  ];

  function handleModeSelect(mode: DisplayMode) {
    store.updateSetting('displayMode', mode);
    store.save();
  }

  function handleKeydown(e: KeyboardEvent, mode: DisplayMode) {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      handleModeSelect(mode);
    }
  }

  function handleShuffleChange(e: Event) {
    const checked = (e.target as HTMLInputElement).checked;
    store.updateSetting('videoOrder', checked ? 'shuffle' : 'default');
    store.save();
  }
</script>

<section class="settings-group">
  <div class="group-header">
    <h2>Homepage Display Mode</h2>
  </div>
  <p class="section-intro">Select where your videos appear in the feed.</p>

  <div class="display-mode-grid display-mode-grid-4" role="radiogroup" aria-label="Display Mode Selection">
    {#each MODE_CARDS as card (card.mode)}
      <div 
        class="mode-card" 
        class:selected={selectedMode === card.mode}
        data-mode={card.mode} 
        tabindex="0" 
        role="radio" 
        aria-checked={selectedMode === card.mode}
        onclick={() => handleModeSelect(card.mode)}
        onkeydown={(e) => handleKeydown(e, card.mode)}
      >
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
      </div>
    {/each}
  </div>

  <div class="shuffle-option-card">
    <div class="setting-info">
      <label for="shuffle-mode">
        <ShuffleIcon class="shuffle-icon" />
        <span>Shuffle Video Order</span>
      </label>
      <span class="description">Randomize video order in any display mode</span>
    </div>
    <div class="setting-control">
      <label class="switch">
        <input type="checkbox" id="shuffle-mode" aria-label="Toggle Shuffle Video Order" checked={store.settings.videoOrder === 'shuffle'} onchange={handleShuffleChange}>
        <span class="slider"></span>
      </label>
    </div>
  </div>
</section>

