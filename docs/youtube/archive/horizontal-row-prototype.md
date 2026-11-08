# Native Shelf Prototype (Archived)

The historical native `richShelfRenderer` experiment rendered the full cached list and changed the owning grid's leading-row reflow policy. It did not provide bounded card creation; initial rendering stamped all cards. The experiment and timing probe are not part of the current runtime.

The active opt-in implementation uses an extension-owned viewport and native cards. Its contract is in [horizontal-top-row.md](../horizontal-top-row.md); the superseded experiment remains in Git history.
