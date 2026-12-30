import { PRISMA_CONTRACT_SPACE_ID } from '@internal/framework-components/control';
import type { AnyQueryAst } from '@internal/sql-relational-core/ast';
import { describe, expect, it } from 'vitest';
import { readPostgresSignature } from '../src/core/signature-read';
import { fakePrismaTables } from './helpers/fake-prisma-tables';
import { createTestPostgresControlAdapter } from './helpers/test-control-adapter';

const controlAdapter = createTestPostgresControlAdapter();
const lower = (query: AnyQueryAst) => controlAdapter.lower(query, { contract: undefined });

const tableProbe = (schema: string, table: string) => ({
  sql: expect.stringContaining('pg_catalog.pg_class'),
  params: [schema, table],
});

const columnProbe = {
  sql: expect.stringContaining('pg_catalog.pg_attribute'),
  params: ['prisma', 'signatures'],
};

describe("readPostgresSignature of the Prisma contract space's row", () => {
  it("reads no-table without looking for the release candidates' tables", async () => {
    const database = fakePrismaTables({ tables: ['prisma_contract.marker'] });

    const result = await readPostgresSignature(database.driver, lower, PRISMA_CONTRACT_SPACE_ID);

    expect({ result, statements: database.statements }).toEqual({
      result: { kind: 'no-table' },
      statements: [tableProbe('prisma', 'signatures')],
    });
  });

  it('reads absent from a prisma.signatures that lacks a column the row is read through', async () => {
    const database = fakePrismaTables({
      tables: ['prisma.signatures'],
      signatureColumns: ['space', 'core_hash', 'profile_hash'],
    });

    const result = await readPostgresSignature(database.driver, lower, PRISMA_CONTRACT_SPACE_ID);

    expect({ result, statements: database.statements }).toEqual({
      result: { kind: 'absent' },
      statements: [tableProbe('prisma', 'signatures'), columnProbe],
    });
  });

  it('reads the row through the columns every release keeps', async () => {
    const database = fakePrismaTables({
      tables: ['prisma.signatures'],
      signatureRows: [{ core_hash: 'core', profile_hash: 'profile', invariants: '{a,b}' }],
    });

    const result = await readPostgresSignature(database.driver, lower, PRISMA_CONTRACT_SPACE_ID);

    expect({ result, statements: database.statements }).toEqual({
      result: {
        kind: 'present',
        record: {
          storageHash: 'core',
          profileHash: 'profile',
          updatedAt: expect.any(Date),
          invariants: ['a', 'b'],
        },
      },
      statements: [
        tableProbe('prisma', 'signatures'),
        columnProbe,
        {
          sql: 'SELECT "signatures"."core_hash" AS "core_hash", "signatures"."profile_hash" AS "profile_hash", "signatures"."invariants" AS "invariants" FROM "prisma"."signatures" WHERE "signatures"."space" = $1',
          params: [PRISMA_CONTRACT_SPACE_ID],
        },
      ],
    });
  });
});
