import type { Expression } from '@internal/sql-relational-core/expression';
import { expectTypeOf, test } from 'vitest';
import type { CodecTypes } from '../src/types/codec-types';
import type { QueryOperationTypes } from '../src/types/operation-types';

test('postgis operations propagate operand nullability onto their return type', () => {
  type CT = CodecTypes & { 'pg/float8@1': { input: number; output: number } };
  type Ops = QueryOperationTypes<CT>;
  type NonNullGeom = Expression<{ codecId: 'pg/geometry@1'; nullable: false }>;
  type NullableGeom = Expression<{ codecId: 'pg/geometry@1'; nullable: true }>;
  type NullableDist = Expression<{ codecId: 'pg/float8@1'; nullable: true }>;
  type NonNullFloat = Expression<{ codecId: 'pg/float8@1'; nullable: false }>;
  type NullableFloat = Expression<{ codecId: 'pg/float8@1'; nullable: true }>;
  type NonNullBool = Expression<{ codecId: 'pg/bool@1'; nullable: false }>;
  type NullableBool = Expression<{ codecId: 'pg/bool@1'; nullable: true }>;

  const ops = null as unknown as { [K in keyof Ops]: Ops[K]['impl'] };
  const nonNullGeom = null as unknown as NonNullGeom;
  const nullableGeom = null as unknown as NullableGeom;
  const nullableDist = null as unknown as NullableDist;

  expectTypeOf(ops.distance(nonNullGeom, nonNullGeom)).toEqualTypeOf<NonNullFloat>();
  expectTypeOf(ops.distance(nullableGeom, nonNullGeom)).toEqualTypeOf<NullableFloat>();
  expectTypeOf(ops.distance(nonNullGeom, nullableGeom)).toEqualTypeOf<NullableFloat>();

  expectTypeOf(ops.distanceSphere(nonNullGeom, nonNullGeom)).toEqualTypeOf<NonNullFloat>();
  expectTypeOf(ops.distanceSphere(nullableGeom, nonNullGeom)).toEqualTypeOf<NullableFloat>();

  expectTypeOf(ops.dwithin(nonNullGeom, nonNullGeom, 100)).toEqualTypeOf<NonNullBool>();
  expectTypeOf(ops.dwithin(nullableGeom, nonNullGeom, 100)).toEqualTypeOf<NullableBool>();
  expectTypeOf(ops.dwithin(nonNullGeom, nullableGeom, 100)).toEqualTypeOf<NullableBool>();
  expectTypeOf(ops.dwithin(nonNullGeom, nonNullGeom, nullableDist)).toEqualTypeOf<NullableBool>();

  expectTypeOf(ops.contains(nonNullGeom, nonNullGeom)).toEqualTypeOf<NonNullBool>();
  expectTypeOf(ops.contains(nullableGeom, nonNullGeom)).toEqualTypeOf<NullableBool>();

  expectTypeOf(ops.within(nonNullGeom, nonNullGeom)).toEqualTypeOf<NonNullBool>();
  expectTypeOf(ops.within(nullableGeom, nonNullGeom)).toEqualTypeOf<NullableBool>();

  expectTypeOf(ops.intersects(nonNullGeom, nonNullGeom)).toEqualTypeOf<NonNullBool>();
  expectTypeOf(ops.intersects(nullableGeom, nonNullGeom)).toEqualTypeOf<NullableBool>();

  expectTypeOf(ops.intersectsBbox(nonNullGeom, nonNullGeom)).toEqualTypeOf<NonNullBool>();
  expectTypeOf(ops.intersectsBbox(nullableGeom, nonNullGeom)).toEqualTypeOf<NullableBool>();
});
