import { isThenable } from '@internal/utils/promise';

/** Marks the promises among `values` as handled, so that one that rejects does not end the process when a failure elsewhere means that nobody awaits it. Awaiting it still rejects. */
export function handleRejections(values: readonly unknown[]): void {
  for (const value of values) {
    // Without `catch` it is not a promise but may be a query, which `then` would send.
    if (isThenable(value) && 'catch' in value) {
      Promise.resolve(value).catch(() => undefined);
    }
  }
}
