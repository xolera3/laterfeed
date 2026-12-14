<script lang="ts">
  import type { SVGAttributes } from 'svelte/elements';

  interface Props extends SVGAttributes<SVGSVGElement> {
    variant?: 'playlist' | 'watch-later' | 'liked' | 'course' | 'podcast' | 'mix';
    class?: string;
    size?: number | string;
  }

  const { variant = 'playlist', class: className = '', size = 15, ...restProps }: Props = $props();
</script>

<svg
  viewBox="0 0 24 24"
  class={className}
  width={size}
  height={size}
  fill="none"
  stroke="currentColor"
  stroke-width="1.85"
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden="true"
  {...restProps}
>
  {#if variant === 'watch-later'}
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7.5V12l3 1.75" />
  {:else if variant === 'liked'}
    <path d="M7 10v10" />
    <path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a2.13 2.13 0 0 1 3 3.88Z" />
  {:else if variant === 'course'}
    <path d="m22 10-10-5L2 10l10 5 10-5Z" />
    <path d="M6 12v5c0 1.66 2.69 3 6 3s6-1.34 6-3v-5" />
  {:else if variant === 'podcast'}
    <circle cx="12" cy="12" r="2" />
    <path d="M16.24 7.76a6 6 0 0 1 0 8.49" />
    <path d="M7.76 16.24a6 6 0 0 1 0-8.49" />
    <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
    <path d="M4.93 19.07a10 10 0 0 1 0-14.14" />
  {:else if variant === 'mix'}
    <path d="M2 18h1.4c1.3 0 2.5-.6 3.3-1.7l6.1-8.6c.7-1.1 2-1.7 3.3-1.7H22" />
    <path d="m18 2 4 4-4 4" />
    <path d="M2 6h1.9c1.5 0 2.9.9 3.6 2.2" />
    <path d="M22 18h-5.9c-1.3 0-2.6-.7-3.3-1.8l-.5-.8" />
    <path d="m18 14 4 4-4 4" />
  {:else}
    <path d="M4 6h13" />
    <path d="M4 11h13" />
    <path d="M4 16h8" />
    <path d="m16 14 5 3-5 3v-6Z" />
  {/if}
</svg>
