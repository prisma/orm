import type { MigrationPlannerConflict } from '@internal/framework-components/control';

/** A conflict the Mongo planner raises, whose `kind` is the documented code of its situation. */
export interface MongoPlannerConflict extends MigrationPlannerConflict {
  readonly kind: `MIGRATION.${string}`;
}
