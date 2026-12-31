import { runInThisContext } from 'node:vm';
import type { AggregateOptions, Db, Document } from 'mongodb';

/** Runs the `mongosh` command that lists a running copy, as `advice` prints it, against `db`. */
export async function runPrintedQuery(advice: string | undefined, db: Db): Promise<Document[]> {
  const [, command] =
    advice?.match(/connected to this database, (db\..*?\)) lists the copy while it runs/) ?? [];
  if (command === undefined) throw new Error(`The advice prints no query: ${advice}`);
  const shell = {
    getName: () => db.databaseName,
    getSiblingDB: (name: string) => ({
      aggregate: (pipeline: Document[], options: AggregateOptions) =>
        db.client.db(name).aggregate(pipeline, options).toArray(),
    }),
  };
  return runInThisContext(`(db) => ${command}`)(shell);
}
