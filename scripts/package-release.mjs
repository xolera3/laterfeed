import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadEnv } from 'vite';
import chromeManifest from '../manifest.chrome.json' with { type: 'json' };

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
  if (!manifest.permissions?.includes('identity')) {
    fail(`${dirName}/manifest.json is missing the identity permission for live Plus. Rebuild before packaging.`);
  }
  if (expectedOrigin && !manifest.host_permissions?.includes(`${expectedOrigin}/*`)) {
    fail(`${dirName}/manifest.json does not grant access to the ${testing ? 'testing' : 'production'} API configured for this packaging run. Rebuild before packaging.`);
  }
  if (browser === 'chrome' && !manifest.background?.service_worker) {
    fail(`${dirName}/manifest.json is missing Chrome background.service_worker.`);
  }
  if (browser === 'chrome' && manifest.key !== chromeManifest.key) {
    fail(`${dirName}/manifest.json has the wrong Chrome Web Store public key. Rebuild before packaging.`);
  }
  if (browser === 'firefox' && !manifest.browser_specific_settings?.gecko?.id) {
    fail(`${dirName}/manifest.json is missing Firefox browser_specific_settings.gecko.id.`);
  }
  if (browser === 'firefox') {
    const gecko = manifest.browser_specific_settings.gecko;
    if (gecko.strict_min_version !== '140.0') {
      fail(`${dirName}/manifest.json must require Firefox 140.0 or later for built-in data collection consent.`);
    }
    if (!Array.isArray(gecko.data_collection_permissions?.required)
      || gecko.data_collection_permissions.required.length === 0
      || gecko.data_collection_permissions.required.includes('none')) {
      fail(`${dirName}/manifest.json must declare the required Firefox data collection categories.`);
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

function packTrackedSource(filename) {
  const outputPath = resolve(releaseDir, filename);
  execFileSync(
    'git',
    ['archive', '--format=zip', `--output=${outputPath}`, 'HEAD'],
    { cwd: rootDir, stdio: 'inherit' },
  );
}

const { tag, chromeOnly, testing } = parseArgs(process.argv.slice(2));
const modeEnv = loadEnv(testing ? 'testing' : 'production', rootDir, 'LATERFEED_');
if (!testing && (!modeEnv.LATERFEED_API_ORIGIN || !modeEnv.LATERFEED_RECEIPT_PUBLIC_JWK)) {
  fail('Configure LATERFEED_API_ORIGIN and LATERFEED_RECEIPT_PUBLIC_JWK in .env.production.local or the release environment before packaging.');
}
const expectedOrigin = modeEnv.LATERFEED_API_ORIGIN || null;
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
  const sourceZip = `${archivePrefix}-firefox-source.zip`;
  packExtension(firefoxDist, firefoxZip);
  packTrackedSource(sourceZip);
  console.log(`  - ${firefoxZip}`);
  console.log(`  - ${sourceZip}`);
}
