import type { QueryOperationTypes as PgvectorOperations } from '@internal/extension-pgvector/operation-types';
import type { QueryOperationTypes as PostgisOperations } from '@internal/extension-postgis/operation-types';
import type { ExtractCodecTypes, QueryOperationTypesBase } from '@internal/sql-contract/types';
import type { Orderable, OrmFunctionsOf } from '@internal/sql-orm-client';
import type { Expression } from '@internal/sql-relational-core/expression';
import type { QueryOperationTypes as PostgresOperations } from '@internal/target-postgres/operation-types';
import { describe, expectTypeOf, test } from 'vitest';
import type { FixtureQueryOperationTypes as FixtureOperations } from '../pack-fixture/pack';
import type { Contract } from '../sql-builder/fixtures/generated/contract';

type CT = ExtractCodecTypes<Contract>;

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

/** The operations whose ORM function does not keep the SQL query builder's signatures. */
type Mismatches<OT extends QueryOperationTypesBase> = {
  [K in keyof OT]: OrmFunction<OT, K> extends OT[K]['impl']
    ? Equal<Parameters<OrmFunction<OT, K>>, Parameters<OT[K]['impl']>> extends true
      ? never
      : K
    : K;
}[keyof OT];

type OrmFunction<OT extends QueryOperationTypesBase, K> = K extends keyof OrmFunctionsOf<CT, OT>
  ? OrmFunctionsOf<CT, OT>[K]
  : never;

type NullableOf<Result> = Result extends { readonly returnType: { readonly nullable: infer N } }
  ? N
  : never;

/** The nullability of an operation's first and last overload. */
type FirstAndLast<Impl> = Impl extends {
  (...args: infer _1): infer First;
  (...args: infer _2): infer _Second;
  (...args: infer _3): infer _Third;
  (...args: infer _4): infer Last;
}
  ? [NullableOf<First>, NullableOf<Last>]
  : never;

/** The operations without a first overload that is never null and a last one that can be. */
type WithoutBothOverloads<OT extends QueryOperationTypesBase> = {
  [K in keyof OT]: Equal<FirstAndLast<OT[K]['impl']>, [false, true]> extends true ? never : K;
}[keyof OT];

type Text = Expression<{ codecId: 'pg/text@1'; nullable: false }>;

type ThreeOverloads = {
  readonly threeOverloads: {
    readonly impl: {
      (value: string): Text;
      (value: number): Text;
      (value: boolean): Text;
    };
  };
};

type OneSignature = {
  readonly oneSignature: { readonly impl: (value: string) => Text };
};

type TwoOverloads = {
  readonly twoOverloads: {
    readonly impl: {
      (value: string): Text;
      (value: number): Text;
    };
  };
};

type FourOverloads = {
  readonly fourOverloads: {
    readonly impl: {
      (value: string): Text;
      (value: number): Text;
      (value: boolean): Text;
      (value: bigint): Text;
    };
  };
};

type FiveOverloads = {
  readonly fiveOverloads: {
    readonly impl: {
      (value: Date): Text;
      (value: string): Text;
      (value: number): Text;
      (value: boolean): Text;
      (value: bigint): Text;
    };
  };
};

type Generic = {
  readonly generic: {
    readonly impl: <T extends string>(first: T, second: NoInfer<T>) => Text;
  };
};

