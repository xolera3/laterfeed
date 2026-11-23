import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const rootDir = resolve(import.meta.dirname, '..');
const changelogPath = resolve(rootDir, 'CHANGELOG.md');
const TAG_RE = /^v(\d+\.\d+\.\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;

function fail(message) {
  console.error(`Changelog extraction error: ${message}`);
  process.exit(1);
}

function parseArgs(argv) {
  let tag = null;
  let out = null;
  let allowUnreleased = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--tag') {
      tag = argv[++i] ?? null;
      if (!tag) fail('--tag requires a value (for example: --tag v1.0.0)');
    } else if (arg === '--out') {
      out = argv[++i] ?? null;
      if (!out) fail('--out requires a file path');
    } else if (arg === '--allow-unreleased') {
      allowUnreleased = true;
    } else {
      fail(`Unknown argument: ${arg}`);
    }
  }
  if (!tag) fail('Missing required --tag argument.');
  return { tag, out, allowUnreleased };
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function extractSection(markdown, headingLabel) {
  const normalized = markdown.replace(/\r\n/g, '\n');
  const headingRe = new RegExp(`^## \\[${escapeRegExp(headingLabel)}\\][^\\n]*$`, 'm');
  const match = headingRe.exec(normalized);
  if (!match) return null;

  const contentStart = match.index + match[0].length;
  const rest = normalized.slice(contentStart);
  const nextHeading = rest.search(/^## \[/m);
  const section = (nextHeading === -1 ? rest : rest.slice(0, nextHeading)).trim();
  return section.length > 0 ? section : null;
}

const { tag, out, allowUnreleased } = parseArgs(process.argv.slice(2));
const match = TAG_RE.exec(tag);
if (!match) {
  fail(`Tag "${tag}" must match vMAJOR.MINOR.PATCH or vMAJOR.MINOR.PATCH-prerelease.`);
}

const [, baseVersion, prerelease] = match;
const fullVersion = prerelease ? `${baseVersion}-${prerelease}` : baseVersion;
const changelog = readFileSync(changelogPath, 'utf8');

const candidates = prerelease
  ? [fullVersion, baseVersion, 'Unreleased']
  : allowUnreleased
    ? [baseVersion, 'Unreleased']
    : [baseVersion];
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
