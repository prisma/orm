import { CliStructuredError } from '@internal/errors/control';
import type { UnfinishedMigrationRead } from './control-adapter';

/** The `mongosh` statement that removes the record of an unfinished migration from the signature document of `space`. */
export function removeRecordStatement(space: string): string {
  return `db.prisma_signatures.updateOne({ _id: ${JSON.stringify(space)} }, { $unset: { unfinishedMigration: "" } })`;
}

/** `db sign` on a database on which a migration is unfinished: it compares only the schema, so it would record a contract whose changes to documents never finished. */
export function errorUnfinishedMigration(
  space: string,
  read: Exclude<UnfinishedMigrationRead, { readonly kind: 'none' }>,
): CliStructuredError {
  const found = read.kind === 'found' ? read.unfinished : undefined;
  const finished = found?.operations.length ?? 0;
  const progress =
    found === undefined
      ? 'A later release of Prisma 8 recorded what has finished of it, in a form this release cannot read.'
      : `It goes from contract ${found.migration.from} to ${found.migration.to}, and ${finished} of its operations ${finished === 1 ? 'has' : 'have'} finished.`;
  return new CliStructuredError(
    'MIGRATION.UNFINISHED',
    `Nothing was signed: ${found === undefined ? 'a migration' : `migration ${JSON.stringify(found.migration.name)}`} is unfinished in contract space "${space}"`,
    {
      why: `An earlier db migrate stopped in it. ${progress} db sign compares only the schema, so it would record the contract although operations that change documents have not run.`,
      fix: `Run \`{bin} db migrate\`, which finishes the migration${found === undefined ? ', with the release that started it or a later one' : ''}. Only if it cannot be finished, because the database already has what it would make: first make by hand every change to documents that it still has to make. Then remove the record in mongosh with ${removeRecordStatement(space)}, and run \`{bin} db sign\` again. Do not run \`{bin} db migrate\` once the record is removed: it would start the migration from its first operation.`,
      meta: {
        spaceId: space,
        ...(found === undefined
          ? {}
          : {
              migration: found.migration,
              finishedOperations: found.operations.map(({ id }) => id),
            }),
      },
    },
  );
}
