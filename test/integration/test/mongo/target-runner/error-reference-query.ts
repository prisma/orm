import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { runInThisContext } from 'node:vm';
import type { AggregateOptions, Db, Document } from 'mongodb';

const REFERENCE = fileURLToPath(
  new URL('../../../../../docs/reference/error-reference.md', import.meta.url),
);

/**
 * Runs the `mongosh` command that lists a running copy, as the error reference gives it under
 * "Checking that a MongoDB copy has ended", against `db`. With `otherDatabase`, the query also
 * searches that database, as the section says for a copy that writes into another one.
 */
export async function runErrorReferenceQuery(db: Db, otherDatabase?: string): Promise<Document[]> {
  const [, section] = readFileSync(REFERENCE, 'utf8').split(
    '#### Checking that a MongoDB copy has ended\n',
  );
  const command = section?.match(/^```js\n(db\.getSiblingDB\(.*)\n```$/m)?.[1];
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