describe('the ORM fns keep the signatures of every registered operation', () => {
  test('for the Postgres target', () => {
    expectTypeOf<Mismatches<PostgresOperations<CT>>>().toEqualTypeOf<never>();
  });

  test('for pgvector', () => {
    expectTypeOf<Mismatches<PgvectorOperations<CT>>>().toEqualTypeOf<never>();
  });

  test('for PostGIS', () => {
    expectTypeOf<Mismatches<PostgisOperations<CT>>>().toEqualTypeOf<never>();
  });

  test('for the test-only pack', () => {
    expectTypeOf<Mismatches<FixtureOperations<CT>>>().toEqualTypeOf<never>();
  });

  test('for an operation with one to four overloads', () => {
    expectTypeOf<Mismatches<OneSignature>>().toEqualTypeOf<never>();
    expectTypeOf<Mismatches<TwoOverloads>>().toEqualTypeOf<never>();
    expectTypeOf<Mismatches<ThreeOverloads>>().toEqualTypeOf<never>();
    expectTypeOf<Mismatches<FourOverloads>>().toEqualTypeOf<never>();
  });

  test('with one signature for an operation that has one', () => {
    expectTypeOf<OrmFunctionsOf<CT, OneSignature>['oneSignature']>().toEqualTypeOf<
      (value: string) => Text & Orderable
    >();
  });

  test('except the first of five overloads, which is dropped', () => {
    expectTypeOf<Mismatches<FiveOverloads>>().toEqualTypeOf<'fiveOverloads'>();
    expectTypeOf<FiveOverloads['fiveOverloads']['impl']>().toBeCallableWith(new Date());
    // @ts-expect-error the ORM keeps only the last four of five overloads
    expectTypeOf<OrmFunctionsOf<CT, FiveOverloads>['fiveOverloads']>().toBeCallableWith(new Date());
  });

  test('and keep the methods of a result', () => {
    expectTypeOf<
      ReturnType<OrmFunctionsOf<CT, FixtureOperations<CT>>['fixtureChain']>
    >().toHaveProperty('and');
  });

  test('except the type parameters of a generic operation, which take their constraints', () => {
    expectTypeOf<Generic['generic']['impl']>().toBeCallableWith('a', 'a');
    expectTypeOf<OrmFunctionsOf<CT, Generic>['generic']>().parameters.toEqualTypeOf<
      [first: string, second: string]
    >();
  });
});

test("a result in the ORM's fns is nullable when an operand is, and a PostGIS distance always is", () => {
  type Operand<CodecId extends string, N extends boolean> = Expression<{
    codecId: CodecId;
    nullable: N;
  }>;
  const vectors = null as unknown as OrmFunctionsOf<CT, PgvectorOperations<CT>>;
  const texts = null as unknown as OrmFunctionsOf<CT, PostgresOperations<CT>>;
  const geometries = null as unknown as OrmFunctionsOf<CT, PostgisOperations<CT>>;
  const vector = null as unknown as Operand<'pg/vector@1', false>;
  const nullableVector = null as unknown as Operand<'pg/vector@1', true>;
  const text = null as unknown as Operand<'pg/text@1', false>;
  const nullableText = null as unknown as Operand<'pg/text@1', true>;
  const geometry = null as unknown as Operand<'pg/geometry@1', false>;
  const nullableGeometry = null as unknown as Operand<'pg/geometry@1', true>;

  expectTypeOf(vectors.cosineDistance(vector, vector).returnType.nullable).toEqualTypeOf<false>();
  expectTypeOf(
    vectors.cosineDistance(nullableVector, vector).returnType.nullable,
  ).toEqualTypeOf<true>();
  expectTypeOf(vectors.cosineDistance(vector, null).returnType.nullable).toEqualTypeOf<true>();
  expectTypeOf(texts.ilike(text, '%a%').returnType.nullable).toEqualTypeOf<false>();
  expectTypeOf(texts.ilike(nullableText, '%a%').returnType.nullable).toEqualTypeOf<true>();
  expectTypeOf(geometries.stArea(geometry).returnType.nullable).toEqualTypeOf<false>();
  expectTypeOf(geometries.stArea(nullableGeometry).returnType.nullable).toEqualTypeOf<true>();
  expectTypeOf(
    geometries.stContains(geometry, geometry).returnType.nullable,
  ).toEqualTypeOf<false>();
  expectTypeOf(geometries.stDistance(geometry, geometry).returnType.nullable).toEqualTypeOf<true>();
  expectTypeOf(
    geometries.stDistanceSphere(geometry, geometry).returnType.nullable,
  ).toEqualTypeOf<true>();
  expectTypeOf(
    geometries.stDistanceMeters(geometry, geometry).returnType.nullable,
  ).toEqualTypeOf<true>();
});

test('every operation has an overload that is never null and one that can be, but for those listed', () => {
  expectTypeOf<WithoutBothOverloads<PgvectorOperations<CT>>>().toEqualTypeOf<never>();
  expectTypeOf<WithoutBothOverloads<PostgisOperations<CT>>>().toEqualTypeOf<
    'stDistance' | 'stDistanceSphere' | 'stDistanceMeters'
  >();
  expectTypeOf<
    Exclude<
      WithoutBothOverloads<PostgresOperations<CT>>,
      'add' | 'subtract' | 'multiply' | 'divide'
    >
  >().toEqualTypeOf<'websearchToTsquery' | 'toTsquery' | 'plaintoTsquery' | 'phrasetoTsquery'>();
});
