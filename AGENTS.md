# YouTube Watch Later Extension — Technical Guide & AI Rules

`yt-watchlater` is a WebExtension (Chrome/Firefox) that replaces YouTube homepage algorithmic recommendation feeds with videos from the user's "Watch Later" playlist by mutating YouTube's Kevlar JSON payloads in-place before rendering.

This document defines the architectural principles, codebase map, data flows, and strict rules for human developers and AI coding agents.

---

## 0. Agent Thinking Protocol

### Scope Analysis (Before writing ANY code)

1. **Understand the full scope**: Don't fix only the described location. Search the entire codebase (grep, semantic search) for the same pattern, bug, or anti-pattern. Apply the fix everywhere it's relevant.
2. **Map the blast radius**: Before changing a function, type, or interface — find all callers/importers. Identify if the change affects `types.ts`, `schemas.ts`, or shared contracts. Check if tests need updating.
3. **Ask "Where else?"**: After solving the problem in one place, explicitly ask: "Does this same issue exist in other files/modules?" Search for it. Fix it proactively.
4. **Cross-cutting changes require cross-cutting fixes**: If you rename a type, update ALL usages. If you fix a pattern, fix ALL instances. A partial fix is worse than no fix.

### Engineering Judgment (How to think, not just what to code)

5. **Think in trade-offs, not absolutes.** Every rule in this document has context where it shouldn't apply. Before applying a rule mechanically, evaluate: does it actually improve this specific situation? If following a rule makes the code worse (more complex, harder to read, over-engineered), say so explicitly and propose the pragmatic alternative. A senior engineer breaks rules when the trade-off justifies it — and documents why. **Any departure from a MUST rule requires a `// RULE EXCEPTION: <reason>` comment at the deviation site. Without this comment, the exception is not considered justified.**
6. **Seek elegance, not volume.** The goal is NOT to produce the most code. The goal is to find the simplest, most elegant solution that balances readability, maintainability, and correctness. Before writing a 50-line solution, ask: is there a 10-line way? Before adding a new abstraction, ask: does the complexity it removes outweigh the complexity it introduces?
7. **Propose alternatives for multi-module and architectural decisions.** When a change touches multiple modules or involves an architectural decision with non-obvious trade-offs, present 2-3 options with trade-offs BEFORE implementing. Explain which you recommend and why. For simple, single-module changes — just execute.
8. **Challenge the premise when warranted.** If a task asks for something that feels architecturally wrong — over-engineered, inconsistent with existing patterns, or solving the wrong problem — say so. Propose what you think the right approach is. Honest pushback is preferred over compliant execution of a suboptimal plan.

---

## 1. Documentation Index

Specifications, architectural decisions, and project tracking logs are split across dedicated documents in `./docs/`:

| Document | Purpose |
| --- | --- |
| [`./docs/README.md`](./docs/README.md) | Full documentation index and contributor navigation guide. |
| [`./docs/architecture.md`](./docs/architecture.md) | Technical architecture, sequence diagrams, background worker sync strategy, storage schemas, and 3-tier interception flow. |
| [`./docs/decisions.md`](./docs/decisions.md) | Architecture Decision Records (ADRs) tracking architectural decisions and trade-offs. |
| [`./docs/tech-debt.md`](./docs/tech-debt.md) | Technical debt registry and deferred refactoring tasks. |
| [`./docs/backlog-notes.md`](./docs/backlog-notes.md) | Feature context log and scope boundary rationale. |
| [`./docs/event-debugger.md`](./docs/event-debugger.md) | Guide for `eventDebugger.ts` and YouTube DOM event diagnostic controller. |
| [`./docs/experiment-debugger.md`](./docs/experiment-debugger.md) | Guide for `experimentDebugger.ts`, `window.__ytExperiments`, and feature flag simulation. |

---

## 2. Architecture & Codebase

