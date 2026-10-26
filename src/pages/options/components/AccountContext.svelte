<script lang="ts">
  import { getSettingsContext, type SettingsStore } from '../stores/settings.svelte';

  const { store: propStore }: { store?: SettingsStore } = $props();
  const store = $derived(propStore ?? getSettingsContext());
</script>

{#if store.selectedAccountId}
  <section class="settings-group account-group" aria-label="YouTube account">
    <span class="account-name">{store.accountName || 'Current YouTube account'}</span>
    <p class="description">
      Settings and the On / Off switch apply only to this account.
      Reload YouTube to apply feed changes.
    </p>
  </section>
{/if}

<style>
  .account-group {
    gap: 8px;
  }

  .account-name {
    color: var(--text-main);
    font-size: var(--text-md);
    font-weight: 500;
    overflow-wrap: anywhere;
  }

  .description {
    color: var(--text-muted);
    font-size: var(--text-sm);
    line-height: 1.4;
  }
</style>
