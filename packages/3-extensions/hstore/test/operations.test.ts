import postgres from '@internal/postgres/runtime';
import { ParamRef } from '@internal/sql-relational-core/ast';
import { describe, expect, it } from 'vitest';
import hstore from '../src/exports/runtime';
import { contract } from './fixtures/contract';

const db = postgres({ contract, extensions: [hstore] });
const products = db.orm.public.Product;

const predicates = [
  ['hstoreHasKey', 'colour', '(("product"."attributes") ? ($1))', ['colour']],
  [
    'hstoreHasAllKeys',
    ['colour', 'size'],
    '(("product"."attributes") ?& ($1::text[]))',
    [['colour', 'size']],
  ],
  ['hstoreHasAnyKeys', [], '(("product"."attributes") ?| ($1::text[]))', [[]]],
  [
    'hstoreContains',
    { colour: 'red' },
    '(("product"."attributes") @> ($1::hstore))',
    [{ colour: 'red' }],
  ],
  ['hstoreContainedIn', {}, '(("product"."attributes") <@ ($1::hstore))', [{}]],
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
      .where((c) => c.attributes.hstoreContains(c.overrides))
      .prepared.all().plan;
    expect(db.toSql(plan)).toEqual({
      sql: 'SELECT "product"."id" AS "id" FROM "public"."product" WHERE (("product"."attributes") @> ("product"."overrides"))',
      params: [],
    });
  });
});

describe('the SQL each hstore function renders', () => {
  const selected = 'FROM "public"."product"';

  it('hstoreGet', () => {
    const plan = db.sql.public.product
      .select('value', (f, fns) => fns.hstoreGet(f.attributes, 'colour'))
      .build();
    expect(db.toSql(plan)).toEqual({
      sql: `SELECT (("product"."attributes") -> ($1)) AS "value" ${selected}`,
      params: ['colour'],
    });
  });

  it('hstoreKeys, hstoreValues and hstoreToJsonb', () => {
    const table = db.sql.public.product;
    expect(
      [
        table.select('value', (f, fns) => fns.hstoreKeys(f.attributes)),
        table.select('value', (f, fns) => fns.hstoreValues(f.attributes)),
        table.select('value', (f, fns) => fns.hstoreToJsonb(f.attributes)),
      ].map((query) => db.toSql(query.build()).sql),
    ).toEqual(
      ['akeys', 'avals', 'hstore_to_jsonb'].map(
        (sqlFunction) => `SELECT ${sqlFunction}("product"."attributes") AS "value" ${selected}`,
      ),
    );
  });

  it('hstoreGet in the ORM, as a field method and through fns', () => {
    const method = products.select('id').orderBy((c) => c.attributes.hstoreGet('rank').desc());
    const fn = products
      .select('id')
      .orderBy((c, { fns }) => fns.hstoreGet(c.attributes, 'rank').desc());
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
    hstoreHasKey: 2,
    hstoreHasAllKeys: 2,
    hstoreHasAnyKeys: 2,
    hstoreContains: 2,
    hstoreContainedIn: 2,
    hstoreKeys: 1,
    hstoreValues: 1,
    hstoreToJsonb: 1,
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
      [...Object.keys(operandCounts), 'hstoreGet'].sort(),
    );
  });

  it.each(Object.entries(operandCounts))('%s is nullable when any operand is', (name, count) => {
    expect({
      noneNullable: resultNullable(name, count, -1),
      eachNullable: Array.from({ length: count }, (_, index) => resultNullable(name, count, index)),
    }).toEqual({ noneNullable: false, eachNullable: Array(count).fill(true) });
  });

  it('hstoreGet is always nullable, as it is null for a missing key', () => {
    expect(resultNullable('hstoreGet', 2, -1)).toBe(true);
  });
});
