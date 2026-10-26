<script lang="ts">
  import { getSettingsContext, type SettingsStore } from '../stores/settings.svelte';

  const { store: propStore }: { store?: SettingsStore } = $props();
  const store = $derived(propStore ?? getSettingsContext());

  function selectAccount(event: Event): void {
    if (event.currentTarget instanceof HTMLSelectElement) {
      void store.selectAccount(event.currentTarget.value);
    }
  }
</script>

<section class="settings-group account-group">
  <label for="settings-account">YouTube account</label>
  <select
    id="settings-account"
    class="custom-select"
    value={store.selectedAccountId ?? ''}
    disabled={!store.loaded || store.accounts.length === 0}
    onchange={selectAccount}
    aria-describedby="account-settings-description"
  >
    {#if !store.selectedAccountId}<option value="">Choose an account</option>{/if}
    {#each store.accounts as account (account.dataSyncId)}
      <option value={account.dataSyncId}>{account.label}</option>
    {/each}
  </select>
  <p id="account-settings-description" class="description">
    Settings and the On / Off switch apply only to this account.
    Reload YouTube to apply feed changes.
  </p>
</section>

<style>
  .account-group {
    gap: 8px;
  }

  label {
    color: var(--text-main);
    font-size: var(--text-md);
    font-weight: 500;
  }

  select {
    width: 100%;
    min-width: 0;
  }

  .description {
    color: var(--text-muted);
    font-size: var(--text-sm);
    line-height: 1.4;
  }
</style>
