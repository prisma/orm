import { findPathWithDecision, reconstructGraph } from '@internal/migration-tools/migration-graph';
import { describe, expect, it } from 'vitest';
import mysqlTargetDescriptor from '../src/exports/control';

// Every contract of this space that a release has shipped. Add to this list, and never remove from it, even when migrations are merged into fewer.
const recordedContracts = ['b21a73dee4f7148e63e4e5dcda1125d50505b01c70454405aab871a2cd999420'];

// Once released, a row stays as it is: databases that ran the migration never get an edit to it.
const shippedMigrations = [
  {
    dirName: '20261201T1800_create_prisma_tables',
    from: null,
    to: 'b21a73dee4f7148e63e4e5dcda1125d50505b01c70454405aab871a2cd999420',
    migrationHash: '92f391158ed99e8720a066f52df75d366b2bf77a0665734f0b9b0706cf7ab74f',
  },
];

function prismaSpace() {
  const space = mysqlTargetDescriptor.contractSpace;
  if (space === undefined)
    throw new Error('the MySQL and MariaDB target carries no contract space');
  return space;
}

describe('the hashes of the MySQL and MariaDB migrations of Prisma’s own tables', () => {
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
