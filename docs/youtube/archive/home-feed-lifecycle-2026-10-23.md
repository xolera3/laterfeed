# Home Feed Lifecycle Research (Archived)

The accepted ingress uses capture listeners for named `yt-page-data-fetched` and `yt-action` events. Feed state is keyed by the `richGridRenderer` owner object; replay restores that owner's state, while a new owner starts a new feed session. Publications arriving before bridge readiness remain native. Automatic event replay and DOM repair are not used.

The generic Wiz renderer dispatcher did not establish an equivalent page-data or continuation ingress in the inspected capture. This finding is limited to that capture and is not a statement about all YouTube versions.

Current contracts: [ADR 0005](../../decisions.md#0005-synchronous-named-kevlar-capture-and-per-feed-replay-state) and [architecture section 2.3](../../architecture.md#23-main-world-content-script-srcpagescontentmainworldiifets). Historical test counts and branch-specific status have been omitted because they do not describe the current tree.
