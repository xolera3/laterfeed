import { defineConfig } from 'vitest/config';
import { svelte } from '@sveltejs/vite-plugin-svelte';

export default defineConfig({
  plugins: [
    svelte({ compilerOptions: { dev: true } }),
  ],
  test: {
    environment: 'happy-dom',
    globals: true,
  },
  resolve: {
    conditions: ['browser'],
  }
});
