<script lang="ts">
  import { getSettingsContext } from '../stores/settings.svelte';
  import ToastSuccessIcon from '../icons/ToastSuccessIcon.svelte';

  const store = getSettingsContext();
</script>

{#if store.toastMessage !== null}
  <div id="toast" class="toast show" role="status" aria-live="polite" style:color={store.toastIsError ? 'var(--error-color)' : 'var(--success-color)'}>
    <ToastSuccessIcon class="toast-icon" />
    <span id="toast-message">{store.toastMessage}</span>
  </div>
{/if}
