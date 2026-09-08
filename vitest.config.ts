import { defineConfig } from 'vitest/config';
import { svelte } from '@sveltejs/vite-plugin-svelte';

export default defineConfig({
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
