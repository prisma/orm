import { describe, expect, it } from 'vitest';
import { errorPrismaCollectionsFromEarlierRelease } from '../src/core/prisma-collections';

describe("the error for the Prisma contract space at its earlier contract, the release candidates', on MongoDB", () => {
  it("says where the records are, from the target's locations, with only the space id as its facts", () => {
    const error = errorPrismaCollectionsFromEarlierRelease({
      releaseCandidateLocation: 'the collection `_prisma_migrations`',
      location: '`prisma_signatures`, `prisma_config` and `prisma_ledger`',
    });
    expect({ code: error.code, why: error.why, meta: error.meta }).toEqual({
      code: 'CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND',
      why: 'The database still has the collection `_prisma_migrations`, where the release candidates of Prisma 8 kept them, and the Prisma contract space has not been brought up to the contract of this release, which keeps them in the collections `prisma_signatures`, `prisma_config` and `prisma_ledger`. Until it has, this release cannot read which contract the database matches.',
      meta: { spaceId: '_prisma' },
    });
  });
});
