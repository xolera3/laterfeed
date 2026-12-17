import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { delimiter as pathDelimiter, resolve } from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib';
import { loadEnv } from 'vite';
import chromeManifest from '../manifest.chrome.json' with { type: 'json' };
import firefoxManifest from '../manifest.firefox.json' with { type: 'json' };

const rootDir = resolve(import.meta.dirname, '..');
const webExtBin = resolve(rootDir, 'node_modules/web-ext/bin/web-ext.js');

const NUMERIC_VERSION_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const TAG_RE = /^v(\d+\.\d+\.\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;

function parseArgs(argv) {
  let tag = null;
  let chromeOnly = false;
  let testing = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--tag') {
      tag = argv[++i] ?? null;
      if (!tag) fail('--tag requires a value (for example: --tag v1.0.0)');
    } else if (arg === '--chrome-only') {
      chromeOnly = true;
    } else if (arg === '--testing') {
      testing = true;
    } else {
      fail(`Unknown argument: ${arg}`);
    }
  }
  return { tag, chromeOnly, testing };
}

function fail(message) {
  console.error(`Release packaging error: ${message}`);
  process.exit(1);
}

function validateStoreVersion(version) {
  const match = NUMERIC_VERSION_RE.exec(version);
  if (!match) {
    fail(`package.json version "${version}" must be strict numeric MAJOR.MINOR.PATCH for Chrome Web Store and Firefox AMO.`);
  }
  for (const part of match.slice(1)) {
    const num = Number(part);
    if (!Number.isInteger(num) || num < 0 || num > 65535) {
      fail(`package.json version "${version}" has a segment outside Chrome's 0..65535 range.`);
    }
  }
}

function findSourceMaps(dir, relBase = '') {
  const maps = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const relPath = relBase ? `${relBase}/${entry.name}` : entry.name;
    const fullPath = resolve(dir, entry.name);
    if (entry.isDirectory()) {
      maps.push(...findSourceMaps(fullPath, relPath));
    } else if (entry.name.endsWith('.map')) {
      maps.push(relPath);
    }
  }
  return maps;
}

function assertDistFilesExist(dirPath, dirName, label, paths) {
  for (const relPath of paths) {
    if (!existsSync(resolve(dirPath, relPath))) {
      fail(`${dirName}/manifest.json references missing ${label} "${relPath}". Rebuild before packaging.`);
    }
  }
}

