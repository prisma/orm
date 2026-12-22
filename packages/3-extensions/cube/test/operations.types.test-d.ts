import type { ResultType } from '@internal/framework-components/runtime';
import postgres from '@internal/postgres/runtime';
import type { QueryOperationTypeEntry } from '@internal/sql-contract/types';
import type { CodecTypesBase } from '@internal/sql-relational-core/expression';
import { describe, expectTypeOf, test } from 'vitest';
import type { Cube } from '../src/exports/codec-types';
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

  test('an operation on operands that cannot be null has a result that cannot be null', () => {
    const plan = db.sql.public.place
      .select((f, fns) => ({
        distance: fns.distance(f.position, [0, 0]),
        contains: fns.contains(f.position, [0]),
        containedIn: fns.containedIn(f.position, { from: [0], to: [1] }),
        overlaps: fns.overlaps(f.position, [1]),
        dim: fns.cubeDim(f.position),
        low: fns.cubeLl(f.position, 1),
        high: fns.cubeUr(f.position, 1),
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
          distance: fns.distance(f.area, [0, 0]),
          contains: fns.contains(f.position, f.area),
          containedIn: fns.containedIn(f.position, null),
          overlaps: fns.overlaps(f.area, f.position),
          dim: fns.cubeDim(f.area),
          low: fns.cubeLl(f.area, 1),
          high: fns.cubeUr(f.position, coordinate),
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
    db.orm.public.Place.where((c) => c.area.distance([0]).eq(null))
      .where((c) => c.area.cubeDim().eq(null))
      .where((c) => c.area.cubeLl(1).eq(null))
      .where((c) => c.area.cubeUr(1).eq(null))
      .where((c) => c.area.contains([1]))
      .where((c) => c.area.containedIn([1]))
      .where((c) => c.area.overlaps(c.position));
  });

  test('the ORM offers each operation on a cube field, and refuses other fields and values', () => {
    db.orm.public.Place.where((c) => c.position.contains([1]))
      .where((c) => c.area.overlaps(c.position))
      .where((c) => c.position.cubeDim().eq(2))
      .where((c) => c.position.cubeLl(1).gt(0))
      .where((c, { fns }) => fns.containedIn(c.position, { from: [0], to: [1] }))
      .orderBy([(c) => c.position.distance([0]).asc(), (c) => c.position.cubeUr(1).desc()]);
    db.orm.public.Place.where((c) => {
      expectTypeOf(c.id).not.toHaveProperty('cubeDim');
      expectTypeOf(c.position).toHaveProperty('in');
      expectTypeOf(c.position).toHaveProperty('lt');
      expectTypeOf(c.position).not.toHaveProperty('like');
      expectTypeOf(c.position).not.toHaveProperty('ilike');
      // @ts-expect-error a cube is numbers, not text
      return c.position.contains('(1, 2)');
    });
    db.sql.public.place.select('id').where((f, fns) =>
      // @ts-expect-error cube operations take a cube field
      fns.contains(f.id, [1]),
    );
  });
});