- **Documentation Index**: [`docs/README.md`](./docs/README.md)
- **Full architecture, data flows & sequence diagrams**: [`docs/architecture.md`](./docs/architecture.md)
- **Key entry points & layers**:
  - **Background Worker (`src/pages/background/`)**: `background.ts` (dispatcher), `syncRunner.ts` (execution lock & tab engagement checks), `sync.ts` (orchestration & MV3 keepalive), `innertubeClient.ts` (auth & client policy), `playlistFetcher.ts` (continuation generator), `cacheReconciliation.ts` (ID-anchored merge), `sessionCoordinator.ts` (session transitions & preemption), `alarms.ts` (scheduling & exponential backoff), `innertubeCache.ts` (ICache storage), `videoMapper.ts` (node normalization), `backgroundLogger.ts` (unified logging).
  - **Content Scripts (`src/pages/content/`)**: `mainWorld.iife.ts` (MAIN world hooks, 3-tier interception with cold-load deferral gate), `content.ts` (isolated sensor & storage bridge), `FeedSessionManager.ts` (pagination cursor & native chip state), `feedModifier.ts` (mutation router), `dispatchSessionInfo.ts` (session extraction), `eventDebugger.ts` (event logging controller).
  - **Adapters Layer (`src/adapters/youtube/`)**: `feedExtractor.ts`, `feedInjector.ts`, `cardCreator.ts`, `menuCreator.ts`, `commandBuilder.ts`, `adFilter.ts`, `notifier.ts`.
  - **Options UI (`src/pages/options/`)**: Svelte 5 declarative UI layer using runes (`$state`, `$derived`, `$effect`), store `stores/settings.svelte.ts`, components (`PresetSelectInput.svelte`, `SyncStatusBar.svelte`, `DisplayModeSection.svelte`, etc.).
  - **Shared Contracts (`src/shared/`)**: `types.ts` (canonical interfaces), `schemas.ts` (Valibot runtime validation), `storage.ts` (typed chrome.storage wrappers), `bridge.ts` (DOM/postMessage channels), `pageRouter.ts` (route resolution), `logger.ts`, `logFormatter.ts`.

---

## 3. Code Quality Standards & Agent Constraints

Rules are split into two tiers with different enforcement weight:

- **MUST** — architectural invariants. Violation is a blocker, not a style debate. Exceptions require a `// RULE EXCEPTION: <reason>` comment.
- **SHOULD** — structural and stylistic preferences. Violations are code review comments; deviations are acceptable when the trade-off is explicit.

### MUST: Architectural Invariants

1. **Never Guess APIs or Shapes.** Rely strictly on provided types, interfaces, and documented paradigms. Do not invent phantom properties or use `any`-type gymnastics to force-access deep object structures. If a type is missing, ask or use safe narrowing. **Do not add `.field ?? .fieldCamelCase ?? .fieldOtherName` fallbacks "just in case" — each alternative must be verified against a real production capture from this project's actual data flow.**

2. **Strict Typing — No `any` Bypass.** All data boundaries (messages, API responses, storage schemas, Chrome actions) must have strict TypeScript types. Never use `any` to bypass an existing type. Use type guards (`'field' in x`) or fix the upstream type.

3. **Boundary Normalization — Parsed Once, Typed Forever.** 
   - **External Trust Boundaries:** Parse and normalize untrusted external data (such as YouTube API payloads, HTTP responses, or `onMessageExternal`) once at the boundary using **valibot schemas** (`v.object(...)`, `isSchemaValid()`). Once parsed into a strict TypeScript type, do not propagate raw untrusted types (`unknown` / `any`) to internal layers.
   - **Internal IPC & Storage Boundaries:** Do NOT use Valibot for high-frequency internal IPC (`sendMessage`) or standard `chrome.storage` reads. Since the extension is deployed as an atomic package, trust TypeScript (`as Type`) to avoid performance overhead. Use runtime validation internally ONLY for `onInstalled` migrations or long-lived configs like `AppSettings`.

4. **Reuse Existing Project Types & Schemas.** Before defining any new type, interface, or schema, inspect [`src/shared/types.ts`](./src/shared/types.ts) and [`src/shared/schemas.ts`](./src/shared/schemas.ts). Do not introduce duplicate, parallel, or ad-hoc types for domain concepts that already have canonical definitions (e.g., `CachedVideo`, `AppSettings`, `SyncMeta`, `SessionInfo`, `ExtensionMessage`).

