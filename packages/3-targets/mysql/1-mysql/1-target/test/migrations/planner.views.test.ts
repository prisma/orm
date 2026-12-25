import { createHash } from 'node:crypto';
import {
  type Contract,
  type ControlPolicy,
  coreHash,
  profileHash,
  UNBOUND_NAMESPACE_ID,
} from '@internal/contract/types';
import { SqlStorage, StorageTable, StorageView } from '@internal/sql-contract/types';
import { SqlSchemaIR, SqlTableIR, SqlViewIR } from '@internal/sql-schema-ir/types';
import { applicationDomainOf } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import mysqlControlTarget from '../../src/core/migrations/control-target';
import { mysqlCreateNamespace } from '../../src/core/mysql-database';
import { createMysqlPlanner, frameworkComponents, int } from './fixtures';

const bigint = { dataType: 'mysql/bigint', codecId: 'mysql/bigint@1', nullable: false } as const;

type Columns = ConstructorParameters<typeof StorageView>[0]['columns'];

const tableOf = (columns: Columns = { id: int }, control?: ControlPolicy) =>
  new StorageTable({
    columns,
    primaryKey: { columns: ['id'] },
    uniques: [],
    indexes: [],
    foreignKeys: [],
    ...(control === undefined ? {} : { control }),
  });
const viewOf = (columns: Columns = { id: int }, control: 'external' | 'observed' = 'external') =>
  new StorageView({ columns, control });

function contractOf(
  table: Readonly<Record<string, StorageTable>>,
  view?: Readonly<Record<string, StorageView>>,
  defaultControlPolicy?: ControlPolicy,
): Contract<SqlStorage> {
  return {
    target: 'mysql',
    targetFamily: 'sql',
    profileHash: profileHash('views'),
    ...(defaultControlPolicy === undefined ? {} : { defaultControlPolicy }),
    storage: new SqlStorage({
      storageHash: coreHash(
        createHash('sha256').update(JSON.stringify({ table, view })).digest('hex'),
      ),
      namespaces: {
        [UNBOUND_NAMESPACE_ID]: mysqlCreateNamespace({
          id: UNBOUND_NAMESPACE_ID,
          entries: { table, ...(view === undefined ? {} : { view }) },
        }),
      },
    }),
    roots: {},
    domain: applicationDomainOf({ models: {} }),
    requiredCapabilities: [],
    extensions: {},
    meta: {},
  };
}

/** The tree a contract describes, as `migration plan` starts from. */
function treeOf(contract: Contract<SqlStorage> | null): SqlSchemaIR {
  const tree = mysqlControlTarget.migrations.contractToSchema(contract, frameworkComponents);
  if (!(tree instanceof SqlSchemaIR)) throw new Error('MySQL trees are SqlSchemaIR');
  return tree;
}

/** The tree read from a database that matches a contract, with some views replaced. */
function databaseOf(contract: Contract<SqlStorage>, views: Record<string, SqlViewIR> = {}) {
  const tree = treeOf(contract);
  return new SqlSchemaIR({ tables: tree.tables, views: { ...tree.views, ...views } });
}

function plan(
  from: Contract<SqlStorage> | null,
  to: Contract<SqlStorage>,
  schema: SqlSchemaIR = treeOf(from),
) {
  return createMysqlPlanner().plan({
    contract: to,
    schema,
    policy: { allowedOperationClasses: ['additive', 'widening', 'destructive', 'data'] },
    fromContract: from,
    origin: from === null ? null : { storageHash: from.storage.storageHash },
    statements: [],
    frameworkComponents,
    spaceId: 'app',
    snapshotsImportPath: '../../snapshots',
  });
}

function succeeded(result: ReturnType<typeof plan>) {
  if (result.kind !== 'success') throw new Error(JSON.stringify(result.conflicts));
  return result;
}

function conflictsOf(result: ReturnType<typeof plan>) {
  if (result.kind !== 'failure') throw new Error('expected the plan to be refused');
  return result.conflicts;
}

