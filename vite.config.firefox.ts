import { defineConfig } from 'vite';
import { crx, type ManifestV3Export } from '@crxjs/vite-plugin';
import { createExtensionConfig } from './vite.config.base.ts';
import firefoxManifest from './manifest.firefox.json' with { type: 'json' };

export default defineConfig(({ mode }) => {
  const { config, manifest } = createExtensionConfig(mode, 'firefox');
  return {
    ...config,
    plugins: [
      ...config.plugins,
      crx({
        manifest: {
          ...manifest,
          ...firefoxManifest,
          permissions: [
            ...manifest.permissions,
            ...firefoxManifest.permissions,
          ],
        } as unknown as ManifestV3Export,
        browser: 'firefox',
        contentScripts: {
          injectCss: true,
          standaloneFiles: ['src/pages/content/content.ts'],
        }
      })
    ],
  };
});
