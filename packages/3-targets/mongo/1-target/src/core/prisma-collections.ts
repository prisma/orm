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

const COLLECTION_NAMES_OF_TODAY: ReadonlySet<string> = new Set(
  Object.values(PRISMA_COLLECTION_NAMES),
);

/** Whether this release keeps Prisma's own records in `collection`. */
export function holdsPrismaRecordsToday(collection: string): boolean {
  return COLLECTION_NAMES_OF_TODAY.has(collection);
}

/** Whether this release keeps, or the release candidates of Prisma 8 kept, Prisma's own records in `collection`. */
export function holdsPrismaRecords(collection: string): boolean {
  return holdsPrismaRecordsToday(collection) || collection === RELEASE_CANDIDATE_COLLECTION_NAME;
}

/** What the names of Prisma's own collections begin with, those a later release adds included (ADR 338). */
export const PRISMA_COLLECTION_PREFIX = 'prisma_';

/** What a collection name begins with that the planner gives a project to move two collections through whose names trade places. The project declares it, so it is the project's own. */
export const SWAP_COLLECTION_PREFIX = 'prisma_swap_';

function hasPrismaPrefix(collection: string): boolean {
  return (
    collection.startsWith(PRISMA_COLLECTION_PREFIX) &&
    !collection.startsWith(SWAP_COLLECTION_PREFIX)
  );
}

/** Whether the name of `collection` is Prisma's, also when no release uses it yet, so that a contract space other than `_prisma` may not declare it (ADR 338). A database can still have a collection of the project's own under such a name: {@link isPrismaCollection}. */
export function isReservedCollectionName(collection: string): boolean {
  return holdsPrismaRecords(collection) || hasPrismaPrefix(collection);
}

/** The property that the validator of each collection declares which a release after `8.0.1` adds for Prisma's own records. No document has it. It must never change, because earlier releases know a later release's collection only by it (ADR 339). */
export const PRISMA_COLLECTION_MARK = '_prisma';

function valueAt(value: unknown, path: readonly string[]): unknown {
  return path.reduce<unknown>(
    (at, key) => (typeof at === 'object' && at !== null ? Reflect.get(at, key) : undefined),
    value,
  );
}

/** Whether a collection, as `listCollections` reports it, is Prisma's own: one of this release's or the release candidates', or one a later release added, which carries {@link PRISMA_COLLECTION_MARK}. */
export function isPrismaCollection(listed: Readonly<Record<string, unknown>>): boolean {
  const name = listed['name'];
  if (typeof name !== 'string') return false;
  if (holdsPrismaRecords(name)) return true;
  const mark = ['options', 'validator', '$jsonSchema', 'properties', PRISMA_COLLECTION_MARK];
  return hasPrismaPrefix(name) && valueAt(listed, mark) !== undefined;
}

/** Where messages say the MongoDB target keeps Prisma's own collections, and where the release candidates of Prisma 8 kept them. */
export const PRISMA_COLLECTIONS_LOCATIONS: PrismaCollectionsLocations = {
  releaseCandidateLocation: `the collection \`${RELEASE_CANDIDATE_COLLECTION_NAME}\``,
  location: `\`${PRISMA_COLLECTION_NAMES.signatures}\`, \`${PRISMA_COLLECTION_NAMES.config}\` and \`${PRISMA_COLLECTION_NAMES.ledger}\``,
};