function validateDist(dirName, expectedVersion, browser, { testing, expectedOrigin }) {
  const dirPath = resolve(rootDir, dirName);
  const manifestPath = resolve(dirPath, 'manifest.json');
  if (!existsSync(manifestPath)) {
    fail(`Missing ${dirName}/manifest.json. Run "yarn build:${browser}${testing ? ' --mode testing' : ''}" before packaging.`);
  }

  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  if (manifest.version !== expectedVersion) {
    fail(`${dirName}/manifest.json version "${manifest.version}" does not match package.json version "${expectedVersion}".`);
  }
  for (const permission of ['storage', 'unlimitedStorage', 'alarms', 'cookies', 'identity']) {
    if (!manifest.permissions?.includes(permission)) {
      fail(`${dirName}/manifest.json is missing the ${permission} permission. Rebuild before packaging.`);
    }
  }
  if (!manifest.host_permissions?.includes('https://www.youtube.com/*')) {
    fail(`${dirName}/manifest.json is missing the YouTube host permission. Rebuild before packaging.`);
  }
  if (!manifest.host_permissions?.includes(`${expectedOrigin}/*`)) {
    fail(`${dirName}/manifest.json does not grant access to the ${testing ? 'testing' : 'production'} API configured for this packaging run. Rebuild before packaging.`);
  }
  const optionsResource = manifest.web_accessible_resources?.find(entry =>
    entry.resources?.includes('src/pages/options/index.html'));
  if (!optionsResource?.matches?.includes(`${expectedOrigin}/*`)
    || !optionsResource.matches.includes('https://www.creem.io/*')) {
    fail(`${dirName}/manifest.json must expose src/pages/options/index.html to ${expectedOrigin}/* and https://www.creem.io/* for payment return.`);
  }

  const contentScripts = manifest.content_scripts ?? [];
  if (contentScripts.length < 2) {
    fail(`${dirName}/manifest.json is missing expected content_scripts entries.`);
  }
  for (const entry of contentScripts) {
    if (!Array.isArray(entry.js) || entry.js.length === 0) {
      fail(`${dirName}/manifest.json contains a content_scripts entry without any JS files.`);
    }
    assertDistFilesExist(dirPath, dirName, 'content script', entry.js);
    if (entry.js.some(file => file.includes('content.ts-loader'))) {
      fail(`${dirName}/manifest.json must bundle content.ts as a standalone IIFE without a dynamic loader.`);
    }
  }

  if (manifest.background?.type !== 'module') {
    fail(`${dirName}/manifest.json must set background.type to "module" for the ES-module loader.`);
  }

  if (browser === 'chrome') {
    if (!manifest.background?.service_worker) {
      fail(`${dirName}/manifest.json is missing Chrome background.service_worker.`);
    }
    assertDistFilesExist(dirPath, dirName, 'background service worker', [manifest.background.service_worker]);
    if (manifest.key !== chromeManifest.key) {
      fail(`${dirName}/manifest.json has the wrong Chrome Web Store public key. Rebuild before packaging.`);
    }
    if (manifest.minimum_chrome_version !== chromeManifest.minimum_chrome_version) {
      fail(`${dirName}/manifest.json has the wrong minimum_chrome_version. Rebuild before packaging.`);
    }
    if (manifest.browser_specific_settings || manifest.declarative_net_request) {
      fail(`${dirName}/manifest.json must not include Firefox-specific keys.`);
    }
  }

  if (browser === 'firefox') {
    const expectedGecko = firefoxManifest.browser_specific_settings.gecko;
    const gecko = manifest.browser_specific_settings?.gecko;
    if (gecko?.id !== expectedGecko.id) {
      fail(`${dirName}/manifest.json has the wrong Firefox browser_specific_settings.gecko.id.`);
    }
    if (gecko.strict_min_version !== expectedGecko.strict_min_version) {
      fail(`${dirName}/manifest.json must require Firefox ${expectedGecko.strict_min_version} or later for built-in data collection consent.`);
    }
    if (!Array.isArray(gecko.data_collection_permissions?.required)
      || gecko.data_collection_permissions.required.length === 0
      || gecko.data_collection_permissions.required.includes('none')) {
      fail(`${dirName}/manifest.json must declare the required Firefox data collection categories.`);
    }
    if (!manifest.permissions?.includes('declarativeNetRequestWithHostAccess')) {
      fail(`${dirName}/manifest.json is missing Firefox declarativeNetRequestWithHostAccess permission.`);
    }
    if (!Array.isArray(manifest.background?.scripts) || manifest.background.scripts.length === 0) {
      fail(`${dirName}/manifest.json is missing Firefox background.scripts.`);
    }
    assertDistFilesExist(dirPath, dirName, 'background script', manifest.background.scripts);
    const expectedRule = firefoxManifest.declarative_net_request.rule_resources[0];
    const rules = manifest.declarative_net_request?.rule_resources ?? [];
    if (!rules.some(rule => rule.id === expectedRule.id && rule.enabled && rule.path === expectedRule.path)) {
      fail(`${dirName}/manifest.json is missing enabled ${expectedRule.id} declarative_net_request rule.`);
    }
    assertDistFilesExist(dirPath, dirName, 'DNR rule file', rules.map(rule => rule.path));
    if (manifest.key || manifest.minimum_chrome_version || manifest.background?.service_worker) {
      fail(`${dirName}/manifest.json must not include Chrome-specific keys.`);
    }
  }

  const maps = findSourceMaps(dirPath);
  if (maps.length > 0) {
    fail(`${dirName} contains sourcemap files (${maps.slice(0, 3).join(', ')}). Rebuild in ${testing ? 'testing' : 'production'} mode first.`);
  }
}

