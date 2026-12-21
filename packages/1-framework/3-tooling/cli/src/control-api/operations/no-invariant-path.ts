import {
  errorNoInvariantPath,
  type MigrationToolsError,
  type NoInvariantPathInput,
  noInvariantPathOf,
} from '@internal/migration-tools/errors';
import type { MigrationGraph } from '@internal/migration-tools/graph';
import { ifDefined } from '@internal/utils/defined';
import {
  type CliInvocation,
  selfDataMigrationText,
  transformsText,
} from '../../utils/printed-command';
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
  const selfMigration = selfDataMigrationText(input.invocation, {
    target: input.refName === undefined ? `"${input.targetHash}"` : `\`${input.refName}\``,
    invariants,
    newMigration: newMigrationAt(
      { graph: input.graph, ...ifDefined('emittedHash', input.emittedHash) },
      input.targetHash,
    ),
    apply: input.apply,
  });
  const fix =
    input.fromHash === input.targetHash
      ? `The database is already at the target's contract, so the migration goes from that contract to itself. ${selfMigration}`
      : `Add a migration on a route from the database's contract to the target that runs ${transformsText(invariants)}. A migration from the target's contract to itself is on every such route. ${selfMigration}`;
  return errorNoInvariantPath(path, { fix });
}
