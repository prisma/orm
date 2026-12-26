import { CliStructuredError } from '@internal/errors/control';
import {
  APP_SPACE_ID,
  type MigrationRunnerFailure,
  migrationRunnerFailure,
} from '@internal/framework-components/control';
import type { UnfinishedMigrationSummary } from '@internal/mongo-schema-ir';
import type { FinishedOperation, UnfinishedMigrationRead } from './control-adapter';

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
    case 'found': {
      const { migration, operations, collections } = read.unfinished;
      return {
        space,
        migration,
        finishedOperations: operations.map(({ id }) => id),
        ...(operations.some(copiedOrUnchecked) ? { copiedOrUnchecked: true } : {}),
        collections: [
          ...new Set([
            ...collections.map(({ name }) => name),
            ...collectionsNamedAfter(operations),
          ]),
        ],
      };
    }
  }
}

/** The names that the collections of `operations` have once these have finished. The uuids of the record don't tell all of them: a time-series collection has none. */
function collectionsNamedAfter(operations: readonly FinishedOperation[]): ReadonlySet<string> {
  const names = new Set<string>();
  for (const { kind, collection, to } of operations.flatMap(({ commands }) => commands)) {
    if (collection !== undefined) {
      if (kind === 'dropCollection' || kind === 'renameCollection') names.delete(collection);
      else names.add(collection);
    }
    if (to !== undefined) names.add(to);
  }
  return names;
}

/** Whether `operation` is a copy or has no check, so that only `db migrate` goes on after it. */
function copiedOrUnchecked({ commands, unchecked }: FinishedOperation): boolean {
  return unchecked || commands.some(({ copiesInto }) => copiesInto !== undefined);
}

/** The `mongosh` statement that removes the record of an unfinished migration from the signature document of `space`. */
export function removeRecordStatement(space: string): string {
  return `db.prisma_signatures.updateOne({ _id: ${JSON.stringify(space)} }, { $unset: { unfinishedMigration: "" } })`;
}

/** `reconcile` stands for `db update` and `db init`, which one planner serves. */
type RefusedCommand = 'db sign' | 'reconcile';

/** Which command finishes the migration: `migrate` for one that only `db migrate` can, `update` for one that `db update` can, too, `addExtension` for one of an extension that the project no longer has, and `otherVersion` for one that the installed version of the extension does not have. */
export type FinishedWith = 'migrate' | 'update' | 'addExtension' | 'otherVersion';

const FIRST_MIGRATION =
  'If the project has no migrations of its own, it needs a first one before that, to the contract the database is at. If the contract has changed since the last `{bin} db update` that succeeded, restore the earlier one and run `{bin} contract emit`. If you have planned a migration to the new contract already, delete its directory. Then run `{bin} migration plan --name initial --from @empty` and `{bin} db migrate`. After that, bring the new contract back, run `{bin} contract emit`, and go on as usual.';

function finishText(
  { space, migration, damaged, copiedOrUnchecked: migrateOnly }: UnfinishedMigrationSummary,
  finishedWith: FinishedWith,
): string {
  if (damaged === true) {
    return `Restore the document ${JSON.stringify(space)} of prisma_signatures from a backup made after that stop, and run \`{bin} db migrate\`, which finishes the migration.`;
  }
  if (migration === undefined) {
    return 'Run `{bin} db migrate`, which finishes the migration, with the release that started it or a later one.';
  }
  if (space === APP_SPACE_ID) return 'Run `{bin} db migrate`, which finishes the migration.';
  const migrate = `Run \`{bin} db migrate\`, which finishes the migration. ${FIRST_MIGRATION}`;
  switch (finishedWith) {
    case 'addExtension':
      return migrateOnly === true
        ? `Add extension "${space}" to the project again. ${migrate}`
        : `Add extension "${space}" to the project again, and run this command again, which finishes the migration.`;
    case 'update':
      return 'In a project with migrations, run `{bin} db migrate`, which finishes the migration. Otherwise run `{bin} db update`, which finishes it, too.';
    case 'otherVersion':
      return `Install the version of extension "${space}" that has migration ${JSON.stringify(migration.name)}, and run this command again.`;
    case 'migrate':
      return migrate;
  }
}

function unfinishedMigrationTexts(
  command: RefusedCommand,
  unfinished: UnfinishedMigrationSummary,
  finishedWith: FinishedWith,
) {
  const { space, migration, damaged, finishedOperations } = unfinished;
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
      ? 'db sign compares only the schema, so it would record the contract although operations of the migration have not run.'
      : 'This command does not run every kind of operation, so it could end the migration although operations that change documents have not run, and it could drop a collection that holds the only good copy of the documents.';
  const extension =
    space === APP_SPACE_ID || finishedWith === 'addExtension' || finishedWith === 'otherVersion'
      ? ''
      : `If the project no longer uses extension "${space}"${migration === undefined ? '' : `, or a version of it without migration ${JSON.stringify(migration.name)}`}, install ${migration === undefined ? 'it' : 'one that has it'} again first. `;
  return {
    summary: `Nothing was ${command === 'db sign' ? 'signed' : 'changed'}: ${migration === undefined ? 'a migration' : `migration ${JSON.stringify(migration.name)}`} is unfinished in contract space "${space}"`,
    why: `An earlier run stopped in it. ${progress} ${consequence}`,
    fix: [
      `${extension}${finishText(unfinished, finishedWith)}`,
      'Only if you give the migration up: its changes to documents that have not run never will. Do these steps in their order:',
      ...[
        'Stop the writes of the application, and make a backup.',
        "If the migration has copied a collection, compare the two, and copy into the copy what is missing there or newer in the old collection, but only what the copy's pipeline selects, with the change that it makes. What the migration itself has changed in the old collection since is not newer. If later operations of the migration have changed the copy already, then do to the documents you copied, and only to these, what those did, in the same order and with the same filters.",
        'Make by hand the changes to documents that the migration still has to make. The operation at which it stopped may have made its change in a part of the documents already: leave those as they are.',
        'If the copy was to take the name of the old collection, make the renames that have not run: the old collection, if it still exists, to an unused name, and then the copy to the old name. `{bin} db update` drops the collection you set aside, and every other one that no contract has.',
        `Remove the record of the migration in mongosh. Do not run \`{bin} db migrate\` after that, because it would start the migration from its first operation.\n     ${removeRecordStatement(space)}`,
        `Run ${command === 'db sign' ? '`{bin} db sign`' : 'this command'} again.`,
      ].map((step, index) => `  ${index + 1}. ${step}`),
    ].join('\n'),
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
  finishedWith: FinishedWith = 'migrate',
): CliStructuredError {
  const { summary, why, fix, meta } = unfinishedMigrationTexts(command, unfinished, finishedWith);
  return new CliStructuredError('MIGRATION.UNFINISHED', summary, { why, fix, meta });
}

/** The same from the migration runner, which finds what the planner cannot see: a migration begun after the command had planned, or one with operations that the command may not run. */
export function unfinishedMigrationFailure(
  unfinished: UnfinishedMigrationSummary,
  finishedWith: FinishedWith = 'migrate',
): MigrationRunnerFailure & { readonly code: 'MIGRATION.UNFINISHED' } {
  const { summary, why, meta } = unfinishedMigrationTexts('reconcile', unfinished, finishedWith);
  return migrationRunnerFailure('MIGRATION.UNFINISHED', summary, {
    why: `${why} ${finishText(unfinished, finishedWith).replaceAll(/`\{bin\} ([^`]*)`/g, '$1')}`,
    meta,
  });
}
