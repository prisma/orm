import {
  errorNoInvariantPath,
  type MigrationToolsError,
  type NoInvariantPathInput,
  noInvariantPathOf,
} from '@internal/migration-tools/errors';
import type { MigrationGraph } from '@internal/migration-tools/graph';
import { ifDefined } from '@internal/utils/defined';
import { type CliInvocation, selfDataMigrationActions } from '../../utils/printed-command';
import { newMigrationAt } from './graph-queries';

/**
 * `MIGRATION.NO_INVARIANT_PATH` for the application space, which `db migrate`, its dry run and
 * `migration status` report alike. Its advice adds a migration on every route that provides each
 * required id the route `db migrate` takes lacks; `apply` is the `db migrate` that then runs it, and
 * `emittedHash` the contract `migration new` writes to.
 */
export function errorAppSpaceNoInvariantPath(
  input: NoInvariantPathInput & {
    readonly graph: MigrationGraph;
    readonly emittedHash: string | undefined;
    readonly apply: string;
    readonly invocation: CliInvocation | undefined;
  },
): MigrationToolsError {
  const path = noInvariantPathOf(input);
  const invariants = path.providedBy.map(({ invariantId }) => invariantId);
  const target = input.refName === undefined ? `"${input.targetHash}"` : `\`${input.refName}\``;
  const nextActions = selfDataMigrationActions(input.invocation, {
    target,
    invariants,
    newMigration: newMigrationAt(
      { graph: input.graph, ...ifDefined('emittedHash', input.emittedHash) },
      input.targetHash,
    ),
    apply: input.apply,
    ...ifDefined(
      'reason',
      input.fromHash === input.targetHash
        ? undefined
        : `\`db migrate\` will run it, because every path to ${target} ends there.`,
    ),
  });
  return errorNoInvariantPath(path, { nextActions });
}
