# Documentation Index

Read this index first. Current contracts describe the implementation to maintain; archived notes contain dated evidence and are not runtime specifications.

## Current documentation

| Document | Scope |
| --- | --- |
| [`architecture.md`](./architecture.md) | Runtime components, data flow, storage and cross-module contracts. |
| [`decisions.md`](./decisions.md) | Accepted architectural decisions and their rationale. |
| [`storage-migrations.md`](./storage-migrations.md) | Persistent storage initialization, migration and recovery contract. |
| [`diagnostics.md`](./diagnostics.md) | Production/DEV logging, support recording, JSON export and investigation workflow. |
| [`extension-identity.md`](./extension-identity.md) | Client-side LaterFeed sign-in integration and its consumed API contract. |
| [`plus-integration.md`](./plus-integration.md) | Trial, signed access, checkout, payment return and settings downgrade. |
| [`youtube/horizontal-top-row.md`](./youtube/horizontal-top-row.md) | Optional horizontal row contract, dependencies, recovery and acceptance criteria. |
| [`tech-debt.md`](./tech-debt.md) | Current deferred work only. |
| [`ui-studio.md`](./ui-studio.md) | UI preview workflow. |
| [`releasing.md`](./releasing.md) | Versioning rules, changelog workflow, packaging and GitHub/store release process. |
| [`event-debugger.md`](./event-debugger.md), [`experiment-debugger.md`](./experiment-debugger.md) | Developer-only YouTube diagnostics. |
| [`youtube/notifications.md`](./youtube/notifications.md) | LaterFeed notifications on YouTube. |

## Review and design notes

[`plus-maintainability-plan.md`](./plus-maintainability-plan.md) is the implementation queue for simplifying Plus workflows, state ownership and the options UI. Start with the first open slice.

[`plus-refactoring-plan.md`](./plus-refactoring-plan.md) records the implemented checkout, receipt and panel fixes and the acceptance criteria for the client refactoring.

[`cache-home-diagnostics-proposal.md`](./cache-home-diagnostics-proposal.md) is the original research proposal. The owner approved a smaller logging/support-recording design; the implemented contract is [diagnostics.md](./diagnostics.md). The research did not establish the incident's root cause.

## Historical reference

[`archive/`](./archive/README.md) and [`youtube/archive/`](./youtube/archive/) contain condensed research records. They are not authoritative for current implementation, release state or compatibility. Use the current contract linked from each record.

## Project guidance

See [`../AGENTS.md`](../AGENTS.md) for repository workflow and implementation invariants. The product overview and setup are in [`../README.md`](../README.md).
