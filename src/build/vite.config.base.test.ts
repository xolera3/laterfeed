// @vitest-environment node
import { execFile } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, relative, resolve } from 'node:path';
import { promisify } from 'node:util';
import { Script } from 'node:vm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import chromeManifest from '../../manifest.chrome.json';
import firefoxManifest from '../../manifest.firefox.json';
import vectors from '../shared/fixtures/access-vectors.json';
import { MAIN_WORLD_READY_EVENT, SESSION_INFO_EVENT } from '../shared/bridge';

const run = promisify(execFile);
const root = resolve(import.meta.dirname, '../..');
const script = `
  import { relative } from 'node:path';
  import { resolveConfig } from 'vite';
  const [configFile, mode] = process.argv.slice(1);
  try {
    const { define, build, plugins } = await resolveConfig({ configFile, mode: mode || undefined, logLevel: 'silent' }, 'build', 'production', 'production');
    const crx = plugins.find(plugin => plugin.api?.crx?.options)?.api.crx.options;
    const { manifest } = crx;
    const trust = JSON.parse(define.__LATERFEED_RECEIPT_TRUST__);
    console.log(JSON.stringify({
      define, trust, manifest,
      standaloneFiles: crx.contentScripts?.standaloneFiles ?? [],
      minify: !!build.minify, sourcemap: build.sourcemap,
      outDir: relative(process.cwd(), build.outDir),
    }));
  } catch (error) {
    console.log(JSON.stringify({ error: error.message }));
  }
`;

const devOrigin = 'https://dev.example.test';
const productionOrigin = 'https://api.example.test';
const invalidKey = { ...vectors.publicJwk, x: 'A'.repeat(43) };
const rotatedKey = {
  ...generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey.export({ format: 'jwk' }),
  kid: 'rotation-next-key',
};
let tempDir: string;
let validJwk: string;
let rotatedJwk: string;
let invalidJwk: string;

beforeAll(() => {
  tempDir = mkdtempSync(resolve(tmpdir(), 'laterfeed-build-'));
  for (const file of [
    'vite.config.base.ts', 'vite.config.chrome.ts', 'vite.config.firefox.ts',
    'manifest.json', 'manifest.chrome.json', 'manifest.firefox.json', 'package.json', 'tsconfig.json', 'src/shared/plusAccess.ts',
  ]) {
    const target = resolve(tempDir, file);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(resolve(root, file), target);
  }
  symlinkSync(resolve(root, 'node_modules'), resolve(tempDir, 'node_modules'), 'junction');
  validJwk = resolve(tempDir, 'public.jwk.json');
  rotatedJwk = resolve(tempDir, 'rotated.jwk.json');
  invalidJwk = resolve(tempDir, 'invalid.jwk.json');
  writeFileSync(validJwk, JSON.stringify(vectors.publicJwk));
  writeFileSync(rotatedJwk, JSON.stringify(rotatedKey));
  writeFileSync(invalidJwk, JSON.stringify(invalidKey));
});

afterAll(() => {
  if (!tempDir) return;
  const dependencyLink = resolve(tempDir, 'node_modules');
  if (existsSync(dependencyLink)) unlinkSync(dependencyLink);
  rmSync(tempDir, { recursive: true, force: true });
});

async function config({
  mode = '', browser = 'chrome', devPlus = false, apiOrigin = devOrigin, keyPath = validJwk,
}: {
  mode?: string; browser?: 'chrome' | 'firefox'; devPlus?: boolean; apiOrigin?: string; keyPath?: string;
} = {}) {
  const { stdout } = await run(process.execPath, ['--input-type=module', '-e', script, `./vite.config.${browser}.ts`, mode], {
    cwd: tempDir,
    env: { ...process.env, LATERFEED_DEV_PLUS: String(devPlus),
      LATERFEED_API_ORIGIN: apiOrigin, LATERFEED_RECEIPT_PUBLIC_JWK: keyPath },
  });
  const result: unknown = JSON.parse(stdout.trim());
  return result;
}