5. **Results-as-Objects for Expected Failures.** If a per-item failure is *expected and recovered from* (e.g. a video in a playlist has malformed metadata but the batch continues), return `null` or `{ value, error }` — never throw a custom error class meant to be caught and handled. Exceptions are for truly abnormal flow halts (schema drift, auth loss) that stop the whole operation. Never pass partial success data as a property of a caught exception.

6. **Blast Radius Analysis.** Before modifying any shared type, interface, constant, utility function, or schema — search for ALL usages across the codebase first. A change to `types.ts` or `schemas.ts` without updating all consumers is a broken change, even if TypeScript doesn't immediately error.

7. **Explicit Error Handling & Logging.** Every asynchronous operation must have explicit error handling (`try/catch`). Errors at boundaries (API, message passing, storage) must be wrapped or caught — never silently swallowed. Use the namespaced `logger` ([`src/shared/logger.ts`](./src/shared/logger.ts)) for all logging. Fail loudly in dev/tests; degrade gracefully in production content scripts to prevent crashing the main YouTube tab context.

8. **No Recursive JSON Traversals.** Do not use recursive JSON traversal (e.g. deep key searching) to extract video information from YouTube's payloads. Implement explicit, path-based schema traversals (`extractFeedItems`, `extractRichGrid`). This ensures early detection of YouTube structure changes.

---

### SHOULD: Structural & Stylistic Preferences

- **Single Responsibility & Readability.** Each module/function must do exactly one thing. Prefer explicit, readable code over meta-programming abstractions. Before writing a complex solution, ask: is there a simpler way? Less code = fewer failure points.

- **Avoid Duplication — Extract Shared Utilities.** If you write the exact same logic, validation, or parsing twice, extract a shared generic utility. Includes: repeated `asRecord()`, repeated null-guard chains, repeated JSON parsing strategies. Before introducing a workaround or hardcoded path, ask: *"What if this pattern is needed in 5 other places?"* If yes, design a proper abstraction first.

- **Named Constants, Never Magic Numbers.** All numeric or string literals that appear more than once, or whose meaning is not immediately obvious from context, must be named constants at the module or file level. Example: `QUICK_SYNC_PAGE_SIZE = 20`, not `total: 20` in one place and `Math.ceil(x / 20)` elsewhere.

- **Size Limits as Refactor Signals.** Max file length ~200 lines; max function length ~30 lines; nesting depth ≤ 3 levels. Treat breaches as a signal to split into focused sub-modules or extract helper functions, not as hard compile errors.

- **No Barrel Files.** Do not re-export modules using `index.ts`. Import module files directly.

- **Naming Conventions.** Variables describe *what*, functions describe *action* (`getPlaylistItems`, `buildFullFeedPage`).

- **UI Framework: Svelte 5.** The options page (`src/pages/options/`) uses **Svelte 5** for declarative UI rendering (settings page + popup).

---

### Third-Party Library Integration

When modifying or creating wrappers for external libraries (e.g. `youtubei.js`), review project ADRs and relevant tests first. Avoid unnecessary monkey-patching and use project-standard error handling and type-guards.

---

### 3.8 Common Code Smells & Antipatterns

Watch for these patterns and refactor them immediately:

| Smell | Why It's Bad | Fix |
| --- | --- | --- |
| `fn(...).catch(() => {})` | Silent failures hide bugs; unaware what went wrong | Log in catch, or handle explicitly |
| `value as any` in the middle of a function | Bypasses type safety and hides a type error | Use type guards (`'field' in x`) or fix the upstream type |
| Two functions that do the same `if (x?.a?.b?.c)` | Duplicated null-check chains | Extract `const schema = v.object(...); isSchemaValid(schema, x)` |
| `field1 ?? field2 ?? field3` with no comment | Undocumented fallback order; which one is authoritative? | Comment why each fallback exists, or consolidate to one real source |
| Magic numbers (`20`, `5`) scattered across code | Meaning lost; breaking one instance doesn't break the rest | Use named constants (`QUICK_SYNC_PAGE_SIZE`, `CHECKPOINT_INTERVAL`) |
| `try { expected_outcome } catch { e instanceof CustomError ? recoverable : throw }` | Exceptions used for control flow | Return `{ value, error }` objects instead |
| `function f(a, b, c, d = 1, e = 2, f = 3)` | Position-dependent; hard to trace calls | Use options object: `function f(a, b, options: { c?, d?, e? })` |

