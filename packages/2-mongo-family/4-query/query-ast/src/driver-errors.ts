import type { MongoQueryPlan } from './query-plan';

const failedPlans = new WeakMap<object, MongoQueryPlan>();

/** Records that the driver threw `error` while it ran `plan`, so that a caller can tell it from an error of middleware. */
export function recordDriverError(error: unknown, plan: MongoQueryPlan): void {
  if (typeof error === 'object' && error !== null) failedPlans.set(error, plan);
}

/** Whether the driver threw `error` while it ran `plan`. */
export function isDriverErrorOf(error: unknown, plan: MongoQueryPlan): boolean {
  return typeof error === 'object' && error !== null && failedPlans.get(error) === plan;
}
