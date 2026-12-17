# YouTube Watch Later Extension — Agent Guide

`yt-watchlater` is a Chrome/Firefox WebExtension that injects Watch Later videos into YouTube's homepage by mutating Kevlar JSON payloads before native rendering. The options UI uses Svelte 5.

## Project map

- `src/pages/background/`: sync scheduling, InnerTube client, playlist fetching, cache reconciliation and session coordination.
- `src/pages/content/`: MAIN world hooks (`mainWorld.iife.ts`), isolated storage bridge (`content.ts`), feed mutation and pagination.
- `src/adapters/youtube/`: explicit payload extraction, card/menu construction and native notifications.
- `src/pages/options/`: Svelte components and `stores/settings.svelte.ts`.
- `src/shared/types.ts`, `schemas.ts`, `storage.ts`, `bridge.ts`: canonical contracts, validation and communication helpers.
- [Documentation index](docs/README.md), [architecture](docs/architecture.md), [ADRs](docs/decisions.md), [storage migration contract and developer workflow](docs/storage-migrations.md), [deferred work](docs/tech-debt.md).

## Repository boundary

LaterFeed is a production browser extension (`GPL-3.0-only`). Keep `main` release-ready and treat all tracked content as public.

- **Tracked files hold extension engineering only:** Keep `src/`, `docs/`, `scripts/`, manifests, and tests sterile and directly tied to the shipped extension. Do not commit scratchpads, owner thoughts, brainstorming, dated TODO/launch diaries, speculative placeholders, or unshipped product ideas.
- **Product, business, and launch materials stay out of tracked files:** Store marketing copy, store-listing texts, ASO, store-dashboard privacy checklists, payment-provider onboarding, and production launch plans belong in the gitignored `dev-data/` directory, never in tracked files. Keep `docs/` strictly technical (extension architecture, client contracts, build/packaging mechanics, and technical verification in [releasing](docs/releasing.md)).
- **Isolate backend and website internals:** Do not record private backend internals, database schemas, server workflows, deployment topology, operational runbooks, or website implementation/rollout details here. Document only the public client-consumed contracts (`/v1` HTTP payloads, receipt verification claims, and public URLs referenced by extension code).
- **Keep sensitive local data out of the public extension repository:** Never commit `.env*.local`, browser profiles, machine-local paths, credentials, or unredacted diagnostics. Raw YouTube research captures may be tracked in the separate private `dev-data` repository; do not copy them into the public extension repository.

## Scope and decisions

