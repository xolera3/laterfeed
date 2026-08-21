<script lang="ts">
  interface Props {
    class?: string;
    size?: number | string;
    'aria-hidden'?: boolean | 'true' | 'false';
  }

  const { class: className = '', size, 'aria-hidden': ariaHidden = 'true' }: Props = $props();
</script>

<svg
  viewBox="0 0 16 16"
  class={className}
  width={size}
  height={size}
  fill="currentColor"
  aria-hidden={ariaHidden}
>
  <path d="M12.207 4.793a1 1 0 010 1.414l-5 5a1 1 0 01-1.414 0l-2-2a1 1 0 011.414-1.414L6.5 9.086l4.293-4.293a1 1 0 011.414 0z" />
</svg>
