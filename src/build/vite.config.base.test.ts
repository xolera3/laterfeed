// @vitest-environment node
import { execFile } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, relative, resolve } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import vectors from '../shared/fixtures/access-vectors.json';

const run = promisify(execFile);
const root = resolve(import.meta.dirname, '../..');
const script = `
  import { relative } from 'node:path';
  import { resolveConfig } from 'vite';
  const [configFile, mode] = process.argv.slice(1);
  try {
    const { define, build, plugins } = await resolveConfig({ configFile, mode: mode || undefined, logLevel: 'silent' }, 'build', 'production', 'production');
    const { manifest } = plugins.find(plugin => plugin.api?.crx?.options).api.crx.options;
    const trust = JSON.parse(define.__LATERFEED_RECEIPT_TRUST__);
    console.log(JSON.stringify({ define, trust, manifest, minify: !!build.minify, sourcemap: build.sourcemap, outDir: relative(process.cwd(), build.outDir) }));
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
    'vite.config.base.ts', 'vite.config.chrome.ts', 'vite.config.firefox.ts', 'custom-vite-plugins.ts',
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
      manifest: { permissions: expect.not.arrayContaining(['identity']) },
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

  it('requires the development public key for QA', async () => {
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
      trust: { environment: 'production', keys: [vectors.publicJwk, rotatedKey] },
    });
  });

  it.each([
    { browser: 'chrome', mode: '', environment: 'production', outDir: 'dist_chrome' },
    { browser: 'firefox', mode: '', environment: 'production', outDir: 'dist_firefox' },
    { browser: 'chrome', mode: 'testing', environment: 'development', outDir: 'dist_testing/chrome' },
    { browser: 'firefox', mode: 'testing', environment: 'development', outDir: 'dist_testing/firefox' },
    { browser: 'chrome', mode: 'development', environment: 'development', outDir: 'dist_chrome' },
    { browser: 'firefox', mode: 'development', environment: 'development', outDir: 'dist_firefox' },
  ] as const)('embeds the configured trust for $browser (mode: "$mode")', async ({ browser, mode, environment, outDir }) => {
    const isDev = mode === 'development';
    const origin = environment === 'production' ? productionOrigin : devOrigin;
    const keys = [vectors.publicJwk];
    expect(await config({
      browser, mode, apiOrigin: origin, keyPath: relative(tempDir, validJwk),
    })).toMatchObject({
      define: {
        __DEV__: String(isDev), __LATERFEED_DEV_PLUS__: 'false', __LATERFEED_API_ORIGIN__: JSON.stringify(origin),
      },
      trust: { environment, keys },
      manifest: {
        permissions: expect.arrayContaining(['identity']),
        host_permissions: expect.arrayContaining([`${origin}/*`]),
        web_accessible_resources: [
          { resources: ['src/pages/options/index.html'], matches: [`${origin}/*`, 'https://www.creem.io/*'] },
        ],
      },
      minify: !isDev, sourcemap: isDev, outDir: relative(tempDir, resolve(tempDir, outDir)),
    });
  });
});
