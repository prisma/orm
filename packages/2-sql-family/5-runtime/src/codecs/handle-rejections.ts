/** Marks the promises among `values` as handled, so that one that rejects does not end the process when a failure elsewhere means that nobody awaits it. Awaiting it still rejects. */
export function handleRejections(values: readonly unknown[]): void {
  for (const value of values) {
    if (value instanceof Promise) value.catch(() => undefined);
  }
}
