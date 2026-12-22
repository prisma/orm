import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import { findPathWithDecision, reconstructGraph } from '@internal/migration-tools/migration-graph';
import { describe, expect, it } from 'vitest';
import { mongoTargetDescriptor } from '../src/exports/control';

// Databases have recorded these hashes. Never change or remove a row; add one with each new migration.
const migrationsOfPrismaCollections = [
  {
    dirName: '20261214T1200_create_prisma_collections',
    from: null,
    to: '5072b85e64c52ed8bc420e7542b70281891c06cc381d50b60ca6a86a8f2675d6',
    migrationHash: '9a6266712f302d66e8e73145de4c7973b60e5d20fe73b9a571df5ddcaf4a9912',
  },
];

const ADVICE =
  'A database that recorded a hash we no longer recognise is refused after an upgrade. See "Its released hashes never change" in ADR 339. If this is a new migration, add a row for it.';

describe('the hashes of the MongoDB migrations of Prisma’s own collections', () => {
  const space = mongoTargetDescriptor.contractSpace;
  const migrations = space?.migrations ?? [];

  it('are the ones databases have recorded', () => {
    expect(
      migrations.map(({ dirName, metadata }) => ({
        dirName,
        from: metadata.from,
        to: metadata.to,
        migrationHash: metadata.migrationHash,
      })),
      ADVICE,
    ).toEqual(migrationsOfPrismaCollections);
  });

  it.each([EMPTY_CONTRACT_HASH, ...migrationsOfPrismaCollections.map(({ to }) => to)])(
    'lead a database that recorded the contract %s to the current one',
    (recorded) => {
      const outcome = findPathWithDecision(
        reconstructGraph(migrations),
        recorded,
        space?.headRef.hash ?? '',
        { required: new Set(space?.headRef.invariants) },
      );
      expect(outcome.kind, ADVICE).toBe('ok');
    },
  );
});
