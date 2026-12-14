import type { PrismaCollectionsLocations } from '@internal/family-mongo/control';

/** The collections the MongoDB target keeps Prisma's own records in, which the first migration of the `_prisma` contract space creates, beside the application's collections. */
export const PRISMA_COLLECTION_NAMES = {
  signatures: 'prisma_signatures',
  config: 'prisma_config',
  ledger: 'prisma_ledger',
} as const;

/**
 * The fields of a `prisma_signatures` document every release of Prisma 8 reads the Prisma space's own document through. Within Prisma 8 a later release changes Prisma's own collections only by adding indexes, and optional properties to a validator, which no document must hold since earlier releases still write without them; these fields never change, so each release recognises the document whatever release brought the database further.
 */
export const PRISMA_SPACE_SIGNATURE_FIELDS = [
  '_id',
  'storageHash',
  'profileHash',
  'invariants',
] as const;

/** The collection the release candidates of Prisma 8 kept every record in, which the first migration of the `_prisma` contract space moves into {@link PRISMA_COLLECTION_NAMES} and drops. */
export const RELEASE_CANDIDATE_COLLECTION_NAME = '_prisma_migrations';

/** The key of the one document of `prisma_config`. */
export const PRISMA_CONFIG_DOCUMENT_ID = 1;

const RESERVED_COLLECTION_NAMES: ReadonlySet<string> = new Set([
  ...Object.values(PRISMA_COLLECTION_NAMES),
  RELEASE_CANDIDATE_COLLECTION_NAME,
]);

/** Whether `collection` takes one of the names Prisma keeps, or the release candidates of Prisma 8 kept, its own records in. Introspection leaves such collections out, and a contract space other than `_prisma` may not declare them. */
export function isReservedCollectionName(collection: string): boolean {
  return RESERVED_COLLECTION_NAMES.has(collection);
}

/** Where messages say the MongoDB target keeps Prisma's own collections, and where the release candidates of Prisma 8 kept them. */
export const PRISMA_COLLECTIONS_LOCATIONS: PrismaCollectionsLocations = {
  releaseCandidateLocation: `the collection \`${RELEASE_CANDIDATE_COLLECTION_NAME}\``,
  location: `\`${PRISMA_COLLECTION_NAMES.signatures}\`, \`${PRISMA_COLLECTION_NAMES.config}\` and \`${PRISMA_COLLECTION_NAMES.ledger}\``,
};
