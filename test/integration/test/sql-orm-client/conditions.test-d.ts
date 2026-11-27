import type { Collection } from '@internal/sql-orm-client';
import type { Expression } from '@internal/sql-relational-core/expression';
import { expectTypeOf, test } from 'vitest';
import type { Contract } from './fixtures/collection-methods/generated/contract';

declare const readings: Collection<Contract, 'Reading'>;

test('a Postgres condition in the ORM is of the boolean codec, nullable with a filter operand, and where takes a boolean column', () => {
  readings.where((r, { fns }) => {
    const condition = fns.and(r.collectionMethodsTestMarker, r.id.eq(1));
    expectTypeOf(condition).toEqualTypeOf<Expression<{ codecId: 'pg/bool@1'; nullable: true }>>();
    return condition;
  });
  readings.where((r) => r.collectionMethodsTestMarker);
  // @ts-expect-error an integer column is not a condition
  readings.where((r) => r.id);
});
