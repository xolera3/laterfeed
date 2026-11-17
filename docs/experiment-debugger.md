# YouTube Experiment Debugger Guide (`experimentDebugger.ts`)

The YouTube Experiment Debugger ([`src/pages/content/experimentDebugger.ts`](../src/pages/content/experimentDebugger.ts)) and Presets ([`src/pages/content/experimentPresets.ts`](../src/pages/content/experimentPresets.ts)) provide an in-browser diagnostic controller designed to simulate, force, search, and diff YouTube feature flags (`EXPERIMENT_FLAGS` and `EXPERIMENTS_FORCED_FLAGS`) in real-time.

When explicitly initialized, it attaches interception hooks to `window.ytcfg` and exposes a dynamic controller on `window.__ytExperiments` in the MAIN world context.

Initialization is now explicit: run `window.__ytStartExperimentDebugger()` in the DEV MAIN console before using `window.__ytExperiments`. No config hooks or persisted overrides are applied automatically during document startup. This tool changes experiments and is separate from passive support recording; use a dedicated development reproduction when early configuration interception is required.

---

## 1. Overview & Purpose

YouTube releases new UI and architectural changes through **experiment flags** (A/B feature toggles). Different users, browsers, or regions run completely different versions of YouTube simultaneously (e.g., Polymer vs. Wiz Component-on-Web, redesigned lockup cards, modified continuation actions).

The Experiment Debugger allows developers of `yt-watchlater` to:
1. **Force tomorrow's YouTube (`canary` preset):** Test how the extension reacts to upcoming Wiz CoW architecture and modern lockup card view models before Google rolls them out globally.
2. **Force yesterday's YouTube (`classic` preset):** Ensure backward compatibility with classic Polymer layouts.
3. **Inspect and Search ~3,000+ native YouTube flags (`search()`):** Instantly find flags related to feeds, lockups, shelves, grids, or continuations.
4. **Diff overrides against native values (`diff()`):** See exactly what flags are altered on the current page.
5. **Persist across page reloads (`localStorage`):** Overrides persist across hard reloads, so YouTube boots directly into the desired experiment state.

---

## 2. DevTools Console Access

> [!NOTE]
> **Development Builds Only:**
> `experimentDebugger.ts` is guarded by `if (__DEV__)` in [`mainWorld.iife.ts`](../src/pages/content/mainWorld.iife.ts) and tree-shaken out of production extension builds. It is only active in development (`yarn dev` / `__DEV__ === 'true'`).

Because `experimentDebugger` runs in the page context (MAIN world):

1. Open YouTube (`https://www.youtube.com`).
2. Open DevTools (**F12** or **Ctrl+Shift+I** / **Cmd+Option+I**) and navigate to the **Console** tab.
3. Ensure the execution context dropdown is set to `top` (the default YouTube page context).
4. Interact with `window.__ytExperiments`.

---

## 3. Controller API (`window.__ytExperiments`)

| Method / Property | Type / Signature | Description |
| --- | --- | --- |
| `preset(name)` | `(name: string) => void` | Activates a built-in preset and prompts page reload. |
| `set(flag, value)` | `(flag: string, value: boolean \| number \| string) => void` | Sets or overrides a single experiment flag. |
| `set(flagsMap)` | `(flags: Record<string, boolean \| number \| string>) => void` | Sets multiple experiment flags at once. |
| `enable(flag)` | `(flag: string) => void` | Shorthand for `set(flag, true)`. |
| `disable(flag)` | `(flag: string) => void` | Shorthand for `set(flag, false)`. |
| `get(flag)` | `(flag: string) => unknown` | Prints and returns the effective value of a flag (showing native vs. overridden). |
| `search(query)` | `(query: string \| RegExp) => Record<string, unknown>` | Searches all native flags matching a substring or regex. |
| `diff()` | `() => Record<string, { override, native }>` | Prints a formatted table comparing active overrides with native YouTube values. |
| `listPresets()` | `() => Record<string, Record<string, unknown>>` | Lists all available presets and their flags. |
| `reset()` | `() => void` | Clears all overrides and restores native YouTube behavior. |
| `reload()` | `() => void` | Convenient shorthand for `location.reload()`. |
| `help()` | `() => void` | Prints interactive cheat sheet and command guide to DevTools console. |
| `status()` | `() => void` | Prints current active preset, override count, and total native flags captured. |
| `clearStorage()` | `() => void` | Clears persisted overrides from `localStorage`. |
| `destroy()` | `() => void` | Deletes `window.__ytExperiments` reference. |
| `activePreset` | `string \| null` (getter) | Currently active preset name (or `null` if custom flags are set). |
| `overrides` | `Record<string, unknown>` (getter) | Readonly copy of currently active overrides. |