function packExtension(sourceDir, filename) {
  execFileSync(
    process.execPath,
    [
      webExtBin,
      'build',
      '--no-config-discovery',
      '--source-dir',
      resolve(rootDir, sourceDir),
      '--artifacts-dir',
      releaseDir,
      '--filename',
      filename,
      '--overwrite-dest',
      '--ignore-files',
      '**/*.map',
    ],
    { cwd: rootDir, stdio: 'inherit' },
  );
}

const EOCD_SIGNATURE = 0x06054b50;
const LOCAL_FILE_SIGNATURE = 0x04034b50;
const CENTRAL_DIR_SIGNATURE = 0x02014b50;
const UNIX_REGULAR_FILE_ATTR = (0o100644 << 16) >>> 0;

function toDosTimestamp(date) {
  const year = Math.max(1980, date.getUTCFullYear());
  const dosTime =
    ((date.getUTCHours() & 0x1f) << 11)
    | ((date.getUTCMinutes() & 0x3f) << 5)
    | ((date.getUTCSeconds() >> 1) & 0x1f);
  const dosDate =
    (((year - 1980) & 0x7f) << 9)
    | (((date.getUTCMonth() + 1) & 0x0f) << 5)
    | (date.getUTCDate() & 0x1f);
  return { dosTime, dosDate };
}

