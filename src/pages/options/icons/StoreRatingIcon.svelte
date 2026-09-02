<script lang="ts" module>
  let idCounter = 0;
</script>

<script lang="ts">
  import type { SVGAttributes } from 'svelte/elements';
  import type { BrowserPlatform } from '../platform';

  interface Props extends SVGAttributes<SVGSVGElement> {
    platform?: BrowserPlatform;
    class?: string;
    size?: number | string;
  }

  const { platform = 'chrome', class: className = '', size = 17, ...restProps }: Props = $props();

  const maskId = `store-star-mask-${++idCounter}`;
</script>

<svg
  viewBox="0 0 24 24"
  class={className}
  width={size}
  height={size}
  fill="none"
  aria-hidden="true"
  {...restProps}
>
  <defs>
    <!-- Cutout mask around star so background lines don't collide -->
    <mask id={maskId}>
      <rect width="24" height="24" fill="white" />
      <circle cx="17.5" cy="17.5" r="5.2" fill="black" />
    </mask>
  </defs>

  {#if platform === 'firefox'}
    <!-- Firefox flame/globe silhouette masked by star cutout -->
    <g mask="url(#{maskId})" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <circle cx="12" cy="12" r="9.5"></circle>
      <path d="M8.5 17c1.5 1 3.5 1 5 0 2-1.5 2.5-4 1-6-1-1.5-2.5-2-2.5-4 0-.5.2-1 .5-1.5-2.5.5-4.5 2.5-4.5 5.5 0 1.5.8 2.8 1.5 3.5"></path>
    </g>
  {:else}
    <!-- Chrome tri-segment circle masked by star cutout -->
    <g mask="url(#{maskId})" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <circle cx="12" cy="12" r="9.5"></circle>
      <circle cx="12" cy="12" r="3.8"></circle>
      <line x1="21.17" x2="12" y1="8.2" y2="8.2"></line>
      <line x1="3.95" x2="8.54" y1="6.26" y2="13.9"></line>
      <line x1="10.88" x2="15.46" y1="21.5" y2="13.9"></line>
    </g>
  {/if}

  <!-- Warm golden 5-point rating star badge in bottom-right corner -->
  <path
    d="M17.5 13.6l1.22 2.47 2.73.4-1.98 1.93.47 2.72-2.44-1.28-2.44 1.28.47-2.72-1.98-1.93 2.73-.4L17.5 13.6z"
    fill="var(--warning-color, #f5a623)"
    stroke="var(--warning-color, #f5a623)"
    stroke-width="0.5"
    stroke-linejoin="round"
  />
</svg>
