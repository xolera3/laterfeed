import { resolve } from 'path';
import { defineConfig, loadEnv, type BuildOptions } from 'vite';
import { compileMainWorldPlugin, fixSourcemapNewlinesPlugin } from './custom-vite-plugins.ts';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import manifest from './manifest.json' with { type: 'json' };
import devManifest from './manifest.dev.json' with { type: 'json' };
import pkg from './package.json' with { type: 'json' };
import { createPublicKey } from 'node:crypto';
import { readFileSync } from 'node:fs';
import * as v from 'valibot';
import { ReceiptKeySchema } from './src/shared/plusAccess.ts';


const isDev = process.env.__DEV__ === 'true';
const identityEnv = loadEnv(isDev ? 'development' : 'production', import.meta.dirname, 'LATERFEED_');
const devPlus = identityEnv.LATERFEED_DEV_PLUS === 'true';
const identityOrigin = devPlus ? null : identityEnv.LATERFEED_API_ORIGIN || null;

function validateApiOrigin(origin: string | null): void {
  if (!origin) throw new Error('LATERFEED_API_ORIGIN is required for builds with live Plus');
  const url = URL.parse(origin);
  if (url?.protocol !== 'https:' || url.origin !== origin) {
    throw new Error('LATERFEED_API_ORIGIN must be an HTTPS origin without a path or trailing slash');
  }
}

function readReceiptKey(path: string | undefined) {
  if (!path) throw new Error('LATERFEED_RECEIPT_PUBLIC_JWK must point to a public JWK file for builds with live Plus');
  try {
    const key = v.parse(ReceiptKeySchema, JSON.parse(readFileSync(path, 'utf8')));
    createPublicKey({ key, format: 'jwk' });
    return key;
  } catch {
    throw new Error('LATERFEED_RECEIPT_PUBLIC_JWK must point to a readable JSON file containing a public P-256 JWK');
  }
}

export const baseManifest = {
  ...manifest,
  version: pkg.version,
  ...(isDev ? devManifest : {}),
  permissions: [...manifest.permissions, ...(identityOrigin ? ['identity'] : [])],
  host_permissions: [...manifest.host_permissions, ...(identityOrigin ? [`${identityOrigin}/*`] : [])],
  web_accessible_resources: [
    ...manifest.web_accessible_resources,
    ...(identityOrigin ? [{
      resources: [manifest.options_ui.page],
      // A 302 keeps the original checkout initiator; observed Creem return referrer is www.creem.io.
      matches: [`${identityOrigin}/*`, 'https://www.creem.io/*'],
    }] : []),
  ],
}

export const baseBuildOptions: BuildOptions = {
  sourcemap: isDev,
  minify: !isDev,
  emptyOutDir: !isDev,
  // Disable module preload to prevent "cross-world extension resource mismatch" warnings in Chrome
  modulePreload: false,
}

export default defineConfig({
  plugins: [
    {
      name: 'laterfeed-plus-build',
      config() {
        if (devPlus && !isDev) throw new Error('LATERFEED_DEV_PLUS is only available in development builds');
        if (!devPlus) validateApiOrigin(identityOrigin);
        const receiptKey = devPlus ? null : readReceiptKey(identityEnv.LATERFEED_RECEIPT_PUBLIC_JWK);
        return {
          define: {
            __DEV__: JSON.stringify(isDev),
            __LATERFEED_DEV_PLUS__: JSON.stringify(devPlus),
            __LATERFEED_API_ORIGIN__: JSON.stringify(identityOrigin),
            __LATERFEED_RECEIPT_KEY__: JSON.stringify(receiptKey),
          },
        };
      },
    },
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
