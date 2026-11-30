import { delimiter as pathDelimiter, resolve } from 'node:path';
import { loadEnv, type UserConfig } from 'vite';
import { compileMainWorldPlugin, fixSourcemapNewlinesPlugin } from './custom-vite-plugins.ts';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import manifest from './manifest.json' with { type: 'json' };
import pkg from './package.json' with { type: 'json' };
import { createPublicKey } from 'node:crypto';
import { readFileSync } from 'node:fs';
import * as v from 'valibot';
import { ReceiptKeySchema, type ReceiptTrust } from './src/shared/plusAccess.ts';

function validateApiOrigin(origin: string | null): void {
  if (!origin) throw new Error('LATERFEED_API_ORIGIN is required for builds with live Plus');
  const url = URL.parse(origin);
  if (url?.protocol !== 'https:' || url.origin !== origin) {
    throw new Error('LATERFEED_API_ORIGIN must be an HTTPS origin without a path or trailing slash');
  }
}

function parseReceiptKey(input: unknown): ReceiptTrust['keys'][number] {
  const key = v.parse(ReceiptKeySchema, input);
  createPublicKey({ key, format: 'jwk' });
  return key;
}

function readReceiptKeys(paths: string | undefined): ReceiptTrust['keys'] {
  if (!paths) throw new Error('LATERFEED_RECEIPT_PUBLIC_JWK is required for builds with live Plus');
  const keys = paths.split(pathDelimiter).map((path, index) => {
    try {
      return parseReceiptKey(JSON.parse(readFileSync(resolve(import.meta.dirname, path), 'utf8')));
    } catch {
      throw new Error(`LATERFEED_RECEIPT_PUBLIC_JWK entry ${index + 1} must be a readable public P-256 JWK file`);
    }
  });
  if (new Set(keys.map(key => key.kid)).size !== keys.length) {
    throw new Error('LATERFEED_RECEIPT_PUBLIC_JWK must contain unique key IDs');
  }
  return keys;
}

export function createExtensionConfig(mode: string, browser: 'chrome' | 'firefox') {
  if (mode !== 'development' && mode !== 'testing' && mode !== 'production') {
    throw new Error('Extension build mode must be development, testing or production');
  }
  const isDev = mode === 'development';
  const isProduction = mode === 'production';
  const env = loadEnv(mode, import.meta.dirname, 'LATERFEED_');
  const devPlus = env.LATERFEED_DEV_PLUS === 'true';
  const origin = devPlus ? null : env.LATERFEED_API_ORIGIN || null;

  const baseManifest = {
    ...manifest,
    version: pkg.version,
    permissions: [...manifest.permissions, ...(origin ? ['identity'] : [])],
    host_permissions: [...manifest.host_permissions, ...(origin ? [`${origin}/*`] : [])],
    ...(origin ? {
      web_accessible_resources: [{
        resources: [manifest.options_ui.page],
        // A 302 keeps the original checkout initiator; observed Creem return referrer is www.creem.io.
        matches: [`${origin}/*`, 'https://www.creem.io/*'],
      }],
    } : {}),
  };
  const config = {
    plugins: [
      {
        name: 'laterfeed-plus-build',
        // Config inspection by Knip works without any deployment files.
        config() {
          if (devPlus && !isDev) throw new Error('LATERFEED_DEV_PLUS is only available in development builds');
          if (!devPlus) validateApiOrigin(origin);
          const trust: ReceiptTrust | null = devPlus ? null : {
            environment: isProduction ? 'production' : 'development',
            keys: readReceiptKeys(env.LATERFEED_RECEIPT_PUBLIC_JWK),
          };
          return {
            define: {
              __DEV__: JSON.stringify(isDev),
              __LATERFEED_DEV_PLUS__: JSON.stringify(devPlus),
              __LATERFEED_API_ORIGIN__: JSON.stringify(origin),
              __LATERFEED_RECEIPT_TRUST__: JSON.stringify(trust),
            },
          };
        },
      },
      svelte(),
      compileMainWorldPlugin({ isDev }),
      fixSourcemapNewlinesPlugin(),
    ],
    build: {
      outDir: resolve(import.meta.dirname, mode === 'testing' ? `dist_testing/${browser}` : `dist_${browser}`),
      sourcemap: isDev,
      minify: !isDev,
      emptyOutDir: !isDev,
      // Disable module preload to prevent "cross-world extension resource mismatch" warnings in Chrome.
      modulePreload: false,
    },
    resolve: {
      tsconfigPaths: true,
      alias: {
        'fs/promises': resolve(import.meta.dirname, 'src/empty-mock.ts'),
        'fs$': resolve(import.meta.dirname, 'src/empty-mock.ts'),
      },
    },
    publicDir: resolve(import.meta.dirname, 'public'),
  } satisfies UserConfig;
  return { config, manifest: baseManifest };
}
