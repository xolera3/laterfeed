// @vitest-environment node
import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';

const run = promisify(execFile);
const script = `
  import { runnerImport } from 'vite';
  try {
    const { module } = await runnerImport('./vite.config.base.ts', { configFile: false });
    console.log(JSON.stringify({ define: module.default.define, manifest: module.baseManifest }));
  } catch (error) {
    console.log(JSON.stringify({ error: error.message }));
  }
`;

async function config(dev: boolean, plus: string, origin = '', renewalWindow = '') {
  const { stdout } = await run(process.execPath, ['--input-type=module', '-e', script], {
    cwd: resolve(import.meta.dirname, '../..'),
    env: { ...process.env, __DEV__: String(dev), LATERFEED_DEV_PLUS: plus, LATERFEED_SESSION_RENEWAL_WINDOW_MINUTES: renewalWindow,
      LATERFEED_API_ORIGIN: plus === 'true' && dev ? 'unused-invalid-origin' : origin,
      LATERFEED_RECEIPT_PUBLIC_JWK: plus === 'true' && dev ? 'unused-missing-key.json' : '' },
  });
  const result: unknown = JSON.parse(stdout.trim());
  return result;
}

describe('development Plus build configuration', () => {
  it('enables local access without requiring configured API origin or receipt key', async () => {
    expect(await config(true, 'true')).toMatchObject({ define: {
      __LATERFEED_DEV_PLUS__: 'true', __LATERFEED_API_ORIGIN__: 'null', __LATERFEED_RECEIPT_KEY__: 'null',
    } });
  });

  it.each([true, false])('keeps ordinary access when the flag is off (development: %s)', async dev => {
    expect(await config(dev, 'false')).toMatchObject({ define: { __LATERFEED_DEV_PLUS__: 'false' } });
  });

  it('rejects an explicitly enabled development grant in a production build', async () => {
    expect(await config(false, 'true')).toEqual({ error: 'LATERFEED_DEV_PLUS is only available in development builds' });
  });
});

describe('session renewal build configuration', () => {
  it.each([true, false])('passes the minute override to the worker (development: %s)', async dev => {
    expect(await config(dev, 'false', '', '2')).toMatchObject({ define: { 'import.meta.env.LATERFEED_SESSION_RENEWAL_WINDOW_MINUTES': '2' } });
  });

  it('rejects an invalid renewal window', async () => {
    expect(await config(false, 'false', '', '2.5')).toEqual({ error: 'LATERFEED_SESSION_RENEWAL_WINDOW_MINUTES must be positive whole minutes representable in milliseconds' });
    expect(await config(false, 'false', '', '150119987580')).toEqual({ error: 'LATERFEED_SESSION_RENEWAL_WINDOW_MINUTES must be positive whole minutes representable in milliseconds' });
  });

  it('accepts a window longer than 90 days', async () => {
    expect(await config(false, 'false', '', '129601')).toMatchObject({ define: { 'import.meta.env.LATERFEED_SESSION_RENEWAL_WINDOW_MINUTES': '129601' } });
  });
});

describe('payment return navigation', () => {
  it.each([true, false])('exposes only the options entrypoint to the API and observed Creem origin (development: %s)', async dev => {
    expect(await config(dev, 'false', 'https://api.example.test')).toMatchObject({
      manifest: { web_accessible_resources: [
        { resources: ['icon-128.png', 'icon-32.png'], matches: ['https://www.youtube.com/*'] },
        { resources: ['src/pages/options/index.html'], matches: ['https://api.example.test/*', 'https://www.creem.io/*'] },
      ] },
    });
  });

  it('keeps the options entrypoint private in an unconfigured build', async () => {
    expect(await config(false, 'false')).toMatchObject({
      manifest: { web_accessible_resources: [
        { resources: ['icon-128.png', 'icon-32.png'], matches: ['https://www.youtube.com/*'] },
      ] },
    });
  });
});
