<script lang="ts">
  import { getSettingsContext, type SettingsStore } from '../stores/settings.svelte';

  const { store: propStore }: { store?: SettingsStore } = $props();
  const store = $derived(propStore ?? getSettingsContext());
</script>

{#if store.selectedAccountId}
  <section class="settings-group" aria-label="YouTube account">
    <p class="description">
      Settings and the On / Off switch apply only to this account.
      Reload YouTube to apply feed changes.
    </p>
  </section>
{/if}

<style>
  .description {
    color: var(--text-muted);
    font-size: var(--text-sm);
    line-height: 1.4;
  }
</style>
