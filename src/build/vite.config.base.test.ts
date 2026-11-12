// @vitest-environment node
import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';

const run = promisify(execFile);
const script = `
  import { loadConfigFromFile } from 'vite';
  try {
    const result = await loadConfigFromFile({ command: 'build', mode: process.env.__DEV__ === 'true' ? 'development' : 'production' }, 'vite.config.base.ts');
    console.log(JSON.stringify({ define: result.config.define }));
  } catch (error) {
    console.log(JSON.stringify({ error: error.message }));
  }
`;

async function config(dev: boolean, plus: string) {
  const { stdout } = await run(process.execPath, ['--input-type=module', '-e', script], {
    cwd: resolve(import.meta.dirname, '../..'),
    env: { ...process.env, __DEV__: String(dev), LATERFEED_DEV_PLUS: plus,
      LATERFEED_API_ORIGIN: plus === 'true' && dev ? 'unused-invalid-origin' : '',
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
