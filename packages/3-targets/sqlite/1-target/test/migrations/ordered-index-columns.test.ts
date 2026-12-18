import type {
  ExecuteRequestLowerer,
  SqlControlAdapter,
} from '@internal/family-sql/control-adapter';
import type { ControlStack } from '@internal/framework-components/control';
import type { IndexColumn } from '@internal/sql-schema-ir/naming';
import { describe, expect, it } from 'vitest';
import { CreateIndexCall, RecreateTableCall } from '../../src/core/migrations/op-factory-call';
import type { SqliteIndexSpec, SqliteTableSpec } from '../../src/core/migrations/operations/shared';
import { buildCreateIndexSql } from '../../src/core/migrations/planner-ddl-builders';
import { SqliteMigration } from '../../src/core/migrations/sqlite-migration';
import type { Contract } from '../fixtures/sqlite-contract.d';
import contractJson from '../fixtures/sqlite-contract.json' with { type: 'json' };

const ORDERED: readonly IndexColumn[] = [
  'a',
  { name: 'b', direction: 'desc' },
  { name: 'c', direction: 'asc' },
];

const ORDERED_SQL = 'CREATE INDEX "t_abc_idx" ON "t" ("a", "b" DESC, "c" ASC)';

const NULLS_ORDERED: readonly IndexColumn[] = [{ name: 'a', direction: 'asc', nulls: 'last' }];

const lowerer: ExecuteRequestLowerer = {
  lower: () => ({ sql: 'stub', params: [] }),
  lowerToExecuteRequest: async () => ({ sql: 'stub', params: [] }),
  renderColumnDefault: async () => '',
};

const tableSpec: SqliteTableSpec = {
  columns: [
    { name: 'a', typeSql: 'INTEGER', nullable: false },
    { name: 'b', typeSql: 'INTEGER', nullable: false },
    { name: 'c', typeSql: 'INTEGER', nullable: false },
  ],
  uniques: [],
  foreignKeys: [],
};

function recreateCall(indexes: readonly SqliteIndexSpec[]): RecreateTableCall {
  return new RecreateTableCall({
    tableName: 't',
    contractTable: tableSpec,
    schemaColumnNames: ['a', 'b', 'c'],
    indexes,
    summary: 'Recreates table t',
    postchecks: [],
    operationClass: 'widening',
  });
}

class OrderedIndexMigration extends SqliteMigration<Contract, Contract> {
  override readonly endContractJson = contractJson;

  constructor(private readonly columns: readonly IndexColumn[]) {
    super({
      adapter: { create: () => lowerer as unknown as SqlControlAdapter<'sqlite'> },
    } as unknown as ControlStack<'sql', 'sqlite'>);
  }

  override get operations() {
    return [
      this.createIndex({ table: 't', index: 't_abc_idx', columns: this.columns }),
      this.recreateTable({
        tableName: 't',
        contractTable: tableSpec,
        schemaColumnNames: ['a', 'b', 'c'],
        indexes: [{ name: 't_abc_idx', columns: this.columns }],
        summary: 'Recreates table t',
        postchecks: [],
        operationClass: 'widening',
      }),
    ];
  }
}

describe('ordered index columns on SQLite', () => {
  it('render in CREATE INDEX', () => {
    expect(buildCreateIndexSql('t', 't_abc_idx', ORDERED)).toBe(ORDERED_SQL);
  });

  it('render through CreateIndexCall', async () => {
    const op = await new CreateIndexCall('t', 't_abc_idx', ORDERED).toOp(lowerer);
    expect(op.execute.map((step) => step.sql)).toEqual([ORDERED_SQL]);
  });

  it('render in the indexes a table recreation creates again', async () => {
    const op = await recreateCall([{ name: 't_abc_idx', columns: ORDERED }]).toOp(lowerer);
    expect(op.execute.map((step) => step.sql)).toContain(ORDERED_SQL);
  });

  it('render through the migration-file createIndex and recreateTable', async () => {
    const [created, recreated] = await Promise.all(new OrderedIndexMigration(ORDERED).operations);
    expect({
      created: created?.execute.map((step) => step.sql),
      recreated: recreated?.execute.map((step) => step.sql).includes(ORDERED_SQL),
    }).toEqual({ created: [ORDERED_SQL], recreated: true });
  });

  it('are written into migration TypeScript as objects with name and direction', () => {
    const columns: readonly IndexColumn[] = [
      'a',
      { direction: 'desc', name: 'b' },
      { name: 'c', direction: 'asc' },
    ];
    const written = '["a", { name: "b", direction: "desc" }, { name: "c", direction: "asc" }]';
    expect({
      createIndex: new CreateIndexCall('t', 't_abc_idx', columns).renderTypeScript(),
      recreateTable: compact(
        recreateCall([{ name: 't_abc_idx', columns }]).renderTypeScript(),
      ).includes(compact(`indexes: [{ name: "t_abc_idx", columns: ${written} }]`)),
    }).toEqual({
      createIndex: `this.createIndex({ table: "t", index: "t_abc_idx", columns: ${written} })`,
      recreateTable: true,
    });
  });

  it('are refused when they order nulls, when the call is built', () => {
    const refusal = expect.objectContaining({ code: 'CONTRACT.INDEX_INVALID' });
    expect({
      createIndex: catchError(() => new CreateIndexCall('t', 't_a_idx', NULLS_ORDERED)),
      recreateTable: catchError(() => recreateCall([{ name: 't_a_idx', columns: NULLS_ORDERED }])),
      migration: catchError(() => new OrderedIndexMigration(NULLS_ORDERED).operations),
    }).toEqual({ createIndex: refusal, recreateTable: refusal, migration: refusal });
  });
});

function catchError(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  return undefined;
}

function compact(source: string): string {
  return source.replace(/\s+/g, '').replace(/,(?=[\]}])/g, '');
}
