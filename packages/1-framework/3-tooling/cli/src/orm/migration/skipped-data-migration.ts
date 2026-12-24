import { ifDefined } from '@internal/utils/defined';
import type { Diagnostic, NextAction } from '@prisma/cli-engine/protocol';
import { join, relative } from 'pathe';
import type { SkippedDataMigration } from '../../control-api/operations/skipped-data-migrations';
import { shellQuoted } from '../../control-api/statements/statement-flag';
import { chooseAction, editFileAction, runCommandAction } from '../../utils/next-actions';
import {
  type CliInvocation,
  cliCommand,
  dbMigrateTo,
  quotedInvariants,
} from '../../utils/printed-command';

const REF_PLACEHOLDER = '<ref>';
const INVARIANT_PLACEHOLDER = '<invariantId>';

function provideInvariantActions(migration: SkippedDataMigration, cwd: string): NextAction[] {
  const migrationTs = relative(cwd, join(migration.dirPath, 'migration.ts'));
  return [
    editFileAction(
      `In ${migrationTs}, give the data operation, usually a \`dataTransform\`, an \`invariantId\`: a name for this data change that no other migration provides`,
    ),
    runCommandAction('Write the id into its migration.json', `node "${migrationTs}"`),
  ];
}

/**
 * Says that `db migrate` does not run `migration`, and what to type so it does. `thenMigrate` ends the advice with the `db migrate` that runs it, for a command that has a database.
 */
export function skippedDataMigrationDiagnostic(
  migration: SkippedDataMigration,
  context: {
    readonly refName: string | undefined;
    readonly thenMigrate: boolean;
    readonly invocation: CliInvocation;
  },
): Diagnostic {
  const { refName, invocation } = context;
  const { dirName, invariants } = migration;
  const providesNone = invariants.length === 0;
  const command = refName === undefined ? 'db migrate' : `db migrate --to ${refName}`;
  const rule =
    'It starts and ends at the same contract, so `db migrate` runs it only when the ref it goes to requires an invariant the migration provides.';
  const reason = providesNone
    ? 'It provides none, because its data operation has no `invariantId`.'
    : `${refName === undefined ? 'No ref requires' : `Ref \`${refName}\` does not require`} ${quotedInvariants(invariants)}.`;
  const ref = refName === undefined ? REF_PLACEHOLDER : shellQuoted(refName);
  const ids = providesNone ? [INVARIANT_PLACEHOLDER] : invariants.map(shellQuoted);
  return {
    code: providesNone
      ? 'MIGRATION.DATA_CHANGE_WITHOUT_INVARIANT'
      : 'MIGRATION.DATA_CHANGE_NOT_REQUIRED',
    severity: 'warn',
    summary: `\`${command}\` does not run migration ${dirName}`,
    why: `${rule} ${reason}`,
    nextActions: [
      ...(providesNone ? provideInvariantActions(migration, invocation.cwd) : []),
      runCommandAction(
        refName === undefined
          ? 'Make a ref require it, so deploys to that ref run it'
          : `Make ref \`${refName}\` require it, so deploys to \`${refName}\` run it`,
        cliCommand(invocation, 'migration ref invariant add', [ref, ...ids]),
      ),
      ...(context.thenMigrate
        ? [
            runCommandAction(
              'Then run it on this database',
              refName === undefined
                ? cliCommand(invocation, 'db migrate', ['--to', REF_PLACEHOLDER])
                : dbMigrateTo(invocation, refName),
            ),
          ]
        : []),
      ...(providesNone
        ? [
            chooseAction(
              "If this database's `dataTransform` takes no `invariantId`, delete the migration and make the change in each database yourself",
            ),
          ]
        : []),
    ],
    meta: {
      dirName,
      invariants: [...invariants],
      ...ifDefined('ref', refName === undefined ? undefined : { name: refName }),
    },
  };
}
