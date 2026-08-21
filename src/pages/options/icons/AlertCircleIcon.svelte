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
  <path fill="currentColor" d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-2h2v2zm0-4h-2V7h2v6z" />
</svg>
