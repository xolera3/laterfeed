<script lang="ts">
  import type { SettingsStore } from '../stores/settings.svelte';

  const { store }: { store: SettingsStore } = $props();
</script>

{#if store.toastMessage !== null}
  <div id="toast" class="toast show" role="status" aria-live="polite" style:color={store.toastIsError ? 'var(--error-color)' : 'var(--success-color)'}>
    <svg class="toast-icon" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/></svg>
    <span id="toast-message">{store.toastMessage}</span>
  </div>
{/if}
