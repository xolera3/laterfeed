<script lang="ts">
  import AlertCircleIcon from '../icons/AlertCircleIcon.svelte';

  interface Props {
    id?: string;
    variant: 'warning' | 'error';
    role?: 'status' | 'alert';
    title: string;
    description: string;
    actionText?: string;
    actionHref?: string;
    onDismiss?: () => void;
  }

  const {
    id,
    variant,
    role = variant === 'error' ? 'alert' : 'status',
    title,
    description,
    actionText,
    actionHref,
    onDismiss,
  }: Props = $props();
</script>

<div {id} class="status-banner {variant}" {role}>
  <AlertCircleIcon class="banner-icon" />
  <div class="banner-content">
    <strong class="banner-title">{title}</strong>
    <p class="banner-desc">{description}</p>
  </div>
  {#if actionHref && actionText}
    <a
      href={actionHref}
      target="_blank"
      rel="noopener noreferrer"
      class="banner-action-btn"
    >
      {actionText}
    </a>
  {/if}
  {#if onDismiss}
    <button type="button" class="banner-dismiss-btn" aria-label="Dismiss notification" onclick={onDismiss}>
      <span aria-hidden="true">×</span>
    </button>
  {/if}
</div>

<style>
.status-banner {
    display: flex;
    align-items: center;
    gap: 10px;
    border-radius: var(--radius-md);
    padding: 10px 12px;
}

.status-banner.error {
    background-color: rgba(var(--error-color-rgb), 0.08);
    border: 1px solid rgba(var(--error-color-rgb), 0.25);
}

.status-banner.warning {
    background-color: rgba(var(--warning-color-rgb), 0.08);
    border: 1px solid rgba(var(--warning-color-rgb), 0.25);
}

:global(.status-banner .banner-icon) {
    width: 18px;
    height: 18px;
    flex-shrink: 0;
}

.status-banner.error :global(.banner-icon) {
    color: var(--error-color);
}

.status-banner.warning :global(.banner-icon) {
    color: var(--warning-color);
}

.banner-content {
    display: flex;
    flex-direction: column;
    gap: 2px;
    flex: 1;
    min-width: 0;
}

.status-banner:has(.banner-dismiss-btn) .banner-content {
    overflow-wrap: anywhere;
}

.banner-title {
    font-size: 14px;
    font-weight: 600;
    line-height: 1.3;
}

.status-banner.error .banner-title {
    color: var(--error-color);
}

.status-banner.warning .banner-title {
    color: var(--warning-color);
}

.banner-desc {
    color: var(--text-muted);
    font-size: var(--text-xs);
    line-height: 1.35;
    margin: 0;
    text-wrap: pretty;
}

.banner-action-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 5px 11px;
    font-size: 12px;
    font-weight: 500;
    line-height: 1.2;
    color: var(--text-main);
    background-color: rgba(var(--warning-color-rgb), 0.14);
    border: 1px solid rgba(var(--warning-color-rgb), 0.32);
    border-radius: var(--radius-sm);
    text-decoration: none;
    white-space: nowrap;
    flex-shrink: 0;
    transition: background-color var(--transition-fast), border-color var(--transition-fast), color var(--transition-fast);
}

.banner-action-btn:hover {
    background-color: rgba(var(--warning-color-rgb), 0.24);
    border-color: rgba(var(--warning-color-rgb), 0.5);
    color: var(--text-main);
}

.status-banner.error .banner-action-btn {
    background-color: rgba(var(--error-color-rgb), 0.14);
    border: 1px solid rgba(var(--error-color-rgb), 0.32);
}

.status-banner.error .banner-action-btn:hover {
    background-color: rgba(var(--error-color-rgb), 0.24);
    border-color: rgba(var(--error-color-rgb), 0.5);
    color: var(--text-main);
}

.banner-dismiss-btn {
    display: grid;
    place-items: center;
    align-self: flex-start;
    flex-shrink: 0;
    width: 28px;
    height: 28px;
    padding: 0;
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-muted);
    font: inherit;
    font-size: 20px;
    line-height: 1;
    cursor: pointer;
}

.banner-dismiss-btn:hover {
    background: rgba(var(--warning-color-rgb), 0.14);
    color: var(--text-main);
}

.banner-dismiss-btn:focus-visible {
    outline: 2px solid var(--border-focus);
    outline-offset: 1px;
}
</style>
