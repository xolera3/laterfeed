import { resolve } from 'path';
import { defineConfig, type BuildOptions } from 'vite';
import { compileMainWorldPlugin, fixSourcemapNewlinesPlugin } from './custom-vite-plugins.ts';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import manifest from './manifest.json' with { type: 'json' };
import devManifest from './manifest.dev.json' with { type: 'json' };
import pkg from './package.json' with { type: 'json' };


const isDev = process.env.__DEV__ === 'true';


export const baseManifest = {
  ...manifest,
  version: pkg.version,
  ...(isDev ? devManifest : {}),
}

export const baseBuildOptions: BuildOptions = {
  sourcemap: isDev,
  minify: !isDev,
  emptyOutDir: !isDev,
  // Disable module preload to prevent "cross-world extension resource mismatch" warnings in Chrome
  modulePreload: false,
}

export default defineConfig({
  define: {
    __DEV__: JSON.stringify(isDev),
  },
  plugins: [
    svelte(),
    compileMainWorldPlugin({ isDev }),
    fixSourcemapNewlinesPlugin(),
  ],
  resolve: {
    tsconfigPaths: true,
    alias: {
      'fs/promises': resolve(import.meta.dirname, 'src/empty-mock.ts'),
      'fs$': resolve(import.meta.dirname, 'src/empty-mock.ts'),
    },
  },
  publicDir: resolve(import.meta.dirname, 'public'),
});
