# Documentation Index

Read this index first. Current contracts describe the implementation to maintain; archived notes contain dated evidence and are not runtime specifications.

## Current documentation

| Document | Scope |
| --- | --- |
| [`architecture.md`](./architecture.md) | Runtime components, data flow, storage and cross-module contracts. |
| [`decisions.md`](./decisions.md) | Accepted architectural decisions and their rationale. |
| [`storage-migrations.md`](./storage-migrations.md) | Persistent storage initialization, migration and recovery contract. |
| [`extension-identity.md`](./extension-identity.md) | Client-side LaterFeed sign-in integration and its consumed API contract. |
| [`youtube/horizontal-top-row.md`](./youtube/horizontal-top-row.md) | Optional horizontal row contract, dependencies, recovery and acceptance criteria. |
| [`tech-debt.md`](./tech-debt.md) | Current deferred work only. |
| [`ui-studio.md`](./ui-studio.md) | UI preview workflow. |
| [`event-debugger.md`](./event-debugger.md), [`experiment-debugger.md`](./experiment-debugger.md) | Developer-only YouTube diagnostics. |
| [`youtube/notifications.md`](./youtube/notifications.md) | YouTube notification adapter reference. |

## Planned integration

[`plus-integration.md`](./plus-integration.md) records the accepted offer, automatic post-sign-in trial and purchase UX, available public API dependencies and client implementation sequence. Public offer loading is implemented; access, activation/recovery and checkout remain planned.

[`cache-home-diagnostics-proposal.md`](./cache-home-diagnostics-proposal.md) evaluates current cache/Home diagnostics and proposes opt-in local decision tracing. It is awaiting architectural approval and does not establish the incident's root cause or change the current runtime contract.

## Historical reference

[`archive/`](./archive/README.md) and [`youtube/archive/`](./youtube/archive/) contain condensed research records. They are not authoritative for current implementation, release state or compatibility. Use the current contract linked from each record.

## Project guidance

See [`../AGENTS.md`](../AGENTS.md) for repository workflow and implementation invariants. The product overview and setup are in [`../README.md`](../README.md).
