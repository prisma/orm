import { int4Column, textColumn } from '@internal/adapter-postgres/column-types';
import { createPostgresAdapter } from '@internal/adapter-postgres/test';
import { ParamRef, type SelectAst } from '@internal/sql-relational-core/ast';
import { encodedValue } from '@internal/sql-relational-core/family-wiring';
import { blindCast } from '@internal/utils/casts';
import { describe, expect, it } from 'vitest';
import type { PostgresContract } from '../../../3-targets/postgres/2-adapter/src/core/types';
import { Collection } from '../src/collection';
import { deriveParamsFromAst } from '../src/query-plan-meta';
import { relatedRowsSelect } from '../src/query-plan-select';
import { FindRelated } from '../src/statement-graph/find-related';
import { readGraph } from '../src/statement-graph/read-graph';
import type { CollectionState } from '../src/types';
import { defineContract, field, model, rel, type } from './contract-builder';
import {
  buildTestContextFromContract,
  createMockRuntime,
  type MockRuntime,
  perRelation,
} from './helpers';

const Customer = model('Customer', {
  fields: { id: field.column(int4Column).id(), name: field.column(textColumn) },
}).sql({ table: 'customer' });

const Order = model('Order', {
  fields: {
    id: field.column(int4Column).id(),
    customerId: field.column(int4Column),
    year: field.column(int4Column),
    price: field.column(int4Column),
  },
}).sql({ table: 'order' });

const Label = model('Label', {
  fields: { id: field.column(int4Column).id(), text: field.column(textColumn) },
}).sql({ table: 'label' });

const CustomerLabel = model('CustomerLabel', {
  fields: { customerId: field.column(int4Column), labelId: field.column(int4Column) },
})
  .attributes(({ fields, constraints }) => ({
    id: constraints.id([fields.customerId, fields.labelId]),
  }))
  .sql({ table: 'customer_label' });

const TotalsBase = model('Totals', {
  fields: {
    customerId: field.column(int4Column).optional().column('customer "id"'),
    year: field.column(int4Column),
    spent: field.column(int4Column),
    at: field.column(type.TimestampJsDate(6)),
  },
});

const Totals = TotalsBase.relations({
  customer: rel.belongsTo(Customer, { from: 'customerId', to: 'id', optional: true }),
  orders: rel.hasMany(() => Order, {
    by: ['customerId', 'year'],
    localFields: ['customerId', 'year'],
  }),
  labels: rel.manyToMany(() => Label, {
    through: () => CustomerLabel,
    from: 'customerId',
    to: 'labelId',
    localFields: 'customerId',
  }),
  sameYear: rel.hasMany(() => TotalsBase, { by: 'year', localFields: 'year' }),
  sameInstant: rel.hasMany(() => TotalsBase, { by: 'at', localFields: 'at' }),
}).sql({ view: 'Totals of "all"' });

const contract = defineContract({
  models: { Customer, Order, Label, CustomerLabel, Totals },
});
const context = buildTestContextFromContract(perRelation(contract));
const adapter = createPostgresAdapter();

const totals = (runtime: MockRuntime = createMockRuntime()) =>
  new Collection({ runtime, context }, 'Totals', { namespaceId: 'public' });

const customerKey = (customerId: number | null) => ({
  'customer "id"': customerId,
  __prisma_raw_0: customerId?.toString() ?? null,
});
const rowOf = (customerId: number, year: number) => ({
  ...customerKey(customerId),
  year,
  __prisma_raw_1: String(year),
});
const rowsOfTwoKeys = [rowOf(7, 2026), rowOf(8, 2025)];

function sqlOf(ast: SelectAst): string {
  return adapter.lower(ast, {
    contract: blindCast<PostgresContract, 'the test contract targets postgres'>(contract),
    params: deriveParamsFromAst(ast).params,
  }).sql;
}

function sqlForTwoKeys(state: CollectionState): string {
  const graph = readGraph({ context, state, modelName: 'Totals', namespaceId: 'public' });
  const found = graph.nodes().find(([, node]) => node instanceof FindRelated)?.[1];
  if (!(found instanceof FindRelated)) throw new Error('the read loads no include');
  const [statement, ...others] = found.match.statementsFor(found.ast, rowsOfTwoKeys);
  if (statement === undefined || others.length > 0) throw new Error('expected one statement');
  return sqlOf(statement);
}