describe('extension build modes', () => {
  it('enables local Plus in development and ignores the API configuration', async () => {
    expect(await config({ mode: 'development', devPlus: true, apiOrigin: 'invalid-origin', keyPath: invalidJwk })).toMatchObject({
      define: { __DEV__: 'true', __LATERFEED_DEV_PLUS__: 'true', __LATERFEED_API_ORIGIN__: 'null', __LATERFEED_RECEIPT_TRUST__: 'null' },
      manifest: {
        permissions: expect.arrayContaining(['storage', 'unlimitedStorage', 'alarms', 'cookies', 'identity']),
        host_permissions: ['https://www.youtube.com/*'],
      },
      sourcemap: true, minify: false,
    });
  });

  it.each(['production', 'testing'])('rejects local Plus in %s', async mode => {
    expect(await config({ mode, devPlus: true })).toEqual({ error: 'LATERFEED_DEV_PLUS is only available in development builds' });
  });

  it('rejects unsupported modes', async () => {
    expect(await config({ mode: 'staging' })).toEqual({ error: 'Extension build mode must be development, testing or production' });
  });
});

describe('live Plus build configuration', () => {
  it('requires a configured API origin', async () => {
    expect(await config({ mode: 'testing', apiOrigin: '' })).toEqual({
      error: 'LATERFEED_API_ORIGIN is required for builds with live Plus',
    });
  });

  it('rejects an API URL with a path', async () => {
    expect(await config({ mode: 'testing', apiOrigin: `${devOrigin}/v1` })).toEqual({
      error: 'LATERFEED_API_ORIGIN must be an HTTPS origin without a path or trailing slash',
    });
  });

  it('requires a public key for QA', async () => {
    expect(await config({ mode: 'testing', keyPath: '' })).toEqual({
      error: 'LATERFEED_RECEIPT_PUBLIC_JWK is required for builds with live Plus',
    });
  });

  it('rejects a malformed key file', async () => {
    expect(await config({ mode: 'production', keyPath: invalidJwk })).toEqual({
      error: 'LATERFEED_RECEIPT_PUBLIC_JWK entry 1 must be a readable public P-256 JWK file',
    });
  });

  it('rejects duplicate key IDs', async () => {
    expect(await config({ mode: 'production', keyPath: [validJwk, validJwk].join(delimiter) })).toEqual({
      error: 'LATERFEED_RECEIPT_PUBLIC_JWK must contain unique key IDs',
    });
  });

  it('embeds multiple public keys in order for production rotation while enforcing production claims', async () => {
    const result = await config({
      mode: 'production',
      apiOrigin: productionOrigin,
      keyPath: [relative(tempDir, validJwk), rotatedJwk].join(delimiter),
    });
    expect(result).toMatchObject({
      define: { __LATERFEED_API_ORIGIN__: JSON.stringify(productionOrigin) },
      trust: { allowDevelopmentReceipts: false, keys: [vectors.publicJwk, rotatedKey] },
    });
  });

  it.each([
    { browser: 'chrome', mode: '', outDir: 'dist_chrome' },
    { browser: 'firefox', mode: '', outDir: 'dist_firefox' },
    { browser: 'chrome', mode: 'testing', outDir: 'dist_testing/chrome' },
    { browser: 'firefox', mode: 'testing', outDir: 'dist_testing/firefox' },
    { browser: 'chrome', mode: 'development', outDir: 'dist_chrome' },
    { browser: 'firefox', mode: 'development', outDir: 'dist_firefox' },
  ] as const)('configures $browser for the production API (mode: "$mode")', async ({ browser, mode, outDir }) => {
    const isDev = mode === 'development';
    expect(await config({
      browser, mode, apiOrigin: productionOrigin, keyPath: relative(tempDir, validJwk),
    })).toMatchObject({
      define: {
        __DEV__: String(isDev), __LATERFEED_DEV_PLUS__: 'false', __LATERFEED_API_ORIGIN__: JSON.stringify(productionOrigin),
      },
      trust: { allowDevelopmentReceipts: mode !== '', keys: [vectors.publicJwk] },
      manifest: {
        permissions: expect.arrayContaining(['storage', 'unlimitedStorage', 'alarms', 'cookies', 'identity']),
        host_permissions: expect.arrayContaining(['https://www.youtube.com/*', `${productionOrigin}/*`]),
        web_accessible_resources: [
          { resources: ['src/pages/options/index.html'], matches: [`${productionOrigin}/*`, 'https://www.creem.io/*'] },
        ],
      },
      standaloneFiles: ['src/pages/content/content.ts'],
      minify: !isDev, sourcemap: isDev, outDir: relative(tempDir, resolve(tempDir, outDir)),
    });
  });

  it('produces isolated Chrome and Firefox manifests while preserving shared permissions', async () => {
    const chrome = await config({ browser: 'chrome', mode: 'production', apiOrigin: productionOrigin, keyPath: validJwk }) as {
      manifest: Record<string, unknown>;
    };
    const firefox = await config({ browser: 'firefox', mode: 'production', apiOrigin: productionOrigin, keyPath: validJwk }) as {
      manifest: Record<string, unknown>;
    };
    const firefoxDevPlus = await config({ browser: 'firefox', mode: 'development', devPlus: true }) as {
      manifest: { permissions: string[] };
    };

    expect(chrome.manifest).toMatchObject(chromeManifest);
    expect(chrome.manifest.incognito).toBe('not_allowed');
    expect(chrome.manifest.permissions).not.toContain('declarativeNetRequestWithHostAccess');
    expect(chrome.manifest).not.toHaveProperty('browser_specific_settings');
    expect(chrome.manifest).not.toHaveProperty('declarative_net_request');

    expect(firefox.manifest).toMatchObject({
      ...firefoxManifest,
      incognito: 'not_allowed',
      permissions: expect.arrayContaining([
        'storage', 'unlimitedStorage', 'alarms', 'cookies', 'identity', ...firefoxManifest.permissions,
      ]),
    });
    expect(firefox.manifest).not.toHaveProperty('key');
    expect(firefox.manifest).not.toHaveProperty('minimum_chrome_version');
    expect(firefox.manifest.background).not.toHaveProperty('service_worker');

    expect(firefoxDevPlus.manifest.permissions).toEqual(
      expect.arrayContaining(['storage', 'unlimitedStorage', 'alarms', 'cookies', 'identity', ...firefoxManifest.permissions]),
    );

    const rules: unknown = JSON.parse(readFileSync(resolve(root, 'rules/youtube-origin-fix.json'), 'utf8'));
    expect(rules).toEqual([
      {
        id: 1,
        priority: 1,
        condition: { urlFilter: '||www.youtube.com/youtubei/', resourceTypes: ['xmlhttprequest'] },
        action: { type: 'modifyHeaders', requestHeaders: [{ header: 'Origin', operation: 'set', value: 'https://www.youtube.com' }] },
      },
    ]);
  });
});

