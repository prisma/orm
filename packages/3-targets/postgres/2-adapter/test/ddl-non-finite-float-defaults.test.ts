import { col, lit } from '@internal/sql-relational-core/contract-free';
import { createPostgresBuiltinCodecLookup } from '@internal/target-postgres/codec-registry';
import { PostgresCreateTable } from '@internal/target-postgres/ddl';
import { createPostgresBuiltinDataTypeLookup } from '@internal/target-postgres/test';
import { describe, expect, it } from 'vitest';
import type { PostgresContract } from '../src/core/types';
import { createTestPostgresControlAdapter } from './helpers/test-control-adapter';

const lookup = createPostgresBuiltinCodecLookup();
const adapter = createTestPostgresControlAdapter(lookup, createPostgresBuiltinDataTypeLookup());

async function defaultClause(codecId: string, typeText: string, value: number): Promise<string> {
  const codec = lookup.get(codecId)!;
  const stored = codec.dataType.toContract(codec.toDataTypeValue(value));
  const table = new PostgresCreateTable({
    table: 't',
    columns: [col('c', typeText, { default: lit(stored), codecRef: { codecId } })],
  });
  const lowered = await adapter.lowerToExecuteRequest(table, { contract: {} as PostgresContract });
  return lowered.sql;
}

describe('a NaN or infinite float default in PostgreSQL DDL', () => {
  it.each([
    ['sql/float@1', 'float8'],
    ['pg/float@1', 'float8'],
    ['pg/float8@1', 'float8'],
    ['pg/float4@1', 'float4'],
  ])(
    '%s renders as the text PostgreSQL reads for the value, cast to %s',
    async (codecId, typeText) => {
      const values = [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NaN];
      const clauses = await Promise.all(
        values.map((value) => defaultClause(codecId, typeText, value)),
      );
      expect(clauses).toEqual(
        ['Infinity', '-Infinity', 'NaN'].map(
          (text) => `CREATE TABLE "t" (\n  "c" ${typeText} DEFAULT '${text}'::${typeText}\n)`,
        ),
      );
    },
  );
});
