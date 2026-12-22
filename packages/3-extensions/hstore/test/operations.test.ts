import postgres from '@internal/postgres/runtime';
import { ParamRef } from '@internal/sql-relational-core/ast';
import { describe, expect, it } from 'vitest';
import hstore from '../src/exports/runtime';
import { contract } from './fixtures/contract';

const db = postgres({ contract, extensions: [hstore] });
const products = db.orm.public.Product;

const predicates = [
  ['hasKey', 'colour', '(("product"."attributes") ? ($1))', ['colour']],
  [
    'hasAllKeys',
    ['colour', 'size'],
    '(("product"."attributes") ?& ($1::text[]))',
    [['colour', 'size']],
  ],
  ['hasAnyKeys', [], '(("product"."attributes") ?| ($1::text[]))', [[]]],
  [
    'contains',
    { colour: 'red' },
    '(("product"."attributes") @> ($1::hstore))',
    [{ colour: 'red' }],
  ],
  ['containedIn', {}, '(("product"."attributes") <@ ($1::hstore))', [{}]],
] as const;

describe('the SQL each hstore predicate renders', () => {
  for (const [name, argument, sql, params] of predicates) {
    it(`${name} in the SQL query builder, through fns`, () => {
      const plan = db.sql.public.product
        .select('id')
        .where((f, fns) => Reflect.apply(fns[name], undefined, [f.attributes, argument]))
        .build();
      expect(db.toSql(plan)).toEqual({
        sql: `SELECT "id" AS "id" FROM "public"."product" WHERE ${sql}`,
        params,
      });
    });

    it(`${name} in the ORM, as a field method and through fns, in where`, () => {
      const method = products
        .select('id')
        .where((c) => Reflect.apply(c.attributes[name], undefined, [argument]));
      const fn = products
        .select('id')
        .where((c, { fns }) => Reflect.apply(fns[name], undefined, [c.attributes, argument]));
      const expected = {
        sql: `SELECT "product"."id" AS "id" FROM "public"."product" WHERE ${sql}`,
        params,
      };
      expect(db.toSql(method.prepared.all().plan)).toEqual(expected);
      expect(db.toSql(fn.prepared.all().plan)).toEqual(expected);
    });
  }

  it('compares two columns, a nullable one as the argument', () => {
    const plan = products
      .select('id')
      .where((c) => c.attributes.contains(c.overrides))
      .prepared.all().plan;
    expect(db.toSql(plan)).toEqual({
      sql: 'SELECT "product"."id" AS "id" FROM "public"."product" WHERE (("product"."attributes") @> ("product"."overrides"))',
      params: [],
    });
  });
});

describe('the SQL each hstore function renders', () => {
  const selected = 'FROM "public"."product"';

  it('get', () => {
    const plan = db.sql.public.product
      .select('value', (f, fns) => fns.get(f.attributes, 'colour'))
      .build();
    expect(db.toSql(plan)).toEqual({
      sql: `SELECT (("product"."attributes") -> ($1)) AS "value" ${selected}`,
      params: ['colour'],
    });
  });

  it('keys, values and toJsonb', () => {
    const table = db.sql.public.product;
    expect(
      [
        table.select('value', (f, fns) => fns.keys(f.attributes)),
        table.select('value', (f, fns) => fns.values(f.attributes)),
        table.select('value', (f, fns) => fns.toJsonb(f.attributes)),
      ].map((query) => db.toSql(query.build()).sql),
    ).toEqual(
      ['akeys', 'avals', 'hstore_to_jsonb'].map(
        (sqlFunction) => `SELECT ${sqlFunction}("product"."attributes") AS "value" ${selected}`,
      ),
    );
  });

  it('get in the ORM, as a field method and through fns', () => {
    const method = products.select('id').orderBy((c) => c.attributes.get('rank').desc());
    const fn = products.select('id').orderBy((c, { fns }) => fns.get(c.attributes, 'rank').desc());
    const expected = {
      sql: 'SELECT "product"."id" AS "id" FROM "public"."product" ORDER BY (("product"."attributes") -> ($1)) DESC',
      params: ['rank'],
    };
    expect(db.toSql(method.prepared.all().plan)).toEqual(expected);
    expect(db.toSql(fn.prepared.all().plan)).toEqual(expected);
  });
});

describe('the nullability of a result', () => {
  const operandCounts = {
    hasKey: 2,
    hasAllKeys: 2,
    hasAnyKeys: 2,
    contains: 2,
    containedIn: 2,
    keys: 1,
    values: 1,
    toJsonb: 1,
  };
  const operand = (nullable: boolean) => ({
    returnType: { codecId: 'pg/hstore@1', nullable },
    buildAst: () => ParamRef.of(null, { codec: { codecId: 'pg/hstore@1' } }),
  });
  const resultNullable = (name: string, count: number, nullableIndex: number) => {
    const impl = hstore.queryOperations?.()[name]?.impl;
    if (impl === undefined) return expect.unreachable(`${name} is not registered`);
    return Reflect.apply(
      impl,
      undefined,
      Array.from({ length: count }, (_, index) => operand(index === nullableIndex)),
    ).returnType.nullable;
  };

  it('covers every operation of the package', () => {
    expect(Object.keys(hstore.queryOperations?.() ?? {}).sort()).toEqual(
      [...Object.keys(operandCounts), 'get'].sort(),
    );
  });

  it.each(Object.entries(operandCounts))('%s is nullable when any operand is', (name, count) => {
    expect({
      noneNullable: resultNullable(name, count, -1),
      eachNullable: Array.from({ length: count }, (_, index) => resultNullable(name, count, index)),
    }).toEqual({ noneNullable: false, eachNullable: Array(count).fill(true) });
  });

  it('get is always nullable, as it is null for a missing key', () => {
    expect(resultNullable('get', 2, -1)).toBe(true);
  });
});
