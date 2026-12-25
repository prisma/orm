import { UNBOUND_NAMESPACE_ID } from '@internal/contract/types';
import { SqlSchemaIR, SqlTableIR, SqlViewIR } from '@internal/sql-schema-ir/types';
import { describe, expect, it } from 'vitest';
import { sqliteContractToSchema } from '../../src/core/migrations/diff-database-schema';
import { sqliteTestTypes } from '../sqlite-test-types';
import {
  contractOf,
  integer,
  planFromContract,
  planFromDatabase,
  real,
  tableOf,
  text,
  viewOf,
} from './view-planner-fixtures';

const empty = contractOf({});
const customer = tableOf();
const totals = viewOf({ customer_id: integer, orders: integer });
const withTable = contractOf({ table: { customer } });
const withView = contractOf({ table: { customer }, view: { totals } });

type Planned = ReturnType<typeof planFromContract>;

function succeeded(result: Planned) {
  if (result.kind !== 'success') throw new Error(JSON.stringify(result.conflicts));
  return result;
}

function conflictsOf(result: Planned) {
  if (result.kind !== 'failure') throw new Error('expected the plan to be refused');
  return result.conflicts;
}

const migrationTs = (result: Planned) =>
  succeeded(result).plan.renderTypeScript('@prisma/orm-sqlite/migration');

