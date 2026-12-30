import postgresAdapter from '@internal/adapter-postgres/control';
import type { ContractSourceDiagnostic } from '@internal/config/config-types';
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

function emit(schema: string) {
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
      ...sqlContextInput(bound.context, [...postgres18, ...postgresDriver]),
      target: postgresPackRef,
      createNamespace: postgresCreateNamespace,
      reportWarning: (diagnostic) => {
        warnings.push(diagnostic);
      },
    }),
    bound.seedDiagnostics,
  );
  if (!result.ok) throw new Error(JSON.stringify(result.failure.diagnostics));
  return { contract: JSON.parse(JSON.stringify(result.value)), warnings };
}

const model = (type: string) => `model Label {\n  id   Int @id\n  name ${type}\n}\n`;

describe('sql.Varchar on Postgres', () => {
  it('is a varchar column of the written length', () => {
    const { contract, warnings } = emit(model('sql.Varchar(50)'));
    expect(warnings).toEqual([]);
    expect(contract.storage.namespaces.public.entries.table.Label.columns.name).toEqual({
      codecId: 'sql/varchar@1',
      dataType: 'pg/varchar',
      many: false,
      nullable: false,
      typeParams: { length: 50 },
    });
  });
});
