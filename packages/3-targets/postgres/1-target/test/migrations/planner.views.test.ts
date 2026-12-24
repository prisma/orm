import { asNamespaceId, UNBOUND_NAMESPACE_ID } from '@internal/contract/types';
import { describe, expect, it } from 'vitest';
import { PostgresDatabaseSchemaNode } from '../../src/core/schema-ir/postgres-database-schema-node';
import { PostgresNamespaceSchemaNode } from '../../src/core/schema-ir/postgres-namespace-schema-node';
import { PostgresTableSchemaNode } from '../../src/core/schema-ir/postgres-table-schema-node';
import {
  conflictsOf,
  contractOf,
  databaseOf,
  int4,
  int8,
  numeric,
  operationIds,
  planDatabase,
  planMigration,
  succeeded,
  tableOf,
  viewOf,
} from './view-planner-fixtures';

const empty = contractOf({});
const customer = tableOf();
const totals = viewOf({ customer_id: int4, orders: int8 });
const withTable = contractOf({ public: { table: { customer } } });
const withView = contractOf({ public: { table: { customer }, view: { totals } } });

function migrationTs(result: ReturnType<typeof planMigration>): string {
  return succeeded(result).plan.renderTypeScript('@prisma/orm-postgres/migration');
}

describe('migration plan', () => {
  it('ends with a step to fill in for a new view, after every table change', async () => {
    const orders = tableOf({ id: int4, customer_id: int4 }, [
      {
        source: { namespaceId: 'public', tableName: 'orders', columns: ['customer_id'] },
        target: { namespaceId: 'public', tableName: 'customer', columns: ['id'] },
      },
    ]);
    const to = contractOf({ public: { table: { customer, orders }, view: { totals } } });

    const ids = await operationIds(planMigration({ from: empty, to }));

    expect(ids.slice(0, 2).sort()).toEqual(['table.customer', 'table.orders']);
    expect(ids.at(-2)).toMatch(/^foreignKey\./);
    expect(ids.at(-1)).toBe('unfilled view."public"."totals"');
  });

  it('writes the step as rawSql, with the SQL of a new view in its comment', () => {
    const source = migrationTs(planMigration({ from: withTable, to: withView }));

    expect(source).toMatchSnapshot();
  });

  it('says what changed in the declaration of a view', () => {
    const from = contractOf({
      public: { view: { totals: viewOf({ customer_id: int4, orders: int8, gone: int4 }) } },
    });
    const to = contractOf({
      public: { view: { totals: viewOf({ customer_id: int4, orders: numeric, spent: numeric }) } },
    });

    expect(migrationTs(planMigration({ from, to }))).toMatchSnapshot();
  });

  it.each([
    ['nullability', viewOf({ customer_id: int4, orders: { ...int8, nullable: true } })],
    ['nothing', totals],
  ])('writes no step for a change of %s', async (_what, view) => {
    const to = contractOf({ public: { table: { customer }, view: { totals: view } } });

    expect(await operationIds(planMigration({ from: withView, to }))).toEqual([]);
  });

  it('writes a step only where a type parameter becomes narrower than what the view was held to', async () => {
    const stated = { ...numeric, typeParams: { precision: 10, scale: 2 } };
    const plain = contractOf({ public: { view: { totals: viewOf({ spent: numeric }) } } });
    const narrow = contractOf({ public: { view: { totals: viewOf({ spent: stated }) } } });

    expect(await operationIds(planMigration({ from: plain, to: narrow }))).toEqual([
      'unfilled view."public"."totals"',
    ]);
    expect(await operationIds(planMigration({ from: narrow, to: plain }))).toEqual([]);
  });

  it.each([undefined, 'external'] as const)(
    'writes no step for an observed view, under the default policy %s',
    async (defaultPolicy) => {
      const to = contractOf(
        { public: { view: { totals: viewOf({}, 'observed') } } },
        defaultPolicy,
      );

      expect(await operationIds(planMigration({ from: empty, to }))).toEqual([]);
    },
  );

  it.each(['observed', 'managed'] as const)(
    'writes the step of an external view under the default policy %s',
    async (defaultPolicy) => {
      const to = contractOf({ public: { view: { totals } } }, defaultPolicy);

      expect(await operationIds(planMigration({ from: empty, to }))).toEqual([
        'unfilled view."public"."totals"',
      ]);
    },
  );

  it('refuses the step of a changed view, and not of a new one, where the policy allows additive operations alone', async () => {
    const changed = contractOf({
      public: { table: { customer }, view: { totals: viewOf({ customer_id: int8 }) } },
    });

    expect(conflictsOf(planMigration({ from: withView, to: changed, additive: true }))).toEqual([
      expect.objectContaining({
        kind: 'MIGRATION.POLICY_VIOLATION',
        refusedOperationClass: 'widening',
        location: { entityKind: 'view', entityName: 'totals' },
      }),
    ]);
    expect(
      await operationIds(planMigration({ from: withTable, to: withView, additive: true })),
    ).toEqual(['unfilled view."public"."totals"']);
  });

  it('gives each view a step with an id of its own', async () => {
    const to = contractOf({
      a: { view: { 'b.c': totals, totals } },
      'a.b': { view: { c: totals, totals } },
    });

    const steps = (await operationIds(planMigration({ from: empty, to }))).filter((id) =>
      id.startsWith('unfilled'),
    );

    expect([...steps].sort()).toEqual([
      'unfilled view."a"."b.c"',
      'unfilled view."a"."totals"',
      'unfilled view."a.b"."c"',
      'unfilled view."a.b"."totals"',
    ]);
  });

  it('names a view of the unbound namespace without a schema', async () => {
    const to = contractOf({ [UNBOUND_NAMESPACE_ID]: { table: { customer }, view: { totals } } });
    const result = planMigration({ from: empty, to });

    expect((await operationIds(result)).at(-1)).toBe('unfilled view."totals"');
    expect(migrationTs(result)).toContain('CREATE OR REPLACE VIEW "totals" AS');
  });

  it('keeps a comment a comment when the name of a view holds a line break', () => {
    const to = contractOf({ public: { view: { 'a\nprocess.exit()': totals } } });

    const lines = migrationTs(planMigration({ from: empty, to })).split('\n');

    expect(lines.filter((line) => line.trimStart().startsWith('process.exit()'))).toEqual([]);
  });

  it('leaves a view the contract no longer declares, and says so', async () => {
    const result = planMigration({ from: withView, to: withTable });

    expect(await operationIds(result)).toEqual([]);
    expect(succeeded(result).warnings).toEqual([
      {
        kind: 'MIGRATION.CHANGE_SKIPPED_BY_CONTROL_POLICY',
        summary:
          'View "public"."totals" is no longer in the contract, and this plan leaves it in the database.',
        why: 'Prisma never drops a view. To drop it, run `DROP VIEW "public"."totals"` yourself, or add that SQL to the migration as a `rawSql` step. For a materialized view, write DROP MATERIALIZED VIEW.',
        location: { namespaceId: 'public', entityKind: 'view', entityName: 'totals' },
      },
    ]);
  });

  it('drops the schema of a removed namespace only when no view stays in it', async () => {
    const table = { customer };
    const kept = contractOf({ billing: { table, view: { totals } } });
    const emptied = contractOf({ billing: { table } });
    const to = contractOf({});

    expect(await operationIds(planMigration({ from: emptied, to }))).toEqual([
      'dropTable.customer',
      'dropSchema.billing',
    ]);
    const result = planMigration({ from: kept, to });
    expect(await operationIds(result)).toEqual(['dropTable.customer']);
    expect(succeeded(result).warnings).toEqual([
      expect.objectContaining({
        summary:
          'View "billing"."totals" is no longer in the contract, and this plan leaves it in the database, with its schema.',
      }),
    ]);
  });

  it('drops a table that becomes a view, asks about its data, and writes the step after it', async () => {
    const from = contractOf({ public: { table: { customer, totals: tableOf() } } });

    const result = planMigration({ from, to: withView });

    expect(await operationIds(result)).toEqual([
      'dropTable.totals',
      'unfilled view."public"."totals"',
    ]);
    expect(succeeded(result).dataLoss).toEqual([
      expect.objectContaining({ operationIndex: 0, loss: 'drop' }),
    ]);
  });

  it('says to drop a view that becomes a table before the step that creates the table', async () => {
    const to = contractOf({ public: { table: { customer, totals: tableOf() } } });

    const result = planMigration({ from: withView, to });

    expect(await operationIds(result)).toEqual(['table.totals']);
    expect(succeeded(result).warnings).toEqual([
      expect.objectContaining({
        summary: 'View "public"."totals" becomes a table, and this plan doesn\'t drop the view.',
        why: expect.stringContaining('before the one that creates the table'),
      }),
    ]);
  });

  it('renames a schema with its views, and writes no step for them', async () => {
    const entries = { table: { customer }, view: { totals } };

    const result = planMigration({
      from: contractOf({ billing: entries }),
      to: contractOf({ finance: entries }),
      statements: [
        {
          kind: 'rename',
          entity: 'namespace',
          from: asNamespaceId('billing'),
          to: asNamespaceId('finance'),
        },
      ],
    });

    expect(await operationIds(result)).toEqual(['renameSchema.billing']);
    expect(succeeded(result).warnings).toBeUndefined();
  });

  it.each([
    ['alone', []],
    ['beside another table', ['kept']],
  ])(
    'drops a table that becomes a view in a schema the same plan renames, %s in it',
    async (_where, others) => {
      const table = Object.fromEntries(others.map((name) => [name, tableOf()]));

      const result = planMigration({
        from: contractOf({ billing: { table: { ...table, totals: tableOf() } } }),
        to: contractOf({ finance: { table, view: { totals } } }),
        statements: [
          {
            kind: 'rename',
            entity: 'namespace',
            from: asNamespaceId('billing'),
            to: asNamespaceId('finance'),
          },
        ],
      });

      expect(await operationIds(result)).toEqual([
        'renameSchema.billing',
        'dropTable.totals',
        'unfilled view."finance"."totals"',
      ]);
    },
  );

  it('creates the schema and the enum types of a namespace that has only views', async () => {
    const to = contractOf({ audit: { view: { totals }, enums: { state: ['open'] } } });

    expect(await operationIds(planMigration({ from: empty, to }))).toEqual([
      'schema.audit',
      'createNativeEnumType.state',
      'unfilled view."audit"."totals"',
    ]);
  });

  it('creates no schema for observed views alone', async () => {
    const to = contractOf({ audit: { view: { totals: viewOf({}, 'observed') } } });

    expect(await operationIds(planMigration({ from: empty, to }))).toEqual([]);
  });
});

