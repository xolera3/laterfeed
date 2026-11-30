# YouTube Event Debugger Guide (`eventDebugger.ts`)

The YouTube Event Debugger ([`src/pages/content/eventDebugger.ts`](../src/pages/content/eventDebugger.ts)) is an in-browser diagnostic utility designed to monitor, filter, and inspect YouTube's internal Kevlar/Polymer DOM events and Redux-like action dispatches in real-time.

It attaches capture-phase event listeners to the `window` and exposes a dynamic controller on `window.__ytDebug` in the MAIN world context.

---

## 1. Overview & Architecture

YouTube's Kevlar single-page application (SPA) architecture uses custom DOM events dispatched on `window` (such as `yt-action`, `yt-navigate-start`, `yt-navigate-finish`, `yt-page-data-fetched`) to communicate between custom elements and update state.

```
YouTube DOM / Page Lifecycle
        │
        ▼ (Window Capture Phase)
┌─────────────────────────────────────────────────────────┐
│              eventDebugger.ts Listeners                 │
├─────────────────────────────────────────────────────────┤
│  1. Check enabled flag                                  │
│  2. Evaluate exclude filter                             │
│  3. Evaluate include filter                             │
│  4. Extract eventName & detail.actionName               │
│  5. Log formatted output via shared logger.debug()       │
└─────────────────────────────────────────────────────────┘
        │
        ▼
   Browser DevTools Console ([YT-DEBUG] ...)
```

### Context & Initialization
- **Explicit startup:** In a DEV MAIN console, run `window.__ytStartEventDebugger({ enabled: true, hookCommands: false })`. The controller is exposed as `window.__ytDebug` only after this call. No event listeners or private command hooks start automatically. Use `destroy()` for full cleanup; `disable()` only suppresses output.
- **Execution World:** Injected via [`src/pages/content/mainWorld.iife.ts`](../src/pages/content/mainWorld.iife.ts), meaning it executes directly inside the **MAIN page context** (not the isolated extension content script sandbox).
- **Build Isolation:** Like `experimentDebugger.ts`, `eventDebugger.ts` is guarded by `if (__DEV__)` in [`mainWorld.iife.ts`](../src/pages/content/mainWorld.iife.ts) and tree-shaken out of production extension builds. Vite enables this compile-time constant only in development mode (`yarn dev`).

---

## 2. DevTools Console Access

> [!NOTE]
> **Development Builds Only:**
> `eventDebugger.ts` is guarded by `if (__DEV__)` in [`mainWorld.iife.ts`](../src/pages/content/mainWorld.iife.ts) and excluded from production builds. It is available only when running in development mode (`yarn dev`).

Because `eventDebugger` runs in the page context, you can access it directly in Chrome / Firefox DevTools:

1. Open YouTube (`https://www.youtube.com`).
2. Open DevTools (**F12** or **Ctrl+Shift+I** / **Cmd+Option+I**) and navigate to the **Console** tab.
3. Ensure the execution context dropdown is set to `top` (the default YouTube page context).
4. Interact with the global `__ytDebug` object.

> [!TIP]
> Make sure the DevTools console log level includes **Verbose** / **Debug** messages if you are looking for debug entries (`logger.debug`).

---

## 3. Controller API (`window.__ytDebug`)

The controller exposed on `window.__ytDebug` implements `YtEventDebuggerController`:

