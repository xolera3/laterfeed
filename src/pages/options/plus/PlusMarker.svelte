<script lang="ts">
  import PlusIcon from '../icons/PlusIcon.svelte';
  const { text = 'Available with LaterFeed Plus' }: { text?: string } = $props();
</script>

<span class="plus-marker">
  <PlusIcon size={14} />
  <span class="plus-tooltip" aria-hidden="true">{text}</span>
  <span class="visually-hidden">{text}</span>
</span>

<style>
  /* The large sparkle sits below the SVG center; lift it slightly for optical alignment. */
  .plus-marker { position: relative; top: -1px; display: inline-flex; align-items: center; flex-shrink: 0; line-height: 0; vertical-align: middle; margin-left: 5px; }
  .plus-tooltip {
    position: absolute; bottom: calc(100% + 10px); right: -12px; z-index: var(--z-tooltip);
    width: max-content; max-width: 220px; padding: 7px 10px; border: 1px solid var(--border-hover);
    border-radius: var(--radius-sm); background: var(--input-bg); color: var(--text-main);
    font-size: var(--text-xs); font-weight: 400; line-height: 1.4; pointer-events: none;
    opacity: 0; visibility: hidden; transition: opacity var(--transition-fast);
  }
  :global(label) .plus-marker .plus-tooltip { left: 0; right: auto; }
  :global(button:hover) > .plus-marker .plus-tooltip,
  :global(button:focus-visible) > .plus-marker .plus-tooltip,
  :global(label:hover) .plus-marker .plus-tooltip,
  :global(label:has(input:focus-visible)) .plus-marker .plus-tooltip,
  :global(.setting-item:focus-within) .plus-marker .plus-tooltip,
  .plus-marker:hover .plus-tooltip { opacity: 1; visibility: visible; }
</style>
