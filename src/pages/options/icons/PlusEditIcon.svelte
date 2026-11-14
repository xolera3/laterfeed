<script lang="ts">
  import EditIcon from './EditIcon.svelte';
  import PlusIcon from './PlusIcon.svelte';

  const maskId = $props.id();
  const cornerSparkle = 'm23 1 2.1 5.9L31 9l-5.9 2.1L23 17l-2.1-5.9L15 9l5.9-2.1Z';
</script>

<span class="edit-glyph" aria-hidden="true">
  <span class="inline"><EditIcon size={14} /><PlusIcon size={14} /></span>
  <svg class="combined" width="20" height="20" viewBox="-2 0 32 32" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <path d="M23 9a2.828 2.828 0 0 1 4 4L13.5 26.5 8 28l1.5-5.5L23 9ZM21 11l4 4" />
    <path d="m9 1 2.1 5.9L17 9l-5.9 2.1L9 17l-2.1-5.9L1 9l5.9-2.1Z" transform="translate(-2 0)" stroke="var(--plus-gold)" stroke-width="1.9" />
  </svg>
  <svg class="corner" width="20" height="20" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <defs>
      <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width="32" height="32">
        <rect width="32" height="32" fill="white" />
        <path d={cornerSparkle} fill="black" stroke="black" stroke-width="3.5" />
      </mask>
    </defs>
    <path d="M17 9a2.828 2.828 0 0 1 4 4L7.5 26.5 2 28l1.5-5.5L17 9ZM15 11l4 4" mask="url(#{maskId})" />
    <path d={cornerSparkle} stroke="var(--plus-gold)" stroke-width="1.9" />
  </svg>
</span>

<style>
  .edit-glyph { display: inline-flex; align-items: center; justify-content: center; line-height: 0; }
  svg { display: block; flex-shrink: 0; }
  .inline, .corner { display: none; }
  .inline { align-items: center; gap: 3px; }
  :global([data-playlist-edit='corner']) .corner { display: block; }
  :global([data-playlist-edit='inline']) .inline { display: inline-flex; }
  :global([data-playlist-edit='corner']) .combined,
  :global([data-playlist-edit='inline']) .combined { display: none; }
</style>
