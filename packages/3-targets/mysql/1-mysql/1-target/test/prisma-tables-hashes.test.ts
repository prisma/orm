import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import { findPathWithDecision, reconstructGraph } from '@internal/migration-tools/migration-graph';
import { describe, expect, it } from 'vitest';
import mysqlTargetDescriptor from '../src/exports/control';

// Databases have recorded these hashes. Never change or remove a row; add one with each new migration.
const migrationsOfPrismaTables = [
  {
    dirName: '20261201T1800_create_prisma_tables',
    from: null,
    to: 'b21a73dee4f7148e63e4e5dcda1125d50505b01c70454405aab871a2cd999420',
    migrationHash: '92f391158ed99e8720a066f52df75d366b2bf77a0665734f0b9b0706cf7ab74f',
  },
];

const ADVICE =
  'A database that recorded a hash we no longer recognise is refused after an upgrade. See "Its released hashes never change" in ADR 339. If this is a new migration, add a row for it.';

describe('the hashes of the MySQL and MariaDB migrations of Prisma’s own tables', () => {
  const space = mysqlTargetDescriptor.contractSpace;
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
    ).toEqual(migrationsOfPrismaTables);
  });

  it.each([EMPTY_CONTRACT_HASH, ...migrationsOfPrismaTables.map(({ to }) => to)])(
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
