import { resolve } from 'path';
import { mergeConfig, defineConfig } from 'vite';
import { crx, type ManifestV3Export } from '@crxjs/vite-plugin';
import baseConfig, { baseManifest, baseBuildOptions } from './vite.config.base.ts';
import firefoxManifest from './manifest.firefox.json' with { type: 'json' };

const outDir = resolve(import.meta.dirname, 'dist_firefox');

const basePermissions = (baseManifest as { permissions?: string[] }).permissions ?? [];

export default mergeConfig(
  baseConfig,
  defineConfig({
    plugins: [
      crx({
        manifest: {
          ...baseManifest,
          ...firefoxManifest,
          permissions: [
            ...basePermissions,
            ...firefoxManifest.permissions,
          ],
        } as unknown as ManifestV3Export,
        browser: 'firefox',
        contentScripts: {
          injectCss: true,
        }
      })
    ],
    build: {
      ...baseBuildOptions,
      outDir
    },
  })
)
