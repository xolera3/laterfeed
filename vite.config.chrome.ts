import { resolve } from 'path';
import { mergeConfig, defineConfig } from 'vite';
import { crx, type ManifestV3Export } from '@crxjs/vite-plugin';
import baseConfig, { baseManifest, baseBuildOptions } from './vite.config.base.ts';
import chromeManifest from './manifest.chrome.json' with { type: 'json' };

const outDir = resolve(import.meta.dirname, 'dist_chrome');

export default mergeConfig(
  baseConfig,
  defineConfig({
    plugins: [
      crx({
        manifest: {
          ...baseManifest,
          ...chromeManifest,
        } as ManifestV3Export,
        browser: 'chrome',
        contentScripts: {
          injectCss: true,
          standaloneFiles: ['src/pages/content/content.ts'],
        }
      })
    ],
    build: {
      ...baseBuildOptions,
      outDir
    },
  })
)