---

## 4. Workflow & Verification Instructions

### 4.1 Tiered Verification Protocol

Match verification strictly to the blast radius of changes. **Do NOT default to `yarn verify` for local edits.**

| Scope of Change | Command(s) to Run | Expected Duration |
| --- | --- | --- |
| **Local TS module** | `yarn test <path/to/file.test.ts>`<br>`yarn typecheck` (only if types changed) | ~1–3s |
| **Svelte UI (`.svelte`)** | `yarn check:svelte`<br>`yarn test <path/to/file.test.ts>` (if test exists) | ~6s |
| **Cross-cutting / Final** | `yarn verify` | ~19s |
| **Docs / CSS / comments** | *None* (skip all checks) | 0s |

> [!IMPORTANT]
> - **Cross-cutting (requires `yarn verify`)**: changes to `src/shared/` (`types.ts`, `schemas.ts`, `storage.ts`), multi-module refactors, dependencies, or completing full multi-step tasks.
> - **Local changes**: NEVER run `yarn verify`. Run targeted test (`yarn test <file.test.ts>`) and/or `yarn typecheck`.
> - **DO NOT run `yarn build` / `yarn build:all`** after routine edits; packaging verification only when explicitly asked.

### 4.2 Useful Commands for AI Agents

| Command | Action | When to use |
| --- | --- | --- |
| `yarn test <path>` | Runs targeted Vitest suite (<1s). | Verifying local module changes. |
| `yarn typecheck` | Fast canonical TypeScript check (`tsc --noEmit`, ~3.5s). | Verifying TS types across codebase. |
| `yarn check:svelte` | Validates Svelte component types/templates (`svelte-check`). | Verifying Svelte UI components. |
| `yarn verify` | Executes `tsc` + `svelte-check` + `knip` + `vitest`. | Tier 3 cross-cutting edits / final feature handoff. |
| `yarn build:all` | Compiles extensions for Chrome & Firefox. | Verifying bundler output on request. |

---

## 5. Testing Strategy

### 5.1 Testing Principles

- **Test behavior, not implementation** — Tests assert what the module outputs for given inputs, not internal variable state.
- **Isolation by default** — Unit tests mock external boundaries (API responses, DOM elements, `chrome.storage`).
- **Deterministic execution** — No tests depend on wall-clock timing or un-seeded randomness.
- **Fast feedback loop** — The entire unit test suite must execute in under 3 seconds.

### 5.2 Test Organization

- Unit test files live right next to the source files they test (`foo.ts` → `foo.test.ts`).
- Mock fixtures and sanitized sample payloads live in test fixtures.

---

## 6. Documentation Maintenance Rules

To prevent documentation rot, all developers and AI agents must adhere to the following rules:

1. **Post-Implementation Documentation**: When modifying architectural layers, message passing schemas, storage layouts, or user configuration, update [`docs/architecture.md`](./docs/architecture.md) *after* completing and verifying production code changes.
2. **Review Check**: Before completing any task, check `./docs/` to ensure all described patterns match the final verified implementation exactly.

---

## 7. Definition of Done

A task is NOT complete until ALL of the following are true:

1. **All instances fixed**: Searched the codebase for the same pattern/issue; all occurrences addressed — not just the one described in the task.
2. **Types consistent**: Any type/interface/schema changes propagated to all usages.
3. **Tests pass**: Targeted checks pass per §4.1 Tiered Verification Protocol. Run `yarn verify` ONLY for cross-cutting edits (Tier 3) or final feature completion.
4. **Tests updated**: If behavior changed, relevant tests updated or added.
5. **Docs current**: If architecture/storage/messages changed, `docs/` updated.
6. **No orphaned code**: No dead imports, unused variables, or dangling references.
7. **Anti-pattern review**: Before declaring Done, re-read the smells table in §3.8 and verify that none of those patterns appear in the diff. Passing `yarn verify` is necessary but not sufficient — if the diff contains a smell from §3.8, the task is **not done**.
