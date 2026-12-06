import type { Expression } from '@internal/sql-relational-core/expression';
import { expectTypeOf, test } from 'vitest';
import type { CodecTypes } from '../src/types/codec-types';
import type { QueryOperationTypes } from '../src/types/operation-types';

test('pgvector operations propagate operand nullability onto their return type', () => {
  type Ops = QueryOperationTypes<CodecTypes>;
  type NonNullVec = Expression<{ codecId: 'pg/vector@1'; nullable: false }>;
  type NullableVec = Expression<{ codecId: 'pg/vector@1'; nullable: true }>;
  type NonNullFloat = Expression<{ codecId: 'pg/float8@1'; nullable: false }>;
  type NullableFloat = Expression<{ codecId: 'pg/float8@1'; nullable: true }>;

  const cosineDistance = null as unknown as Ops['cosineDistance']['impl'];
  const cosineSimilarity = null as unknown as Ops['cosineSimilarity']['impl'];
  const nonNullVec = null as unknown as NonNullVec;
  const nullableVec = null as unknown as NullableVec;

  expectTypeOf(cosineDistance(nonNullVec, nonNullVec)).toEqualTypeOf<NonNullFloat>();
  expectTypeOf(cosineDistance(nonNullVec, [1, 2])).toEqualTypeOf<NonNullFloat>();
  expectTypeOf(cosineDistance(nullableVec, nonNullVec)).toEqualTypeOf<NullableFloat>();
  expectTypeOf(cosineDistance(nonNullVec, nullableVec)).toEqualTypeOf<NullableFloat>();
  expectTypeOf(cosineDistance(nonNullVec, null)).toEqualTypeOf<NullableFloat>();

  expectTypeOf(cosineSimilarity(nonNullVec, nonNullVec)).toEqualTypeOf<NonNullFloat>();
  expectTypeOf(cosineSimilarity(nullableVec, nonNullVec)).toEqualTypeOf<NullableFloat>();
  expectTypeOf(cosineSimilarity(nonNullVec, nullableVec)).toEqualTypeOf<NullableFloat>();
});
