# Watch Later Feed for YouTube™ (`yt-watchlater`)

A local-first browser extension for Google Chrome and Mozilla Firefox (Manifest V3) that seamlessly resurfaces videos from your **Watch Later** playlist directly into the YouTube homepage feed.

Instead of blocking recommendations or using slow DOM mutations, it intercepts and modifies YouTube's internal JSON payloads (*Kevlar*) in-place before rendering — providing zero flicker and retaining native YouTube UI performance.

---

## ✨ Features

- **Zero-Flicker Native Rendering:** Modifies YouTube's `ytInitialData` and `/youtubei/v1/browse` response payloads in-place. Cards are rendered by YouTube's native engine.
- **Multiple Display Modes:**
  - **First Row (Default):** Replaces only the first row of recommendations with Watch Later items.
  - **Mixed:** Interleaves your saved videos at regular intervals into the feed.
  - **First Row & Mixed:** Top row plus periodic interleaving.
  - **Full Feed:** Dedicated distraction-free feed filled entirely from your playlist.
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
git clone https://github.com/Xolera/yt-watchlater.git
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
| `yarn firefox:lint` | Lint the Firefox build output against Mozilla Add-on standards |
| `yarn firefox:package` | Package extension for Firefox AMO distribution (`.zip`) |
| `yarn build:chrome` | Build production extension for Chrome (`dist_chrome/`) |
| `yarn build:firefox` | Build production extension for Firefox (`dist_firefox/`) |
| `yarn build:all` | Build production extensions for both browsers |
| `yarn verify` | Run full verification suite (`typecheck` + `knip` + `test`) |
| `yarn test` | Run unit tests via Vitest |
| `yarn typecheck` | Validate TypeScript types |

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
- [`dev-data/research/internals/kevlar-feed-replacement.md`](./dev-data/research/internals/kevlar-feed-replacement.md) — In-depth analysis of YouTube Kevlar payload interception.

---

## 🔒 Privacy

All data processing is conducted exclusively within the browser context on your device. For full details, see [`PRIVACY_POLICY.md`](./PRIVACY_POLICY.md).

## 📄 License

This project is licensed under the [MIT License](LICENSE).
