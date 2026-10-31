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
          background: {
            scripts: [ 'src/pages/background/background.ts' ]
          },
          permissions: [
            ...basePermissions,
            ...firefoxManifest.permissions
          ],
          declarative_net_request: firefoxManifest.declarative_net_request,
          browser_specific_settings: firefoxManifest.browser_specific_settings,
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
    publicDir: resolve(import.meta.dirname, 'public'),
  })
)
