<script lang="ts">
  import type { SettingsStore } from '../stores/settings.svelte';
  import type { DisplayMode } from '../../../shared/types';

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
            <svg viewBox="0 0 16 16" fill="currentColor"><path d="M12.207 4.793a1 1 0 010 1.414l-5 5a1 1 0 01-1.414 0l-2-2a1 1 0 011.414-1.414L6.5 9.086l4.293-4.293a1 1 0 011.414 0z"/></svg>
          </div>
        </div>
        <div class="mode-preview-svg" aria-hidden="true">
          <svg viewBox="0 0 136 72" fill="none">
            <rect x="4" y="4" width="14" height="4" rx="1" fill="#FF0000"/>
            <rect x="22" y="4" width="40" height="4" rx="2" fill="#262626"/>
            <line x1="4" y1="11" x2="132" y2="11" stroke="#222" stroke-width="1"/>
            
            {#if card.mode === 'first-row'}
              <!-- Row 1: Playlist -->
              <g>
                <rect x="4" y="15" width="37" height="20" rx="3" fill="#122538" stroke="var(--accent-blue)" stroke-width="1"/>
                <circle cx="12" cy="25" r="3" fill="var(--accent-blue)"/>
                <rect x="4" y="38" width="28" height="3" rx="1.5" fill="var(--accent-blue)"/>
              </g>
              <g>
                <rect x="49" y="15" width="37" height="20" rx="3" fill="#122538" stroke="var(--accent-blue)" stroke-width="1"/>
                <circle cx="57" cy="25" r="3" fill="var(--accent-blue)"/>
                <rect x="49" y="38" width="28" height="3" rx="1.5" fill="var(--accent-blue)"/>
              </g>
              <g>
                <rect x="94" y="15" width="37" height="20" rx="3" fill="#122538" stroke="var(--accent-blue)" stroke-width="1"/>
                <circle cx="102" cy="25" r="3" fill="var(--accent-blue)"/>
                <rect x="94" y="38" width="28" height="3" rx="1.5" fill="var(--accent-blue)"/>
              </g>
              <!-- Row 2: Native YouTube -->
              <g>
                <rect x="4" y="46" width="37" height="16" rx="3" fill="#1f1f1f" stroke="#333" stroke-width="1"/>
                <rect x="4" y="65" width="24" height="3" rx="1.5" fill="#444"/>
              </g>
              <g>
                <rect x="49" y="46" width="37" height="16" rx="3" fill="#1f1f1f" stroke="#333" stroke-width="1"/>
                <rect x="49" y="65" width="24" height="3" rx="1.5" fill="#444"/>
              </g>
              <g>
                <rect x="94" y="46" width="37" height="16" rx="3" fill="#1f1f1f" stroke="#333" stroke-width="1"/>
                <rect x="94" y="65" width="24" height="3" rx="1.5" fill="#444"/>
              </g>
            {:else if card.mode === 'mixed'}
              <!-- Row 1: Mixed -->
              <g>
                <rect x="4" y="15" width="37" height="20" rx="3" fill="#122538" stroke="var(--accent-blue)" stroke-width="1"/>
                <circle cx="12" cy="25" r="3" fill="var(--accent-blue)"/>
                <rect x="4" y="38" width="28" height="3" rx="1.5" fill="var(--accent-blue)"/>
              </g>
              <g>
                <rect x="49" y="15" width="37" height="20" rx="3" fill="#1f1f1f" stroke="#333" stroke-width="1"/>
                <rect x="49" y="38" width="24" height="3" rx="1.5" fill="#444"/>
              </g>
              <g>
                <rect x="94" y="15" width="37" height="20" rx="3" fill="#1f1f1f" stroke="#333" stroke-width="1"/>
                <rect x="94" y="38" width="24" height="3" rx="1.5" fill="#444"/>
              </g>
              <!-- Row 2: Mixed -->
              <g>
                <rect x="4" y="46" width="37" height="16" rx="3" fill="#1f1f1f" stroke="#333" stroke-width="1"/>
                <rect x="4" y="65" width="24" height="3" rx="1.5" fill="#444"/>
              </g>
              <g>
                <rect x="49" y="46" width="37" height="16" rx="3" fill="#122538" stroke="var(--accent-blue)" stroke-width="1"/>
                <circle cx="57" cy="54" r="2.5" fill="var(--accent-blue)"/>
                <rect x="49" y="65" width="24" height="3" rx="1.5" fill="var(--accent-blue)"/>
              </g>
              <g>
                <rect x="94" y="46" width="37" height="16" rx="3" fill="#1f1f1f" stroke="#333" stroke-width="1"/>
                <rect x="94" y="65" width="24" height="3" rx="1.5" fill="#444"/>
              </g>
            {:else if card.mode === 'first-row-and-mixed'}
              <!-- Row 1: Playlist -->
              <g>
                <rect x="4" y="15" width="37" height="20" rx="3" fill="#122538" stroke="var(--accent-blue)" stroke-width="1"/>
                <circle cx="12" cy="25" r="3" fill="var(--accent-blue)"/>
                <rect x="4" y="38" width="28" height="3" rx="1.5" fill="var(--accent-blue)"/>
              </g>
              <g>
                <rect x="49" y="15" width="37" height="20" rx="3" fill="#122538" stroke="var(--accent-blue)" stroke-width="1"/>
                <circle cx="57" cy="25" r="3" fill="var(--accent-blue)"/>
                <rect x="49" y="38" width="28" height="3" rx="1.5" fill="var(--accent-blue)"/>
              </g>
              <g>
                <rect x="94" y="15" width="37" height="20" rx="3" fill="#122538" stroke="var(--accent-blue)" stroke-width="1"/>
                <circle cx="102" cy="25" r="3" fill="var(--accent-blue)"/>
                <rect x="94" y="38" width="28" height="3" rx="1.5" fill="var(--accent-blue)"/>
              </g>
              <!-- Row 2: Mixed -->
              <g>
                <rect x="4" y="46" width="37" height="16" rx="3" fill="#1f1f1f" stroke="#333" stroke-width="1"/>
                <rect x="4" y="65" width="24" height="3" rx="1.5" fill="#444"/>
              </g>
              <g>
                <rect x="49" y="46" width="37" height="16" rx="3" fill="#122538" stroke="var(--accent-blue)" stroke-width="1"/>
                <circle cx="57" cy="54" r="2.5" fill="var(--accent-blue)"/>
                <rect x="49" y="65" width="24" height="3" rx="1.5" fill="var(--accent-blue)"/>
              </g>
              <g>
                <rect x="94" y="46" width="37" height="16" rx="3" fill="#1f1f1f" stroke="#333" stroke-width="1"/>
                <rect x="94" y="65" width="24" height="3" rx="1.5" fill="#444"/>
              </g>
            {:else if card.mode === 'full-feed'}
              <!-- Row 1: Playlist -->
              <g>
                <rect x="4" y="15" width="37" height="20" rx="3" fill="#122538" stroke="var(--accent-blue)" stroke-width="1"/>
                <circle cx="12" cy="25" r="3" fill="var(--accent-blue)"/>
                <rect x="4" y="38" width="28" height="3" rx="1.5" fill="var(--accent-blue)"/>
              </g>
              <g>
                <rect x="49" y="15" width="37" height="20" rx="3" fill="#122538" stroke="var(--accent-blue)" stroke-width="1"/>
                <circle cx="57" cy="25" r="3" fill="var(--accent-blue)"/>
                <rect x="49" y="38" width="28" height="3" rx="1.5" fill="var(--accent-blue)"/>
              </g>
              <g>
                <rect x="94" y="15" width="37" height="20" rx="3" fill="#122538" stroke="var(--accent-blue)" stroke-width="1"/>
                <circle cx="102" cy="25" r="3" fill="var(--accent-blue)"/>
                <rect x="94" y="38" width="28" height="3" rx="1.5" fill="var(--accent-blue)"/>
              </g>
              <!-- Row 2: Playlist -->
              <g>
                <rect x="4" y="46" width="37" height="16" rx="3" fill="#122538" stroke="var(--accent-blue)" stroke-width="1"/>
                <circle cx="12" cy="54" r="2.5" fill="var(--accent-blue)"/>
                <rect x="4" y="65" width="24" height="3" rx="1.5" fill="var(--accent-blue)"/>
              </g>
              <g>
                <rect x="49" y="46" width="37" height="16" rx="3" fill="#122538" stroke="var(--accent-blue)" stroke-width="1"/>
                <circle cx="57" cy="54" r="2.5" fill="var(--accent-blue)"/>
                <rect x="49" y="65" width="24" height="3" rx="1.5" fill="var(--accent-blue)"/>
              </g>
              <g>
                <rect x="94" y="46" width="37" height="16" rx="3" fill="#122538" stroke="var(--accent-blue)" stroke-width="1"/>
                <circle cx="102" cy="54" r="2.5" fill="var(--accent-blue)"/>
                <rect x="94" y="65" width="24" height="3" rx="1.5" fill="var(--accent-blue)"/>
              </g>
            {/if}
          </svg>
        </div>
        <p class="mode-card-desc">{card.desc}</p>
      </div>
    {/each}
  </div>

  <div class="shuffle-option-card">
    <div class="setting-info">
      <label for="shuffle-mode">
        <svg class="shuffle-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <polyline points="16 3 21 3 21 8"></polyline>
          <line x1="4" y1="20" x2="21" y2="3"></line>
          <polyline points="21 16 21 21 16 21"></polyline>
          <line x1="15" y1="15" x2="21" y2="21"></line>
          <line x1="4" y1="4" x2="9" y2="9"></line>
        </svg>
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
