import type { PrismaCollectionsLocations } from '@internal/family-mongo/control';

/** The collections the MongoDB target keeps Prisma's own records in, which the first migration of the `_prisma` contract space creates, beside the application's collections. */
export const PRISMA_COLLECTION_NAMES = {
  signatures: 'prisma_signatures',
  config: 'prisma_config',
  ledger: 'prisma_ledger',
} as const;

/** The collection the release candidates of Prisma 8 kept every record in, at the `_prisma` contract space's earlier contract; the space's first migration copies its documents into {@link PRISMA_COLLECTION_NAMES} and drops it. */
export const RELEASE_CANDIDATE_COLLECTION_NAME = '_prisma_migrations';

/** The key of the one document of `prisma_config`. */
export const PRISMA_CONFIG_DOCUMENT_ID = 1;

const RECORD_COLLECTION_NAMES: ReadonlySet<string> = new Set([
  ...Object.values(PRISMA_COLLECTION_NAMES),
  RELEASE_CANDIDATE_COLLECTION_NAME,
]);

/** Whether this release keeps, or the release candidates of Prisma 8 kept, Prisma's own records in `collection`. */
export function holdsPrismaRecords(collection: string): boolean {
  return RECORD_COLLECTION_NAMES.has(collection);
}

/** What the names of Prisma's own collections begin with, those a later release adds included (ADR 338). */
export const PRISMA_COLLECTION_PREFIX = 'prisma_';

/** What a collection name begins with that the planner gives a project to move two collections through whose names trade places. The project declares it, so it is the project's own. */
export const SWAP_COLLECTION_PREFIX = 'prisma_swap_';

/** Whether the name of `collection` is Prisma's: one that begins with `prisma_`, or the one the release candidates of Prisma 8 used. Introspection leaves such collections out, so a release leaves alone a collection a later release added, and a contract space other than `_prisma` may not declare them. */
export function isReservedCollectionName(collection: string): boolean {
  return (
    holdsPrismaRecords(collection) ||
    (collection.startsWith(PRISMA_COLLECTION_PREFIX) &&
      !collection.startsWith(SWAP_COLLECTION_PREFIX))
  );
}

/** Where messages say the MongoDB target keeps Prisma's own collections, and where the release candidates of Prisma 8 kept them. */
export const PRISMA_COLLECTIONS_LOCATIONS: PrismaCollectionsLocations = {
  releaseCandidateLocation: `the collection \`${RELEASE_CANDIDATE_COLLECTION_NAME}\``,
  location: `\`${PRISMA_COLLECTION_NAMES.signatures}\`, \`${PRISMA_COLLECTION_NAMES.config}\` and \`${PRISMA_COLLECTION_NAMES.ledger}\``,
};

/** Why a collection a contract declares is not read although the database has it, and what to do. `extension` is the extension whose contract declares it, absent for the application's. A collection that may hold Prisma's records must never be renamed by hand, so only the other names get that advice. */
export function unreadCollectionWhy(collection: string, extension?: string): string {
  const reserved = `The database has this collection, but it is not read, because names that begin with "${PRISMA_COLLECTION_PREFIX}" are Prisma's.`;
  const records =
    'Prisma keeps its own records in a collection of this name, so no contract may store a model in it.';
  if (extension !== undefined) {
    return `${holdsPrismaRecords(collection) ? records : reserved} The contract is that of extension "${extension}": ask its author for a version that stores its documents in a collection of another name.`;
  }
  const map =
    'map every model stored in it to one other collection name in the contract source, and run `prisma contract emit`';
  if (holdsPrismaRecords(collection)) {
    return `${records} If the documents in it are your application's, run \`prisma db sign\` first: it says how to move them before it changes anything. Otherwise leave the collection as it is, ${map}.`;
  }
  return `${reserved} Do not create it: its documents are there. Instead ${map}. If an application still runs with Prisma 6, give its schema the new name too. Stop every write to the collection, because a later one would create the old collection again. Then rename the collection, before an application that uses the new name runs, because its first write would create the new collection and the rename would fail: with \`prisma migration plan\` and \`prisma db migrate\` when Prisma's migrations already change this database, otherwise by hand, with db.getCollection(${JSON.stringify(collection)}).renameCollection(<new name>). Then run this command again, and deploy the application that uses the new name.`;
}
