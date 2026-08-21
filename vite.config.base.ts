import { resolve } from 'path';
import type { ManifestV3Export } from '@crxjs/vite-plugin';
import { defineConfig, type BuildOptions } from 'vite';
import { compileMainWorldPlugin, fixSourcemapNewlinesPlugin } from './custom-vite-plugins';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import manifest from './manifest.json';
import devManifest from './manifest.dev.json';
import pkg from './package.json';


const isDev = process.env.__DEV__ === 'true';


export const baseManifest = {
  ...manifest,
  version: pkg.version,
  ...(isDev ? devManifest : {} as ManifestV3Export),
} as ManifestV3Export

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
      'fs/promises': resolve(__dirname, 'src/empty-mock.ts'),
      'fs$': resolve(__dirname, 'src/empty-mock.ts'),
    },
  },
  publicDir: resolve(__dirname, 'public'),
});