function appendFilesToZip(zipBuffer, entries) {
  const minPos = Math.max(0, zipBuffer.length - 22 - 0xffff);
  let eocdPos = -1;
  for (let pos = zipBuffer.length - 22; pos >= minPos; pos--) {
    if (zipBuffer.readUInt32LE(pos) === EOCD_SIGNATURE) {
      const commentLen = zipBuffer.readUInt16LE(pos + 20);
      if (pos + 22 + commentLen === zipBuffer.length) {
        eocdPos = pos;
        break;
      }
    }
  }
  if (eocdPos === -1) {
    fail('Could not parse git archive ZIP end-of-central-directory header.');
  }

  const diskNumber = zipBuffer.readUInt16LE(eocdPos + 4);
  const cdDisk = zipBuffer.readUInt16LE(eocdPos + 6);
  const diskEntries = zipBuffer.readUInt16LE(eocdPos + 8);
  const totalEntries = zipBuffer.readUInt16LE(eocdPos + 10);
  const cdSize = zipBuffer.readUInt32LE(eocdPos + 12);
  const cdOffset = zipBuffer.readUInt32LE(eocdPos + 16);
  const comment = zipBuffer.subarray(eocdPos + 22);

  if (
    diskNumber !== 0
    || cdDisk !== 0
    || diskEntries !== totalEntries
    || totalEntries === 0xffff
    || cdSize === 0xffffffff
    || cdOffset === 0xffffffff
    || cdOffset + cdSize !== eocdPos
  ) {
    fail('Unsupported git archive ZIP layout when appending AMO build files.');
  }

  const localData = zipBuffer.subarray(0, cdOffset);
  const existingCd = zipBuffer.subarray(cdOffset, cdOffset + cdSize);
  const newLocalChunks = [];
  const newCdChunks = [];
  let currentOffset = cdOffset;
  const { dosTime, dosDate } = toDosTimestamp(new Date());

  for (const { name, content } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const rawBuf = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
    const deflated = deflateRawSync(rawBuf);
    const useDeflate = deflated.length < rawBuf.length;
    const method = useDeflate ? 8 : 0;
    const payload = useDeflate ? deflated : rawBuf;
    const checksum = crc32(rawBuf) >>> 0;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(LOCAL_FILE_SIGNATURE, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(payload.length, 18);
    localHeader.writeUInt32LE(rawBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    const cdHeader = Buffer.alloc(46);
    cdHeader.writeUInt32LE(CENTRAL_DIR_SIGNATURE, 0);
    cdHeader.writeUInt16LE(0x031e, 4);
    cdHeader.writeUInt16LE(20, 6);
    cdHeader.writeUInt16LE(0x0800, 8);
    cdHeader.writeUInt16LE(method, 10);
    cdHeader.writeUInt16LE(dosTime, 12);
    cdHeader.writeUInt16LE(dosDate, 14);
    cdHeader.writeUInt32LE(checksum, 16);
    cdHeader.writeUInt32LE(payload.length, 20);
    cdHeader.writeUInt32LE(rawBuf.length, 24);
    cdHeader.writeUInt16LE(nameBuf.length, 28);
    cdHeader.writeUInt16LE(0, 30);
    cdHeader.writeUInt16LE(0, 32);
    cdHeader.writeUInt16LE(0, 34);
    cdHeader.writeUInt16LE(0, 36);
    cdHeader.writeUInt32LE(UNIX_REGULAR_FILE_ATTR, 38);
    cdHeader.writeUInt32LE(currentOffset, 42);

    newLocalChunks.push(localHeader, nameBuf, payload);
    newCdChunks.push(cdHeader, nameBuf);
    currentOffset += localHeader.length + nameBuf.length + payload.length;
  }

  const nextTotalEntries = totalEntries + entries.length;
  const addedCdSize = newCdChunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const nextCdSize = cdSize + addedCdSize;
  const newEocd = Buffer.alloc(22);
  newEocd.writeUInt32LE(EOCD_SIGNATURE, 0);
  newEocd.writeUInt16LE(0, 4);
  newEocd.writeUInt16LE(0, 6);
  newEocd.writeUInt16LE(nextTotalEntries, 8);
  newEocd.writeUInt16LE(nextTotalEntries, 10);
  newEocd.writeUInt32LE(nextCdSize, 12);
  newEocd.writeUInt32LE(currentOffset, 16);
  newEocd.writeUInt16LE(comment.length, 20);

  return Buffer.concat([localData, ...newLocalChunks, existingCd, ...newCdChunks, newEocd, comment]);
}

function readPublicJwk(jwkSpec) {
  const paths = jwkSpec.split(pathDelimiter).filter(Boolean);
  if (paths.length !== 1) {
    fail('AMO source packaging expects a single public JWK path in LATERFEED_RECEIPT_PUBLIC_JWK.');
  }
  const jwkRaw = readFileSync(resolve(rootDir, paths[0]), 'utf8');
  let parsed;
  try {
    parsed = JSON.parse(jwkRaw);
  } catch {
    fail(`LATERFEED_RECEIPT_PUBLIC_JWK "${paths[0]}" is not valid JSON.`);
  }
  if (!parsed || typeof parsed !== 'object' || 'd' in parsed) {
    fail('LATERFEED_RECEIPT_PUBLIC_JWK must be a public JWK without private key material ("d").');
  }
  return jwkRaw.endsWith('\n') ? jwkRaw : `${jwkRaw}\n`;
}

function buildAmoReadme(version) {
  const commitHash = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: rootDir, encoding: 'utf8' }).trim();
  const nodeVersion = readFileSync(resolve(rootDir, '.nvmrc'), 'utf8').trim();
  let yarnVersion = '1.22.x';
  try {
    yarnVersion = execFileSync('yarn', ['--version'], {
      cwd: rootDir,
      shell: process.platform === 'win32',
      encoding: 'utf8',
    }).trim();
  } catch {
    // Fallback to documented Classic series if yarn binary is invoked outside PATH.
  }

  return [
    `# LaterFeed v${version} — Firefox AMO Source Build Instructions`,
    '',
    `- **Source commit:** \`${commitHash}\``,
    `- **Node.js:** \`${nodeVersion}\` (see \`.nvmrc\`)`,
    `- **Yarn Classic:** \`${yarnVersion}\``,
    '',
    '## Reproduce `dist_firefox/`',
    '',
    '```bash',
    'yarn install --frozen-lockfile',
    'yarn build:firefox',
    '```',
    '',
    'The required production build variables (`LATERFEED_API_ORIGIN` and `LATERFEED_RECEIPT_PUBLIC_JWK`) are pre-configured in `.env.production` pointing to the bundled public ES256 verification key at `amo-build/receipt-public.jwk.json`.',
    '',
    '## Notes on `web-ext lint` warnings',
    '',
    '- `UNSAFE_VAR_ASSIGNMENT` (`innerHTML`): comes from Svelte 5’s static template construction inside `svelte/src/internal/client/dom/reconciler.js`. Extension source code does not use `{@html}` or assign untrusted HTML.',
    '- `KEY_FIREFOX_ANDROID_UNSUPPORTED_BY_MIN_VERSION`: LaterFeed is desktop-only (no `gecko_android` key in `manifest.json`) with `strict_min_version: "140.0"` for Firefox desktop data-collection consent.',
    '',
  ].join('\n');
}

