import { defineConfig } from 'vitest/config';
import { svelte } from '@sveltejs/vite-plugin-svelte';

export default defineConfig({
  define: { __LATERFEED_API_ORIGIN__: 'null', __LATERFEED_RECEIPT_TRUST__: 'null', __LATERFEED_DEV_PLUS__: 'false' },
  plugins: [
    svelte({ compilerOptions: { dev: true } }),
  ],
  test: {
    environment: 'happy-dom',
    globals: true,
    silent: 'passed-only',
    reporters: ['minimal'],
  },
  resolve: {
    conditions: ['browser'],
  }
});
