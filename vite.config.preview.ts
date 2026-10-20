import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

/** Standalone UI preview: no extension bundling or YouTube/background code. */
export default defineConfig({
  plugins: [svelte()],
  server: { host: '127.0.0.1', port: 4173, strictPort: true },
});
