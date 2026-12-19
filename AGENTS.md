# LaterFeed extension

LaterFeed is a production Chrome/Firefox extension. It changes YouTube Home by intercepting Kevlar payloads before native rendering. The horizontal row is a scoped exception. See the [architecture](docs/architecture.md) and [technical docs](docs/README.md).

## Project map

- `src/pages/background/` owns InnerTube fetching, sync scheduling, cache reconciliation and session coordination.
- `src/pages/content/` owns feed mutation and pagination. `mainWorld.iife.ts` hooks YouTube in MAIN, while `content.ts` bridges to extension storage in the isolated world.
- `src/adapters/youtube/` translates YouTube payloads and builds native cards, menus and notifications.
- `src/pages/options/` contains the Svelte 5 UI and its settings store in `stores/settings.svelte.ts`.
- `src/shared/` defines shared types, validation, storage and messaging contracts.

## Repository boundaries

- Keep `main` release-ready. Write tracked artifacts in English and treat them as public. Keep tracked work limited to extension engineering, including technical docs and public client contracts.
- Keep private notes, product ideas, store copy, launch and business materials, and raw YouTube captures in ignored `dev-data/`. Never commit credentials, local environment files, profiles, machine paths or unredacted diagnostics.
- Keep backend and website internals in their own repositories. Only document what the extension consumes, including public URLs, API payloads and signed receipt claims.

## Decisions

- Follow current owner requirements. Reassess older plans, ADRs and tests when requirements change. Preserve interoperability and update affected consumers together.
- Fix the root cause across the requested scope. Report unrelated issues separately. Make reversible choices autonomously and present alternatives before consequential architectural changes.
- Prefer existing platform and project facilities. Persist only what a later session uses, with a working recovery path for recovery data.
- Preserve server authorization, signed receipt verification and auth/IPC boundaries. DRM, installation binding and defending against the device owner or a modified client are out of scope. Before expanding protection, identify the asset, actor, entry point, consequence and trade-off.

## Code quality

- Treat maintainability as part of correctness. Prefer the smallest coherent change that a future contributor can understand, modify and test. Choose names that reflect the problem domain. Keep control flow straightforward and explain non-obvious constraints in comments.
- Keep product decisions separate from external APIs and presentation. Keep each rule in the module responsible for the behavior it controls. Extract an abstraction when it gives a shared responsibility a clear name and a single place to change.
- Derive values from authoritative state and types from shared contracts where practical. Model mutually exclusive modes explicitly so invalid combinations are hard to represent.

## Implementation boundaries

- Treat DOM events, `postMessage` and MAIN-world values as page-controlled even after forwarding through `sendMessage`. Keep background message validation. Parse raw external inputs with Valibot at the trust boundary before privileged use. Avoid redundant parsing of trusted typed IPC and routine cache reads.
- Keep opaque payloads `unknown` until narrowed. Do not conceal missing contracts with assertions or `any`, including in tests.
- Return `null` or a result for expected per-item failures. Never carry partial success in an exception. Preserve causes until recovery or reporting. Use the namespaced logger.
- `void` bypasses the floating Promise check. Handle rejection internally or at the end of the entire chain. Explain intentional ignores locally.
- Mark necessary deviations from these invariants with `// RULE EXCEPTION: <reason>` at the site.

## Task-specific contracts

- **YouTube integration** — Preserve native rendering on failure. Use explicit paths verified in this project's actual flow. No recursive key searches or guessed fallbacks. Check relevant [ADRs](docs/decisions.md) and tests before changing third-party wrappers such as `youtubei.js`.
- **Horizontal row** — Follow [ADR 0004](docs/decisions.md#0004-owned-horizontal-viewport-with-native-cards) and the [support and acceptance criteria](docs/youtube/horizontal-top-row.md). Record evidence for new YouTube dependencies. Keep the row outside managed `#contents`, measure native geometry and preserve cached Home. Bound work and clean up on failure. Retry only on a new feed/navigation lifecycle. Discuss departures before implementation.
- **Persisted data** — Before changing keys or schemas, classify durability and check rollback using the [storage checklist](docs/storage-migrations.md#5-developer--agent-checklist-for-persisted-data-changes). Prefer additive changes. Never bump the storage version or block startup for rebuildable caches. Validate long-lived settings on load or migration. Keep released migration inputs frozen.
- **Svelte UI** — Use `yarn preview:ui` and the [direct preview URLs](docs/ui-studio.md#run-and-inspect) with isolated data. Keep real settings, YouTube and payments untouched during preview. Review cases sequentially because tabs share state.

## Verification

Use Node from `.nvmrc` and Yarn Classic. During iteration, lint changed source with `yarn eslint <paths> --max-warnings 0 --no-warn-ignored`. Keep deterministic regression tests beside the code and cover observable behavior.

| Change | Checks |
| --- | --- |
| TypeScript behavior | `yarn test <path>` and `yarn typecheck` when types, imports or contracts change |
| Svelte UI | `yarn check:svelte`, relevant tests and rendered popup/full-page checks including keyboard, focus and hover |
| CSS only | Inspect affected rendered states and layouts |
| Shared contracts, cross-module behavior, dependencies or tooling | Run `yarn verify` once before handoff. Repeat if subsequent changes, failures or risks warrant it |
| Docs/comments only | Review the diff |

Build or package only on explicit request.

For live YouTube checks, use Chrome DevTools MCP when available. You may diagnose and reload the extension and change extension settings for that work. If unavailable, skip and report the gap without installing or reconfiguring it. If awaiting approval or denied for lack of approval, stop retries and ask the user to approve access.

## Handoff

- Review the diff for correctness, scope and maintainability. Update affected technical docs, including architecture for message, storage and configuration changes.
- Record user-facing changes under `[Unreleased]`. Change versions only when preparing a [release](docs/releasing.md). Update README store availability when publicly installable.
- Report changes, checks actually run and remaining gaps. Distinguish browser observations from unit tests.
