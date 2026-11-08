# Horizontal Viewport Research (Archived)

The accepted viewport mounts fresh native YouTube cards in an extension-owned sibling before the managed grid contents. Browser APIs own scrolling, input, observation and scheduling. A bounded readiness probe and measured native geometry gate mounting; failure omits the extension row and preserves native rendering.

Research confirmed that page visibility can change after navigation events and that YouTube may retain a cached home DOM. Lifecycle ownership therefore follows the actual home/grid/contents elements and visibility state. Readiness and geometry work pauses while the native home is hidden.

Known unverified boundary: Chrome received the compatibility checks represented in the historical research; Firefox and RTL behavior were not established there. The inline-ad preview may overlap a saved thumbnail after layout insertion. Its automatic correction is not implemented.

Current requirements and acceptance scenarios are in [horizontal-top-row.md](../horizontal-top-row.md). This summary is not a current browser verification record.
