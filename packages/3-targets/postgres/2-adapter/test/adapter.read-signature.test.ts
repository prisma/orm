import { SqlQueryError } from '@internal/sql-errors';
import { describe, expect, it } from 'vitest';
import { createPostgresAdapter } from '../src/core/adapter';
import { fakePrismaTables } from './helpers/fake-prisma-tables';

const tableProbe = (schema: string, table: string) => ({
  sql: expect.stringContaining('pg_catalog.pg_class'),
  params: [schema, table],
});

const signatureSelect = {
  sql: 'SELECT "signatures"."core_hash" AS "core_hash", "signatures"."profile_hash" AS "profile_hash", "signatures"."signed_at" AS "signed_at", "signatures"."invariants" AS "invariants" FROM "prisma"."signatures" WHERE "signatures"."space" = $1',
  params: ['app'],
};

describe('runtime Postgres adapter readSignature', () => {
  const adapter = createPostgresAdapter();

  it("reads no-table when neither prisma.signatures nor the release candidates' prisma_contract.marker exists", async () => {
    const database = fakePrismaTables({ tables: [] });

    const result = await adapter.profile.readSignature(database.queryable);

    expect({ result, statements: database.statements }).toEqual({
      result: { kind: 'no-table' },
      statements: [tableProbe('prisma', 'signatures'), tableProbe('prisma_contract', 'marker')],
    });
  });

  it("reads earlier-contract when only the release candidates' prisma_contract.marker exists", async () => {
    const database = fakePrismaTables({ tables: ['prisma_contract.marker'] });

    const result = await adapter.profile.readSignature(database.queryable);

    expect(result).toEqual({ kind: 'earlier-contract' });
  });

  it('reports a prisma.signatures that lacks a column the read selects as a failed read', async () => {
    const missingColumn = new SqlQueryError('column signatures.signed_at does not exist', {
      sqlState: '42703',
    });
    const database = fakePrismaTables({
      tables: ['prisma.signatures'],
      signatureColumns: ['space', 'core_hash', 'profile_hash', 'invariants'],
      signatureReadError: missingColumn,
    });

    await expect(adapter.profile.readSignature(database.queryable)).rejects.toMatchObject({
      code: 'CONTRACT.SIGNATURE_READ_FAILED',
      message: 'Could not read the contract signature',
      why: 'column signatures.signed_at does not exist. Could not read the contract signature at prisma.signatures for space "app".',
      nextActions: [
        {
          kind: 'user-choice',
          label: 'Verify read permissions, connectivity, and locks, then retry.',
        },
      ],
      meta: { spaceId: 'app' },
      cause: missingColumn,
    });
    expect(database.statements).toEqual([tableProbe('prisma', 'signatures'), signatureSelect]);
  });

  it('tells a role that may not read prisma.signatures which grant it lacks', async () => {
    const denied = new SqlQueryError('permission denied for table signatures', {
      sqlState: '42501',
    });
    const database = fakePrismaTables({
      tables: ['prisma.signatures'],
      signatureReadError: denied,
    });

    await expect(adapter.profile.readSignature(database.queryable)).rejects.toMatchObject({
      code: 'CONTRACT.SIGNATURE_READ_FAILED',
      why: 'The role that runs this command may not read the table prisma.signatures, which records the contract signatures: permission denied for table signatures',
      nextActions: [
        {
          kind: 'user-choice',
          label:
            'Grant the role that runs this command SELECT on the table prisma.signatures, or run the command as a role that has it.',
        },
      ],
      meta: { spaceId: 'app' },
      cause: denied,
    });
  });

  it('reads absent when prisma.signatures holds no row for the application space', async () => {
    const database = fakePrismaTables({ tables: ['prisma.signatures'], signatureRows: [] });

    const result = await adapter.profile.readSignature(database.queryable);

    expect({ result, statements: database.statements }).toEqual({
      result: { kind: 'absent' },
      statements: [tableProbe('prisma', 'signatures'), signatureSelect],
    });
  });

  it("reads the application space's row as a present signature", async () => {
    const database = fakePrismaTables({
      tables: ['prisma.signatures'],
      signatureRows: [
        {
          core_hash: 'test-core',
          profile_hash: 'test-profile',
          signed_at: new Date('2026-04-30T00:00:00Z'),
          invariants: '{"inv-1"}',
        },
      ],
    });

    const result = await adapter.profile.readSignature(database.queryable);

    expect(result).toEqual({
      kind: 'present',
      record: {
        storageHash: 'test-core',
        profileHash: 'test-profile',
        updatedAt: new Date('2026-04-30T00:00:00Z'),
        invariants: ['inv-1'],
      },
    });
  });

  describe('of a corrupt row', () => {
    it('reports invariants that are not Postgres array text', async () => {
      const database = fakePrismaTables({
        tables: ['prisma.signatures'],
        signatureRows: [{ core_hash: 'core', profile_hash: 'profile', invariants: 7 }],
      });

      await expect(adapter.profile.readSignature(database.queryable)).rejects.toMatchObject({
        code: 'CONTRACT.SIGNATURE_ROW_CORRUPT',
        message: 'Contract signature row is corrupt or incompatible',
        why: 'Invalid contract signature row: expected raw text for a Postgres array, got number. The prisma.signatures row for space "app" contains invalid data.',
        nextActions: [
          {
            kind: 'user-choice',
            label:
              "Where the database's change policy permits reconcile, delete the row, then write a fresh signature with `{bin} db sign`, and the --db and --config that you gave, if any",
          },
          {
            kind: 'user-choice',
            label:
              "Where the database's change policy does not permit reconcile, report the row to whoever owns the database.",
          },
        ],
        meta: { spaceId: 'app' },
      });
    });

    it('reports a row without a core hash', async () => {
      const database = fakePrismaTables({
        tables: ['prisma.signatures'],
        signatureRows: [{ core_hash: null, profile_hash: 'profile', invariants: '{}' }],
      });

      await expect(adapter.profile.readSignature(database.queryable)).rejects.toMatchObject({
        code: 'CONTRACT.SIGNATURE_ROW_CORRUPT',
        message: 'Contract signature row is corrupt or incompatible',
        why: expect.stringMatching(
          /^Invalid contract signature row: core_hash must be a string.* The prisma\.signatures row for space "app" contains invalid data\.$/,
        ),
        nextActions: [
          {
            kind: 'user-choice',
            label:
              "Where the database's change policy permits reconcile, delete the row, then write a fresh signature with `{bin} db sign`, and the --db and --config that you gave, if any",
          },
          {
            kind: 'user-choice',
            label:
              "Where the database's change policy does not permit reconcile, report the row to whoever owns the database.",
          },
        ],
        meta: { spaceId: 'app' },
      });
    });
  });
});
