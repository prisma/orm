import postgresAdapter from '@internal/adapter-postgres/control';
import sql from '@internal/family-sql/control';
import { createControlStack } from '@internal/framework-components/control';
import { withSeedDiagnostics } from '@internal/psl-parser/interpret';
import { bindPslSchema, contractSourceContextFromControlStack } from '@internal/psl-parser/test';
import { interpretPslDocumentToSqlContract } from '@internal/sql-contract-psl';
import { sqlContextInput } from '@internal/sql-contract-psl/test';
import postgres from '@internal/target-postgres/control';
import postgresPackRef from '@internal/target-postgres/pack';
import { postgresCreateNamespace } from '@internal/target-postgres/types';
import { describe, expect, it } from 'vitest';
import { postgres18, postgresDriver } from '../src/exports/config';

const stack = createControlStack({ family: sql, target: postgres, adapter: postgresAdapter });

function refusals(schema: string) {
  const bound = bindPslSchema(schema, {
    sourceId: 'schema.prisma',
    context: contractSourceContextFromControlStack(stack),
  });
  const result = withSeedDiagnostics(
    interpretPslDocumentToSqlContract({
      documents: bound.documents,
      sources: bound.sources,
      symbolTable: bound.symbolTable,
      binder: bound.binder,
      ...sqlContextInput(bound.context, [...postgres18, ...postgresDriver]),
      target: postgresPackRef,
      createNamespace: postgresCreateNamespace,
    }),
    bound.seedDiagnostics,
  );
  return result.ok ? [] : result.failure.diagnostics;
}

const SQL_STRING_REFUSAL =
  'Cannot find type "String" in namespace "sql". It has: Char, Cuid2, Ksuid, Nanoid, Ulid, UuidString, Varchar.';

const model = (type: string) => `model Label {\n  id    Int @id\n  value ${type}\n}\n`;

describe('a PostgreSQL type name renamed during the release candidates', () => {
  it.each([
    'SmallInt',
    'BigIntNumber',
    'Numeric',
    'UnboundedInt',
    'Real',
    'VarChar(12)',
    'VarBit(8)',
    'sql.String(12)',
  ])('%s is refused at the type, as a type that does not exist', (written) => {
    const name = written.replace(/\(.*$/, '');
    expect(refusals(model(written))).toEqual([
      expect.objectContaining({
        code: 'PSL_UNRESOLVED_REFERENCE',
        message: name === 'sql.String' ? SQL_STRING_REFUSAL : `Cannot find type "${name}"`,
        sourceId: 'schema.prisma',
        span: expect.objectContaining({
          start: expect.objectContaining({ line: 3, column: 9 }),
          end: expect.objectContaining({ line: 3, column: 9 + name.length }),
        }),
      }),
    ]);
  });
});

describe('a types {} alias of a PostgreSQL type name renamed during the release candidates', () => {
  it.each([
    ['Numeric(10, 2)', 'PSL_UNSUPPORTED_NAMED_TYPE_CONSTRUCTOR'],
    ['Numeric()', 'PSL_UNSUPPORTED_NAMED_TYPE_CONSTRUCTOR'],
    ['Numeric', 'PSL_UNSUPPORTED_NAMED_TYPE_BASE'],
  ])('%s is refused with %s', (written, code) => {
    const schema = `types {\n  Price = ${written}\n}\n\n${model('Price')}`;
    expect(refusals(schema)).toEqual([expect.objectContaining({ code })]);
  });
});