describe('the statement that reads an include of a view, one query per relation', () => {
  it('joins a to-one relation to the numbered keys of the parent rows', () => {
    expect(sqlForTwoKeys(totals().include('customer').state)).toMatchInlineSnapshot(
      `"SELECT "__prisma_keys"."__prisma_key" AS "__prisma_parent_key_0", "customer"."id" AS "id", "customer"."name" AS "name" FROM "public"."customer" INNER JOIN (SELECT 0 AS "__prisma_key", (SELECT "Totals of ""all"""."customer ""id""" AS "customer ""id""" FROM "public"."Totals of ""all""" WHERE 1 = 0) AS "__prisma_key_0" WHERE 1 = 0 UNION ALL SELECT 0, $1 UNION ALL SELECT 1, $2) AS "__prisma_keys" ON "customer"."id" = "__prisma_keys"."__prisma_key_0" ORDER BY "__prisma_keys"."__prisma_key" ASC, "customer"."id" ASC"`,
    );
  });

  it('joins on every column of the relation', () => {
    expect(
      sqlForTwoKeys(totals().include('orders', (o) => o.select('id')).state),
    ).toMatchInlineSnapshot(
      `"SELECT "__prisma_keys"."__prisma_key" AS "__prisma_parent_key_0", "order"."id" AS "id" FROM "public"."order" INNER JOIN (SELECT 0 AS "__prisma_key", (SELECT "Totals of ""all"""."customer ""id""" AS "customer ""id""" FROM "public"."Totals of ""all""" WHERE 1 = 0) AS "__prisma_key_0", (SELECT "Totals of ""all"""."year" AS "year" FROM "public"."Totals of ""all""" WHERE 1 = 0) AS "__prisma_key_1" WHERE 1 = 0 UNION ALL SELECT 0, $1, $2 UNION ALL SELECT 1, $3, $4) AS "__prisma_keys" ON ("order"."customerId" = "__prisma_keys"."__prisma_key_0" AND "order"."year" = "__prisma_keys"."__prisma_key_1") ORDER BY "__prisma_keys"."__prisma_key" ASC, "order"."id" ASC"`,
    );
  });

  it('joins the junction of a many-to-many relation to the keys', () => {
    expect(sqlForTwoKeys(totals().include('labels').state)).toMatchInlineSnapshot(
      `"SELECT "__prisma_keys"."__prisma_key" AS "__prisma_parent_key_0", "label"."id" AS "id", "label"."text" AS "text" FROM "public"."label" INNER JOIN "public"."customer_label" ON "customer_label"."labelId" = "label"."id" INNER JOIN (SELECT 0 AS "__prisma_key", (SELECT "Totals of ""all"""."customer ""id""" AS "customer ""id""" FROM "public"."Totals of ""all""" WHERE 1 = 0) AS "__prisma_key_0" WHERE 1 = 0 UNION ALL SELECT 0, $1 UNION ALL SELECT 1, $2) AS "__prisma_keys" ON "customer_label"."customerId" = "__prisma_keys"."__prisma_key_0" ORDER BY "__prisma_keys"."__prisma_key" ASC, "label"."id" ASC"`,
    );
  });

  it('gives the view an alias of its own in a self relation', () => {
    expect(
      sqlForTwoKeys(totals().include('sameYear', (t) => t.select('spent')).state),
    ).toMatchInlineSnapshot(
      `"SELECT "__prisma_keys"."__prisma_key" AS "__prisma_parent_key_0", "Totals of ""all""_2"."spent" AS "spent" FROM "public"."Totals of ""all""" AS "Totals of ""all""_2" INNER JOIN (SELECT 0 AS "__prisma_key", (SELECT "Totals of ""all"""."year" AS "year" FROM "public"."Totals of ""all""" WHERE 1 = 0) AS "__prisma_key_0" WHERE 1 = 0 UNION ALL SELECT 0, $1 UNION ALL SELECT 1, $2) AS "__prisma_keys" ON "Totals of ""all""_2"."year" = "__prisma_keys"."__prisma_key_0" ORDER BY "__prisma_keys"."__prisma_key" ASC"`,
    );
  });

  it('pages and removes duplicates for each key', () => {
    expect(
      sqlForTwoKeys(
        totals().include('orders', (o) =>
          o
            .select('price')
            .distinct('price')
            .orderBy((order) => order.price.desc())
            .offset(1)
            .limit(2),
        ).state,
      ),
    ).toMatchInlineSnapshot(
      `"SELECT "orders__rows__page"."__prisma_parent_key_0" AS "__prisma_parent_key_0", "orders__rows__page"."price" AS "price", "orders__rows__page"."__prisma_page_rn" AS "__prisma_page_rn" FROM (SELECT "orders__rows"."__prisma_parent_key_0" AS "__prisma_parent_key_0", "orders__rows"."price" AS "price", ROW_NUMBER() OVER (PARTITION BY "orders__rows"."__prisma_parent_key_0" ORDER BY "orders__rows"."orders__order_0" ASC, "orders__rows"."orders__order_1" DESC, "orders__rows"."orders__order_2" ASC) AS "__prisma_page_rn" FROM (SELECT "orders__distinct"."__prisma_parent_key_0" AS "__prisma_parent_key_0", "orders__distinct"."price" AS "price", "orders__distinct"."orders__order_0" AS "orders__order_0", "orders__distinct"."orders__order_1" AS "orders__order_1", "orders__distinct"."orders__order_2" AS "orders__order_2" FROM (SELECT "__prisma_keys"."__prisma_key" AS "__prisma_parent_key_0", "order"."price" AS "price", "__prisma_keys"."__prisma_key" AS "orders__order_0", "order"."price" AS "orders__order_1", "order"."id" AS "orders__order_2", ROW_NUMBER() OVER (PARTITION BY "__prisma_keys"."__prisma_key", "order"."price" ORDER BY "__prisma_keys"."__prisma_key" ASC, "order"."price" DESC, "order"."id" ASC) AS "__prisma_distinct_rn" FROM "public"."order" INNER JOIN (SELECT 0 AS "__prisma_key", (SELECT "Totals of ""all"""."customer ""id""" AS "customer ""id""" FROM "public"."Totals of ""all""" WHERE 1 = 0) AS "__prisma_key_0", (SELECT "Totals of ""all"""."year" AS "year" FROM "public"."Totals of ""all""" WHERE 1 = 0) AS "__prisma_key_1" WHERE 1 = 0 UNION ALL SELECT 0, $1, $2 UNION ALL SELECT 1, $3, $4) AS "__prisma_keys" ON ("order"."customerId" = "__prisma_keys"."__prisma_key_0" AND "order"."year" = "__prisma_keys"."__prisma_key_1")) AS "orders__distinct" WHERE "orders__distinct"."__prisma_distinct_rn" = 1) AS "orders__rows") AS "orders__rows__page" WHERE ("orders__rows__page"."__prisma_page_rn" > 1 AND "orders__rows__page"."__prisma_page_rn" <= 3) ORDER BY "orders__rows__page"."__prisma_parent_key_0" ASC, "orders__rows__page"."__prisma_page_rn" ASC"`,
    );
  });

  it('puts the key first in distinctOn', () => {
    expect(
      sqlForTwoKeys(
        totals().include('orders', (o) =>
          o
            .select('price')
            .orderBy((order) => order.price.asc())
            .distinctOn('price'),
        ).state,
      ),
    ).toMatchInlineSnapshot(
      `"SELECT DISTINCT ON ("__prisma_keys"."__prisma_key", "order"."price") "__prisma_keys"."__prisma_key" AS "__prisma_parent_key_0", "order"."price" AS "price" FROM "public"."order" INNER JOIN (SELECT 0 AS "__prisma_key", (SELECT "Totals of ""all"""."customer ""id""" AS "customer ""id""" FROM "public"."Totals of ""all""" WHERE 1 = 0) AS "__prisma_key_0", (SELECT "Totals of ""all"""."year" AS "year" FROM "public"."Totals of ""all""" WHERE 1 = 0) AS "__prisma_key_1" WHERE 1 = 0 UNION ALL SELECT 0, $1, $2 UNION ALL SELECT 1, $3, $4) AS "__prisma_keys" ON ("order"."customerId" = "__prisma_keys"."__prisma_key_0" AND "order"."year" = "__prisma_keys"."__prisma_key_1") ORDER BY "__prisma_keys"."__prisma_key" ASC, "order"."price" ASC, "order"."id" ASC"`,
    );
  });

  it('pages with a second window for each key when the limit is an expression', () => {
    const state = totals().include('orders', (o) => o.select('price').offset(1)).state;
    const limit = ParamRef.of(2, { codec: { codecId: 'pg/int4@1' } });
    expect(
      sqlForTwoKeys({
        ...state,
        includes: state.includes.map((include) => ({
          ...include,
          nested: { ...include.nested, limit },
        })),
      }),
    ).toMatchInlineSnapshot(
      `"SELECT "orders__rows__limit"."__prisma_parent_key_0" AS "__prisma_parent_key_0", "orders__rows__limit"."price" AS "price", "orders__rows__limit"."__prisma_page_rn" AS "__prisma_page_rn" FROM (SELECT "orders__rows__page"."__prisma_parent_key_0" AS "__prisma_parent_key_0", "orders__rows__page"."price" AS "price", ROW_NUMBER() OVER (PARTITION BY "orders__rows__page"."__prisma_parent_key_0" ORDER BY "orders__rows__page"."__prisma_page_rn" ASC) AS "__prisma_page_rn" FROM (SELECT "orders__rows"."__prisma_parent_key_0" AS "__prisma_parent_key_0", "orders__rows"."price" AS "price", ROW_NUMBER() OVER (PARTITION BY "orders__rows"."__prisma_parent_key_0" ORDER BY "orders__rows"."orders__order_0" ASC, "orders__rows"."orders__order_1" ASC) AS "__prisma_page_rn" FROM (SELECT "__prisma_keys"."__prisma_key" AS "__prisma_parent_key_0", "order"."price" AS "price", "__prisma_keys"."__prisma_key" AS "orders__order_0", "order"."id" AS "orders__order_1" FROM "public"."order" INNER JOIN (SELECT 0 AS "__prisma_key", (SELECT "Totals of ""all"""."customer ""id""" AS "customer ""id""" FROM "public"."Totals of ""all""" WHERE 1 = 0) AS "__prisma_key_0", (SELECT "Totals of ""all"""."year" AS "year" FROM "public"."Totals of ""all""" WHERE 1 = 0) AS "__prisma_key_1" WHERE 1 = 0 UNION ALL SELECT 0, $1, $2 UNION ALL SELECT 1, $3, $4) AS "__prisma_keys" ON ("order"."customerId" = "__prisma_keys"."__prisma_key_0" AND "order"."year" = "__prisma_keys"."__prisma_key_1")) AS "orders__rows") AS "orders__rows__page" WHERE "orders__rows__page"."__prisma_page_rn" > 1) AS "orders__rows__limit" WHERE "orders__rows__limit"."__prisma_page_rn" <= $5 ORDER BY "orders__rows__limit"."__prisma_parent_key_0" ASC, "orders__rows__limit"."__prisma_page_rn" ASC"`,
    );
  });

  it('groups an aggregate by the key', () => {
    expect(
      sqlForTwoKeys(
        totals().include('orders', (o) => (o as unknown as { count(): never }).count()).state,
      ),
    ).toMatchInlineSnapshot(
      `"SELECT "__prisma_keys"."__prisma_key" AS "__prisma_parent_key_0", COUNT(*) AS "__prisma_aggregate" FROM "public"."order" INNER JOIN (SELECT 0 AS "__prisma_key", (SELECT "Totals of ""all"""."customer ""id""" AS "customer ""id""" FROM "public"."Totals of ""all""" WHERE 1 = 0) AS "__prisma_key_0", (SELECT "Totals of ""all"""."year" AS "year" FROM "public"."Totals of ""all""" WHERE 1 = 0) AS "__prisma_key_1" WHERE 1 = 0 UNION ALL SELECT 0, $1, $2 UNION ALL SELECT 1, $3, $4) AS "__prisma_keys" ON ("order"."customerId" = "__prisma_keys"."__prisma_key_0" AND "order"."year" = "__prisma_keys"."__prisma_key_1") GROUP BY "__prisma_keys"."__prisma_key""`,
    );
  });
});

