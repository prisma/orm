import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { runInThisContext } from 'node:vm';
import type { AggregateOptions, Db, Document } from 'mongodb';

const REFERENCE = fileURLToPath(
  new URL('../../../../../docs/reference/error-reference.md', import.meta.url),
);

/**
 * Runs the `mongosh` command that lists a running copy, as the error reference gives it under
 * MIGRATION.COPY_OUTCOME_UNKNOWN, against `db`. With `otherDatabase`, the query also
 * searches that database, as the entry says for a copy that writes into another one.
 */
export async function runErrorReferenceQuery(db: Db, otherDatabase?: string): Promise<Document[]> {
  const [, entry] =
    readFileSync(REFERENCE, 'utf8').split('### MIGRATION.COPY_OUTCOME_UNKNOWN\n') ?? [];
  const command = entry?.match(/^ *`(db\.getSiblingDB\(.*)`$/m)?.[1];
  if (command === undefined) throw new Error('The error reference has no query for a running copy');
  const shell = {
    getName: () => db.databaseName,
    getSiblingDB: (name: string) => ({
      aggregate: (pipeline: Document[], options: AggregateOptions) =>
        db.client.db(name).aggregate(pipeline, options).toArray(),
    }),
  };
  const named =
    otherDatabase === undefined
      ? command
      : command.replace('[db.getName()]', `[db.getName(), ${JSON.stringify(otherDatabase)}]`);
  return runInThisContext(`(db) => ${named}`)(shell);
}
