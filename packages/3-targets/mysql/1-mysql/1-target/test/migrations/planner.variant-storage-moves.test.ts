import { asNamespaceId, type Contract, type ContractModelBase } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import { applicationDomainOf } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import mysqlControlTarget from '../../src/core/migrations/control-target';
import { contractOf, createMysqlPlanner, frameworkComponents, int } from './fixtures';

const unbound = asNamespaceId('unbound');
const intField = { nullable: false, type: { kind: 'scalar', codecId: 'mysql/int@1' } } as const;

/** `Task` in table `tasks`, discriminated by `type`, with `Bug` in table `bugTable`. */
function tasks(name: string, bugTable: string): Contract<SqlStorage> {
  const tables = {
    tasks: { columns: { id: int, type: int }, primaryKey: { columns: ['id'] } },
    ...(bugTable === 'tasks'
      ? {}
      : { [bugTable]: { columns: { id: int }, primaryKey: { columns: ['id'] } } }),
  };
  const models: Record<string, ContractModelBase> = {
    Task: {
      fields: { id: intField, type: intField },
      relations: {},
      discriminator: { field: 'type' },
      variants: { bug: { namespace: unbound, model: 'Bug' } },
      storage: {
        table: 'tasks',
        namespaceId: 'unbound',
        fields: { id: { column: 'id' }, type: { column: 'type' } },
      },
    },
    Bug: {
      fields: {},
      relations: {},
      base: { namespace: unbound, model: 'Task' },
      storage: { table: bugTable, namespaceId: 'unbound', fields: {} },
    },
  };
  return { ...contractOf(name, tables), domain: applicationDomainOf({ models }) };
}

function plan(from: Contract<SqlStorage>, to: Contract<SqlStorage>) {
  const result = createMysqlPlanner().plan({
    contract: to,
    schema: mysqlControlTarget.migrations.contractToSchema(from, frameworkComponents),
    policy: { allowedOperationClasses: ['additive', 'widening', 'destructive', 'data'] },
    fromContract: from,
    origin: { storageHash: from.storage.storageHash },
    statements: [],
    frameworkComponents,
    spaceId: 'app',
    snapshotsImportPath: '../../snapshots',
  });
  if (result.kind !== 'success') throw new Error(JSON.stringify(result.conflicts));
  return result;
}

describe('MysqlMigrationPlanner, a variant that gains or loses a table of its own', () => {
  it('starts with a check that the variant has no rows, and warns that it does not move them', async () => {
    const result = plan(tasks('from', 'tasks'), tasks('to', 'bugs'));
    const [check] = await Promise.all(result.plan.operations);
    expect(check).toMatchObject({
      id: 'requireNoVariantRows.tasks.bug',
      operationClass: 'additive',
      precheck: [
        {
          sql: "SELECT NOT EXISTS (SELECT 1 FROM `tasks` WHERE `type` IN ('bug')) AS result",
          meta: {
            variantRowsNotMoved: {
              table: 'tasks',
              rows: { discriminatorColumn: 'type', values: ['bug'] },
            },
          },
        },
      ],
      execute: [],
    });
    expect(result.warnings?.map(({ kind }) => kind)).toEqual(['MIGRATION.VARIANT_ROWS_NOT_MOVED']);
    expect(result.dataLoss).toEqual([]);
  });

  it('checks the variant that loses its own table, and asks nothing about the table', async () => {
    const result = plan(tasks('from', 'bugs'), tasks('to', 'tasks'));
    const [check] = await Promise.all(result.plan.operations);
    expect(check?.id).toBe('requireNoVariantRows.tasks.bug');
    expect(result.dataLoss).toEqual([]);
  });

  it('plans no check when no variant changes where it is stored', () => {
    const result = plan(tasks('from', 'bugs'), tasks('to', 'bugs'));
    expect(result.plan.operations).toEqual([]);
    expect(result.warnings).toBeUndefined();
  });
});
