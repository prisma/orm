import postgres from '@internal/postgres/runtime';
import { describe, expect, it } from 'vitest';
import cube from '../src/exports/runtime';
import { contract } from './fixtures/contract';

const db = postgres({ contract, extensions: [cube] });
const places = db.orm.public.Place;

const predicates = [
  ['contains', '(("place"."position") @> ($1::cube))'],
  ['containedIn', '(("place"."position") <@ ($1::cube))'],
  ['overlaps', '(("place"."position") && ($1::cube))'],
] as const;

describe('the SQL each cube predicate renders', () => {
  for (const [name, sql] of predicates) {
    it(`${name} in the SQL query builder, through fns`, () => {
      const plan = db.sql.public.place
        .select('id')
        .where((f, fns) => fns[name](f.position, { from: [0, 0], to: [1, 1] }))
        .build();
      expect(db.toSql(plan)).toEqual({
        sql: `SELECT "id" AS "id" FROM "public"."place" WHERE ${sql}`,
        params: [{ from: [0, 0], to: [1, 1] }],
      });
    });

    it(`${name} in the ORM, as a field method and through fns`, () => {
      const method = places.select('id').where((c) => c.position[name]([1, 2]));
      const fn = places.select('id').where((c, { fns }) => fns[name](c.position, [1, 2]));
      const expected = {
        sql: `SELECT "place"."id" AS "id" FROM "public"."place" WHERE ${sql}`,
        params: [[1, 2]],
      };
      expect(db.toSql(method.prepared.all().plan)).toEqual(expected);
      expect(db.toSql(fn.prepared.all().plan)).toEqual(expected);
    });
  }
});

describe('the SQL each cube function renders', () => {
  it('distance, in the SQL query builder and ordering in the ORM', () => {
    const plan = db.sql.public.place
      .select('value', (f, fns) => fns.distance(f.position, [0, 0]))
      .build();
    const ordered = places.select('id').orderBy((c) => c.position.distance([0, 0]).asc());

    expect([db.toSql(plan), db.toSql(ordered.prepared.all().plan)]).toEqual([
      {
        sql: 'SELECT (("place"."position") <-> ($1::cube)) AS "value" FROM "public"."place"',
        params: [[0, 0]],
      },
      {
        sql: 'SELECT "place"."id" AS "id" FROM "public"."place" ORDER BY (("place"."position") <-> ($1::cube)) ASC',
        params: [[0, 0]],
      },
    ]);
  });

  it('cubeDim, cubeLl and cubeUr', () => {
    const plan = db.sql.public.place
      .select((f, fns) => ({
        dim: fns.cubeDim(f.position),
        low: fns.cubeLl(f.position, 1),
        high: fns.cubeUr(f.position, 2),
      }))
      .build();

    expect(db.toSql(plan)).toEqual({
      sql: 'SELECT cube_dim("place"."position") AS "dim", cube_ll_coord("place"."position", $1) AS "low", cube_ur_coord("place"."position", $2) AS "high" FROM "public"."place"',
      params: [1, 2],
    });
  });
});
