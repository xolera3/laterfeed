import { defineConfig } from 'vite';
import { crx } from '@crxjs/vite-plugin';
import { createExtensionConfig } from './vite.config.base.ts';
import chromeManifest from './manifest.chrome.json' with { type: 'json' };

export default defineConfig(({ mode }) => {
  const { config, manifest } = createExtensionConfig(mode, 'chrome');
  return {
    ...config,
    plugins: [
      ...config.plugins,
      crx({
        manifest: {
          ...manifest,
          ...chromeManifest,
        },
        browser: 'chrome',
        contentScripts: {
          injectCss: true,
          standaloneFiles: ['src/pages/content/content.ts'],
        }
      })
    ],
  };
});
