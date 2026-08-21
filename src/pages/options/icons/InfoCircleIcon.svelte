<script lang="ts">
  interface Props {
    class?: string;
    size?: number | string;
    'aria-hidden'?: boolean | 'true' | 'false';
  }

  const { class: className = '', size, 'aria-hidden': ariaHidden = 'true' }: Props = $props();
</script>

<svg
  viewBox="0 0 24 24"
  class={className}
  width={size}
  height={size}
  aria-hidden={ariaHidden}
>
  <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2" />
  <line x1="12" y1="11" x2="12" y2="16" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
  <circle cx="12" cy="8.5" r="1" fill="currentColor" />
</svg>
