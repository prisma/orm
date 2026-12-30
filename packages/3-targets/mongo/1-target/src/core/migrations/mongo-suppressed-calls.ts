import { ifDefined } from '@internal/utils/defined';
import type { CollectionControl } from './mongo-control-policy';
import type { MongoPlannerConflict } from './mongo-planner-conflict';
import type { OpFactoryCall } from './op-factory-call';

/**
 * The warning for a change a collection's control policy left out of the plan, worded as the Postgres planner words a suppressed call.
 */
export function suppressedCallWarning(
  call: OpFactoryCall,
  collection: string,
  control: CollectionControl,
): MongoPlannerConflict & { readonly meta: Record<string, string> } {
  const declared =
    control.declared !== undefined && control.declared !== control.policy
      ? ` but declared '${control.declared}'`
      : '';
  return {
    kind: 'MIGRATION.CHANGE_SKIPPED_BY_CONTROL_POLICY',
    summary: `control policy suppressed: ${call.label} — collection "${collection}" has effective control '${control.policy}'${declared}`,
    meta: {
      controlPolicy: control.policy,
      ...ifDefined('declaredControlPolicy', control.declared),
    },
  };
}
