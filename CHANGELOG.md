# Changelog

All notable user-facing changes to LaterFeed are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html) within Chrome Web Store and Firefox Add-ons manifest version limits.

## [Unreleased]

### Added
- Search saved videos by title or channel in Scrollable Top Row and Full Feed. Use the toolbar to filter by duration, sort, or shuffle. LaterFeed remembers whether you show or hide the toolbar.
- Filter saved videos by one or more channels in Scrollable Top Row and Full Feed. The searchable picker lists channels by saved-video count.

### Fixed
- Raise the saved-video toolbar's expand button slightly to give hovered cards more clearance in Scrollable Top Row and Full Feed.
- Keep the saved-video toolbar on one line and give search more room as the window narrows. Channels sits directly before Shuffle and switches to a stacked-card icon before Sort moves into the compact menu.
- Keep keyboard focus on the Sort and controls button when it switches to an icon.
- Keep thumbnail actions behind open toolbar menus and space duration shortcuts evenly in Scrollable Top Row.
- Keep saved-video search compact on medium-width pages and make channel checkmarks easier to read.
- Give the search icon and text more room inside the search field in narrower desktop windows.
- Match the saved-video search focus border to the neutral focus color of the channel picker.
- Keep Chrome contact autofill suggestions out of the saved-video and channel search fields.
- Keep Reset close to the result count in the wide saved-video toolbar.
- Keep saved-video search controls the same size with mouse and touch input on desktop YouTube.
- Scrolling to saved videos with longer titles in Scrollable Top Row keeps the YouTube recommendations below in place.
- The Scrollable Top Row toolbar waits for the YouTube Home controls and feed during startup so the collapsed button appears in position.
- Keep saved-video search usable on narrow pages and honor playlist order when selected explicitly.
- Clarify selection and keyboard focus in the channel picker. Press Enter to toggle the focused channel. Long channel names wrap in the list.
- Restore the applied Full Feed search when returning to a cached Home feed and keep the current scroll position when archiving a result.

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