| Method / Property | Type / Signature | Description |
| --- | --- | --- |
| `enable(filter?, exclude?)` | `(filter?: Pattern, exclude?: Pattern) => void` | Turns on event logging, optionally updating the inclusion and exclusion filters. |
| `disable()` | `() => void` | Temporarily disables logging without unbinding DOM listeners. |
| `configure(options)` | `(options: Partial<YtEventDebuggerOptions>) => void` | Updates debugger settings (`enabled`, `filter`, `exclude`, `logObject`, `eventTypes`). |
| `status()` | `() => void` | Prints current configuration, active state, and persistence status to console. |
| `clearStorage()` | `() => void` | Clears persisted settings from `localStorage` without removing listeners. |
| `destroy()` | `() => void` | Removes all capture listeners, clears persisted `localStorage`, and deletes `window.__ytDebug`. |
| `enabled` | `boolean` (getter/setter) | Enable or disable logging dynamically (persisted). |
| `filter` | `Pattern` (getter/setter) | Set the inclusion filter (persisted). |
| `exclude` | `Pattern` (getter/setter) | Set the exclusion filter (persisted). |
| `logObject` | `boolean` (getter/setter) | When `true`, logs the full `Event` or command object; when `false`, logs a compact summary (persisted). |
| `eventTypes` | `string[]` (getter/setter) | List of DOM event types to listen for. Re-binds listeners automatically on assignment. |
| `hookCommands` | `boolean` (getter/setter) | Intercept and log InnerTube commands via Kevlar Command Routers (`default_kevlar_base`) and `ytd-app.resolveCommand` (default: `true`, persisted). |

---

## 4. Filter Patterns & Predicates

Filters can be specified as a `string`, `string[]`, `RegExp`, or a custom predicate function `(eventName, detail, evt) => boolean`.

The matching logic inspects:
1. The DOM event name (e.g., `'yt-action'`, `'yt-navigate-finish'`).
2. The action name from custom event payload (`evt.detail.actionName`, e.g., `'yt-append-continuation-items-action'`).
3. The command name and payload from `resolveCommand` (e.g., `'playlistEditEndpoint'`, payload containing `'WL'`).

### Filter Types

| Filter Type | Example | Behavior |
| --- | --- | --- |
| **All events** | `''` or `undefined` | Matches everything (subject to exclusions). |
| **Substring** | `'navigate'` | Matches any event or actionName containing `"navigate"`. |
| **Array** | `['navigate', 'continuation']` | Matches if any string in array matches. |
| **RegExp** | `/append\|reload/i` | Matches against regex test. |
| **Predicate** | `(name, detail) => detail?.reload === true` | Custom evaluation with full event access. |

---

## 5. Practical Usage Examples

### 5.1 Quick Start: Enable All Non-Noisy Events
```javascript
// Enable logging with default exclusions (filters out mouse moves, heartbeats, etc.)
__ytDebug.enable();
```

### 5.2 Monitor Navigation & Route Changes
Track when the user navigates between pages (Home, Watch, Subscriptions):
```javascript
__ytDebug.enable(['yt-navigate-start', 'yt-navigate-finish', 'yt-page-data-fetched']);
```

### 5.3 Monitor Feed Continuation & Infinite Scroll
Track pagination calls when scrolling down feeds:
```javascript
__ytDebug.enable('continuation');
```
*Matches actions like `yt-append-continuation-items-action` and `yt-reload-continuation-items-command`.*

### 5.4 Compact Logging (Avoid Console Flooding)
When inspecting high-volume flows, toggle `logObject` off to output clean summary objects instead of expanding full DOM events:
```javascript
__ytDebug.configure({
  enabled: true,
  logObject: false,
  filter: 'action'
});
```

### 5.5 Advanced Inspection with Custom Predicates
Filter events with custom logic (e.g. only inspect actions with specific payload properties):
```javascript
__ytDebug.enable((eventName, detail, evt) => {
  // Only log if detail contains richGrid or feed items
  if (detail && typeof detail === 'object') {
    return 'reloadContinuationItemsCommand' in detail || 'appendContinuationItemsAction' in detail;
  }
  return false;
});
```

### 5.6 Inspecting Current State
```javascript
__ytDebug.status();
// Outputs:
// [YT-DEBUG Status] {
//   enabled: true,
//   filter: "continuation",
//   exclude: [...],
//   logObject: true,
//   eventTypes: [...]
// }
```

### 5.7 Listening to Additional Custom Event Types
If YouTube introduces new Polymer/Kevlar event types (or you want to listen for player/UI events):
```javascript
__ytDebug.configure({
  eventTypes: [
    ...__ytDebug.eventTypes,
    'yt-player-updated',
    'yt-toggle-button'
  ]
});
```

