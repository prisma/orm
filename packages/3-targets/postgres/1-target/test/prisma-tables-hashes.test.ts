import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import { findPathWithDecision, reconstructGraph } from '@internal/migration-tools/migration-graph';
import { describe, expect, it } from 'vitest';
import postgresTargetDescriptor from '../src/exports/control';

// Databases have recorded these hashes. Never change or remove a row; add one with each new migration.
const migrationsOfPrismaTables = [
  {
    dirName: '20261126T1200_create_prisma_tables',
    from: null,
    to: 'a09d73074364119375be59dce815cc2d47ce9c1789ea2fd977d20c6f51735307',
    migrationHash: '1937b046cea1886ca1b16cbbbcbc1e71006418183c34ee8885d48446576809f7',
  },
];

const ADVICE =
  'A database that recorded a hash we no longer recognise is refused after an upgrade. See "Its released hashes never change" in ADR 339. If this is a new migration, add a row for it.';

describe('the hashes of the PostgreSQL migrations of Prisma’s own tables', () => {
  const space = postgresTargetDescriptor.contractSpace;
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
