import { isThenable } from '@internal/utils/promise';

/** Whether `value` is a promise whose work has started, also one of the engine's when a library such as zone.js has replaced the global `Promise`. False for a lazy thenable, such as a query that nobody has awaited: calling its `then` would start it. */
function isRunningPromise(value: unknown): value is Promise<unknown> {
  return (
    isThenable(value) &&
    // biome-ignore lint/plugin/no-instanceof-promise: the second check covers the engine's own promise, and isThenable alone would accept a lazy thenable
    (value instanceof Promise || Object.prototype.toString.call(value) === '[object Promise]')
  );
}

/** Marks the promises among `values` as handled, so that one that rejects does not end the process when a failure elsewhere means that nobody awaits it. Awaiting it still rejects. */
export function handleRejections(values: readonly unknown[]): void {
  for (const value of values) {
    if (isRunningPromise(value)) value.then(undefined, () => undefined);
  }
}
