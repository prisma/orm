import postgres from '@internal/postgres/runtime';
import { describe, expect, it } from 'vitest';
import ltree from '../src/exports/runtime';
import { contract } from './fixtures/contract';

const db = postgres({ contract, extensions: [ltree] });
const categories = db.orm.public.Category;

const predicates = [
  ['isAncestorOf', 'Top.Science', '(("category"."path") @> ($1::ltree))'],
  ['isDescendantOf', 'Top.Science', '(("category"."path") <@ ($1::ltree))'],
  ['matchesLquery', '*.Astronomy.*', '(("category"."path") ~ ($1::lquery))'],
  ['matchesLtxtquery', 'Astronomy & !Cosmology', '(("category"."path") @ ($1::ltxtquery))'],
] as const;

describe('the SQL each ltree predicate renders', () => {
  for (const [name, argument, sql] of predicates) {
    it(`${name} in the SQL query builder, through fns`, () => {
      const plan = db.sql.public.category
        .select('id')
        .where((f, fns) => fns[name](f.path, argument))
        .build();
      expect(db.toSql(plan)).toEqual({
        sql: `SELECT "id" AS "id" FROM "public"."category" WHERE ${sql}`,
        params: [argument],
      });
    });

    it(`${name} in the ORM, as a field method and through fns, in where`, () => {
      const method = categories.select('id').where((c) => c.path[name](argument));
      const fn = categories.select('id').where((c, { fns }) => fns[name](c.path, argument));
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
