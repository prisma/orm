import { type CliStructuredError, errorPrismaContractSpaceBehind } from '@internal/errors/control';
import { isPrismaSpace, PRISMA_SPACE_ID } from '@internal/framework-components/control';
import {
  PRISMA_COLLECTION_NAMES,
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
  const prismaSpaceSigned = await db
    .collection<{ _id: string }>(PRISMA_COLLECTION_NAMES.signatures)
    .countDocuments({ _id: PRISMA_SPACE_ID }, { limit: 1 });
  return prismaSpaceSigned === 0;
}

const PRISMA_COLLECTIONS = `${PRISMA_COLLECTION_NAMES.signatures}, ${PRISMA_COLLECTION_NAMES.config} and ${PRISMA_COLLECTION_NAMES.ledger}`;

/** `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND` for the release candidates' `_prisma_migrations` still there while the Prisma contract space has not reached this release's contract. */
export function errorReleaseCandidateCollectionLeft(): CliStructuredError {
  return errorPrismaContractSpaceBehind({
    why: `They are in the collection ${RELEASE_CANDIDATE_COLLECTION_NAME}, where the release candidates of Prisma 8 kept them, and the Prisma contract space has not been brought up to the contract of this release, which keeps them in the collections ${PRISMA_COLLECTIONS}. Until it has, this release cannot read which contract the database matches.`,
    meta: { spaceId: PRISMA_SPACE_ID },
  });
}

/** Throws `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND` when the release candidates' `_prisma_migrations` is still there and the Prisma contract space has not reached this release's contract, unless the read is of that space, whose own document and ledger its migration reads to find it has not run. */
export async function ensureRecordsMoved(db: Db, space: string | undefined): Promise<void> {
  if (space !== undefined && isPrismaSpace(space)) return;
  if (await releaseCandidateCollectionLeft(db)) throw errorReleaseCandidateCollectionLeft();
}
