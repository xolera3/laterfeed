# LaterFeed

<img src="public/icon-128.png" alt="LaterFeed icon" width="92" height="92" align="left" />

**Watch Later videos, right on your YouTube homepage.**

A Chrome and Firefox extension that brings your Watch Later playlist into the YouTube home feed using native YouTube cards.

[![Chrome Web Store](https://img.shields.io/badge/Chrome_Web_Store-4285F4?style=for-the-badge&logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/lcgjbccpkkcbndhdgddmpgpnippcmfeh)
[![Firefox Add-ons](https://img.shields.io/badge/Firefox_Add--ons-FF7139?style=for-the-badge&logo=firefoxbrowser&logoColor=white)](https://addons.mozilla.org/firefox/addon/laterfeed-youtube/)
[![later.pp.ua](https://img.shields.io/badge/later.pp.ua-18181B?style=for-the-badge)](https://later.pp.ua)

<br clear="left" />

Watch Later is easy to add to and easy to forget. LaterFeed puts your saved videos directly on the YouTube homepage where you already browse, while letting you keep as much or as little of YouTube's recommendations as you want.

## Display modes

| Mode | Behavior |
| :--- | :--- |
| **Top Row** *(default)* | Shows saved videos in the first row of the homepage; regular YouTube recommendations continue below. |
| **Mixed Feed** | Mixes saved videos into the homepage feed at regular intervals as you scroll. |
| **Top Row & Mixed** | Combines a top row of saved videos with periodic entries further down the feed. |
| **Full Feed** *(Plus)* | Replaces homepage recommendations with your synced playlist. |

In either top-row mode, you can also enable **Scrollable Top Row** *(Plus)* to browse through saved videos horizontally with a mouse wheel, trackpad, arrow buttons, or keyboard.

## Features

- **Native rendering:** Updates YouTube's feed data before it renders, so video cards match YouTube's grid, light/dark theme, watch progress bars, hover actions (Watch Later, Add to queue, and optional Move to playlist), and three-dot menu. Homepage topic chips keep working normally.
- **Video Actions (`Move to playlist`):** Set a destination playlist in settings to add a one-click **Move to playlist** button to YouTube cards and three-dot menus, moving videos out of your synced playlist and local cache immediately. Leave the destination empty to hide the button (automatically disabled for Liked or read-only source playlists).
- **Inline playlist picker:** Pick your destination playlist—or a custom source playlist with Plus—directly from a visual list of your YouTube account's playlists alongside pasting a URL or ID.
- **Sorting and filtering:** Follows your playlist's YouTube sort order by default, or shuffles it on each load. Optionally hides videos past a configurable watch-progress threshold (1–100%) and strips sponsored/ad cards from the feed.
- **Background sync:** Keeps a local cache up to date with periodic quick syncs and scheduled full syncs, plus one-click manual sync. Removing a video from Watch Later clears it from the local cache right away.
- **Multi-account support:** Tracks YouTube account and brand-account switches, keeping settings and video caches isolated per profile.
- **Keyboard shortcuts:** `Alt+Shift+S` runs a quick sync, and `Alt+Shift+F` toggles between Full Feed and your previous display mode (`Option+Shift+S` and `Option+Shift+F` on macOS; customizable in browser extension shortcuts).

The core extension is free and requires no account. An optional **LaterFeed Plus** upgrade adds Full Feed, Scrollable Top Row, custom source playlists (via the inline playlist picker or any playlist URL/ID), and syncing more than 500 videos (up to 5,000).

## Install

- **Chrome / Chromium:** [Chrome Web Store](https://chromewebstore.google.com/detail/lcgjbccpkkcbndhdgddmpgpnippcmfeh)
- **Firefox:** [Firefox Add-ons](https://addons.mozilla.org/firefox/addon/laterfeed-youtube/)

**Requirements:** Chrome 124+ or Firefox 140+ (desktop).

## Privacy

Your YouTube playlist cache, settings, and feed rendering stay local in your browser. LaterFeed includes no analytics, telemetry, or third-party ad SDKs. Signing in is optional and only used if you choose to activate LaterFeed Plus.

See [Privacy Policy](https://later.pp.ua/privacy), [Terms of Service](https://later.pp.ua/terms), and [Refund Policy](https://later.pp.ua/refunds) for details.

## Development

### Prerequisites

- **Node.js** `24.19.0` (see [`.nvmrc`](./.nvmrc))
- **Yarn Classic** (`yarn`)

### Setup

```bash
git clone https://github.com/xolera3/laterfeed.git
cd laterfeed
yarn install
```

Production builds work out of the box via [`.env.production`](.env.production); for local development or QA, configure the desired [build mode](docs/extension-identity.md#build-modes) before building.

### Scripts

| Command | Description |
| :--- | :--- |
| `yarn dev:chrome` | Watch and rebuild the Chrome extension (`dist_chrome/`) |
| `yarn dev:firefox` | Watch and rebuild the Firefox extension (`dist_firefox/`) |
| `yarn firefox:run` | Launch Firefox with auto-reload in an isolated dev profile via `web-ext` |
| `yarn build:all` | Build production bundles for both Chrome and Firefox |
| `yarn build:chrome --mode testing` / `yarn build:firefox --mode testing` | Build minified QA bundles in `dist_testing/` |
| `yarn preview:ui` | Open the isolated Options UI preview studio |
| `yarn verify` | Run ESLint, TypeScript, Svelte check, Knip, and Vitest |

<details>
<summary><strong>Loading the extension locally</strong></summary>

#### Chrome (or Chromium-based browsers)

1. Run `yarn build:chrome` (or `yarn dev:chrome` while developing).
2. Open `chrome://extensions/` and enable **Developer mode**.
3. Click **Load unpacked** and select `dist_chrome/`.

#### Firefox

Using `web-ext` (recommended):

1. Start the watcher in one terminal: `yarn dev:firefox`.
2. Launch Firefox in a second terminal: `yarn firefox:run`.

This uses a dedicated `yt-watchlater` dev profile with auto-reload and leaves your main Firefox profile untouched.

Manual loading:

1. Run `yarn build:firefox`.
2. Open `about:debugging#/runtime/this-firefox`.
3. Click **Load Temporary Add-on...** and select `dist_firefox/manifest.json`.

</details>

### Documentation

Technical notes and design decisions live in [`docs/`](./docs):

- [`docs/README.md`](./docs/README.md): Documentation index
- [`docs/architecture.md`](./docs/architecture.md): Runtime components, data flow, and storage layout
- [`docs/decisions.md`](./docs/decisions.md): Architecture Decision Records (ADRs)

## License

Copyright (c) 2026 Xolera. Licensed under the [GNU General Public License v3.0 only (`GPL-3.0-only`)](./LICENSE).

<sub>LaterFeed is an independent project and is not affiliated with, endorsed by, or sponsored by YouTube or Google LLC.</sub>