- Project artifacts use English; Git-ignored files and conversations may use any language.
- Establish the expected behavior and inspect relevant code/tests before editing. Identify the owner of the behavior and the source of truth for its state. Search all consumers before changing a shared contract, and update every affected consumer.
- Before changing persisted data, classify durability tier and compatibility using [the storage migrations and rollback guide](docs/storage-migrations.md#5-developer--agent-checklist-for-persisted-data-changes). Prefer Expand-and-Contract (optional fields and additive keys at `storageSchemaVersion: 1`) so instant CWS/AMO rollbacks stay functional; never bump `storageSchemaVersion` or block startup over rebuildable caches. Keep active schemas in `src/shared/storageSchemas/current.ts` separate from frozen historical `vN.ts` migration inputs, keep `storageSchemaVersion` distinct from domain document versions, and preserve each released breaking migration step once shipped.
- Fix all manifestations of the same root cause within the task. Record unrelated findings separately; do not expand a fix into general cleanup.
- Execute routine, reversible implementation choices autonomously. Present alternatives before consequential architectural decisions with meaningful trade-offs; touching several files alone does not require a proposal.
- Prefer the smallest coherent change. Judge simplicity by ease of reading, changing and testing, not line count or number of abstractions. Extract an abstraction when it clarifies a shared responsibility, not merely because two snippets look alike. File/function length and nesting are review signals, not quotas.
- Before adding a condition or state, check whether the problem comes from misplaced responsibility. Keep external-system interaction, product rules and presentation separate; place decisions with the code that owns their consequences.
- Derive values from existing state instead of maintaining synchronized copies. Represent mutually exclusive modes explicitly rather than through combinations of flags. Derive types, validation and dispatch lists from a shared contract where practical instead of maintaining parallel definitions.

## Decision authority and proportionality

- Current owner requirements and agreed product/security boundaries govern decisions. Server contracts, plans, ADRs, comments and tests are evidence and coordination references, not independent proof that a design or safeguard is necessary. Reassess them when requirements change; identify and update affected contracts without silently breaking interoperability.
- Before adding a security mechanism, name the protected asset, the actor's actual capabilities, the entry path and the consequence within this product's scope. Distinguish a demonstrated issue from an additional precaution. A hypothetical compromise or an author's earlier specification alone does not justify extra persistence, lifecycle machinery or a new trust boundary.
- LaterFeed is an open-source client: modified-client resistance, DRM, installation binding and protection from the local device owner are outside the agreed scope. Keep server authorization, signed-receipt verification and safe auth/IPC boundaries; do not expand client protection beyond those decisions without a concrete need and an explicit trade-off.
- Start with the simplest sufficient platform facility and existing project tools. Compare small libraries before implementing low-level infrastructure, but first question whether the infrastructure itself is needed. Persist only data consumed after restart; do not add recovery state without a working recovery path. Reviews must assess these choices rather than merely confirm compliance with the existing plan.

## Architectural invariants

These requirements protect extension behavior. A necessary exception must have a `// RULE EXCEPTION: <reason>` comment at the deviation site.

- **Use verified YouTube shapes.** Base paths and compatibility alternatives on captures from this project's actual data flow. Do not invent fields or speculative fallback chains. Extract video data through explicit paths; never recursively search JSON for matching keys.
- **Preserve strict typing.** Do not use `any` or assertions to conceal a missing contract. Use narrowing or fix the upstream type. Inspect existing shared types/schemas before adding domain contracts; keep local implementation types local.
- **Normalize untrusted input at its entry point.** Use Valibot for raw external payloads and carry the parsed type into internal code. Opaque data that is deliberately passed through may remain `unknown`; narrow it before use.
- **Recover explicitly.** Expected per-item failures return `null` or a result object. Exceptions may stop an operation; do not transport partial successes inside caught exceptions.
- **Protect the YouTube tab.** Content-script failures must degrade gracefully and preserve native rendering. Use the namespaced logger for extension diagnostics.

## Horizontal-row integration with YouTube

- Follow [ADR 0004](docs/decisions.md) and the [support contract and acceptance criteria](docs/youtube/horizontal-top-row.md). Keep research history separate from the current contract.
- Record capture/source evidence for each new YouTube component property, data path, CSS parameter or action. A mock test or registered element alone does not establish native compatibility. Do not add guessed fallback paths to obtain a successful render.
- Use browser APIs for scrolling, scheduling and observation. Keep the row outside YouTube's managed `#contents`; do not move/clone recommendations, patch new global renderers, discover private factories, depend on minified identifiers or force experiments to enable it. Discuss a necessary departure with the user before implementing it.
- Measure native geometry; do not copy YouTube dimensions or thumbnail/title formulas. Extension-owned control styling, precision tolerances, overscan and bounded deadlines are explicit product choices, not substitute YouTube layout parameters.
- Preserve the cached home's DOM, scroll position and geometry; pause work while hidden. Bound card creation and readiness work. A failed attempt releases its listeners/observers and omits only our row; retry requires a new feed/navigation lifecycle, never a repair loop or automatic reload.

## Trust boundaries

- Trust follows data provenance, not the transport name. DOM events, `postMessage` and MAIN world input can originate from page code. An `as Type` assertion does not validate them, and forwarding them through `sendMessage` does not make them trusted.
- Validate page-derived input before privileged use. Keep the existing background message validation; internal IPC validation is allowed when it enforces a real trust boundary. Do not repeatedly validate data already normalized within the same trusted flow.
- Typed extension-owned IPC and routine cache reads need no redundant full-object parsing. Persistent settings/configuration can outlive a package version: validate or migrate them at their loading/migration boundary as needed. Do not assume package atomicity makes persisted data current.
- Check relevant ADRs and tests before changing third-party wrappers such as `youtubei.js`. Prefer the library's documented contracts and project-standard guards over monkey-patching.

## Async errors

- Every Promise must have an owner: await it, return it to a responsible caller, or handle rejection at the terminal event/task boundary. Helpers may propagate failures; a `try/catch` around every `await` is unnecessary.
- Catch where recovery, useful context or a user-visible outcome can be provided. Preserve the failure's cause until that decision point; do not collapse distinct failures into a generic outcome earlier. Avoid logging and rethrowing the same failure at every layer. Cover the whole Promise chain, including errors thrown by later `.then()` callbacks.
- `void promise` marks intentional non-awaiting; it does not handle rejection. Use it only when the operation handles failures internally or the chain has a terminal rejection handler.
- Do not silently discard unexpected errors. An intentional ignore, such as an already-handled abort, needs a local explanation.

## Verification

Use Node from `.nvmrc` and Yarn Classic. During iteration, run checks relevant to the change rather than the full suite after every edit.

| Change | Local verification |
| --- | --- |
| TS behavior | Relevant `yarn test <path>`; `yarn typecheck` when typing, imports or contracts are affected |
| Svelte UI | `yarn check:svelte` and relevant existing tests; inspect affected layouts, states and keyboard/focus behavior in the rendered UI |
| Shared contracts, cross-module behavior, dependencies or tooling | `yarn verify` before handoff |
| Docs/comments | Review the diff; no code checks required |
| CSS | Inspect the affected rendered UI; no code checks required for styling alone |

- Lint changed source files during iteration with `yarn eslint <paths> --max-warnings 0 --no-warn-ignored`, or use `yarn lint` for all production source.
- **`yarn verify` is the canonical full check:** ESLint (zero warnings), TypeScript, Svelte, Knip and Vitest. Run it locally when required by the change scope. The pre-commit hook only lints staged TS/Svelte files, using the same warning policy.
- Run the full check once for a completed change that requires it. Repeat checks when subsequent edits, failures or unresolved risks justify it.
- Do not run `yarn build` / `yarn build:all` for routine edits; packaging verification remains on explicit request.
- Test observable behavior. Keep tests beside their source, mock external boundaries and make time/randomness deterministic. Add regression coverage for behavior changes where needed; do not add tests that merely mirror implementation.
- Treat check duration as a measured baseline, not a fixed correctness requirement. Investigate meaningful slowdowns when they affect iteration; do not weaken coverage to satisfy an arbitrary time limit.

## UI studio

- Use `yarn preview:ui` as the default workflow for extension UI work; see [UI studio](docs/ui-studio.md).
- Render real Svelte components with isolated preview data. Keep extension settings, YouTube operations and payments untouched.
- For agent review, navigate directly to `/src/pages/options/preview/app.html?surface=popup&scenario=free#plus` (default origin `http://127.0.0.1:4173`). Use `surface=full` for desktop; omit the hash for settings or use `#about` for help. This avoids the Studio toolbar and iframe.
- Set `scenario=free|trial|purchased|ended`, `profile=personal|work`, and optional `offer`, `checkout`, `ui` in the URL; see the [parameter reference](docs/ui-studio.md#efficient-agent-workflow). `scenario` resets preview data on each entry/reload; omit it to continue saved interactions. Tabs share preview data on the same origin, so review cases sequentially.
- Use `index.html?page=plus` when service simulation controls are needed; expand **Scenarios & simulation** once. Keep those controls outside the product UI. Sparkles/Combined are the sole current visuals; old design variants and A/B are retired.
- Inspect popup and full-page layouts, relevant states, keyboard navigation and hover/focus behavior. Preserve useful review views in URLs.

## Completion

- Review the final diff for correctness, scope, accidental type bypasses, unsupported fallbacks, missing error ownership and orphaned code. Check for mixed responsibilities, duplicated state and parallel definitions that a future change could leave inconsistent.
- Update only documentation affected by the change. Architecture, message, storage or configuration changes require the corresponding architecture documentation to match the verified implementation.
- `1.0.0` is the production release baseline. Follow [versioning and releasing](docs/releasing.md), record user-facing changes under `[Unreleased]`, and change the package version only when preparing a release. Preserve compatibility with published versions according to the [storage migration contract](docs/storage-migrations.md).
- Update browser-store availability in the README when the corresponding listing is publicly installable.
- Report what changed, which checks actually ran and any remaining limitations. Do not claim browser behavior was verified from unit tests alone.
