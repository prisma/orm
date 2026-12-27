import { describe, expect, it } from 'vitest';
import {
  errorPrismaCollectionsAtEarlierContract,
  errorPrismaCollectionsMissing,
  prismaCollectionsMissingFailure,
} from '../src/core/prisma-collections';

describe("the error for the Prisma contract space at its earlier contract, the release candidates', on MongoDB", () => {
  it("says where the records are, from the target's locations, with only the space id as its facts", () => {
    const error = errorPrismaCollectionsAtEarlierContract({
      releaseCandidateLocation: 'the collection `_prisma_migrations`',
      location: '`prisma_signatures`, `prisma_config` and `prisma_ledger`',
    });
    expect({ code: error.code, why: error.why, meta: error.meta }).toEqual({
      code: 'CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND',
      why: 'The database still has the collection `_prisma_migrations`, where the release candidates of Prisma 8 kept them, and Prisma has not yet moved them to where this release keeps them, the collections `prisma_signatures`, `prisma_config` and `prisma_ledger`. Until it has, this release cannot read which contract the database matches.',
      meta: { spaceId: '_prisma' },
    });
  });
});

describe("the migration runner's failure for Prisma's own collections missing", () => {
  it('names the missing collections, with where the signatures are kept as its facts', () => {
    const failure = prismaCollectionsMissingFailure({
      missing: ['prisma_signatures'],
      locations: {
        releaseCandidateLocation: 'the collection `_prisma_migrations`',
        location: '`prisma_signatures`, `prisma_config` and `prisma_ledger`',
      },
      signatureLocation: 'the collection prisma_signatures',
    });
    expect({ code: failure.code, message: failure.message, meta: failure.meta }).toEqual({
      code: 'MIGRATION.PRISMA_TABLES_MISSING',
      message:
        "Prisma's own collections are missing from this database: prisma_signatures does not exist.",
      meta: { signatureLocation: 'the collection prisma_signatures' },
    });
  });
});

describe("the error for a signature written while Prisma's own collections are missing", () => {
  it('offers each way to bring the collections up to date as an alternative', () => {
    const error = errorPrismaCollectionsMissing({
      missing: ['prisma_signatures'],
      locations: {
        releaseCandidateLocation: 'the collection `_prisma_migrations`',
        location: '`prisma_signatures`, `prisma_config` and `prisma_ledger`',
      },
      signatureLocation: 'the collection prisma_signatures',
    });
    expect({ code: error.code, nextActions: error.nextActions, meta: error.meta }).toEqual({
      code: 'MIGRATION.PRISMA_TABLES_MISSING',
      nextActions: [
        {
          kind: 'run-command',
          label:
            "Run this command, which brings Prisma's own collections up to date before it does its usual work",
          command: '{bin} db sign',
        },
        {
          kind: 'run-command',
          label:
            "Or run this command, which brings Prisma's own collections up to date before it does its usual work",
          command: '{bin} db migrate',
        },
        {
          kind: 'run-command',
          label:
            "Or run this command, which brings Prisma's own collections up to date before it does its usual work",
          command: '{bin} db init',
        },
        {
          kind: 'run-command',
          label:
            "Or run this command, which brings Prisma's own collections up to date before it does its usual work",
          command: '{bin} db update',
        },
        {
          kind: 'user-choice',
          label: 'Or call bringPrismaContractSpaceUpToDate on the control client before signing.',
        },
      ],
      meta: { signatureLocation: 'the collection prisma_signatures' },
    });
  });
});
