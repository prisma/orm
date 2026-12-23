import postgres from '@internal/postgres/runtime';
import type { ExtractCodecTypes } from '@internal/sql-contract/types';
import { ParamRef } from '@internal/sql-relational-core/ast';
import type { CodecExpression } from '@internal/sql-relational-core/expression';
import { describe, expect, it } from 'vitest';
import type { QueryOperationTypes } from '../src/exports/pack';
import cube from '../src/exports/runtime';
import { contract } from './fixtures/contract';

const db = postgres({ contract, extensions: [cube] });
const places = db.orm.public.Place;

type CT = ExtractCodecTypes<typeof contract>;
type Position = CodecExpression<'pg/cube@1', false, CT>;
type Fns = {
  readonly [Name in
    | 'cubeContains'
    | 'cubeContainedIn'
    | 'cubeOverlaps']: QueryOperationTypes<CT>[Name]['impl'];
};

const box = { from: [0, 0], to: [1, 1] };

const predicates = [
  [
    'cubeContains',
    '(("place"."position") @> ($1::cube))',
    (fns: Fns, position: Position) => fns.cubeContains(position, box),
  ],
  [
    'cubeContainedIn',
    '(("place"."position") <@ ($1::cube))',
    (fns: Fns, position: Position) => fns.cubeContainedIn(position, box),
  ],
  [
    'cubeOverlaps',
    '(("place"."position") && ($1::cube))',
    (fns: Fns, position: Position) => fns.cubeOverlaps(position, box),
  ],
] as const;

const byMethod = {
  cubeContains: places.select('id').where((c) => c.position.cubeContains(box)),
  cubeContainedIn: places.select('id').where((c) => c.position.cubeContainedIn(box)),
  cubeOverlaps: places.select('id').where((c) => c.position.cubeOverlaps(box)),
};

describe('the SQL each cube predicate renders', () => {
  for (const [name, sql, call] of predicates) {
    it(`${name} in the SQL query builder, through fns`, () => {
      const plan = db.sql.public.place
        .select('id')
        .where((f, fns) => call(fns, f.position))
        .build();
      expect(db.toSql(plan)).toEqual({
        sql: `SELECT "id" AS "id" FROM "public"."place" WHERE ${sql}`,
        params: [{ from: [0, 0], to: [1, 1] }],
      });
    });

    it(`${name} in the ORM, as a field method and through fns`, () => {
      const method = byMethod[name];
      const fn = places.select('id').where((c, { fns }) => call(fns, c.position));
      const expected = {
        sql: `SELECT "place"."id" AS "id" FROM "public"."place" WHERE ${sql}`,
        params: [box],
      };
      expect(db.toSql(method.prepared.all().plan)).toEqual(expected);
      expect(db.toSql(fn.prepared.all().plan)).toEqual(expected);
    });
  }
});

describe('the SQL each cube function renders', () => {
  it('cubeDistance, in the SQL query builder and ordering in the ORM', () => {
    const plan = db.sql.public.place
      .select('value', (f, fns) => fns.cubeDistance(f.position, [0, 0]))
      .build();
    const ordered = places.select('id').orderBy((c) => c.position.cubeDistance([0, 0]).asc());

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

  it('cubeDim, cubeLlCoord and cubeUrCoord', () => {
    const plan = db.sql.public.place
      .select((f, fns) => ({
        dim: fns.cubeDim(f.position),
        low: fns.cubeLlCoord(f.position, 1),
        high: fns.cubeUrCoord(f.position, 2),
      }))
      .build();

    expect(db.toSql(plan)).toEqual({
      sql: 'SELECT cube_dim("place"."position") AS "dim", cube_ll_coord("place"."position", $1) AS "low", cube_ur_coord("place"."position", $2) AS "high" FROM "public"."place"',
      params: [1, 2],
    });
  });
});

describe('the nullability of a result', () => {
  const operandCounts = {
    cubeDistance: 2,
    cubeContains: 2,
    cubeContainedIn: 2,
    cubeOverlaps: 2,
    cubeDim: 1,
    cubeLlCoord: 2,
    cubeUrCoord: 2,
  };
  const operand = (nullable: boolean) => ({
    returnType: { codecId: 'pg/cube@1', nullable },
    buildAst: () => ParamRef.of(null, { codec: { codecId: 'pg/cube@1' } }),
  });
  const resultNullable = (name: string, count: number, nullableIndex: number) => {
    const impl = cube.queryOperations?.()[name]?.impl;
    if (impl === undefined) return expect.unreachable(`${name} is not registered`);
    return Reflect.apply(
      impl,
      undefined,
      Array.from({ length: count }, (_, index) => operand(index === nullableIndex)),
    ).returnType.nullable;
  };

  it('covers every operation of the package', () => {
    expect(Object.keys(cube.queryOperations?.() ?? {}).sort()).toEqual(
      Object.keys(operandCounts).sort(),
    );
  });

  it.each(Object.entries(operandCounts))('%s is nullable when any operand is', (name, count) => {
    expect({
      noneNullable: resultNullable(name, count, -1),
      eachNullable: Array.from({ length: count }, (_, index) => resultNullable(name, count, index)),
    }).toEqual({ noneNullable: false, eachNullable: Array(count).fill(true) });
  });
});
