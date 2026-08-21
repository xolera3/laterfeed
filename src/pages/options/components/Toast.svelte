<script lang="ts">
  import { getSettingsContext } from '../stores/settings.svelte';
  import ToastSuccessIcon from '../icons/ToastSuccessIcon.svelte';
  import AlertCircleIcon from '../icons/AlertCircleIcon.svelte';

  const store = getSettingsContext();
</script>

<div 
  id="toast" 
  class="toast" 
  class:show={store.toastMessage !== null}
  role="status" 
  aria-live="polite" 
  style:color={store.toastIsError ? 'var(--error-color)' : 'var(--success-color)'}
>
  {#if store.toastIsError}
    <AlertCircleIcon class="toast-icon" />
  {:else}
    <ToastSuccessIcon class="toast-icon" />
  {/if}
  <span id="toast-message">{store.toastMessage ?? ''}</span>
</div>
