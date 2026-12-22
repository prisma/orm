import { findPathWithDecision, reconstructGraph } from '@internal/migration-tools/migration-graph';
import { describe, expect, it } from 'vitest';
import postgresTargetDescriptor from '../src/exports/control';

// Every contract of this space that a release has shipped. Add to this list, and never remove from it, even when migrations are merged into fewer.
const recordedContracts = ['a09d73074364119375be59dce815cc2d47ce9c1789ea2fd977d20c6f51735307'];

// Once released, a row stays as it is: databases that ran the migration never get an edit to it.
const shippedMigrations = [
  {
    dirName: '20261126T1200_create_prisma_tables',
    from: null,
    to: 'a09d73074364119375be59dce815cc2d47ce9c1789ea2fd977d20c6f51735307',
    migrationHash: '1937b046cea1886ca1b16cbbbcbc1e71006418183c34ee8885d48446576809f7',
  },
];

function prismaSpace() {
  const space = postgresTargetDescriptor.contractSpace;
  if (space === undefined) throw new Error('the PostgreSQL target carries no contract space');
  return space;
}

describe('the hashes of the PostgreSQL migrations of Prisma’s own tables', () => {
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
