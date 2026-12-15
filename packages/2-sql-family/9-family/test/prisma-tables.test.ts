import { describe, expect, it } from 'vitest';
import { errorPrismaTablesFromEarlierRelease } from '../src/core/migrations/prisma-tables';

const locations = {
  releaseCandidateLocation: 'the schema `prisma_contract`',
  location: 'the schema `prisma`',
};

describe("the error for the Prisma contract space at its earlier contract, the release candidates'", () => {
  it('says where the records are, with only the space id as its facts', () => {
    const error = errorPrismaTablesFromEarlierRelease(locations);
    expect({ code: error.code, why: error.why, meta: error.meta }).toEqual({
      code: 'CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND',
      why: 'The database still has the schema `prisma_contract`, where the release candidates of Prisma 8 kept them, and the Prisma contract space has not been brought up to the contract of this release, which keeps them in the schema `prisma`. Until it has, this release cannot read which contract the database matches.',
      meta: { spaceId: '_prisma' },
    });
  });
});
