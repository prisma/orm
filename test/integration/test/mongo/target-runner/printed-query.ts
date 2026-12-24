import { runInThisContext } from 'node:vm';
import type { AggregateOptions, Document } from 'mongodb';

export interface PrintedQuery {
  readonly pipeline: Document[];
  readonly options: AggregateOptions | undefined;
}

/** The pipeline and the options of the `mongosh` command that lists a running copy, as `advice` prints it. */
export function printedQueryOf(advice: string | undefined): PrintedQuery {
  const command = advice?.match(
    /run (db\.getSiblingDB\("admin"\)\.aggregate\(.*?\}\], \{.*?\}\))\. It lists/,
  );
  if (!command) throw new Error(`The advice prints no query: ${advice}`);
  const shell = {
    getSiblingDB: () => ({
      aggregate: (pipeline: Document[], options?: AggregateOptions): PrintedQuery => ({
        pipeline,
        options,
      }),
    }),
  };
  return runInThisContext(`(db) => ${command[1]}`)(shell);
}
