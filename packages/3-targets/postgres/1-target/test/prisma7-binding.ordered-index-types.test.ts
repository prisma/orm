import { describe, expect, it } from 'vitest';
import { postgresIndexTypes } from '../src/core/index-types';
import { prisma7PostgresBinding } from '../src/core/prisma7-binding';

describe('the Prisma 7 binding of Postgres', () => {
  it('accepts sort on the index types the target registers as ordered', () => {
    expect(prisma7PostgresBinding.orderedIndexTypes).toEqual(['btree']);
  });

  it('maps every ordered index type to a Prisma 7 index type', () => {
    const prisma7Types: readonly string[] = Object.values(prisma7PostgresBinding.indexTypes);
    expect(
      postgresIndexTypes.entries
        .filter((entry) => entry.ordered === true)
        .every((entry) => prisma7Types.includes(entry.type)),
    ).toBe(true);
  });
});
