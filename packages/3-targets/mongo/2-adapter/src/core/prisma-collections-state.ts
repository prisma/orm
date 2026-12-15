import { errorPrismaCollectionsFromEarlierRelease } from '@internal/family-mongo/control';
import {
  isPrismaContractSpace,
  PRISMA_CONTRACT_SPACE_ID,
} from '@internal/framework-components/control';
import {
  PRISMA_COLLECTION_NAMES,
  PRISMA_COLLECTIONS_LOCATIONS,
  RELEASE_CANDIDATE_COLLECTION_NAME,
} from '@internal/target-mongo/prisma-collections';
import type { Db } from 'mongodb';

/**
 * Whether the collection of the Prisma contract space's earlier contract, the release candidates' `_prisma_migrations`, is still there while the space has not reached this release's contract. The space has reached it once `prisma_signatures` holds the `_prisma` space's document, which only the runner writes, after the space's migration drops `_prisma_migrations`. A `_prisma_migrations` seen after that was created again by a release candidate's tool, which creates it on its first write, and holds nothing this release reads.
 *
 * The collections are listed without `authorizedCollections`, so a role that may not list them all fails instead of taking one as missing.
 */
export async function releaseCandidateCollectionLeft(db: Db): Promise<boolean> {
  const listed = await db
    .listCollections({
      name: { $in: [PRISMA_COLLECTION_NAMES.signatures, RELEASE_CANDIDATE_COLLECTION_NAME] },
    })
    .toArray();
  if (!listed.some(({ name }) => name === RELEASE_CANDIDATE_COLLECTION_NAME)) return false;
  if (!listed.some(({ name }) => name === PRISMA_COLLECTION_NAMES.signatures)) return true;
  const prismaContractSpaceSigned = await db
    .collection<{ _id: string }>(PRISMA_COLLECTION_NAMES.signatures)
    .countDocuments({ _id: PRISMA_CONTRACT_SPACE_ID }, { limit: 1 });
  return prismaContractSpaceSigned === 0;
}

/** Throws `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND` when the release candidates' `_prisma_migrations` is still there and the Prisma contract space has not reached this release's contract, unless the read is of that space, whose own document and ledger its migration reads to find it has not run. */
export async function ensurePrismaContractSpaceNotBehind(
  db: Db,
  space: string | undefined,
): Promise<void> {
  if (space !== undefined && isPrismaContractSpace(space)) return;
  if (await releaseCandidateCollectionLeft(db)) {
    throw errorPrismaCollectionsFromEarlierRelease(PRISMA_COLLECTIONS_LOCATIONS);
  }
}
