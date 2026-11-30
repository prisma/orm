import type { SqlMigrationPlanOperationStep } from '@internal/family-sql/control';
import { type } from 'arktype';
import {
  noTriggerLostByColumnDropSql,
  triggersLostByColumnDropSql,
} from '../../../contract-free/table-dependents';

/** What a step's `meta.triggersLost` holds in an `ops.json`: the drop the check guards. */
export const TriggersLostJson = type({
  '+': 'reject',
  table: 'string',
  column: 'string',
  rebuilt: 'boolean',
});

export type TriggersLost = typeof TriggersLostJson.infer;

const TriggersLostMeta = type({ triggersLost: TriggersLostJson });

/**
 * A check that the database has no trigger that dropping a reused column would lose or break. A
 * plan made from the contracts sees no triggers, so the drop checks for them when it runs.
 */
export function triggersLostCheck(drop: TriggersLost): SqlMigrationPlanOperationStep {
  return {
    description: drop.rebuilt
      ? `ensure table "${drop.table}" has no trigger, which the rebuild would drop`
      : `ensure no trigger names column "${drop.column}" of "${drop.table}"`,
    sql: noTriggerLostByColumnDropSql(drop.rebuilt),
    params: drop.rebuilt ? [drop.table] : [drop.table, drop.column],
    meta: { triggersLost: drop },
  };
}

/** The drop a failed check guards, when it is a {@link triggersLostCheck}. */
export function triggersLostOf(step: SqlMigrationPlanOperationStep): TriggersLost | undefined {
  const meta = TriggersLostMeta(step.meta ?? {});
  return meta instanceof type.errors ? undefined : meta.triggersLost;
}

/** The query that lists, by name, the triggers a failed {@link triggersLostCheck} found. */
export function triggersLostQuery(drop: TriggersLost): {
  readonly sql: string;
  readonly params: readonly string[];
} {
  return {
    sql: triggersLostByColumnDropSql(drop.rebuilt),
    params: drop.rebuilt ? [drop.table] : [drop.table, drop.column],
  };
}

function names(triggers: readonly string[]): string {
  const quoted = triggers.map((name) => `trigger "${name}"`);
  return quoted.length <= 1
    ? (quoted[0] ?? 'a trigger')
    : `${quoted.slice(0, -1).join(', ')} and ${quoted.at(-1)}`;
}

/** What a failed {@link triggersLostCheck} tells the user, naming the triggers it found. */
export function triggersLostFailure(
  drop: TriggersLost,
  triggers: readonly string[],
): { readonly summary: string; readonly why: string } {
  const found = names(triggers);
  const routes = `To keep the column, and the ${triggers.length > 1 ? 'triggers' : 'trigger'} with it, plan the migration again and answer with --rename from the removed field to the new one instead of --delete.`;
  if (drop.rebuilt) {
    return {
      summary: `Cannot recreate table "${drop.table}" without column "${drop.column}": ${found} ${triggers.length > 1 ? 'are' : 'is'} on it, and the rebuild would drop ${triggers.length > 1 ? 'them' : 'it'}`,
      why: `The migration was planned from the contracts, which do not show the database's triggers. SQLite drops column "${drop.column}" by rebuilding table "${drop.table}", which drops ${found}, and nothing creates ${triggers.length > 1 ? 'them' : 'it'} again. ${routes} To let the column go, drop ${found} first and create ${triggers.length > 1 ? 'them' : 'it'} again after the migration.`,
    };
  }
  return {
    summary: `Cannot drop column "${drop.column}" from "${drop.table}": ${found} ${triggers.length > 1 ? 'name' : 'names'} it`,
    why: `The migration was planned from the contracts, which do not show the database's triggers. Dropping column "${drop.column}" would fail on ${found}, or succeed and leave ${triggers.length > 1 ? 'them' : 'it'} failing or never firing. ${routes} To let the column go, drop or change ${found} first.`,
  };
}
