# Documentation Index

Welcome to the `yt-watchlater` documentation directory. This project replaces YouTube homepage algorithmic recommendation feeds with videos from the user's Watch Later playlist by mutating YouTube's Kevlar JSON payloads in-place before rendering.

---

## 🗺️ Documentation Map

### 1. Core Architecture & Specifications

| Document | Description |
| --- | --- |
| [`architecture.md`](./architecture.md) | Technical architecture, 3-tier interception flow, background sync engine, storage schemas, and sequence diagrams. |

---

### 2. Project Tracking & Architectural Decisions

| Document | Description |
| --- | --- |
| [`decisions.md`](./decisions.md) | Architecture Decision Records (ADRs) tracking foundational technical choices (e.g. grid calculation strategy). |
| [`tech-debt.md`](./tech-debt.md) | Registry of deferred refactoring tasks, optimizations, and technical debt items. |
| [`backlog-notes.md`](./backlog-notes.md) | Rationale for scope boundaries, consciously omitted features, and protocol discovery notes. |

---

### 3. Development & Diagnostics

| Document | Description |
| --- | --- |
| [`../AGENTS.md`](../AGENTS.md) | Agent scope, trust boundaries, error ownership and local verification workflow. |
| [`event-debugger.md`](./event-debugger.md) | Usage guide for `eventDebugger.ts`, DevTools console commands (`window.__ytDebug`), and YouTube DOM event monitoring. |
| [`experiment-debugger.md`](./experiment-debugger.md) | Usage guide for `experimentDebugger.ts`, DevTools console commands (`window.__ytExperiments`), presets (Canary/Wiz, Classic), and YouTube feature flag simulation. |
| [`youtube/horizontal-row-prototype.md`](./youtube/horizontal-row-prototype.md) | Experimental native horizontal first row: scope, source evidence, limitations, and manual browser checks. |
| [`youtube/custom-scroll-prototype.md`](./youtube/custom-scroll-prototype.md) | Planned custom horizontal container with native cards: preserved experiments, stability requirements and compatibility gate. |
