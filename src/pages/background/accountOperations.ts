/** Serialize account transitions, preference writes and sync starts in the worker. */
let pending: Promise<void> = Promise.resolve();

export function runAccountOperation<T>(operation: () => Promise<T>): Promise<T> {
  const result = pending.then(operation);
  // The caller owns rejection; a failed operation must not poison later work.
  pending = result.then(() => {}, () => {});
  return result;
}
