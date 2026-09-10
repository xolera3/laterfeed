<script lang="ts">
  import type { DisplayMode } from '../../../shared/types';

  interface Props {
    mode: DisplayMode;
  }

  const { mode }: Props = $props();

  const X_COORDS = [4, 49, 94] as const;

  const ROW_CONFIG: Record<DisplayMode, { row1: [boolean, boolean, boolean]; row2: [boolean, boolean, boolean] }> = {
    'first-row': { row1: [true, true, true], row2: [false, false, false] },
    'mixed': { row1: [true, false, false], row2: [false, true, false] },
    'first-row-and-mixed': { row1: [true, true, true], row2: [false, true, false] },
    'full-feed': { row1: [true, true, true], row2: [true, true, true] },
  };

  const config = $derived(ROW_CONFIG[mode] ?? ROW_CONFIG['first-row']);
</script>

{#snippet card(x: number, y: number, height: number, isPlaylist: boolean, isSmall: boolean)}
  {#if isPlaylist}
    <g>
      <rect {x} {y} width="37" {height} rx="3" fill="var(--diagram-playlist-bg)" stroke="var(--accent-blue)" stroke-width="1" />
      <circle cx={x + 8} cy={y + (isSmall ? 8 : 10)} r={isSmall ? 2.5 : 3} fill="var(--accent-blue)" />
      <rect {x} y={y + height + 3} width={isSmall ? 24 : 28} height="3" rx="1.5" fill="var(--accent-blue)" />
    </g>
  {:else}
    <g>
      <rect {x} {y} width="37" {height} rx="3" fill="var(--input-bg)" stroke="var(--border-hover)" stroke-width="1" />
      <rect {x} y={y + height + 3} width="24" height="3" rx="1.5" fill="var(--border-hover)" />
    </g>
  {/if}
{/snippet}

<svg viewBox="0 0 136 72" fill="none" aria-hidden="true">
  <rect x="4" y="4" width="14" height="4" rx="1" fill="var(--yt-brand-red)" />
  <rect x="22" y="4" width="40" height="4" rx="2" fill="var(--border-color)" />
  <line x1="4" y1="11" x2="132" y2="11" stroke="var(--border-color)" stroke-width="1" />

  {#each X_COORDS as x, i (x)}
    {@render card(x, 15, 20, config.row1[i], false)}
    {@render card(x, 46, 16, config.row2[i], true)}
  {/each}
</svg>
