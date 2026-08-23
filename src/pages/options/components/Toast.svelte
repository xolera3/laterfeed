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

<style>
.toast {
    position: fixed;
    bottom: 24px;
    left: 50%;
    transform: translateX(-50%) translateY(10px);
    background-color: var(--card-hover-bg);
    border: 1px solid var(--border-color);
    border-radius: 20px;
    padding: 8px 16px;
    display: flex;
    align-items: center;
    gap: 8px;
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.5);
    opacity: 0;
    pointer-events: none;
    max-width: calc(100% - 32px);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    transition: opacity 0.25s ease, transform 0.25s ease;
    z-index: var(--z-toast);
}

.toast.show {
    opacity: 1;
    transform: translateX(-50%) translateY(0);
}

.toast :global(.toast-icon) {
    width: 16px;
    height: 16px;
    flex-shrink: 0;
}

.toast span {
    font-size: 13px;
    font-weight: 500;
    color: var(--text-main);
    overflow: hidden;
    text-overflow: ellipsis;
}
</style>
