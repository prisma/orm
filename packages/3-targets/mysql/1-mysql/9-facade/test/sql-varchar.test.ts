import mysqlAdapter from '@internal/adapter-mysql/control';
import type { ContractSourceDiagnostic } from '@internal/config/config-types';
import mysqlDriver from '@internal/driver-mysql/control';
import sql from '@internal/family-sql/control';
import { createControlStack } from '@internal/framework-components/control';
import { withSeedDiagnostics } from '@internal/psl-parser/interpret';
import { bindPslSchema, contractSourceContextFromControlStack } from '@internal/psl-parser/test';
import { interpretPslDocumentToSqlContract } from '@internal/sql-contract-psl';
import { sqlContextInput } from '@internal/sql-contract-psl/test';
import mysql from '@internal/target-mysql/control';
import mysqlPackRef from '@internal/target-mysql/pack';
import { mysqlCreateNamespace } from '@internal/target-mysql/types';
import { describe, expect, it } from 'vitest';
import { mysql8_4, mysqlDriver as mysqlDriverCapabilities } from '../src/exports/contract-builder';

const stack = createControlStack({
  family: sql,
  target: mysql,
  adapter: mysqlAdapter,
  driver: mysqlDriver,
});

function interpret(schema: string) {
  const bound = bindPslSchema(schema, {
    sourceId: 'sql-varchar.psl',
    context: contractSourceContextFromControlStack(stack),
  });
  const warnings: ContractSourceDiagnostic[] = [];
  const result = withSeedDiagnostics(
    interpretPslDocumentToSqlContract({
      documents: bound.documents,
      sources: bound.sources,
      symbolTable: bound.symbolTable,
      binder: bound.binder,
      ...sqlContextInput(bound.context, [...mysql8_4, ...mysqlDriverCapabilities]),
      target: mysqlPackRef,
      createNamespace: mysqlCreateNamespace,
      reportWarning: (diagnostic) => {
        warnings.push(diagnostic);
      },
    }),
    bound.seedDiagnostics,
  );
  return { result, warnings };
}

function emit(schema: string) {
  const { result, warnings } = interpret(schema);
  if (!result.ok) throw new Error(JSON.stringify(result.failure.diagnostics));
  return { contract: JSON.parse(JSON.stringify(result.value)), warnings };
}

const model = (type: string) => `model Label {\n  id   Int @id\n  name ${type}\n}\n`;

describe('sql.Varchar on MySQL', () => {
  it('is a varchar column of the written length', () => {
    const { contract, warnings } = emit(model('sql.Varchar(50)'));
    expect(warnings).toEqual([]);
    const [namespace] = Object.values<{ entries: { table: Record<string, { columns: object }> } }>(
      contract.storage.namespaces,
    );
    expect(namespace?.entries.table['Label']?.columns).toMatchObject({
      name: { codecId: 'sql/varchar@1', typeParams: { length: 50 } },
    });
  });

  it('refuses sql.String, renamed sql.Varchar during the release candidates, at the type', () => {
    const { result } = interpret(model('sql.String(50)'));
    expect(result.ok ? [] : result.failure.diagnostics).toEqual([
      expect.objectContaining({
        code: 'PSL_UNRESOLVED_REFERENCE',
        message:
          'Cannot find type "String" in namespace "sql". It has: Char, Cuid2, Ksuid, Nanoid, Ulid, UuidString, Varchar.',
      }),
    ]);
  });
});
