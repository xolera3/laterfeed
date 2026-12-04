# Versioning and Releasing

The extension is versioned independently of the API. Compatibility is governed by explicit client contracts (`/v1` endpoints, signed access receipt `schemaVersion`, and `storageSchemaVersion`), not by matching release numbers.

## Versioning rules

The extension uses **Semantic Versioning (`MAJOR.MINOR.PATCH`)** starting at `1.0.0` for the first public store release:

- **`PATCH` (`1.0.x`)**: YouTube DOM/InnerTube compatibility fixes, bug fixes, copy adjustments, and dependency patches with no new user-facing capabilities.
- **`MINOR` (`1.x.0`)**: new user-facing features, settings, compatible local storage additions (`storageSchemaVersion` unchanged), or new optional/manifest permissions.
- **`MAJOR` (`x.0.0`)**: breaking UX or feature changes, raising minimum supported browser versions (`minimum_chrome_version` / `strict_min_version`), or major product milestones.

### Browser manifest constraints

`vite.config.base.ts` copies `package.json` `version` directly into both Chrome and Firefox manifests.

- `package.json` `version` **must always be strict numeric `MAJOR.MINOR.PATCH`** (integers `0..65535`, no leading zeros, no `-rc.1` suffix). Chrome Web Store rejects SemVer pre-release suffixes in `manifest.json`, and Firefox `web-ext lint` rejects Chrome's `version_name`.
- Avoid 4th-segment pre-release store numbers like `1.1.0.1` before `1.1.0`: browsers treat `1.1.0.1 > 1.1.0`.
- For GitHub-only release candidates, keep numeric `X.Y.Z` in `package.json` and tag `vX.Y.Z-rc.N`. The release workflow marks the GitHub Release as a pre-release; do not upload pre-release `X.Y.Z` builds to public store tracks if the same `X.Y.Z` will be uploaded later as stable.

### Separate internal versions

Keep these distinct from the extension release version:
- `storageSchemaVersion` ([storage migrations](./storage-migrations.md)): bump only when a released local storage schema requires a breaking migration.
- Diagnostics export `schemaVersion`: bump only when the exported JSON report contract changes.

## Workflow and changelog

- **Trunk-based development on `main`**: regular work and hotfixes commit directly to `main`. Create a temporary branch only when an unfinished change must stay out of an upcoming release.
- **Curated `CHANGELOG.md`**: maintain user-facing notes in [`../CHANGELOG.md`](../CHANGELOG.md) under `## [Unreleased]` using `Added`, `Changed`, `Fixed`, `Removed`, and `Security` subsections. While the extension is in pre-release development (before `1.0.0`), leave `package.json` version and `CHANGELOG.md` untouched during routine work; write the consolidated `1.0.0` summary when cutting the first public release. After `1.0.0`, highlight any manifest permission additions explicitly because Chrome may prompt existing users to re-approve.
- Conventional Commits are not required; when preparing a release, curate `CHANGELOG.md` from `git log <prev-tag>..HEAD` and actual diffs in clear end-user language.

## Preparing a release

1. Ensure `main` is clean and passes `yarn verify`.
2. Update `version` in `package.json` (numeric `MAJOR.MINOR.PATCH`).
3. Move entries from `## [Unreleased]` in `CHANGELOG.md` into `## [X.Y.Z] - YYYY-MM-DD`, leaving an empty `## [Unreleased]` heading above it.
4. Commit the release prep on `main` (`Release vX.Y.Z`) and create an annotated tag:
   ```bash
   git tag -a vX.Y.Z -m "Release vX.Y.Z"
   git push origin main --follow-tags
   ```

## GitHub Release automation

`.github/workflows/release.yml` runs on `v*` tag pushes (routine branch pushes and PRs do not trigger CI).

On a `v*` tag push, the workflow:
1. Validates that the tag's base version matches `package.json`.
2. Extracts the matching `CHANGELOG.md` section using `scripts/extract-changelog.mjs` (failing if missing or empty).
3. Creates a **Draft GitHub Release** (with `prerelease` enabled when the tag contains `-`) containing the `CHANGELOG.md` notes and GitHub's automatic source code archives. Extension `.zip` binaries are not attached to GitHub Releases.

## Local store packaging

Set the approved production origin and public JWK in `.env.production.local` or provide them to the release environment. From the release checkout, run `yarn build:all` and `yarn firefox:lint`, then package the archives:

```bash
yarn package:release --tag v<version>
```

`scripts/package-release.mjs` checks the release manifests against the production origin loaded for that packaging run and rejects `.map` files. It produces three archives in `dist_release/`:
- `laterfeed-v<version>-chrome.zip` — Chrome Web Store upload / manual install package
- `laterfeed-v<version>-firefox.zip` — Firefox Add-ons (AMO) upload package
- `laterfeed-v<version>-firefox-source.zip` — clean tracked source archive (`git archive HEAD`) for Mozilla AMO source review

### Chrome tester package

Set the test API origin and development JWK as described in the [build mode guide](extension-identity.md#build-modes). Run `yarn build:chrome --mode testing` followed by `yarn package:release --testing --chrome-only --tag v<version>-rc.<n>`. The result is `dist_testing/packages/laterfeed-v<version>-rc.<n>-testing-chrome.zip`.

Extract the ZIP, enable **Developer mode** at `chrome://extensions`, and select the extracted folder via **Load unpacked**. Every Chrome build uses the Chrome Web Store public key from [`manifest.chrome.json`](../manifest.chrome.json), which fixes the extension ID across local builds, QA packages and installs from the same Store listing. Register the exact `chrome.identity.getRedirectURL()` for that ID with the QA API before distributing the ZIP.

## Built package verification

Verify the exact generated archives in clean browser profiles:

1. Inspect `manifest.json` in both archives for `incognito`, `permissions`, `host_permissions`, `web_accessible_resources`, and Firefox-specific settings.
2. Smoke-test homepage injection, sync, options/popup and diagnostics export in Chrome and Firefox.
3. After the first public release, test upgrading from the previous package with existing profiles and cache intact (see [storage migrations release gate](./storage-migrations.md#developer-workflow-for-persisted-data-changes)).
4. Verify the Firefox install-time permission/data-collection prompt on Firefox 140 or newer. Temporary `about:debugging` installs do not show install-time prompts.

## GitHub repository settings

- Protect `v*` tags with a GitHub Tag Ruleset disallowing deletion and force-pushes.
