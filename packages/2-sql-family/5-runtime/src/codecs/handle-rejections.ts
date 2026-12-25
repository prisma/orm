/** Marks promises among `values`, alone or in a list, as handled, so that one that rejects does not end the process when a failure elsewhere means that nobody awaits it. Awaiting it still rejects. */
export function handleRejections(values: readonly unknown[]): void {
  for (const value of values.flat()) {
    if (value instanceof Promise) value.catch(() => undefined);
  }
}
