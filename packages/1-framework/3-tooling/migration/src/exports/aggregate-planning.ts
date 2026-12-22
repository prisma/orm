export {
  collectAggregateNamespaces,
  requireHeadRef,
  spacesInApplyOrder,
} from '../aggregate/aggregate';
export { allStorageElementsReadOnly } from '../aggregate/all-read-only';
export { buildFabricatedMigrationEdge } from '../aggregate/fabricated-migration-edge';
export { planMigration } from '../aggregate/planner';
export type { PerSpacePlan, PlannerError, PlannerSuccess } from '../aggregate/planner-types';
export type { ResolveRecordedPathOutcome } from '../aggregate/strategies/resolve-recorded-path';
export { resolveRecordedPath } from '../aggregate/strategies/resolve-recorded-path';