const migrationTs = (result: ReturnType<typeof plan>) =>
  succeeded(result).plan.renderTypeScript('@prisma/orm-mysql/migration');

function operationIds(result: ReturnType<typeof plan>): Promise<readonly string[]> {
  return Promise.all(
    succeeded(result).plan.operations.map(async (operation) => {
      try {
        return (await operation).id;
      } catch (error) {
        return `unfilled ${(error as { meta: { operation: { id: string } } }).meta.operation.id}`;
      }
    }),
  );
}

const customer = tableOf();
const orders = tableOf({ id: int, region: int });
const totals = viewOf({ customer_id: int, orders: bigint });
const withTable = contractOf({ customer });
const withView = contractOf({ customer }, { totals });

describe('migration plan', () => {
  it('ends with a step to fill in for a new view, after every table change', async () => {
    const result = plan(withTable, contractOf({ customer, orders }, { totals }));

    expect(await operationIds(result)).toEqual(['table.orders', 'unfilled view.totals']);
    expect(migrationTs(plan(withTable, withView))).toMatchSnapshot();
  });

  it('leaves one step for a changed view, and says what changed', () => {
    const from = contractOf({}, { totals: viewOf({ customer_id: int, orders: int, gone: int }) });

    expect(migrationTs(plan(from, contractOf({}, { totals })))).toMatchSnapshot();
  });

  it.each([undefined, 'external'] as const)(
    'writes no step for an observed view, under the default policy %s',
    async (defaultPolicy) => {
      const to = contractOf({}, { totals: viewOf({ id: int }, 'observed') }, defaultPolicy);

      expect(await operationIds(plan(null, to))).toEqual([]);
    },
  );

  it('drops a table that becomes a view with a check that a view of its name passes', async () => {
    const result = plan(contractOf({ customer, totals: tableOf() }), withView);

    expect(await operationIds(result)).toEqual(['dropTable.totals', 'unfilled view.totals']);
    expect(succeeded(result).dataLoss).toMatchObject([{ operationIndex: 0, loss: 'drop' }]);
    expect(migrationTs(result)).toMatchSnapshot();
  });

  it('writes the drop of any other table as before', () => {
    const source = migrationTs(plan(contractOf({ customer, orders }, { totals }), withView));

    expect(source).toContain('this.dropTable({ table: "orders" })');
    expect(source).not.toContain('rawSql');
  });

  it.each(['external', 'observed'] as const)(
    'keeps a table with the policy %s that becomes a view, which 8.0 read a view through',
    async (policy) => {
      const from = contractOf({ customer, totals: tableOf({ id: int }, policy) });

      expect(await operationIds(plan(from, withView))).toEqual(['unfilled view.totals']);
    },
  );

  it('starts with a step that drops the view whose name a table takes, and checks that it is gone', async () => {
    const result = plan(withView, contractOf({ customer, totals: tableOf() }));

    expect(await operationIds(result)).toEqual(['unfilled view.totals', 'table.totals']);
    expect(succeeded(result).warnings).toBeUndefined();
    expect(migrationTs(result)).toMatchSnapshot();
  });

  it('leaves a view that left the contract, and says so', () => {
    const result = succeeded(plan(withView, withTable));

    expect(result.plan.operations).toEqual([]);
    expect(result.warnings).toMatchSnapshot();
  });

  it.each([
    ['a table', contractOf({ customer }), 'dropTable.orders'],
    [
      'a column',
      contractOf({ customer, orders: tableOf({ id: int }) }),
      'dropColumn.orders.region',
    ],
  ])(
    'ends by checking a view that left the contract, where %s is dropped',
    async (_what, to, id) => {
      const from = contractOf({ customer, orders }, { totals: viewOf({ id: int }, 'observed') });

      expect(await operationIds(plan(from, to))).toEqual([id, 'view.totals.read']);
    },
  );

  it('plans a view renamed only in letter case as a new one, and warns not to drop it where case is ignored', async () => {
    const result = plan(withView, contractOf({ customer }, { Totals: totals }));

    expect(await operationIds(result)).toEqual(['unfilled view.Totals']);
    expect(succeeded(result).warnings).toMatchObject([
      { summary: expect.stringContaining("the same view as `Totals`, so don't drop it there.") },
    ]);
  });
});

