import postgres from '@internal/postgres/runtime';
import type { ExtractCodecTypes } from '@internal/sql-contract/types';
import { ParamRef } from '@internal/sql-relational-core/ast';
import type { CodecExpression } from '@internal/sql-relational-core/expression';
import { describe, expect, it } from 'vitest';
import type { QueryOperationTypes } from '../src/exports/pack';
import ltree from '../src/exports/runtime';
import { contract } from './fixtures/contract';

const db = postgres({ contract, extensions: [ltree] });
const categories = db.orm.public.Category;

type CT = ExtractCodecTypes<typeof contract>;
type Path = CodecExpression<'pg/ltree@1', false, CT>;
type Fns = {
  readonly [Name in
    | 'isAncestorOf'
    | 'isDescendantOf'
    | 'matchesLquery'
    | 'matchesLtxtquery']: QueryOperationTypes<CT>[Name]['impl'];
};

const predicates = [
  [
    'isAncestorOf',
    'Top.Science',
    '(("category"."path") @> ($1::ltree))',
    (fns: Fns, path: Path) => fns.isAncestorOf(path, 'Top.Science'),
  ],
  [
    'isDescendantOf',
    'Top.Science',
    '(("category"."path") <@ ($1::ltree))',
    (fns: Fns, path: Path) => fns.isDescendantOf(path, 'Top.Science'),
  ],
  [
    'matchesLquery',
    '*.Astronomy.*',
    '(("category"."path") ~ ($1::lquery))',
    (fns: Fns, path: Path) => fns.matchesLquery(path, '*.Astronomy.*'),
  ],
  [
    'matchesLtxtquery',
    'Astronomy & !Cosmology',
    '(("category"."path") @ ($1::ltxtquery))',
    (fns: Fns, path: Path) => fns.matchesLtxtquery(path, 'Astronomy & !Cosmology'),
  ],
] as const;

const byMethod = {
  isAncestorOf: categories.select('id').where((c) => c.path.isAncestorOf('Top.Science')),
  isDescendantOf: categories.select('id').where((c) => c.path.isDescendantOf('Top.Science')),
  matchesLquery: categories.select('id').where((c) => c.path.matchesLquery('*.Astronomy.*')),
  matchesLtxtquery: categories
    .select('id')
    .where((c) => c.path.matchesLtxtquery('Astronomy & !Cosmology')),
};

describe('the SQL each ltree predicate renders', () => {
  for (const [name, argument, sql, call] of predicates) {
    it(`${name} in the SQL query builder, through fns`, () => {
      const plan = db.sql.public.category
        .select('id')
        .where((f, fns) => call(fns, f.path))
        .build();
      expect(db.toSql(plan)).toEqual({
        sql: `SELECT "id" AS "id" FROM "public"."category" WHERE ${sql}`,
        params: [argument],
      });
    });

    it(`${name} in the ORM, as a field method and through fns, in where`, () => {
      const method = byMethod[name];
      const fn = categories.select('id').where((c, { fns }) => call(fns, c.path));
      const expected = {
        sql: `SELECT "category"."id" AS "id" FROM "public"."category" WHERE ${sql}`,
        params: [argument],
      };
      expect(db.toSql(method.prepared.all().plan)).toEqual(expected);
      expect(db.toSql(fn.prepared.all().plan)).toEqual(expected);
    });
  }

  it('compares two columns, a nullable one as the argument', () => {
    const plan = categories
      .select('id')
      .where((c) => c.path.isAncestorOf(c.movedFrom))
      .prepared.all().plan;
    expect(db.toSql(plan)).toEqual({
      sql: 'SELECT "category"."id" AS "id" FROM "public"."category" WHERE (("category"."path") @> ("category"."movedFrom"))',
      params: [],
    });
  });
});