describe('reading an include of a view, one query per relation', () => {
  it('sends a key shared by several rows once, and none for a null', async () => {
    const runtime = createMockRuntime();
    runtime.setNextResults([
      [7, null, 8, 7].map((id, index) => ({ spent: index, ...customerKey(id) })),
      [
        { __prisma_parent_key_0: 0, id: 7, name: 'Ada' },
        { __prisma_parent_key_0: 1, id: 8, name: 'Bob' },
      ],
    ]);

    const rows = await totals(runtime).select('spent').include('customer').all();

    expect(rows).toEqual([
      { spent: 0, customer: { id: 7, name: 'Ada' } },
      { spent: 1, customer: null },
      { spent: 2, customer: { id: 8, name: 'Bob' } },
      { spent: 3, customer: { id: 7, name: 'Ada' } },
    ]);
    expect(rows[0]?.customer).not.toBe(rows[3]?.customer);
    expect(runtime.executions.map(({ plan }) => plan.params)).toEqual([[], [7, 8]]);
  });

  it('sends nothing for an include when every key is null', async () => {
    const runtime = createMockRuntime();
    runtime.setNextResults([[{ spent: 1, ...customerKey(null) }]]);

    expect(await totals(runtime).select('spent').include('customer').all()).toEqual([
      { spent: 1, customer: null },
    ]);
    expect(runtime.executions).toHaveLength(1);
  });

  it.each([
    [400, [400]],
    [401, [400, 1]],
  ])('reads %i different keys in statements of 400', async (count, statements) => {
    const runtime = createMockRuntime();
    runtime.setNextResults([
      Array.from({ length: count }, (_, id) => ({ spent: id, ...customerKey(id) })),
      [{ __prisma_parent_key_0: 0, id: 0, name: 'first' }],
      [{ __prisma_parent_key_0: 400, id: 400, name: 'last' }],
    ]);

    const rows = await totals(runtime).select('spent').include('customer').all();

    expect(runtime.executions.slice(1).map(({ plan }) => plan.params.length)).toEqual(statements);
    expect(rows[0]).toEqual({ spent: 0, customer: { id: 0, name: 'first' } });
    expect(rows[400]).toEqual(
      count > 400 ? { spent: 400, customer: { id: 400, name: 'last' } } : undefined,
    );
  });

  it('reads the relation columns as the driver returns them, sends that, and gives the caller neither', async () => {
    const runtime = createMockRuntime();
    const at = '2026-01-02 03:04:05.678901';
    runtime.setNextResults([
      [{ ...rowOf(7, 2026), spent: 1, at: new Date(0), __prisma_raw_3: at }],
      [],
    ]);

    const [row] = await totals(runtime).include('sameInstant').all();

    expect(Object.keys(row ?? {}).sort()).toEqual([
      'at',
      'customerId',
      'sameInstant',
      'spent',
      'year',
    ]);
    const [parents, related] = runtime.executions.map(({ plan }) => plan);
    const projection =
      parents !== undefined && 'ast' in parents && parents.ast.kind === 'select'
        ? parents.ast.projection
        : [];
    expect(
      projection
        .map(({ alias, codec }) => [alias, codec?.codecId])
        .filter(([name]) => /at|raw/.test(name ?? '')),
    ).toEqual([
      ['at', 'pg/timestamp-date@1'],
      ['__prisma_raw_3', undefined],
    ]);
    expect(related?.params).toEqual([encodedValue(at)]);
  });

  it('refuses a statement that does not join its list', () => {
    const state = totals().include('customer').state;
    const [include] = state.includes;
    if (include === undefined) throw new Error('the state has no include');
    const { ast, keyList } = relatedRowsSelect(
      contract,
      context.aggregateDescriptors,
      state.tables,
      include,
    );
    expect(() => keyList?.fill(ast.withJoins([]), [])).toThrow('does not join the list of keys');
  });
});