function packAmoSourceArchive(filename, version, apiOrigin, jwkSpec) {
  const outputPath = resolve(releaseDir, filename);
  const archiveBuf = execFileSync('git', ['archive', '--format=zip', 'HEAD'], {
    cwd: rootDir,
    maxBuffer: 64 * 1024 * 1024,
  });
  const jwkPath = 'amo-build/receipt-public.jwk.json';
  const envProduction = [
    `LATERFEED_API_ORIGIN=${apiOrigin}`,
    `LATERFEED_RECEIPT_PUBLIC_JWK=${jwkPath}`,
    '',
  ].join('\n');

  const combined = appendFilesToZip(archiveBuf, [
    { name: jwkPath, content: readPublicJwk(jwkSpec) },
    { name: '.env.production', content: envProduction },
    { name: 'README-AMO.md', content: buildAmoReadme(version) },
  ]);
  writeFileSync(outputPath, combined);
}

const { tag, chromeOnly, testing } = parseArgs(process.argv.slice(2));
const mode = testing ? 'testing' : 'production';
const modeEnv = loadEnv(mode, rootDir, 'LATERFEED_');
if (!modeEnv.LATERFEED_API_ORIGIN || !modeEnv.LATERFEED_RECEIPT_PUBLIC_JWK) {
  fail(`Configure LATERFEED_API_ORIGIN and LATERFEED_RECEIPT_PUBLIC_JWK in .env.${mode}.local or the environment before packaging.`);
}
const expectedOrigin = modeEnv.LATERFEED_API_ORIGIN;
const chromeDist = testing ? 'dist_testing/chrome' : 'dist_chrome';
const firefoxDist = testing ? 'dist_testing/firefox' : 'dist_firefox';
const releasePath = testing ? 'dist_testing/packages' : 'dist_release';
const releaseDir = resolve(rootDir, releasePath);

const pkg = JSON.parse(readFileSync(resolve(rootDir, 'package.json'), 'utf8'));
validateStoreVersion(pkg.version);

let artifactLabel = pkg.version;
if (tag !== null) {
  const tagMatch = TAG_RE.exec(tag);
  if (!tagMatch) {
    fail(`Release tag "${tag}" must match vMAJOR.MINOR.PATCH or vMAJOR.MINOR.PATCH-prerelease.`);
  }
  const [, tagBaseVersion] = tagMatch;
  if (tagBaseVersion !== pkg.version) {
    fail(`Release tag "${tag}" base version "${tagBaseVersion}" does not match package.json version "${pkg.version}".`);
  }
  artifactLabel = tag.slice(1);
}

validateDist(chromeDist, pkg.version, 'chrome', { testing, expectedOrigin });
if (!chromeOnly) {
  validateDist(firefoxDist, pkg.version, 'firefox', { testing, expectedOrigin });
  rmSync(releaseDir, { recursive: true, force: true });
}

mkdirSync(releaseDir, { recursive: true });

const archivePrefix = `laterfeed-v${artifactLabel}${testing ? '-testing' : ''}`;
const chromeZip = `${archivePrefix}-chrome.zip`;
packExtension(chromeDist, chromeZip);
console.log(`Packaged ${testing ? 'testing' : 'release'} artifacts in ${releasePath}/:`);
console.log(`  - ${chromeZip}`);
if (!chromeOnly) {
  const firefoxZip = `${archivePrefix}-firefox.zip`;
  const amoSourceZip = `${archivePrefix}-firefox-amo-source.zip`;
  packExtension(firefoxDist, firefoxZip);
  packAmoSourceArchive(amoSourceZip, pkg.version, expectedOrigin, modeEnv.LATERFEED_RECEIPT_PUBLIC_JWK);
  console.log(`  - ${firefoxZip}`);
  console.log(`  - ${amoSourceZip}`);
}