function operationIds(result: Planned): Promise<readonly string[]> {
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

/** The tree a database has that matches a contract, with some views replaced. */
function databaseOf(contract: typeof empty, views: Readonly<Record<string, SqlViewIR>> = {}) {
  const { tables, views: declared } = sqliteContractToSchema(contract, sqliteTestTypes);
  return new SqlSchemaIR({ tables, views: { ...declared, ...views } });
}

describe('migration plan', () => {
  it('ends with a step to fill in for a new view, after every table change', async () => {
    const to = contractOf({ table: { customer, orders: tableOf() }, view: { totals } });

    expect(await operationIds(planFromContract({ from: withTable, to }))).toEqual([
      'table.orders',
      'unfilled view."totals"',
    ]);
  });

  it('writes the step as rawSql, with the SQL of a new view in its comment', () => {
    expect(migrationTs(planFromContract({ from: withTable, to: withView }))).toMatchSnapshot();
  });

  it('writes a placeholder for each statement of a changed view, and says what changed', () => {
    const from = contractOf({
      view: { totals: viewOf({ customer_id: integer, orders: integer, gone: integer }) },
    });
    const to = contractOf({
      view: { totals: viewOf({ customer_id: integer, orders: text, spent: real }) },
    });

    expect(migrationTs(planFromContract({ from, to }))).toMatchSnapshot();
  });

  it('writes a step where a column changes from a blob to another type', async () => {
    const blob = { dataType: 'sqlite/blob', codecId: 'sqlite/blob@1', nullable: false };
    const from = contractOf({ view: { totals: viewOf({ data: blob }) } });
    const to = contractOf({ view: { totals: viewOf({ data: integer }) } });

    expect(await operationIds(planFromContract({ from, to }))).toEqual(['unfilled view."totals"']);
  });

  it.each([
    ['nullability', viewOf({ customer_id: integer, orders: { ...integer, nullable: true } })],
    ['nothing', totals],
  ])('writes no step for a change of %s', async (_what, view) => {
    const to = contractOf({ table: { customer }, view: { totals: view } });

    expect(await operationIds(planFromContract({ from: withView, to }))).toEqual([]);
  });

  it.each([undefined, 'external'] as const)(
    'writes no step for an observed view, under the default policy %s',
    async (defaultPolicy) => {
      const to = contractOf({ view: { totals: viewOf({}, 'observed') } }, defaultPolicy);

      expect(await operationIds(planFromContract({ from: empty, to }))).toEqual([]);
    },
  );

  it('plans a view whose name changes only in letter case as one view that changes', () => {
    const from = contractOf({ view: { Totals: viewOf({ customer_id: integer }) } });
    const to = contractOf({ view: { totals: viewOf({ customer_id: integer, spent: real }) } });
    const result = planFromContract({ from, to });

    expect(migrationTs(result)).toContain(
      'The declaration of view "totals" changed: its name changes from "Totals" to "totals"; column "spent" of type real is new.',
    );
    expect(succeeded(result).warnings).toBeUndefined();
  });

  it('treats a view that was observed as new', async () => {
    const from = contractOf({ view: { totals: viewOf({}, 'observed') } });
    const source = migrationTs(
      planFromContract({ from, to: contractOf({ view: { totals: viewOf() } }) }),
    );

    expect(source).toContain('CREATE VIEW IF NOT EXISTS "totals" AS');
  });

  it('leaves a view that left the contract, and says so', () => {
    const result = succeeded(planFromContract({ from: withView, to: withTable }));

    expect(result.plan.operations).toEqual([]);
    expect(result.warnings).toMatchInlineSnapshot(`
      [
        {
          "kind": "MIGRATION.CHANGE_SKIPPED_BY_CONTROL_POLICY",
          "location": {
            "entityKind": "view",
            "entityName": "totals",
            "namespaceId": "unbound",
          },
          "summary": "View "totals" is no longer in the contract, and this plan leaves it in the database.",
          "why": "Prisma never drops a view. To drop it, run \`DROP VIEW "totals"\` (also drop every other view that reads what you drop) yourself. If this plan drops or changes a table or a column that the view uses, the view has to be dropped before that: for a migration, in a \`rawSql\` step before the change. SQLite itself drops a table that a view reads without an error. So a plan that drops a table ends with a step that reads the view, and fails if the view can't be read.",
        },
      ]
    `);
  });

  it.each(['external', 'observed'] as const)(
    'ends by reading an %s view that left the contract, where a table is dropped',
    async (control) => {
      const view = { totals: viewOf({ customer_id: integer }, control) };
      const from = contractOf({ table: { customer, orders: tableOf() }, view });

      expect(await operationIds(planFromContract({ from, to: withTable }))).toEqual([
        'dropTable.orders',
        'view."totals".read',
      ]);
    },
  );

  it('drops a managed table that becomes a view, and then asks for the view', async () => {
    const from = contractOf({ table: { customer, totals: tableOf() } });
    const result = planFromContract({ from, to: withView });

    expect(await operationIds(result)).toEqual(['dropTable.totals', 'unfilled view."totals"']);
    expect(migrationTs(result)).toContain('which an earlier step of this migration drops.');
  });

  it.each([
    ['external', undefined],
    ['observed', undefined],
    [undefined, 'external'],
    [undefined, 'observed'],
  ] as const)(
    'keeps a table with the policy %s under the default %s, which 8.0 read a view through',
    async (policy, defaultPolicy) => {
      const from = contractOf(
        { table: { customer, totals: tableOf({ id: integer }, policy) } },
        defaultPolicy,
      );
      const result = planFromContract({ from, to: withView });

      expect(await operationIds(result)).toEqual(['unfilled view."totals"']);
      expect(migrationTs(result)).toContain('CREATE VIEW IF NOT EXISTS "totals" AS');
    },
  );

  it.each([
    ['creates', contractOf({ view: { totals } }), 'totals', []],
    ['creates, in other letter case,', contractOf({ view: { totals } }), 'Totals', []],
  ])(
    'starts with a step that drops the view whose name a table it %s takes',
    async (_what, from, name) => {
      const result = planFromContract({ from, to: contractOf({ table: { [name]: tableOf() } }) });

      expect(await operationIds(result)).toEqual(['unfilled view."totals"', `table.${name}`]);
      expect(succeeded(result).warnings).toBeUndefined();
      expect(migrationTs(result)).toMatchSnapshot();
    },
  );

  it('gives each view a step with an id of its own', async () => {
    const to = contractOf({ view: { totals, 'a"b': totals, 'c.d': totals } });

    expect([...(await operationIds(planFromContract({ from: empty, to })))].sort()).toEqual([
      'unfilled view."a""b"',
      'unfilled view."c.d"',
      'unfilled view."totals"',
    ]);
  });
});

describe('db init and db update', () => {
  const missing = new SqlSchemaIR({ tables: databaseOf(withView).tables });

  it('plan nothing where the view matches', async () => {
    const result = planFromDatabase({ from: null, to: withView, schema: databaseOf(withView) });

    expect(await operationIds(result)).toEqual([]);
    expect(succeeded(result).warnings).toBeUndefined();
  });

  it.each([
    ['is missing', missing],
    [
      'has a table in its place',
      databaseOf(withView, {
        totals: new SqlViewIR({ name: 'totals', columns: {}, occupiedBy: 'table' }),
      }),
    ],
    [
      "can't be read",
      databaseOf(withView, {
        totals: new SqlViewIR({
          name: 'totals',
          columns: {},
          unreadable: 'no such table: main.order',
        }),
      }),
    ],
    [
      'lacks a column',
      databaseOf(withView, {
        totals: new SqlViewIR({
          name: 'totals',
          columns: { orders: { name: 'orders', typeText: '' } },
        }),
      }),
    ],
  ])('are refused where a view %s and nothing else changes', (_what, schema) => {
    expect(conflictsOf(planFromDatabase({ from: null, to: withView, schema }))).toMatchSnapshot();
  });

  it('are refused for an empty database, with migrations as the way', () => {
    const schema = new SqlSchemaIR({ tables: {} });

    expect(conflictsOf(planFromDatabase({ from: null, to: withView, schema }))).toMatchSnapshot();
  });

  it('are refused with both ways where tables change too', () => {
    const to = contractOf({ table: { customer, orders: tableOf() }, view: { totals } });

    expect(
      conflictsOf(planFromDatabase({ from: withTable, to, schema: databaseOf(withTable) })),
    ).toMatchSnapshot();
  });

  it('only warn where an observed view is missing', () => {
    const to = contractOf(
      { table: { customer }, view: { totals: viewOf({}, 'observed') } },
      'external',
    );
    const { warnings } = succeeded(planFromDatabase({ from: null, to, schema: missing }));

    expect(warnings).toEqual([
      {
        kind: 'MIGRATION.CHANGE_SKIPPED_BY_CONTROL_POLICY',
        summary: 'View "totals" doesn\'t match the contract. The database has no view "totals".',
        why: "The contract marks the view observed, so this doesn't stop the command.",
        location: {
          namespaceId: UNBOUND_NAMESPACE_ID,
          entityKind: 'view',
          entityName: 'totals',
        },
      },
    ]);
  });

  it('leave a table nobody declared alone when it has the name of a declared view', async () => {
    const totalsTable = new SqlTableIR({
      name: 'Totals',
      columns: {},
      uniques: [],
      indexes: [],
      foreignKeys: [],
    });
    const stray = new SqlTableIR({
      name: 'stray',
      columns: {},
      uniques: [],
      indexes: [],
      foreignKeys: [],
    });
    const schema = new SqlSchemaIR({
      tables: { ...databaseOf(withTable).tables, Totals: totalsTable, stray },
    });
    const to = contractOf({ table: { customer }, view: { totals: viewOf({}, 'observed') } });

    expect(await operationIds(planFromDatabase({ from: null, to, schema }))).toEqual([
      'dropTable.stray',
    ]);
  });

  it('are refused while a view has the name of a new table', () => {
    const from = contractOf({ view: { totals } });
    const to = contractOf({ table: { totals: tableOf() } });

    expect(
      conflictsOf(planFromDatabase({ from, to, schema: databaseOf(from) })),
    ).toMatchInlineSnapshot(`
      [
        {
          "kind": "MIGRATION.CHANGE_CANNOT_BE_PLANNED",
          "location": {
            "entityKind": "table",
            "entityName": "totals",
            "namespaceId": "unbound",
          },
          "summary": "A table cannot have the name of view "totals" yet: the contract declared that view before, and the database has it.",
          "why": "Prisma never drops a view. Drop it with \`DROP VIEW "totals"\` (also drop every other view that reads what you drop); then run this command again.",
        },
      ]
    `);
  });
});
