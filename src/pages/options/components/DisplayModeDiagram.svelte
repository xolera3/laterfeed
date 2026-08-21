<script lang="ts">
  import type { DisplayMode } from '../../../shared/types';

  interface Props {
    mode: DisplayMode;
  }

  const { mode }: Props = $props();
</script>

<svg viewBox="0 0 136 72" fill="none" aria-hidden="true">
  <rect x="4" y="4" width="14" height="4" rx="1" fill="#FF0000" />
  <rect x="22" y="4" width="40" height="4" rx="2" fill="#262626" />
  <line x1="4" y1="11" x2="132" y2="11" stroke="#222" stroke-width="1" />

  {#if mode === 'first-row'}
    <!-- Row 1: Playlist -->
    <g>
      <rect x="4" y="15" width="37" height="20" rx="3" fill="#122538" stroke="var(--accent-blue)" stroke-width="1" />
      <circle cx="12" cy="25" r="3" fill="var(--accent-blue)" />
      <rect x="4" y="38" width="28" height="3" rx="1.5" fill="var(--accent-blue)" />
    </g>
    <g>
      <rect x="49" y="15" width="37" height="20" rx="3" fill="#122538" stroke="var(--accent-blue)" stroke-width="1" />
      <circle cx="57" cy="25" r="3" fill="var(--accent-blue)" />
      <rect x="49" y="38" width="28" height="3" rx="1.5" fill="var(--accent-blue)" />
    </g>
    <g>
      <rect x="94" y="15" width="37" height="20" rx="3" fill="#122538" stroke="var(--accent-blue)" stroke-width="1" />
      <circle cx="102" cy="25" r="3" fill="var(--accent-blue)" />
      <rect x="94" y="38" width="28" height="3" rx="1.5" fill="var(--accent-blue)" />
    </g>
    <!-- Row 2: Native YouTube -->
    <g>
      <rect x="4" y="46" width="37" height="16" rx="3" fill="#1f1f1f" stroke="#333" stroke-width="1" />
      <rect x="4" y="65" width="24" height="3" rx="1.5" fill="#444" />
    </g>
    <g>
      <rect x="49" y="46" width="37" height="16" rx="3" fill="#1f1f1f" stroke="#333" stroke-width="1" />
      <rect x="49" y="65" width="24" height="3" rx="1.5" fill="#444" />
    </g>
    <g>
      <rect x="94" y="46" width="37" height="16" rx="3" fill="#1f1f1f" stroke="#333" stroke-width="1" />
      <rect x="94" y="65" width="24" height="3" rx="1.5" fill="#444" />
    </g>
  {:else if mode === 'mixed'}
    <!-- Row 1: Mixed -->
    <g>
      <rect x="4" y="15" width="37" height="20" rx="3" fill="#122538" stroke="var(--accent-blue)" stroke-width="1" />
      <circle cx="12" cy="25" r="3" fill="var(--accent-blue)" />
      <rect x="4" y="38" width="28" height="3" rx="1.5" fill="var(--accent-blue)" />
    </g>
    <g>
      <rect x="49" y="15" width="37" height="20" rx="3" fill="#1f1f1f" stroke="#333" stroke-width="1" />
      <rect x="49" y="38" width="24" height="3" rx="1.5" fill="#444" />
    </g>
    <g>
      <rect x="94" y="15" width="37" height="20" rx="3" fill="#1f1f1f" stroke="#333" stroke-width="1" />
      <rect x="94" y="38" width="24" height="3" rx="1.5" fill="#444" />
    </g>
    <!-- Row 2: Mixed -->
    <g>
      <rect x="4" y="46" width="37" height="16" rx="3" fill="#1f1f1f" stroke="#333" stroke-width="1" />
      <rect x="4" y="65" width="24" height="3" rx="1.5" fill="#444" />
    </g>
    <g>
      <rect x="49" y="46" width="37" height="16" rx="3" fill="#122538" stroke="var(--accent-blue)" stroke-width="1" />
      <circle cx="57" cy="54" r="2.5" fill="var(--accent-blue)" />
      <rect x="49" y="65" width="24" height="3" rx="1.5" fill="var(--accent-blue)" />
    </g>
    <g>
      <rect x="94" y="46" width="37" height="16" rx="3" fill="#1f1f1f" stroke="#333" stroke-width="1" />
      <rect x="94" y="65" width="24" height="3" rx="1.5" fill="#444" />
    </g>
  {:else if mode === 'first-row-and-mixed'}
    <!-- Row 1: Playlist -->
    <g>
      <rect x="4" y="15" width="37" height="20" rx="3" fill="#122538" stroke="var(--accent-blue)" stroke-width="1" />
      <circle cx="12" cy="25" r="3" fill="var(--accent-blue)" />
      <rect x="4" y="38" width="28" height="3" rx="1.5" fill="var(--accent-blue)" />
    </g>
    <g>
      <rect x="49" y="15" width="37" height="20" rx="3" fill="#122538" stroke="var(--accent-blue)" stroke-width="1" />
      <circle cx="57" cy="25" r="3" fill="var(--accent-blue)" />
      <rect x="49" y="38" width="28" height="3" rx="1.5" fill="var(--accent-blue)" />
    </g>
    <g>
      <rect x="94" y="15" width="37" height="20" rx="3" fill="#122538" stroke="var(--accent-blue)" stroke-width="1" />
      <circle cx="102" cy="25" r="3" fill="var(--accent-blue)" />
      <rect x="94" y="38" width="28" height="3" rx="1.5" fill="var(--accent-blue)" />
    </g>
    <!-- Row 2: Mixed -->
    <g>
      <rect x="4" y="46" width="37" height="16" rx="3" fill="#1f1f1f" stroke="#333" stroke-width="1" />
      <rect x="4" y="65" width="24" height="3" rx="1.5" fill="#444" />
    </g>
    <g>
      <rect x="49" y="46" width="37" height="16" rx="3" fill="#122538" stroke="var(--accent-blue)" stroke-width="1" />
      <circle cx="57" cy="54" r="2.5" fill="var(--accent-blue)" />
      <rect x="49" y="65" width="24" height="3" rx="1.5" fill="var(--accent-blue)" />
    </g>
    <g>
      <rect x="94" y="46" width="37" height="16" rx="3" fill="#1f1f1f" stroke="#333" stroke-width="1" />
      <rect x="94" y="65" width="24" height="3" rx="1.5" fill="#444" />
    </g>
  {:else if mode === 'full-feed'}
    <!-- Row 1: Playlist -->
    <g>
      <rect x="4" y="15" width="37" height="20" rx="3" fill="#122538" stroke="var(--accent-blue)" stroke-width="1" />
      <circle cx="12" cy="25" r="3" fill="var(--accent-blue)" />
      <rect x="4" y="38" width="28" height="3" rx="1.5" fill="var(--accent-blue)" />
    </g>
    <g>
      <rect x="49" y="15" width="37" height="20" rx="3" fill="#122538" stroke="var(--accent-blue)" stroke-width="1" />
      <circle cx="57" cy="25" r="3" fill="var(--accent-blue)" />
      <rect x="49" y="38" width="28" height="3" rx="1.5" fill="var(--accent-blue)" />
    </g>
    <g>
      <rect x="94" y="15" width="37" height="20" rx="3" fill="#122538" stroke="var(--accent-blue)" stroke-width="1" />
      <circle cx="102" cy="25" r="3" fill="var(--accent-blue)" />
      <rect x="94" y="38" width="28" height="3" rx="1.5" fill="var(--accent-blue)" />
    </g>
    <!-- Row 2: Playlist -->
    <g>
      <rect x="4" y="46" width="37" height="16" rx="3" fill="#122538" stroke="var(--accent-blue)" stroke-width="1" />
      <circle cx="12" cy="54" r="2.5" fill="var(--accent-blue)" />
      <rect x="4" y="65" width="24" height="3" rx="1.5" fill="var(--accent-blue)" />
    </g>
    <g>
      <rect x="49" y="46" width="37" height="16" rx="3" fill="#122538" stroke="var(--accent-blue)" stroke-width="1" />
      <circle cx="57" cy="54" r="2.5" fill="var(--accent-blue)" />
      <rect x="49" y="65" width="24" height="3" rx="1.5" fill="var(--accent-blue)" />
    </g>
    <g>
      <rect x="94" y="46" width="37" height="16" rx="3" fill="#122538" stroke="var(--accent-blue)" stroke-width="1" />
      <circle cx="102" cy="54" r="2.5" fill="var(--accent-blue)" />
      <rect x="94" y="65" width="24" height="3" rx="1.5" fill="var(--accent-blue)" />
    </g>
  {/if}
</svg>
