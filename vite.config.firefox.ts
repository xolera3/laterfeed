import { resolve } from 'path';
import { mergeConfig, defineConfig } from 'vite';
import { crx, type ManifestV3Export } from '@crxjs/vite-plugin';
import baseConfig, { baseManifest, baseBuildOptions } from './vite.config.base'
import firefoxManifest from './manifest.firefox.json';

const outDir = resolve(__dirname, 'dist_firefox');

const baseManifestObj = baseManifest as any;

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
            ...(baseManifestObj.permissions || []),
            ...(firefoxManifest.permissions || [])
          ],
          declarative_net_request: firefoxManifest.declarative_net_request,
          browser_specific_settings: (firefoxManifest as any).browser_specific_settings,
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
    publicDir: resolve(__dirname, 'public'),
  })
)
