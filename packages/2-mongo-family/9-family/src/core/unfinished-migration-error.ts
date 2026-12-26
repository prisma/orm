import { CliStructuredError } from '@internal/errors/control';
import {
  APP_SPACE_ID,
  type MigrationRunnerFailure,
  migrationRunnerFailure,
} from '@internal/framework-components/control';
import type { UnfinishedMigrationSummary } from '@internal/mongo-schema-ir';
import type { UnfinishedMigrationRead } from './control-adapter';

/** What a read of the record of an unfinished migration says of it, or `undefined` when there is none. */
export function unfinishedMigrationSummary(
  space: string,
  read: UnfinishedMigrationRead,
): UnfinishedMigrationSummary | undefined {
  switch (read.kind) {
    case 'none':
      return undefined;
    case 'laterForm':
      return { space, finishedOperations: [] };
    case 'found':
      return {
        space,
        migration: read.unfinished.migration,
        finishedOperations: read.unfinished.operations.map(({ id }) => id),
      };
  }
}

/** The `mongosh` statement that removes the record of an unfinished migration from the signature document of `space`. */
export function removeRecordStatement(space: string): string {
  return `db.prisma_signatures.updateOne({ _id: ${JSON.stringify(space)} }, { $unset: { unfinishedMigration: "" } })`;
}

/** `reconcile` stands for `db update` and `db init`, which one planner serves. */
type RefusedCommand = 'db sign' | 'reconcile';

function unfinishedMigrationTexts(
  command: RefusedCommand,
  { space, migration, damaged, finishedOperations }: UnfinishedMigrationSummary,
) {
  const finished = finishedOperations.length;
  const unreadable =
    damaged === true
      ? 'Prisma recorded what has finished of it, but the record is damaged, and no release can read it.'
      : 'A later release of Prisma 8 recorded what has finished of it, in a form this release cannot read.';
  const progress =
    migration === undefined
      ? unreadable
      : `It goes from contract ${migration.from} to ${migration.to}, and ${finished} of its operations ${finished === 1 ? 'has' : 'have'} finished.`;
  const consequence =
    command === 'db sign'
      ? 'db sign compares only the schema, so it would record the contract although operations that change documents have not run.'
      : 'This command changes only the schema, so it would end the migration although operations that change documents have not run, and it could drop a collection that holds the only good copy of the documents.';
  const release =
    migration === undefined ? ', with the release that started it or a later one' : '';
  const finish =
    damaged === true
      ? `Restore the document ${JSON.stringify(space)} of prisma_signatures from a backup made after that stop, and run \`{bin} db migrate\`, which finishes the migration.`
      : `Run \`{bin} db migrate\`, which finishes the migration${release}.`;
  const extension =
    space === APP_SPACE_ID
      ? ''
      : `If the project no longer uses extension "${space}", add it again first, because db migrate cannot finish its migration without it. `;
  return {
    summary: `Nothing was ${command === 'db sign' ? 'signed' : 'changed'}: ${migration === undefined ? 'a migration' : `migration ${JSON.stringify(migration.name)}`} is unfinished in contract space "${space}"`,
    why: `An earlier db migrate stopped in it. ${progress} ${consequence}`,
    fix: `${extension}${finish} To give the migration up instead: its changes to documents that have not run never will, and a collection it copied documents into may hold the only good copy. So make a backup, and make by hand every change to documents that it still has to make. Rename each good copy to the name the contract gives it, because db update drops a collection that no contract has. Only then remove the record in mongosh with ${removeRecordStatement(space)}, and run ${command === 'db sign' ? '`{bin} db sign`' : 'this command'} again. Do not run \`{bin} db migrate\` once the record is removed: it would start the migration from its first operation.`,
    meta: {
      spaceId: space,
      ...(migration === undefined ? {} : { migration, finishedOperations }),
    },
  };
}

/** `db sign`, `db update` or `db init` on a database on which a migration is unfinished. */
export function errorUnfinishedMigration(
  command: RefusedCommand,
  unfinished: UnfinishedMigrationSummary,
): CliStructuredError {
  const { summary, why, fix, meta } = unfinishedMigrationTexts(command, unfinished);
  return new CliStructuredError('MIGRATION.UNFINISHED', summary, { why, fix, meta });
}

/** The same from the migration runner, when a migration was begun after the command had planned. */
export function unfinishedMigrationFailure(
  unfinished: UnfinishedMigrationSummary,
): MigrationRunnerFailure & { readonly code: 'MIGRATION.UNFINISHED' } {
  const { summary, why, meta } = unfinishedMigrationTexts('reconcile', unfinished);
  return migrationRunnerFailure('MIGRATION.UNFINISHED', summary, {
    why: `${why} Run db migrate, which finishes the migration.`,
    meta,
  });
}
