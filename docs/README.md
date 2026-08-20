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

### 3. Deep-Dive Research & YouTube Internals

Detailed research on YouTube's internal APIs, Kevlar rendering engine, and payload structures is located in [`dev-data/research/internals/`](../dev-data/research/internals/README.md):

- **[`kevlar-feed-replacement.md`](../dev-data/research/internals/kevlar-feed-replacement.md)**: Kevlar action bus, synthetic continuations, memory references.
- **[`kevlar-grid-layout.md`](../dev-data/research/internals/kevlar-grid-layout.md)**: Dynamic column calculation formulas, CSS vars, guide offsets.
- **[`filter-chips-lifecycle.md`](../dev-data/research/internals/filter-chips-lifecycle.md)**: Topic chips lifecycle, `isCacheHit`, feed shielding.
- **[`video-sorting-analysis.md`](../dev-data/research/internals/video-sorting-analysis.md)**: Watch Later sorting behaviors, pagination stability, cache checkpoints.
- **[`schema-differences-web-mweb.md`](../dev-data/research/internals/schema-differences-web-mweb.md)**: WEB vs. MWEB payload structures.

---

### 4. Development Data & Privacy Policy

- **Raw Network Captures (`dev-data/raw-captures/`)**: Full raw JSON payloads from YouTube (`ytInitialData`, `/browse`, playlist responses) may contain confidential data (session tokens, account IDs, personalized recommendations).