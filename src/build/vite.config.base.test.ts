// @vitest-environment node
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import vectors from '../shared/fixtures/access-vectors.json';

const run = promisify(execFile);
const script = `
  import { resolveConfig, runnerImport } from 'vite';
  try {
    const config = await resolveConfig({ configFile: './vite.config.base.ts' }, 'build');
    const { module } = await runnerImport('./vite.config.base.ts', { configFile: false });
    console.log(JSON.stringify({ define: config.define, manifest: module.baseManifest }));
  } catch (error) {
    console.log(JSON.stringify({ error: error.message }));
  }
`;

const origin = 'https://api.example.test';
let tempDir: string;
let validJwk: string;
let invalidJwk: string;

beforeAll(() => {
  tempDir = mkdtempSync(resolve(tmpdir(), 'laterfeed-build-'));
  validJwk = resolve(tempDir, 'public.jwk.json');
  invalidJwk = resolve(tempDir, 'invalid.jwk.json');
  writeFileSync(validJwk, JSON.stringify(vectors.publicJwk));
  writeFileSync(invalidJwk, JSON.stringify({ ...vectors.publicJwk, x: 'invalid' }));
});

afterAll(() => {
  if (tempDir) rmSync(tempDir, { recursive: true, force: true });
});

async function config(dev: boolean, plus: boolean, apiOrigin: string, keyPath: string) {
  const { stdout } = await run(process.execPath, ['--input-type=module', '-e', script], {
    cwd: resolve(import.meta.dirname, '../..'),
    env: { ...process.env, __DEV__: String(dev), LATERFEED_DEV_PLUS: String(plus),
      LATERFEED_API_ORIGIN: apiOrigin, LATERFEED_RECEIPT_PUBLIC_JWK: keyPath },
  });
  const result: unknown = JSON.parse(stdout.trim());
  return result;
}

describe('development Plus build configuration', () => {
  it('enables local access without requiring configured API origin or receipt key', async () => {
    expect(await config(true, true, '', '')).toMatchObject({
      define: { __LATERFEED_DEV_PLUS__: 'true', __LATERFEED_API_ORIGIN__: 'null', __LATERFEED_RECEIPT_KEY__: 'null' },
      manifest: { web_accessible_resources: [{ resources: ['icon-128.png'], matches: ['https://www.youtube.com/*'] }] },
    });
  });

  it('ignores API configuration in local Plus mode', async () => {
    expect(await config(true, true, 'invalid-origin', invalidJwk)).toMatchObject({
      define: { __LATERFEED_API_ORIGIN__: 'null', __LATERFEED_RECEIPT_KEY__: 'null' },
    });
  });

  it('rejects an explicitly enabled development grant in a production build', async () => {
    expect(await config(false, true, '', '')).toEqual({ error: 'LATERFEED_DEV_PLUS is only available in development builds' });
  });
});

describe('live Plus build configuration', () => {
  it.each([true, false])('requires the origin and key (development: %s)', async dev => {
    expect(await config(dev, false, '', validJwk)).toEqual({
      error: 'LATERFEED_API_ORIGIN is required for builds with live Plus',
    });
    expect(await config(dev, false, origin, '')).toEqual({
      error: 'LATERFEED_RECEIPT_PUBLIC_JWK must point to a public JWK file for builds with live Plus',
    });
  });

  it('rejects an API URL with a path', async () => {
    expect(await config(false, false, `${origin}/v1`, validJwk)).toEqual({
      error: 'LATERFEED_API_ORIGIN must be an HTTPS origin without a path or trailing slash',
    });
  });

  it('rejects a JWK with invalid public coordinates', async () => {
    expect(await config(false, false, origin, invalidJwk)).toEqual({
      error: 'LATERFEED_RECEIPT_PUBLIC_JWK must point to a readable JSON file containing a public P-256 JWK',
    });
  });

  it.each([true, false])('embeds trust and exposes only the options entrypoint for payment return (development: %s)', async dev => {
    expect(await config(dev, false, origin, validJwk)).toMatchObject({
      define: {
        __LATERFEED_DEV_PLUS__: 'false', __LATERFEED_API_ORIGIN__: JSON.stringify(origin),
        __LATERFEED_RECEIPT_KEY__: expect.stringContaining(vectors.publicJwk.kid),
      },
      manifest: { web_accessible_resources: [
        { resources: ['icon-128.png'], matches: ['https://www.youtube.com/*'] },
        { resources: ['src/pages/options/index.html'], matches: ['https://api.example.test/*', 'https://www.creem.io/*'] },
      ] },
    });
  });
});