---

## 4. Built-In Presets

### 4.1 `canary` (Tomorrow's YouTube / Wiz CoW Architecture)
Simulates YouTube's upcoming Component-on-Web (CoW) architecture, Incremental DOM optimizations, and modern badge/button view models:
```javascript
__ytExperiments.preset('canary');
```
Flags forced:
* `web_enable_cow_rich_item_renderer: true` — Renders feed items using Wiz CoW.
* `web_enable_cow_rich_shelf_renderer: true` — Renders feed shelves using Wiz CoW.
* `enable_wiz_context_per_component: true` — Attaches Wiz context to each component.
* `web_enable_wiz_desktop_shell: true` — Enables Wiz desktop shell.
* `enable_lockup_redesign: true` — Enables modern video card lockup view models.
* `web_modern_badge_view_model: true` — Modern badge view model.
* `web_modern_buttons: true` — Modern button styling and view models.
* `enable_neon_buttons: true` — Modern neon button styling.
* `enable_grid_shelf_view_model_for_desktop_shorts_grid: true` — Grid shelf view model.
* `modernize_structured_description_playlist_lockups_v2: true` — Modern playlist lockups.
* `cow_optimize_idom_compat: true` — CoW Incremental DOM optimization.
* `enable_wiz_queue_effect_and_on_init_initial_runs: true` — Wiz effect lifecycle.
* `browse_reload_continuations_migration_home: true` — Modern homepage continuations migration.
* `browse_next_continuations_migration_playlist: true` — Modern playlist continuations migration.

> [!NOTE]
> **Expected Failure State for Canary:**
> Activating `canary` simulates YouTube's upcoming architecture. Because `yt-watchlater`'s feed modifier currently expects Polymer JSON nodes (`richItemRenderer`), activating `canary` may cause Watch Later feed injection to pass through unmodified until CoW adapter mappings are implemented. This diagnostic breakage is intentional: it allows testing and developing new adapters ahead of global YouTube releases.

### 4.2 `classic` (Yesterday's YouTube / Pure Polymer Legacy)
Disables modern UI redesigns, CoW, and continuations migration to verify backward compatibility with older Polymer states:
```javascript
__ytExperiments.preset('classic');
```
Flags forced:
* `web_enable_cow_rich_item_renderer: false`
* `web_enable_cow_rich_shelf_renderer: false`
* `enable_wiz_context_per_component: false`
* `web_enable_wiz_desktop_shell: false`
* `enable_lockup_redesign: false`
* `web_modern_buttons: false`
* `enable_neon_buttons: false`
* `web_modern_dialogs: false`
* `web_modern_tabs: false`
* `web_modern_collections: false`
* `modernize_structured_description_playlist_lockups_v2: false`
* `enable_programmed_playlist_redesign: false`
* `cow_optimize_idom_compat: false`
* `browse_reload_continuations_migration_home: false`
* `browse_next_continuations_migration_playlist: false`

### 4.3 `performance` (DOM Node Recycling & Stable Lists)
Forces memory and rendering optimizations identified from production dumps:
```javascript
__ytExperiments.preset('performance');
```
Flags forced:
* `kevlar_tuner_should_defer_detach: true` — Defer DOM detach in Kevlar.
* `defer_menus: true` — Defer menu rendering until interaction.
* `defer_overlays: true` — Defer overlay rendering.
* `enable_button_behavior_reuse: true` — Component reuse for button behaviors.
* `kevlar_should_maintain_stable_list: true` — Maintain stable DOM node list.
* `kevlar_tuner_should_reuse_components: true` — Reuse components during virtual scroll.
* `kevlar_disable_background_prefetch: true` — Minimize background network usage.
* `web_fix_reused_component_impression_logging: true` — Fix telemetry for recycled items.
* `json_condensed_response: true` — Condensed JSON payloads.

