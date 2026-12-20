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

- **Keep `main` release-ready**: regular fixes and finished features land on `main`. Keep unfinished features and new `storageSchemaVersion` migrations on feature branches until the target minor/major release is ready so urgent `1.0.x` patches can ship directly from `main`.
- **Hotfix when `main` already holds `1.x.0` changes**:
  1. Create an isolated worktree from the latest release tag (or maintenance branch):
     ```bash
     git worktree add ../yt-watchlater-<version> -b hotfix/<version> v<prev-version>
     ```
  2. Apply only the minimal fix, bump `package.json`, add `## [<version>] - YYYY-MM-DD` to `CHANGELOG.md`, verify (`yarn verify`), commit (`Release v<version>`), tag (`v<version>`), build, and package from that worktree.
  3. Port the fix commit back to `main` (`git cherry-pick <fix-commit>`), record the released `## [<version>]` section in `main`'s `CHANGELOG.md` (avoiding duplicate `[Unreleased]` entries), merge `main` into active feature branches, verify both, and remove the temporary worktree (`git worktree remove ../yt-watchlater-<version>`).
- **Curated `CHANGELOG.md`**: maintain user-facing notes in [`../CHANGELOG.md`](../CHANGELOG.md) under `## [Unreleased]` using `Added`, `Changed`, `Fixed`, `Removed`, and `Security` subsections. Record user-facing changes as they land and change the version in `package.json` when preparing a release. Highlight manifest permission additions explicitly because Chrome may prompt existing users to re-approve.
- Conventional Commits are not required; when preparing a release, curate `CHANGELOG.md` from `git log <prev-tag>..HEAD` and actual diffs, and reuse the finalized section for GitHub Releases, Chrome Web Store "What's new", and Firefox Add-ons **Release Notes**.

### Changelog writing rules

`CHANGELOG.md` is written for end users, not developers. Every entry should make sense to someone who has never seen the codebase and be ready to copy into store release notes with minimal editing:

- **Use the last public release as the baseline.** Summarize the changes users will notice after upgrading. Combine iterations on an unreleased feature into one entry describing what ships. Reserve `Fixed` for notable problems users could encounter in a public release.
- **Lead with user outcomes, not implementation:** For `Added` and `Changed` items, explain what the user can now do and why it helps, plus where to find it in plain UI terms (e.g. "on YouTube video cards and three-dot menus", "in settings").
- **Describe visible symptoms for fixes:** For `Fixed` items, state what broke for the user and what now works properly — not the internal mechanism (avoid terms like cache, profile state, schema version, or migration carry-over unless user action is required).
- **No developer or DOM jargon:** Omit internal identifiers, component/renderer names (`ytd-rich-item-renderer`), API/protocol names (`InnerTube`, `Kevlar`), and words like "injected overlays".
- **Concise, scannable, and fluff-free:** Write short, direct sentences that are effortless to skim—no filler words, marketing fluff, or redundant explanations. Keep each bullet to 1–2 short sentences, and avoid inline code backticks, raw HTML, or heavy Markdown so entries paste cleanly into plain-text store fields (Chrome Web Store "What's new").
- **Omit internal-only work:** Exclude refactors, test/tooling updates, and code cleanup that have no visible effect for users.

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

The Yarn resolutions in `package.json` select patched `css-what` for the build and Firefox lint parsers, and patched `minimatch` for Nodemon and Firefox packaging's `multimatch` dependency. Remove each resolution when its parent dependency accepts the patched major version.

Tracked production defaults live in [`.env.production`](../.env.production) and [`config/receipt-public.jwk.json`](../config/receipt-public.jwk.json) (override locally with `.env.production.local` only when targeting a non-default origin or key). From the release checkout, run `yarn build:all` and `yarn firefox:lint`, then package the archives:

```bash
yarn package:release --tag v<version>
```

`scripts/package-release.mjs` checks the release manifests against the production origin loaded for that packaging run, rejects `.map` files, and ensures the committed `.env.production` + `config/receipt-public.jwk.json` match the packaged build. It produces three archives in `dist_release/`:
- `laterfeed-v<version>-chrome.zip` — Chrome Web Store upload / manual install package
- `laterfeed-v<version>-firefox.zip` — Firefox Add-ons (AMO) upload package
- `laterfeed-v<version>-firefox-amo-source.zip` — self-contained Firefox AMO source archive (`git archive HEAD`), which includes `.env.production` and `config/receipt-public.jwk.json` so reviewers can reproduce `dist_firefox/` with zero manual setup

### Verifying the Firefox AMO source archive

Extract `laterfeed-v<version>-firefox-amo-source.zip` into an empty directory, run `yarn install --frozen-lockfile && yarn build:firefox`, and confirm all files in `dist_firefox/` match `laterfeed-v<version>-firefox.zip` by SHA-256. In AMO **Notes to Reviewer**, list the Node (`24.19.0`, `.nvmrc`) and Yarn Classic (`1.22.x`) versions, the two build commands (`yarn install --frozen-lockfile` and `yarn build:firefox`), and note that `web-ext lint`'s `innerHTML` warning comes from Svelte's static template construction (`svelte/src/internal/client/dom/reconciler.js`, with no `{@html}` usage) and `KEY_FIREFOX_ANDROID_UNSUPPORTED_BY_MIN_VERSION` reflects desktop-only targeting (release changes belong in **Release Notes**).

### Chrome tester package

Set the test API origin and development JWK as described in the [build mode guide](extension-identity.md#build-modes). Run `yarn build:chrome --mode testing` followed by `yarn package:release --testing --chrome-only --tag v<version>-rc.<n>`. The result is `dist_testing/packages/laterfeed-v<version>-rc.<n>-testing-chrome.zip`.

Extract the ZIP, enable **Developer mode** at `chrome://extensions`, and select the extracted folder via **Load unpacked**. Every Chrome build uses the Chrome Web Store public key from [`manifest.chrome.json`](../manifest.chrome.json), which fixes the extension ID across local builds, QA packages and installs from the same Store listing. Register the exact `chrome.identity.getRedirectURL()` for that ID with the QA API before distributing the ZIP.

## Built package verification

Verify the exact generated archives in clean browser profiles:

1. Inspect `manifest.json` in both archives for `incognito`, `permissions`, `host_permissions`, `web_accessible_resources`, and Firefox-specific settings.
2. Smoke-test homepage injection, sync, options/popup and diagnostics export in Chrome and Firefox.
3. After the first public release, test upgrading from the previous package with existing profiles and cache intact (see [storage migrations release gate](./storage-migrations.md#5-developer--agent-checklist-for-persisted-data-changes)).
4. Verify the Firefox install-time permission/data-collection prompt on Firefox 140 or newer. Temporary `about:debugging` installs do not show install-time prompts.

## GitHub repository settings

- Protect `v*` tags with a GitHub Tag Ruleset disallowing deletion and force-pushes.
