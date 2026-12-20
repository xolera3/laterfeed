# Changelog

All notable user-facing changes to LaterFeed are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html) within Chrome Web Store and Firefox Add-ons manifest version limits.

## [Unreleased]

### Changed
- Channels shows how many videos match the current search and filters for each channel, with the most matches first.
- Simplified the Sort menu to four options (Playlist order, Reverse order, Shortest first, Longest first); text searches automatically rank closer title matches first with Playlist order unchecked so you can click it for strict playlist order.

### Fixed
- Search toolbar menus stay fully accessible when no saved videos match the filters.

## [1.2.0] - 2026-12-19

### Added
- Search saved videos by title or channel from the toolbar in Scrollable Top Row and Full Feed. Filter by channel or duration, show only videos in progress, and sort or shuffle the results.

### Fixed
- Scrolling to saved videos with longer titles in Scrollable Top Row keeps the YouTube recommendations below in place.

## [1.1.0] - 2026-12-17

### Added
- **Move videos without deleting:** Move videos from your synced playlist to another playlist in one click, right from YouTube video cards and three-dot menus (once a destination playlist is set in Video Actions).
- **Visual playlist picker:** Choose your source or destination playlist directly from a list of your YouTube playlists in settings, alongside pasting a playlist URL or ID.

### Fixed
- Switching between YouTube accounts now keeps each account’s synced videos ready and avoids unnecessary re-syncs.
- Removing a video from a YouTube tab now always updates the right account, even when another YouTube account is open or syncing in the background.

## [1.0.1] - 2026-12-16

### Fixed
- Restored Scrollable Top Row compatibility with YouTube’s updated home-grid card renderer (`ytd-rich-item-renderer`).

## [1.0.0] - 2026-12-06

### Added
- Initial release of LaterFeed for Chrome and Firefox. Adds Watch Later feed modes (Top Row, Mixed Feed, Top Row & Mixed, and Full Feed), plus Scrollable Top Row and other LaterFeed Plus features, background sync, multi-account profile isolation, watch-progress and ad filtering, keyboard shortcuts, and diagnostics export.
