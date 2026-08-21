<script lang="ts">
  import type { SVGAttributes } from 'svelte/elements';

  interface Props extends SVGAttributes<SVGSVGElement> {
    class?: string;
    size?: number | string;
  }

  const { class: className = '', size, ...restProps }: Props = $props();
</script>

<svg
  viewBox="0 0 24 24"
  class={className}
  width={size}
  height={size}
  aria-hidden="true"
  {...restProps}
>
  <path fill="currentColor" d="M12 2a10 10 0 0 0-7.35 16.76l1.42-1.42A8 8 0 1 1 12 20H8v2h4A10 10 0 0 0 12 2zm-1 5v6l5 3 .98-1.74L13 11.86V7h-2z" />
</svg>