it.concurrent.each(['chrome', 'firefox'])('starts the MAIN script declared by the %s testing build', async browser => {
  const outDir = resolve(tempDir, `testing-${browser}`);
  await run(process.execPath, [
    'node_modules/vite/bin/vite.js', 'build', '--config', `vite.config.${browser}.ts`,
    '--mode', 'testing', '--outDir', outDir, '--logLevel', 'error',
  ], {
    cwd: root,
    env: { ...process.env, LATERFEED_DEV_PLUS: 'false',
      LATERFEED_API_ORIGIN: devOrigin, LATERFEED_RECEIPT_PUBLIC_JWK: validJwk },
  });

  const manifest: { content_scripts: { world?: string; run_at: string; js: string[] }[] } =
    JSON.parse(readFileSync(resolve(outDir, 'manifest.json'), 'utf8'));
  const main = manifest.content_scripts.find(entry => entry.world === 'MAIN');
  expect(main?.run_at).toBe('document_start');
  expect(main?.js).toHaveLength(1);
  const entry = main?.js[0];
  if (!entry) throw new Error('Missing MAIN content script');

  const document = Object.assign(new EventTarget(), { readyState: 'loading', documentElement: { dataset: {} } });
  const config = new Map<string, unknown>();
  const window = Object.assign(new EventTarget(), { ytcfg: config });
  const events: string[] = [];
  const sessions: unknown[] = [];
  document.addEventListener(MAIN_WORLD_READY_EVENT, event => events.push(event.type));
  document.addEventListener(SESSION_INFO_EVENT, event => {
    if (event instanceof CustomEvent) sessions.push(JSON.parse(event.detail));
  });

  const filename = resolve(outDir, entry);
  new Script(readFileSync(filename, 'utf8'), { filename }).runInNewContext({ window, document, AbortController, CustomEvent });
  expect(events).toEqual([MAIN_WORLD_READY_EVENT]);
  expect(document.documentElement.dataset).toEqual({ ytwlMainReady: 'true' });

  config.set('SESSION_INDEX', '0');
  config.set('DATASYNC_ID', '123456789||');
  document.dispatchEvent(new Event('DOMContentLoaded'));
  expect(sessions).toEqual([{ sessionIndex: 0, dataSyncId: '123456789||', routingReady: true }]);
}, 20_000);
