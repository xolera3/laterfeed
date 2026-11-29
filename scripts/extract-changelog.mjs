import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const rootDir = resolve(import.meta.dirname, '..');
const changelogPath = resolve(rootDir, 'CHANGELOG.md');
const TAG_RE = /^v(\d+\.\d+\.\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;
const HEADING_RE = /^## \[([^\]]+)\]/;
const REFERENCE_LINK_RE = /^\[[^\]]+\]:\s/;
const FENCE_RE = /^(`{3,}|~{3,})/;

function fail(message) {
  console.error(`Changelog extraction error: ${message}`);
  process.exit(1);
}

function parseArgs(argv) {
  let tag = null;
  let out = null;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--tag') {
      tag = argv[++i] ?? null;
      if (!tag) fail('--tag requires a value (for example: --tag v1.0.0)');
    } else if (arg === '--out') {
      out = argv[++i] ?? null;
      if (!out) fail('--out requires a file path');
    } else {
      fail(`Unknown argument: ${arg}`);
    }
  }
  if (!tag) fail('Missing required --tag argument.');
  return { tag, out };
}

function extractSection(markdown, targetLabel) {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  let activeFence = null;
  let collecting = false;
  const collected = [];

  for (const line of lines) {
    const fence = FENCE_RE.exec(line);
    if (fence) {
      if (!activeFence) activeFence = fence[1][0];
      else if (fence[1][0] === activeFence) activeFence = null;
      if (collecting) collected.push(line);
      continue;
    }

    if (!activeFence) {
      const heading = HEADING_RE.exec(line);
      if (heading) {
        if (collecting) break;
        if (heading[1] === targetLabel) {
          collecting = true;
          continue;
        }
      }
      if (collecting && REFERENCE_LINK_RE.test(line)) {
        break;
      }
    }

    if (collecting) collected.push(line);
  }

  const section = collected.join('\n').trim();
  return section.length > 0 ? section : null;
}

const { tag, out } = parseArgs(process.argv.slice(2));
const match = TAG_RE.exec(tag);
if (!match) {
  fail(`Tag "${tag}" must match vMAJOR.MINOR.PATCH or vMAJOR.MINOR.PATCH-prerelease.`);
}

const [, baseVersion, prerelease] = match;
const fullVersion = prerelease ? `${baseVersion}-${prerelease}` : baseVersion;
const changelog = readFileSync(changelogPath, 'utf8');

const candidates = prerelease ? [fullVersion, baseVersion] : [baseVersion];
let notes = null;
for (const candidate of candidates) {
  notes = extractSection(changelog, candidate);
  if (notes) break;
}

if (!notes) {
  fail(`No non-empty CHANGELOG.md section found for ${candidates.map(c => `[${c}]`).join(' or ')}.`);
}

if (out) {
  writeFileSync(resolve(rootDir, out), `${notes}\n`, 'utf8');
} else {
  process.stdout.write(`${notes}\n`);
}
