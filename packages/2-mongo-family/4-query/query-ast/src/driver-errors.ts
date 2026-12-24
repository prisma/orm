import type { MongoQueryPlan } from './query-plan';

const failedPlans = new WeakMap<object, MongoQueryPlan>();

/** Records that the driver threw `error` while it ran `plan` outside a transaction, so that a caller can tell it from an error of middleware, and may send the plan again. The runtime calls this only for a `findOneAndUpdate` sent through `query()`, which is what `upsert` sends; recording every command would cost each read an extra step per row. */
export function recordDriverError(error: unknown, plan: MongoQueryPlan): void {
  if (typeof error === 'object' && error !== null) failedPlans.set(error, plan);
}

/** Whether the driver threw `error` while it ran `plan`, for a `findOneAndUpdate` sent through `query()` outside a transaction. For any other plan the answer is always false, because the runtime does not record its errors. */
export function isDriverErrorOf(error: unknown, plan: MongoQueryPlan): boolean {
  return typeof error === 'object' && error !== null && failedPlans.get(error) === plan;
}
