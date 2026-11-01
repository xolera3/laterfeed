<script lang="ts">
  import type { SVGAttributes } from 'svelte/elements';
  interface Props extends SVGAttributes<SVGSVGElement> { size?: number; }
  const { size = 18, ...rest }: Props = $props();
</script>

<svg width={size} height={size} viewBox="-1 -1 26 26" fill="none" stroke="var(--plus-gold)" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" {...rest}>
  <path class="diamond" d="M7 3h10l5 7-10 12L2 10ZM2 10h20M7 3l2 7 3 12 3-12 2-7" />
  <g class="sparkles">
    <path d="m10 5 2.3 6.7L19 14l-6.7 2.3L10 23l-2.3-6.7L1 14l6.7-2.3ZM19 1l1.1 3.4L23.5 5.5l-3.4 1.1L19 10l-1.1-3.4-3.4-1.1 3.4-1.1Z" />
  </g>
</svg>

<style>
  svg { display: block; flex-shrink: 0; }
  .diamond { display: none; }
  :global([data-plus-icon='diamond']) .diamond { display: inline; }
  :global([data-plus-icon='diamond']) .sparkles { display: none; }
</style>
