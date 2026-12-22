import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import { findPathWithDecision, reconstructGraph } from '@internal/migration-tools/migration-graph';
import { describe, expect, it } from 'vitest';
import sqliteTargetDescriptor from '../src/exports/control';

// Databases have recorded these hashes. Never change or remove a row; add one with each new migration.
const migrationsOfPrismaTables = [
  {
    dirName: '20261201T1200_create_prisma_tables',
    from: null,
    to: '9f8c1b9edbd59535929de634b6665f8a0793268af8f98f45f9dd4d488d25a507',
    migrationHash: '3ec985b10f1c786c97d73598bcc35d87c33eb780154ccdea782d6f359ceec1a9',
  },
  {
    dirName: '20261214T1419_rename_unbound_namespace',
    from: '9f8c1b9edbd59535929de634b6665f8a0793268af8f98f45f9dd4d488d25a507',
    to: '739fdda6ebbb590075bafede5d1c4bdeb2072c02da4f2869f9ee630b35ab1f20',
    migrationHash: 'e91201dcebdb3deef932eb27e7d82a1b8f55e4d27e306ecfe9e98771f323a15c',
  },
];

const ADVICE =
  'A database that recorded a hash we no longer recognise is refused after an upgrade. See "Its released hashes never change" in ADR 339. If this is a new migration, add a row for it.';

describe('the hashes of the SQLite migrations of Prisma’s own tables', () => {
  const space = sqliteTargetDescriptor.contractSpace;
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
