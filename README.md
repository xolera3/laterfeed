# LaterFeed – Watch Later Feed for YouTube™ (`yt-watchlater`)

A local-first browser extension for Google Chrome and Mozilla Firefox (Manifest V3) that seamlessly resurfaces videos from your **Watch Later** playlist directly into the YouTube homepage feed.

It modifies YouTube's internal JSON payloads (*Kevlar*) before native rendering. An optional horizontal top row uses its own scroll viewport with native YouTube cards.

---

## ✨ Features

- **Zero-Flicker Native Rendering:** Modifies YouTube's `ytInitialData` and `/youtubei/v1/browse` response payloads in-place. Cards are rendered by YouTube's native engine.
- **Multiple Display Modes:**
  - **Top Row (Default):** Prepends Watch Later items to the top row of your feed, pushing algorithmic recommendations down.
  - **Mixed:** Interleaves your saved videos at regular intervals into the feed.
  - **Top Row & Mixed:** Top row prepending plus periodic interleaving into subsequent rows.
  - **Full Feed:** Dedicated distraction-free feed filled entirely from your playlist.
- **Horizontal Top Row (Opt-In):** Scroll saved videos with wheel, trackpad, arrows or keyboard in either top-row mode. Cards follow native grid sizing; only a small card window is mounted. Reload YouTube to apply homepage settings changes. See [compatibility and known limits](docs/youtube/horizontal-top-row.md).
- **Smart Sorting & Filtering:**
  - **Order:** Chronological (default) or random shuffle (Fisher-Yates).
  - **Filter Watched:** Automatically hides videos exceeding a configurable watch progress threshold (1–100%).
  - **Ad Blocker Integration:** Cleans out promotional slots from the injected feed items.
  - **Custom Playlists:** Option to target any custom playlist ID instead of the default `WL` (Watch Later).
- **Multi-Account & Session Isolation:** Automatically tracks YouTube account switches and isolates caches across sessions.
- **100% Local-First & Private:** All processing and storage (`chrome.storage.local`) stay on your machine. No telemetry, no external servers, no tracking.

---

## 🛠️ Development

### Prerequisites

- **Node.js**: `>= 24.0.0`
- **Package Manager**: `yarn`

### Setup

```bash
# Clone the repository
git clone https://github.com/xolera3/yt-watchlater.git
cd yt-watchlater

# Install dependencies
yarn install
```

### Scripts

| Command | Description |
|---|---|
| `yarn dev:chrome` | Start Chrome development build with file watcher |
| `yarn dev:firefox` | Start Firefox development build with file watcher |
| `yarn firefox:run` | Launch Firefox with auto-reload and isolated dev profile via `web-ext` |
| `yarn build:all` | Build production extensions for both browsers |
| `yarn lint` | Lint production source; warnings fail the check |
| `yarn verify` | Run ESLint + TypeScript + Svelte check + Knip + Vitest |

Use the Node version in `.nvmrc` and Yarn Classic. Run `yarn verify` locally when required by the change scope. Pre-commit only lints staged TypeScript/Svelte files; it does not replace the full check. See [AGENTS.md](./AGENTS.md) for verification by change scope.

---

## 📦 Loading the Extension Locally

### Google Chrome (or Chromium-based)
1. Build the extension: `yarn build:chrome` (or run `yarn dev:chrome`).
2. Open `chrome://extensions/`.
3. Enable **Developer mode** (top right).
4. Click **Load unpacked** and select the `dist_chrome/` folder.

### Mozilla Firefox (Recommended: `web-ext`)
1. In one terminal, run the watcher: `yarn dev:firefox`.
2. In a second terminal, launch Firefox with auto-reload: `yarn firefox:run`.
   - Uses a dedicated development profile (`yt-watchlater`) preserving YouTube logins across runs without touching your main browser profile.
   - Automatically reloads the extension whenever files in `dist_firefox/` change.

*Alternative (Manual):*
1. Build the extension: `yarn build:firefox`.
2. Open `about:debugging#/runtime/this-firefox`.
3. Click **Load Temporary Add-on...** and select `manifest.json` from the `dist_firefox/` folder.

---

## 📖 Architecture & Documentation

Detailed technical documentation is available in the [`docs/`](./docs) directory:

- [`docs/architecture.md`](./docs/architecture.md) — Technical architecture, 3-tier interception flow, sync engine, storage schemas.
- [`docs/decisions.md`](./docs/decisions.md) — Architecture Decision Records (ADRs).
- [`docs/tech-debt.md`](./docs/tech-debt.md) — Technical debt registry and deferred refactoring items.
- [`docs/backlog-notes.md`](./docs/backlog-notes.md) — Feature context log and scope boundary rationale.

---

## 🔒 Privacy

All data processing is conducted exclusively within the browser context on your device. For full details, see [`PRIVACY_POLICY.md`](./PRIVACY_POLICY.md).

## 📄 License

This project is licensed under the [MIT License](LICENSE).
