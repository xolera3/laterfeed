import { resolve } from 'path';
import { defineConfig, loadEnv, type BuildOptions } from 'vite';
import { compileMainWorldPlugin, fixSourcemapNewlinesPlugin } from './custom-vite-plugins.ts';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import manifest from './manifest.json' with { type: 'json' };
import devManifest from './manifest.dev.json' with { type: 'json' };
import pkg from './package.json' with { type: 'json' };
import { readFileSync } from 'node:fs';
import * as v from 'valibot';
import { ReceiptKeySchema } from './src/shared/plusAccess';


const isDev = process.env.__DEV__ === 'true';
const identityEnv = loadEnv(isDev ? 'development' : 'production', import.meta.dirname, 'LATERFEED_');
const devPlus = identityEnv.LATERFEED_DEV_PLUS === 'true';
if (devPlus && !isDev) throw new Error('LATERFEED_DEV_PLUS is only available in development builds');

const renewalWindow = identityEnv.LATERFEED_SESSION_RENEWAL_WINDOW_MINUTES;
const renewalWindowMinutes = renewalWindow ? Number(renewalWindow) : null;
if (renewalWindowMinutes !== null && (!/^\d+$/.test(renewalWindow) || renewalWindowMinutes < 1
  || !Number.isSafeInteger(renewalWindowMinutes * 60_000))) {
  throw new Error('LATERFEED_SESSION_RENEWAL_WINDOW_MINUTES must be positive whole minutes representable in milliseconds');
}

// Explicit opt-in for the development/testing identity server; no production default.
const identityOrigin = devPlus ? null : identityEnv.LATERFEED_API_ORIGIN || null;
const receiptKeyPath = devPlus ? undefined : identityEnv.LATERFEED_RECEIPT_PUBLIC_JWK;
// Explicit public-only dev trust. Never load a signing private key into a client build.
const receiptKey = receiptKeyPath ? v.parse(ReceiptKeySchema, JSON.parse(readFileSync(receiptKeyPath, 'utf8'))) : null;
if (identityOrigin) {
  const url = new URL(identityOrigin);
  if (url.protocol !== 'https:' || url.origin !== identityOrigin) {
    throw new Error('LATERFEED_API_ORIGIN must be an HTTPS origin without a path or trailing slash');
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
  define: {
    __DEV__: JSON.stringify(isDev),
    __LATERFEED_DEV_PLUS__: JSON.stringify(devPlus),
    __LATERFEED_API_ORIGIN__: JSON.stringify(identityOrigin),
    __LATERFEED_RECEIPT_KEY__: JSON.stringify(receiptKey),
    'import.meta.env.LATERFEED_SESSION_RENEWAL_WINDOW_MINUTES': JSON.stringify(renewalWindowMinutes),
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
