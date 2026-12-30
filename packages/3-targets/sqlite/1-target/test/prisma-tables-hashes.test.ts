import { findPathWithDecision, reconstructGraph } from '@internal/migration-tools/migration-graph';
import { describe, expect, it } from 'vitest';
import sqliteTargetDescriptor from '../src/exports/control';

// Every contract of this space that a release has shipped. Add to this list, and never remove from it, even when migrations are merged into fewer.
const recordedContracts = [
  '9f8c1b9edbd59535929de634b6665f8a0793268af8f98f45f9dd4d488d25a507',
  '739fdda6ebbb590075bafede5d1c4bdeb2072c02da4f2869f9ee630b35ab1f20',
];

// Once released, a row stays as it is: databases that ran the migration never get an edit to it.
const shippedMigrations = [
  {
    dirName: '20261201T1200_create_prisma_tables',
    from: null,
    to: '739fdda6ebbb590075bafede5d1c4bdeb2072c02da4f2869f9ee630b35ab1f20',
    migrationHash: 'c269b36cde689fdc0ad7d3439846196044aa8f4c0542030e0b03b49dd1c91538',
  },
  {
    dirName: '20261214T1419_rename_unbound_namespace',
    from: '9f8c1b9edbd59535929de634b6665f8a0793268af8f98f45f9dd4d488d25a507',
    to: '739fdda6ebbb590075bafede5d1c4bdeb2072c02da4f2869f9ee630b35ab1f20',
    migrationHash: 'e91201dcebdb3deef932eb27e7d82a1b8f55e4d27e306ecfe9e98771f323a15c',
  },
];

function prismaSpace() {
  const space = sqliteTargetDescriptor.contractSpace;
  if (space === undefined) throw new Error('the SQLite target carries no contract space');
  return space;
}

describe('the hashes of the SQLite migrations of Prisma’s own tables', () => {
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
