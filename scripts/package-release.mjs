import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { delimiter as pathDelimiter, resolve } from 'node:path';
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

function readPublicJwkKids(spec) {
  return spec.split(pathDelimiter).filter(Boolean).map(relPath => {
    const jwk = JSON.parse(readFileSync(resolve(rootDir, relPath), 'utf8'));
    if (!jwk || typeof jwk !== 'object' || 'd' in jwk || typeof jwk.kid !== 'string') {
      fail(`JWK "${relPath}" must be a public verification key without private field "d".`);
    }
    return jwk.kid;
  });
}

function assertTrackedAmoConfig(expectedOrigin, expectedJwkSpec) {
  const trackedFiles = ['.env.production', 'config/receipt-public.jwk.json'];
  for (const file of trackedFiles) {
    try {
      execFileSync('git', ['ls-files', '--error-unmatch', file], { cwd: rootDir, stdio: 'ignore' });
    } catch {
      fail(`${file} must be committed to Git before packaging the AMO source archive.`);
    }
  }
  const dirty = execFileSync('git', ['status', '--porcelain', ...trackedFiles], {
    cwd: rootDir,
    encoding: 'utf8',
  }).trim();
  if (dirty) {
    fail(`Commit changes to ${trackedFiles.join(' and ')} before packaging so HEAD matches the build.`);
  }

  const committedEnv = readFileSync(resolve(rootDir, '.env.production'), 'utf8');
  const originMatch = /^LATERFEED_API_ORIGIN=(.+)$/m.exec(committedEnv);
  const jwkMatch = /^LATERFEED_RECEIPT_PUBLIC_JWK=(.+)$/m.exec(committedEnv);
  if (originMatch?.[1].trim() !== expectedOrigin) {
    fail('.env.production LATERFEED_API_ORIGIN does not match the active production build origin.');
  }
  if (!jwkMatch || readPublicJwkKids(jwkMatch[1].trim()).join(',') !== readPublicJwkKids(expectedJwkSpec).join(',')) {
    fail('config/receipt-public.jwk.json does not match the active production LATERFEED_RECEIPT_PUBLIC_JWK key.');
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
const mode = testing ? 'testing' : 'production';
const modeEnv = loadEnv(mode, rootDir, 'LATERFEED_');
if (!modeEnv.LATERFEED_API_ORIGIN || !modeEnv.LATERFEED_RECEIPT_PUBLIC_JWK) {
  fail(`Configure LATERFEED_API_ORIGIN and LATERFEED_RECEIPT_PUBLIC_JWK in .env.${mode} or the environment before packaging.`);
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
  assertTrackedAmoConfig(expectedOrigin, modeEnv.LATERFEED_RECEIPT_PUBLIC_JWK);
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
  packTrackedSource(amoSourceZip);
  console.log(`  - ${firefoxZip}`);
  console.log(`  - ${amoSourceZip}`);
}
