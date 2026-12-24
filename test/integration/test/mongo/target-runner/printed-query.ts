import { runInThisContext } from 'node:vm';
import type { Document } from 'mongodb';

/** The pipeline of the `mongosh` command that lists a running copy, as `advice` prints it. */
export function printedQueryOf(advice: string | undefined): Document[] {
  const command = advice?.match(
    /run (db\.getSiblingDB\("admin"\)\.aggregate\(.*?\}\]\))\. It lists/,
  );
  if (!command) throw new Error(`The advice prints no query: ${advice}`);
  const shell = {
    getSiblingDB: () => ({ aggregate: (pipeline: Document[]) => pipeline }),
  };
  return runInThisContext(`(db) => ${command[1]}`)(shell);
}