describe('db init and db update', () => {
  it('plan nothing for a view that matches', async () => {
    const result = planDatabase({ from: null, to: withView, database: databaseOf(withView) });

    expect(await operationIds(result)).toEqual([]);
    expect(succeeded(result).warnings).toBeUndefined();
  });

  it.each([true, false])('refuse a missing view (additive only: %s)', (additive) => {
    const result = planDatabase({
      from: null,
      to: withView,
      database: databaseOf(withTable),
      additive,
    });

    expect(conflictsOf(result)).toEqual([
      {
        kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
        summary: expect.stringContaining(
          'View "public"."totals" doesn\'t match the contract. The database has no view "totals".',
        ),
        why: expect.stringContaining('then run this command again'),
        location: { namespaceId: 'public', entityKind: 'view', entityName: 'totals' },
      },
    ]);
  });

  it('name every column that differs, and accept extra columns', () => {
    const live = contractOf({
      public: { table: { customer }, view: { totals: viewOf({ orders: int4, more: int4 }) } },
    });

    const [conflict, ...others] = conflictsOf(
      planDatabase({ from: null, to: withView, database: databaseOf(live) }),
    );

    expect(others).toEqual([]);
    expect(conflict?.summary).toContain('The view has no column "customer_id".');
    expect(conflict?.summary).toContain('The contract column is "int8"');
    expect(conflict?.summary).not.toContain('more');
  });

  it('give the ways that fit when tables change too', () => {
    const signed = contractOf({ public: { table: { other: tableOf() } } });

    const [onEmpty] = conflictsOf(
      planDatabase({ from: null, to: withView, database: databaseOf(empty) }),
    );
    const [onSigned] = conflictsOf(
      planDatabase({ from: signed, to: withView, database: databaseOf(signed) }),
    );
    const [onUnknown] = conflictsOf(
      planDatabase({ from: null, to: withView, database: databaseOf(signed) }),
    );

    expect(onEmpty?.why).toContain('--from @empty');
    expect(onEmpty?.why).not.toContain('contract source');
    expect(onSigned?.why).toContain('`prisma migration plan`');
    expect(onSigned?.why).toContain('take the view out of the contract source');
    expect(onUnknown?.why).not.toContain('`prisma migration plan`');
    expect(onUnknown?.why).toContain('Take the view out of the contract source');
  });

  it('offer no migration for a view the database contract declares alike, because the plan has no step for it', () => {
    const signed = contractOf({ public: { table: { other: tableOf() }, view: { totals } } });
    const live = contractOf({ public: { table: { other: tableOf() } } });

    const [conflict] = conflictsOf(
      planDatabase({ from: signed, to: withView, database: databaseOf(live) }),
    );

    expect(conflict?.why).not.toContain('`prisma migration plan`');
    expect(conflict?.why).toContain('Take the view out of the contract source');
  });

  it('give the advice once when several views differ', () => {
    const to = contractOf({ public: { table: { customer }, view: { a: totals, b: totals } } });

    const conflicts = conflictsOf(
      planDatabase({ from: null, to, database: databaseOf(withTable) }),
    );

    expect(conflicts.map(({ location }) => location?.entityName)).toEqual(['a', 'b']);
    expect(conflicts.map(({ why }) => why !== undefined)).toEqual([true, false]);
  });

  it.each([undefined, 'external'] as const)(
    'warn about an observed view, under the default policy %s',
    async (defaultPolicy) => {
      const to = contractOf(
        { public: { view: { totals: viewOf({ customer_id: int4 }, 'observed') } } },
        defaultPolicy,
      );

      const result = planDatabase({ from: null, to, database: databaseOf(empty) });

      expect(await operationIds(result)).toEqual([]);
      expect(succeeded(result).warnings).toEqual([
        expect.objectContaining({
          kind: 'MIGRATION.CHANGE_SKIPPED_BY_CONTROL_POLICY',
          summary: expect.stringContaining('The database has no view "totals".'),
        }),
      ]);
    },
  );

  it('refuse to create a table while a view the origin declared holds its name', () => {
    const to = contractOf({ public: { table: { customer, totals: tableOf() } } });

    expect(
      conflictsOf(planDatabase({ from: withView, to, database: databaseOf(withView) })),
    ).toEqual([
      {
        kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
        summary:
          'Table "public"."totals" cannot be created: the database has a view of that name, which the contract declared before.',
        why: 'Prisma never drops a view. Drop it with `DROP VIEW "public"."totals"`, or DROP MATERIALIZED VIEW for a materialized one; then run this command again.',
        location: { namespaceId: 'public', entityKind: 'table', entityName: 'totals' },
      },
    ]);
  });

  it('leave a removed view, and say so only when the origin declared it', async () => {
    const input = { to: withTable, database: databaseOf(withView) };

    expect(succeeded(planDatabase({ ...input, from: withView })).warnings).toHaveLength(1);
    expect(succeeded(planDatabase({ ...input, from: null })).warnings).toBeUndefined();
  });

  it('compare the enum types of a schema that has only views, and nothing else in it', () => {
    const to = contractOf({ audit: { view: { totals }, enums: { state: ['open', 'paid'] } } });
    const live = contractOf({
      audit: {
        table: { stray: tableOf() },
        view: { totals },
        enums: { state: ['paid', 'open'], other: ['x'] },
      },
    });

    const conflicts = conflictsOf(planDatabase({ from: null, to, database: databaseOf(live) }));

    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]?.summary).toContain('state');
  });

  it('keep the enum type that a table in the place of an observed view uses', async () => {
    const live = databaseOf(
      contractOf({
        public: { table: { customer }, enums: { state: ['open'], unused: ['x'] } },
      }),
    );
    const publicSchema = live.namespaces['public'];
    if (publicSchema === undefined) throw new Error('The database has no public schema.');
    const totalsTable = new PostgresTableSchemaNode({
      name: 'totals',
      columns: {
        state: {
          name: 'state',
          typeText: 'state',
          nullable: false,
          reportedType: { text: 'state', kind: 'enum', schema: 'public', name: 'state' },
        },
      },
      foreignKeys: [],
      uniques: [],
      indexes: [],
      policies: [],
      rlsEnabled: false,
    });
    const database = new PostgresDatabaseSchemaNode({
      ...live,
      namespaces: {
        public: new PostgresNamespaceSchemaNode({
          ...publicSchema,
          tables: { ...publicSchema.tables, totals: totalsTable },
        }),
      },
    });
    const to = contractOf({
      public: { table: { customer }, view: { totals: viewOf({ id: int4 }, 'observed') } },
    });

    expect(await operationIds(planDatabase({ from: null, to, database }))).toEqual([
      'dropNativeEnumType.unused',
    ]);
  });

  it('refuse a key change that a table in the place of an observed view blocks, and say why', () => {
    const referencing = tableOf({ id: int4, customer_id: int4 }, [
      {
        source: { namespaceId: 'public', tableName: 'totals', columns: ['customer_id'] },
        target: { namespaceId: 'public', tableName: 'customer', columns: ['id'] },
      },
    ]);
    const columns = { id: int4, region: int4 };
    const live = contractOf({
      public: { table: { customer: tableOf(columns), totals: referencing } },
    });
    const to = contractOf({
      public: {
        table: { customer: tableOf(columns, [], ['id', 'region']) },
        view: { totals: viewOf({ id: int4 }, 'observed') },
      },
    });

    const [conflict] = conflictsOf(planDatabase({ from: null, to, database: databaseOf(live) }));

    expect(conflict?.summary).toContain(
      'the contract declares a view under the name "public"."totals", so no plan changes the table that has it',
    );
  });
});
