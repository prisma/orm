import { findPathWithDecision, reconstructGraph } from '@internal/migration-tools/migration-graph';
import { describe, expect, it } from 'vitest';
import { mongoTargetDescriptor } from '../src/exports/control';

// Every contract of this space that a release has shipped. Add to this list, and never remove from it, even when migrations are merged into fewer.
const recordedContracts = [
  '5072b85e64c52ed8bc420e7542b70281891c06cc381d50b60ca6a86a8f2675d6',
  '7f9f33972acb4ddd3f8fbdcf30dfc4d4216ab670fe2d1f0afb49e2ff54417705',
];

// Once released, a row stays as it is: databases that ran the migration never get an edit to it.
const shippedMigrations = [
  {
    dirName: '20261214T1200_create_prisma_collections',
    from: null,
    to: '5072b85e64c52ed8bc420e7542b70281891c06cc381d50b60ca6a86a8f2675d6',
    migrationHash: '9a6266712f302d66e8e73145de4c7973b60e5d20fe73b9a571df5ddcaf4a9912',
  },
  {
    dirName: '20261225T1900_add_signature_progress',
    from: '5072b85e64c52ed8bc420e7542b70281891c06cc381d50b60ca6a86a8f2675d6',
    to: '7f9f33972acb4ddd3f8fbdcf30dfc4d4216ab670fe2d1f0afb49e2ff54417705',
    migrationHash: 'd9fe9c053aace80bf807243467e8a11520da44947a753d5f11aa19c1528bd5cb',
  },
];

function prismaSpace() {
  const space = mongoTargetDescriptor.contractSpace;
  if (space === undefined) throw new Error('the MongoDB target carries no contract space');
  return space;
}

describe('the hashes of the MongoDB migrations of Prisma’s own collections', () => {
  it('are the released ones', () => {
    expect(
      prismaSpace().migrations.map(({ dirName, metadata }) => ({
        dirName,
        from: metadata.from,
        to: metadata.to,
        migrationHash: metadata.migrationHash,
      })),
      'Do not edit a released migration or change its hashes: add a migration, a row for it here, and its contract to recordedContracts. See "Its released hashes never change" in ADR 339.',
    ).toEqual(shippedMigrations);
  });

  it('reach only contracts listed as recorded', () => {
    expect(recordedContracts).toEqual(
      expect.arrayContaining(shippedMigrations.map(({ to }) => to)),
    );
  });

  it.each(recordedContracts)(
    'lead a database at the contract %s to the current one',
    (recorded) => {
      const { migrations, headRef } = prismaSpace();
      const outcome = findPathWithDecision(reconstructGraph(migrations), recorded, headRef.hash, {
        required: new Set(headRef.invariants),
      });
      expect(
        outcome.kind,
        'A release refuses a database at a contract it no longer recognises. See "Its released hashes never change" in ADR 339.',
      ).toBe('ok');
    },
  );
});
