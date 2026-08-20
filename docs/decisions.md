# Architecture Decision Log

This log records major architectural decisions (ADRs) and their rationale.

---

## [0002] Grid Column Calculation Strategy & Failure Handling

**Date:** 2026-08-05
**Status:** Accepted

### Context
Watch Later feed injection requires calculating the current grid column count (`pageSize = columns * 4`). YouTube frequently updates layout formulas and executes A/B experiment flags (e.g., dynamic offsets, AI companion thresholds, guide compensation). Attempting to fully guess or replace YouTube's internal layout engine in extension code creates a maintenance nightmare and subtle rendering bugs across A/B test cohorts.

### Decision
We adopt a **Two-Tier Strategy** with strict failure boundaries:

1. **Tier 1 (Primary - DOM CSS Variable)**: Read `--ytd-rich-grid-items-per-row` directly from `ytd-rich-grid-renderer`. This reads YouTube's computed layout state and is 100% immune to algorithm drift.
2. **Tier 2 (Fallback - Pure Math Calculation)**: Executed ONLY during pre-render cold load (~100–500ms window before Polymer mounts). Mirrors YouTube's exact internal formula (`calcElementsPerRow`, `adjustRichGridWidth`, `_.fgT`).
3. **No Guessing Runtime State**: Runtime DOM parameters (CSS vars `--app-drawer-width`, `--ytd-mini-guide-width`, and Polymer state `ytdApp.guideUserStateOpened`) are structured into an all-or-nothing nullable `GuideState` block. If any piece is unavailable, guide compensation is skipped cleanly rather than guessed using fallback constants.

### Consequences
- **Pros**: Zero rendering drift for all continuation pages and rendered grids (Tier 1). Pre-render fallback (Tier 2) relies on direct Polymer properties (`ytdApp.guideUserStateOpened`) rather than brittle `localStorage` bitfield probes.
- **Cons & Risk**: A/B experiment flags unknown to our fallback formula can cause a 1-column discrepancy during the initial ~100–500ms cold load. This self-corrects on the first scroll continuation.
- **Diagnostics**: DEV mode logs drift warnings if Tier 1 (DOM) and Tier 2 (Math) yield different results. Console inspection script verifies CSS var, Polymer properties, and active `EXPERIMENT_FLAGS`.