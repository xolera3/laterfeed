# Changelog

All notable user-facing changes to LaterFeed are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html) within Chrome Web Store and Firefox Add-ons manifest version limits.

## [Unreleased]

### Added
- One-click **Move to playlist** action on injected card overlays and 3-dots menus when a destination playlist is configured in settings.
- Inline YouTube playlist picker for selecting source and destination playlists directly from your account alongside URL/ID input.
- Search saved videos by title or channel in Scrollable Top Row and Full Feed using the toolbar above the cards. Apply duration filters, choose a sort order, toggle Shuffle dynamically for the current visit, or hide the toolbar and have LaterFeed remember your choice.

### Fixed
- Scrolling to saved videos with longer titles in Scrollable Top Row keeps the YouTube recommendations below in place.
- The Scrollable Top Row toolbar waits for the YouTube Home controls and feed during startup. The collapsed button appears in position without jumping into place.
- Switching between YouTube accounts reuses each account’s saved playlist cache and only refreshes it when due. Existing cached videos and sync history carry over when updating from 1.0.0.
- Removing a video updates the cache for the profile in that tab, even if another YouTube profile is active for background sync.

## [1.0.1] - 2026-12-16

### Fixed
- Restored Scrollable Top Row compatibility with YouTube’s updated home-grid card renderer (`ytd-rich-item-renderer`).

## [1.0.0] - 2026-12-06

### Added
- Initial release of LaterFeed for Chrome and Firefox. Adds Watch Later feed modes (Top Row, Mixed Feed, Top Row & Mixed, and Full Feed), plus Scrollable Top Row and other LaterFeed Plus features, background sync, multi-account profile isolation, watch-progress and ad filtering, keyboard shortcuts, and diagnostics export.
