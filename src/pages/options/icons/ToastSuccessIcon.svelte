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
  <path fill="currentColor" d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z" />
</svg>