describe('a server that ignores letter case', () => {
  it('needs a view dropped whose name a table takes, which the warning says', () => {
    const { warnings } = succeeded(plan(withView, contractOf({ customer, Totals: tableOf() })));

    expect(warnings).toMatchObject([
      {
        summary: expect.stringContaining(
          'it has the name of table `Totals`, so drop it there before this plan runs.',
        ),
      },
    ]);
  });

  it('gets the check that leaves views out for a table whose name a view takes', () => {
    const from = contractOf({ customer, Totals: tableOf() });

    expect(migrationTs(plan(from, withView))).toContain("TABLE_TYPE <> 'VIEW'");
  });
});

describe('db init and db update', () => {
  it('plan nothing where the view matches', async () => {
    const result = plan(null, withView, databaseOf(withView));

    expect(await operationIds(result)).toEqual([]);
    expect(succeeded(result).warnings).toBeUndefined();
  });

  const readableNoMore = new SqlViewIR({ name: 'totals', columns: {}, unreadable: 'gone' });

  it.each([
    ['is missing', new SqlSchemaIR({ tables: treeOf(withView).tables })],
    ["can't be read", databaseOf(withView, { totals: readableNoMore })],
  ])('are refused where a view %s', (_what, schema) => {
    expect(conflictsOf(plan(null, withView, schema))).toMatchSnapshot();
  });

  it.each([
    ['nothing else changes', withView],
    ['tables change too', contractOf({ customer, orders }, { totals })],
  ])('ask for the right to read a view, and for no change to it, where %s', (_what, to) => {
    const unchecked = new SqlViewIR({ name: 'totals', columns: {}, unchecked: 'SELECT denied' });
    const [conflict] = conflictsOf(
      plan(withTable, to, databaseOf(withView, { totals: unchecked })),
    );

    expect(conflict).toMatchObject({
      summary:
        "View `totals` doesn't match the contract. The database has the view, but Prisma can't tell whether it works: SELECT denied.",
      why: expect.stringContaining('the right to SELECT from the view'),
    });
    expect(conflict?.why).not.toContain('Create or change');
  });

  it('are refused with both ways where tables change too', () => {
    const to = contractOf({ customer, orders }, { totals });

    expect(conflictsOf(plan(withTable, to, databaseOf(withTable)))).toMatchSnapshot();
  });

  it('leave a table nobody declared alone when it has the name of a declared view', async () => {
    const stray = (name: string) =>
      new SqlTableIR({ name, columns: {}, uniques: [], indexes: [], foreignKeys: [] });
    const { tables } = databaseOf(withTable);
    const schema = new SqlSchemaIR({
      tables: { ...tables, totals: stray('totals'), stray: stray('stray') },
    });
    const to = contractOf({ customer }, { totals: viewOf({ id: int }, 'observed') });

    expect(await operationIds(plan(null, to, schema))).toEqual(['dropTable.stray']);
  });

  it('leave it alone too where the server ignores letter case and the two names differ in it', async () => {
    const tableNamed = (name: string) =>
      new SqlTableIR({ name, columns: {}, uniques: [], indexes: [], foreignKeys: [] });
    const { tables } = databaseOf(withTable);
    const to = contractOf({ customer }, { Totals: viewOf({ id: int }, 'observed') });
    const databaseWhere = (views: Record<string, SqlViewIR>) =>
      new SqlSchemaIR({ tables: { ...tables, totals: tableNamed('totals') }, views });
    const taken = new SqlViewIR({ name: 'Totals', columns: {}, occupiedBy: 'table "totals"' });

    expect(await operationIds(plan(null, to, databaseWhere({ Totals: taken })))).toEqual([]);
    expect(await operationIds(plan(null, to, databaseWhere({})))).toEqual(['dropTable.totals']);
  });
});