describe('the SQL each ltree function renders', () => {
  it('nlevel', () => {
    const plan = db.sql.public.category.select('value', (f, fns) => fns.nlevel(f.path)).build();
    expect(db.toSql(plan)).toEqual({
      sql: 'SELECT nlevel("category"."path") AS "value" FROM "public"."category"',
      params: [],
    });
  });

  it('subpath, with and without a length', () => {
    expect({
      offset: db.toSql(
        db.sql.public.category.select('value', (f, fns) => fns.subpath(f.path, 1)).build(),
      ),
      offsetAndLength: db.toSql(
        db.sql.public.category.select('value', (f, fns) => fns.subpath(f.path, 0, 2)).build(),
      ),
    }).toEqual({
      offset: {
        sql: 'SELECT subpath("category"."path", $1) AS "value" FROM "public"."category"',
        params: [1],
      },
      offsetAndLength: {
        sql: 'SELECT subpath("category"."path", $1, $2) AS "value" FROM "public"."category"',
        params: [0, 2],
      },
    });
  });

  it('subltree', () => {
    const plan = db.sql.public.category
      .select('value', (f, fns) => fns.subltree(f.path, 1, 2))
      .build();
    expect(db.toSql(plan)).toEqual({
      sql: 'SELECT subltree("category"."path", $1, $2) AS "value" FROM "public"."category"',
      params: [1, 2],
    });
  });

  it('lca, of the field and one or more paths', () => {
    expect({
      one: db.toSql(
        db.sql.public.category.select('value', (f, fns) => fns.lca(f.path, 'Top.Science')).build(),
      ),
      several: db.toSql(
        db.sql.public.category
          .select('value', (f, fns) => fns.lca(f.path, f.movedFrom, 'Top.Science'))
          .build(),
      ),
    }).toEqual({
      one: {
        sql: 'SELECT lca("category"."path", $1::ltree) AS "value" FROM "public"."category"',
        params: ['Top.Science'],
      },
      several: {
        sql: 'SELECT lca("category"."path", "category"."movedFrom", $1::ltree) AS "value" FROM "public"."category"',
        params: ['Top.Science'],
      },
    });
  });

  it('lca refuses an undefined path, which PostgreSQL would read as null', () => {
    const lcaWith =
      (...paths: readonly unknown[]) =>
      () =>
        Reflect.apply(ltree.queryOperations!()['lca']!.impl, undefined, ['Top.A', ...paths]);

    expect(lcaWith('Top.B', undefined, 'Top.C')).toThrow(
      expect.objectContaining({
        code: 'RUNTIME.ARGUMENT_INVALID',
        message: 'lca: path 2 is undefined. Pass a path, or leave the argument out.',
        meta: { helper: 'lca', argument: 'path2', received: undefined },
      }),
    );
    expect(lcaWith(undefined)).toThrow('lca: path 1 is undefined');
  });

  it('in the ORM, as a field method and through fns', () => {
    const method = categories.select('id').orderBy((c) => c.path.nlevel().desc());
    const fn = categories.select('id').orderBy((c, { fns }) => fns.nlevel(c.path).desc());
    const expected = {
      sql: 'SELECT "category"."id" AS "id" FROM "public"."category" ORDER BY nlevel("category"."path") DESC',
      params: [],
    };
    expect(db.toSql(method.prepared.all().plan)).toEqual(expected);
    expect(db.toSql(fn.prepared.all().plan)).toEqual(expected);
  });
});

describe('the nullability of a result', () => {
  const operandCounts = {
    isAncestorOf: 2,
    isDescendantOf: 2,
    matchesLquery: 2,
    matchesLtxtquery: 2,
    nlevel: 1,
    subpath: 3,
    subltree: 3,
  };
  const operand = (nullable: boolean) => ({
    returnType: { codecId: 'pg/ltree@1', nullable },
    buildAst: () => ParamRef.of(null, { codec: { codecId: 'pg/ltree@1' } }),
  });
  const resultNullable = (name: string, count: number, nullableIndex: number) => {
    const impl = ltree.queryOperations?.()[name]?.impl;
    if (impl === undefined) return expect.unreachable(`${name} is not registered`);
    return Reflect.apply(
      impl,
      undefined,
      Array.from({ length: count }, (_, index) => operand(index === nullableIndex)),
    ).returnType.nullable;
  };

  it('covers every operation of the package', () => {
    expect(Object.keys(ltree.queryOperations?.() ?? {}).sort()).toEqual(
      [...Object.keys(operandCounts), 'lca'].sort(),
    );
  });

  it.each(Object.entries(operandCounts))('%s is nullable when any operand is', (name, count) => {
    expect({
      noneNullable: resultNullable(name, count, -1),
      eachNullable: Array.from({ length: count }, (_, index) => resultNullable(name, count, index)),
    }).toEqual({ noneNullable: false, eachNullable: Array(count).fill(true) });
  });

  it('lca is always nullable, as it is null for an empty path', () => {
    expect(resultNullable('lca', 2, -1)).toBe(true);
  });
});
