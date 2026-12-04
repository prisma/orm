import { describe, expect, it } from 'vitest';
import { errorPrismaTablesFromEarlierRelease } from '../src/core/migrations/prisma-tables';

const locations = {
  releaseCandidateLocation: 'the schema `prisma_contract`',
  location: 'the schema `prisma`',
};

describe("the error for Prisma's own tables in an earlier release's form", () => {
  it('says where the records are while nothing has moved them, as PostgreSQL and SQLite say it', () => {
    expect(errorPrismaTablesFromEarlierRelease(locations).why).toBe(
      'They are in the schema `prisma_contract`, where the release candidates of Prisma 8 kept them. This release keeps them in the schema `prisma`, so it cannot read which contract the database matches until they are brought up to date.',
    );
  });
});
