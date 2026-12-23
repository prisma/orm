import type { ResultType } from '@internal/framework-components/runtime';
import postgres from '@internal/postgres/runtime';
import type { QueryOperationTypeEntry } from '@internal/sql-contract/types';
import type { CodecTypesBase } from '@internal/sql-relational-core/expression';
import { describe, expectTypeOf, test } from 'vitest';
import type { Cube, CubeBox } from '../src/exports/codec-types';
import type { QueryOperationTypes } from '../src/exports/pack';
import cube from '../src/exports/runtime';
import { contract } from './fixtures/contract';

const db = postgres({ contract, extensions: [cube] });

describe('cube types', () => {
  test('each operation is a query operation entry', () => {
    expectTypeOf<QueryOperationTypes<CodecTypesBase>>().toExtend<
      Record<string, QueryOperationTypeEntry>
    >();
  });

  test('a cube column reads as a point or a box', async () => {
    const rows = await db.orm.public.Place.select('position', 'area').all();
    expectTypeOf(rows).toEqualTypeOf<{ position: Cube; area: Cube | null }[]>();
  });

  test("'from' in value tells a box from a point", () => {
    const describeCube = (value: Cube) => {
      if ('from' in value) expectTypeOf(value).toEqualTypeOf<CubeBox>();
      else expectTypeOf(value).toEqualTypeOf<readonly number[]>();
    };
    expectTypeOf(describeCube).parameter(0).toEqualTypeOf<Cube>();
  });

  test('an operation on operands that cannot be null has a result that cannot be null', () => {
    const plan = db.sql.public.place
      .select((f, fns) => ({
        distance: fns.cubeDistance(f.position, [0, 0]),
        contains: fns.cubeContains(f.position, [0]),
        containedIn: fns.cubeContainedIn(f.position, { from: [0], to: [1] }),
        overlaps: fns.cubeOverlaps(f.position, [1]),
        dim: fns.cubeDim(f.position),
        low: fns.cubeLlCoord(f.position, 1),
        high: fns.cubeUrCoord(f.position, 1),
      }))
      .build();

    expectTypeOf<ResultType<typeof plan>>().toEqualTypeOf<{
      distance: number;
      contains: boolean;
      containedIn: boolean;
      overlaps: boolean;
      dim: number;
      low: number;
      high: number;
    }>();
  });

  test('an operation with an operand that can be null has a result that can be null', () => {
    const plan = db.sql.public.place
      .select((f, fns) => {
        const coordinate = fns.raw`NULL::int4`.returns({ codecId: 'pg/int4@1', nullable: true });
        return {
          distance: fns.cubeDistance(f.area, [0, 0]),
          contains: fns.cubeContains(f.position, f.area),
          containedIn: fns.cubeContainedIn(f.position, null),
          overlaps: fns.cubeOverlaps(f.area, f.position),
          dim: fns.cubeDim(f.area),
          low: fns.cubeLlCoord(f.area, 1),
          high: fns.cubeUrCoord(f.position, coordinate),
        };
      })
      .build();

    expectTypeOf<ResultType<typeof plan>>().toEqualTypeOf<{
      distance: number | null;
      contains: boolean | null;
      containedIn: boolean | null;
      overlaps: boolean | null;
      dim: number | null;
      low: number | null;
      high: number | null;
    }>();
  });

  test('a field method on a nullable field has a result that compares with null', () => {
    db.orm.public.Place.where((c) => c.area.cubeDistance([0]).eq(null))
      .where((c) => c.area.cubeDim().eq(null))
      .where((c) => c.area.cubeLlCoord(1).eq(null))
      .where((c) => c.area.cubeUrCoord(1).eq(null))
      .where((c) => {
        expectTypeOf(c.area.cubeContains([1]).returnType.nullable).toEqualTypeOf<true>();
        expectTypeOf(c.area.cubeContainedIn([1]).returnType.nullable).toEqualTypeOf<true>();
        expectTypeOf(c.area.cubeOverlaps(c.position).returnType.nullable).toEqualTypeOf<true>();
        return c.area.cubeContains([1]);
      });
  });

  test('a field method on a field that cannot be null is nullable only for an argument that can', () => {
    db.orm.public.Place.where((c) => {
      expectTypeOf(c.position.cubeDistance([0]).returnType.nullable).toEqualTypeOf<false>();
      expectTypeOf(c.position.cubeDistance(c.area).returnType.nullable).toEqualTypeOf<true>();
      expectTypeOf(c.position.cubeContains([1]).returnType.nullable).toEqualTypeOf<false>();
      expectTypeOf(c.position.cubeContainedIn([1]).returnType.nullable).toEqualTypeOf<false>();
      expectTypeOf(c.position.cubeOverlaps([1]).returnType.nullable).toEqualTypeOf<false>();
      expectTypeOf(c.position.cubeDim().returnType.nullable).toEqualTypeOf<false>();
      expectTypeOf(c.position.cubeLlCoord(1).returnType.nullable).toEqualTypeOf<false>();
      expectTypeOf(c.position.cubeUrCoord(1).returnType.nullable).toEqualTypeOf<false>();
      return c.position.cubeContains([1]);
    });
  });

  test('the ORM offers each operation on a cube field, and refuses other fields and values', () => {
    db.orm.public.Place.where((c) => c.position.cubeContains([1]))
      .where((c) => c.area.cubeOverlaps(c.position))
      .where((c) => c.position.cubeDim().eq(2))
      .where((c) => c.position.cubeLlCoord(1).gt(0))
      .where((c, { fns }) => fns.cubeContainedIn(c.position, { from: [0], to: [1] }))
      .orderBy([
        (c) => c.position.cubeDistance([0]).asc(),
        (c) => c.position.cubeUrCoord(1).desc(),
      ]);
    db.orm.public.Place.where((c) => {
      expectTypeOf(c.id).not.toHaveProperty('cubeDim');
      expectTypeOf(c.position).toHaveProperty('in');
      expectTypeOf(c.position).toHaveProperty('lt');
      expectTypeOf(c.position).not.toHaveProperty('like');
      expectTypeOf(c.position).not.toHaveProperty('ilike');
      // @ts-expect-error a cube is numbers, not text
      return c.position.cubeContains('(1, 2)');
    });
    db.sql.public.place.select('id').where((f, fns) =>
      // @ts-expect-error cube operations take a cube field
      fns.cubeContains(f.id, [1]),
    );
  });
});