### 5.8 Monitor Command Resolver (`resolveCommand`)
Track declarative InnerTube UI commands dispatched upon user clicks (e.g. adding/removing from Watch Later, opening toasts/dialogs). Automatically intercepts internal Kevlar Command Routers in `window.default_kevlar_base` (`.instance` / `.prototype`) and legacy `ytd-app.resolveCommand`:
```javascript
// Filter specifically for playlist edit commands
__ytDebug.enable('playlistEdit');

// Or monitor all commands and events without exclusions
__ytDebug.enable('', []);
```
*Outputs: `[YT-DEBUG] command (playlistEditEndpoint): { command: { ... }, context: { ... } }`*

> [!NOTE]
> **Command Resolution vs. DOM Network Events:**
> User button clicks (e.g. adding or removing videos from Watch Later) dispatch commands directly through the Command Router (`resolveCommand`) to the internal `fetch` transport. They do **not** emit DOM events like `yt-service-request-sent` or `yt-service-request-completed` (which are used only by legacy forms/feedback).
> The visible UI outcomes are emitted as `yt-action` DOM events:
> - `yt-open-popup-action`: toast snackbar displayed upon video removal.
> - `yt-refresh-playlist-command`: UI refresh action emitted upon video addition.

### 5.9 Disabling, Clearing Storage, and Clean Up
```javascript
// Temporarily pause (saves enabled: false to localStorage)
__ytDebug.disable();

// Clear saved localStorage settings back to initial defaults
__ytDebug.clearStorage();

// Completely remove listeners, clear storage, and delete global reference
__ytDebug.destroy();
```

---

## 6. State Persistence Across Page Reloads

By default, the debugger automatically persists its configuration in the browser's `localStorage` under the key `yt_debug_config`.

### What gets saved automatically:
- `enabled`: active/inactive status (so `__ytDebug.enable()` stays active across page refreshes and navigations).
- `filter`: current inclusion pattern (strings, string arrays, and RegExp patterns are preserved).
- `exclude`: list of excluded events and commands.
- `logObject`: compact vs. detailed logging mode.
- `hookCommands`: whether `resolveCommand` interception is active.

### Note on Functions:
If you pass a custom predicate function (e.g. `(name, detail) => boolean`), functions cannot be serialized to JSON and will only apply to the current page session. After a hard reload, it reverts to the baseline filter unless cleared or updated.

---

## 7. Default Noise Exclusions (`DEFAULT_EXCLUDE_FILTER`)

YouTube dispatches hundreds of telemetry and internal maintenance events per minute. The following are ignored by default to keep the console clean:

- `yt-user-activity` (user cursor movement / interaction ticks)
- `yt-pause-active-page-context`, `yt-prepare-page-dispose`
- `yt-visibility-refresh`
- `yt-report-interaction`, `yt-set-client-context`
- `yt-open-video-preview-action`, `yt-terminate-video-preview-action` (hover preview clips)
- `yt-rich-grid-resize-observed`, `ytd-update-elements-per-row-action`, `ytd-update-grid-state-action`
- `yt-forward-redux-action-to-live-chat-iframe`
- `yt-store-grafted-ve-action`, `ytd-log-youthere-nav`, `yt-stop-old-player`

To override or clear the exclusion list, pass an empty array:
```javascript
__ytDebug.enable('', []); // Caution: will log all noisy events
```

> [!NOTE]
> `__ytDebug.enable('', [])` clears the exclusion filter and shows all events **for the currently registered `eventTypes`** (primarily unsuppressing noisy Redux actions like `ytd-update-elements-per-row-action` and telemetry like `yt-user-activity`). It does **not** register listeners for unlisted DOM event types (e.g. `yt-player-updated` or standard browser events). To capture additional DOM event types, add them to `eventTypes` via `configure()` (§5.7).

