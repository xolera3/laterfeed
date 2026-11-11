/** Delay only feedback, never the operation or its result. Owned by the component's effects. */
export function delayedIndicator(active: () => boolean): { readonly visible: boolean } {
  let elapsed = $state(false);
  $effect(() => {
    elapsed = false;
    if (!active()) return;
    const timeout = setTimeout(() => { elapsed = true; }, 250);
    return () => clearTimeout(timeout);
  });
  return { get visible() { return active() && elapsed; } };
}
