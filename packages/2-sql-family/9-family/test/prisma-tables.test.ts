import { describe, expect, it } from 'vitest';
import {
  errorPrismaTablesAtEarlierContract,
  errorPrismaTablesMissing,
  prismaTablesMissingFailure,
} from '../src/core/migrations/prisma-tables';

const locations = {
  releaseCandidateLocation: 'the schema `prisma_contract`',
  location: 'the schema `prisma`',
};

describe("the error for the Prisma contract space at its earlier contract, the release candidates'", () => {
  it('says where the records are, with only the space id as its facts', () => {
    const error = errorPrismaTablesAtEarlierContract(locations);
    expect({ code: error.code, why: error.why, meta: error.meta }).toEqual({
      code: 'CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND',
      why: 'The database still has the schema `prisma_contract`, where the release candidates of Prisma 8 kept them, and Prisma has not yet moved them to where this release keeps them, the schema `prisma`. Until it has, this release cannot read which contract the database matches.',
      meta: { spaceId: '_prisma' },
    });
  });
});

describe("the migration runner's failure for Prisma's own tables missing", () => {
  it('names the missing tables and how to create them, with where the signatures are kept as its facts', () => {
    const failure = prismaTablesMissingFailure({
      missing: ['prisma.signatures', 'prisma.ledger'],
      locations,
      signatureLocation: 'prisma.signatures',
    });
    expect({
      code: failure.code,
      message: failure.message,
      why: failure.why,
      meta: failure.meta,
    }).toEqual({
      code: 'MIGRATION.PRISMA_TABLES_MISSING',
      message:
        "Prisma's own tables are missing from this database: prisma.signatures and prisma.ledger do not exist.",
      why: expect.stringContaining(
        'The tables are created, or moved from the schema `prisma_contract` that the release candidates of Prisma 8 used',
      ),
      meta: { signatureLocation: 'prisma.signatures' },
    });
  });
});

describe("the error for signing before Prisma's own tables exist", () => {
  it('names each command that creates them, as alternatives, and the control API', () => {
    expect(
      errorPrismaTablesMissing({
        missing: ['prisma.signatures'],
        locations,
        signatureLocation: 'prisma.signatures',
      }).nextActions,
    ).toEqual([
      {
        kind: 'user-choice',
        label:
          "Bring Prisma's own tables up to date, which the command does before its usual work, with `{bin} db sign`, and the --db and --config that you gave, if any",
      },
      {
        kind: 'user-choice',
        label:
          "Or bring Prisma's own tables up to date, which the command does before its usual work, with `{bin} db migrate`, and the --db and --config that you gave, if any",
      },
      {
        kind: 'user-choice',
        label:
          "Or bring Prisma's own tables up to date, which the command does before its usual work, with `{bin} db init`, and the --db and --config that you gave, if any",
      },
      {
        kind: 'user-choice',
        label:
          "Or bring Prisma's own tables up to date, which the command does before its usual work, with `{bin} db update`, and the --db and --config that you gave, if any",
      },
      {
        kind: 'user-choice',
        label: 'Or call bringPrismaContractSpaceUpToDate on the control client before signing.',
      },
    ]);
  });
});
