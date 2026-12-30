import {
  PRISMA_COLLECTION_NAMES,
  RELEASE_CANDIDATE_COLLECTION_NAME,
} from '@internal/target-mongo/prisma-collections';

const RECORD_COLLECTION_NAMES: readonly string[] = [
  ...Object.values(PRISMA_COLLECTION_NAMES),
  RELEASE_CANDIDATE_COLLECTION_NAME,
];

/** Whether this release keeps, or the release candidates of Prisma 8 kept, Prisma's own records in `collection`. */
function holdsRecords(collection: string): boolean {
  return RECORD_COLLECTION_NAMES.includes(collection);
}

/** Why a collection a contract declares is not read although the database has it, and what to do. `extension` is the extension whose contract declares it, absent for the application's. A collection that may hold Prisma's records must never be renamed by hand, so only the other names get that advice. */
export function unreadCollectionWhy(collection: string, extension?: string): string {
  const reserved =
    'The database has this collection, but it is not read, because names that begin with "prisma_" are Prisma\'s.';
  const records =
    'Prisma keeps its own records in a collection of this name, so no contract may store a model in it.';
  if (extension !== undefined) {
    return `${holdsRecords(collection) ? records : reserved} The contract is that of extension "${extension}": ask its author for a version that stores its documents in a collection of another name.`;
  }
  const map =
    'map every model stored in it to one other collection name in the contract source, and run `prisma contract emit`';
  if (holdsRecords(collection)) {
    return `${records} If the documents in it are your application's, run \`prisma db sign\` first: it says how to move them before it changes anything. Otherwise leave the collection as it is, ${map}.`;
  }
  return `${reserved} Do not create it: its documents are there. Instead ${map}. If an application still runs with Prisma 6, give its schema the new name too. Stop every write to the collection, because a later one would create the old collection again. Then rename the collection, before an application that uses the new name runs, because its first write would create the new collection and the rename would fail: with \`prisma migration plan\` and \`prisma db migrate\` when Prisma's migrations already change this database, otherwise by hand, with db.getCollection(${JSON.stringify(collection)}).renameCollection(<new name>). Then run this command again, and deploy the application that uses the new name.`;
}
