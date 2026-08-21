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
  <path fill="currentColor" d="M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z" />
</svg>
