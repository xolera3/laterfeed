# Documentation Index

Welcome to the `yt-watchlater` documentation directory. This project replaces YouTube homepage algorithmic recommendation feeds with videos from the user's Watch Later playlist by mutating YouTube's Kevlar JSON payloads in-place before rendering.

---

## 🗺️ Documentation Map

### 1. Core Architecture & Specifications

| Document | Description |
| --- | --- |
| [`architecture.md`](./architecture.md) | Technical architecture, synchronous Kevlar capture, background sync engine, storage schemas, and sequence diagrams. |
| [`storage-migrations.md`](./storage-migrations.md) | Version-1 initialization, global storage readiness, the empty production migration registry, journal recovery, and the developer workflow for persisted-data changes. |
| [`extension-identity.md`](./extension-identity.md) | Opt-in LaterFeed Google sign-in: test-build configuration, session storage, IPC ownership and remaining Chrome/Firefox acceptance. |
| [`youtube/horizontal-top-row.md`](./youtube/horizontal-top-row.md) | Optional horizontal top row: ownership, verified YouTube contracts, performance/recovery criteria, acceptance checks and limits. |

---

### 2. Project Tracking & Architectural Decisions

| Document | Description |
| --- | --- |
| [`decisions.md`](./decisions.md) | Architecture Decision Records (ADRs), including the background-owned versioned storage migration framework. |
| [`tech-debt.md`](./tech-debt.md) | Registry of deferred refactoring tasks, optimizations, and technical debt items. |
| [`backlog-notes.md`](./backlog-notes.md) | Rationale for scope boundaries, consciously omitted features, and protocol discovery notes. |
| [`server-auth-ux-alignment.md`](./server-auth-ux-alignment.md) | Server coordination prompt for account selection/display, session renewal, public pricing and Plus integration dependencies. |

---

### 3. Development & Diagnostics

| Document | Description |
| --- | --- |
| [`../AGENTS.md`](../AGENTS.md) | Agent scope, trust boundaries, error ownership and local verification workflow. |
| [`ui-studio.md`](./ui-studio.md) | Default UI development workflow, A/B comparison, review links and preview scenarios. |
| [`event-debugger.md`](./event-debugger.md) | Usage guide for `eventDebugger.ts`, DevTools console commands (`window.__ytDebug`), and YouTube DOM event monitoring. |
| [`experiment-debugger.md`](./experiment-debugger.md) | Usage guide for `experimentDebugger.ts`, DevTools console commands (`window.__ytExperiments`), presets (Canary/Wiz, Classic), and YouTube feature flag simulation. |
| [`youtube/account-identity-2026-10-26.md`](./youtube/account-identity-2026-10-26.md) | Source evidence and proposed profile identifier for per-account settings, including validation limits and browser checks still required. |
| [`youtube/home-feed-lifecycle-2026-10-23.md`](./youtube/home-feed-lifecycle-2026-10-23.md#maintenance-entry-point) | Start here for Home feed maintenance: code map, invariants, validation limits; source/runtime research follows. |
| [`youtube/home-feed-production-readiness-2026-10-23.md`](./youtube/home-feed-production-readiness-2026-10-23.md) | Production review of the lifecycle change: fixed blockers, bounded persistent feed logging, final checks, release artifacts and browser-validation limits. |
| [`youtube/horizontal-row-prototype.md`](./youtube/horizontal-row-prototype.md) | Historical native-shelf experiments and timing research, preserved in Git. |
| [`youtube/custom-scroll-prototype.md`](./youtube/custom-scroll-prototype.md) | Custom-container research history: source evidence, experiments, browser observations and preserved checkpoints. |