### 4.4 `grid_compact` (High-Density 6-Column Grid)
Forces high-density homepage grid layout to test card compacting:
```javascript
__ytExperiments.preset('grid_compact');
```
Flags forced:
* `rich_grid_default_max_items_per_row: 6`
* `rich_grid_min_item_width: 240`
* `rich_grid_max_item_width: 400`
* `rich_grid_enable_dynamic_offset: true`
* `web_rich_grid_row_margin: 8`

### 4.5 `grid_spacious` (Low-Density 3-Column Grid)
Forces large video cards with 3 items per row to test high-resolution card rendering:
```javascript
__ytExperiments.preset('grid_spacious');
```
Flags forced:
* `rich_grid_default_max_items_per_row: 3`
* `rich_grid_min_item_width: 450`
* `rich_grid_max_item_width: 800`
* `rich_grid_enable_dynamic_offset: true`
* `web_rich_grid_row_margin: 24`

### 4.6 `continuations_migration` (Infinite Scroll & Reload Continuations Migration)
Isolates continuation endpoint migration testing without enabling Wiz CoW:
```javascript
__ytExperiments.preset('continuations_migration');
```
Flags forced:
* `browse_reload_continuations_migration_home: true` — Modern reload continuation tokens.
* `browse_next_continuations_migration_playlist: true` — Modern playlist continuation tokens.

---

## 5. Practical Usage Examples

### 5.1 Quick Start: Activate Canary and Reload
```javascript
__ytExperiments.preset('canary');
location.reload();
```

### 5.2 Search YouTube Flags for Specific Features
Find any flag in YouTube's active engine mentioning `lockup`, `grid`, or `shelf`:
```javascript
// Substring search:
__ytExperiments.search('lockup');

// Regular expression search:
__ytExperiments.search(/rich_item|cow/i);
```

### 5.3 Inspect a Flag's Value
Check whether a flag is natively active in your current session:
```javascript
__ytExperiments.get('web_enable_cow_rich_item_renderer');
// Outputs: { effective: false, isOverridden: false, native: false }
```

### 5.4 Override an Arbitrary Flag
Test a specific flag reported in a GitHub issue or community post:
```javascript
__ytExperiments.set('web_modern_buttons', true);
location.reload();
```

### 5.5 View Diff of Overrides
Check which flags are currently altered compared to what YouTube's server delivered:
```javascript
__ytExperiments.diff();
```

### 5.6 Reset to Vanilla YouTube
```javascript
__ytExperiments.reset();
location.reload();
```

---

## 6. Technical Implementation Details

1. **Execution Timing:**
   `public/mainWorld.js` runs at `document_start` before inline `<script>` tags on `https://www.youtube.com` execute.
2. **`ytcfg.set` Interception & Backend Propagation (`TBS()` / `HR8()`):**
   Supports both single-object (`ytcfg.set({...})`) and key-value (`ytcfg.set(key, val)`) invocations. Inbound configuration arguments are pre-mutated in place *before* invoking YouTube's original `set()`, ensuring that `EXPERIMENT_FLAGS` (for Kevlar client JS) and `EXPERIMENTS_FORCED_FLAGS` are written atomically into the configuration registry.
   When YouTube makes Innertube API backend network requests (`/youtubei/v1/browse`, `next`, `player`), Kevlar's internal `TBS()` (or `HR8()`) helper packages all entries from `EXPERIMENTS_FORCED_FLAGS` into `context.request.internalExperimentFlags = [{ key, value }]`. This forces YouTube's backend to deliver responses matching the target experiment branch (e.g. view models instead of renderers). System configuration properties (`CLIENT_CANARY_STATE`) are strictly isolated and applied only to root config.
3. **Ecosystem Compatibility:**
   Registers a callback with `window._ytConfigHacks` and dispatches configuration updates to other registered community hooks (e.g. *YouTube EXPERIMENT_FLAGS Tamer*).
4. **Lightweight Native Baseline ($O(N)$ Overhead) & Full Cleanup:**
   Persisted under `localStorage['yt_experiment_overrides']`. Zero runtime memory or CPU overhead when no overrides are configured (avoids cloning ~3,000 flags). When overrides are active, only the native baselines of the actively overridden keys are tracked. Calling `reset()` or switching presets restores captured native flags and scrubs injected entries from `EXPERIMENTS_FORCED_FLAGS` to prevent flag leakage.
