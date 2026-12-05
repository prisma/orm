import { all, type Collection } from '@internal/sql-orm-client';
import type { Expression } from '@internal/sql-relational-core/expression';
import { expectTypeOf, test } from 'vitest';
import type { Contract } from './fixtures/collection-methods/generated/contract';

declare const readings: Collection<Contract, 'Reading'>;

test('a Postgres condition in the ORM is of the boolean codec, a field comparison too, and where takes a boolean column', () => {
  readings.where((r, { fns }) => {
    expectTypeOf(r.id.eq(1)).toEqualTypeOf<Expression<{ codecId: 'pg/bool@1'; nullable: false }>>();
    const condition = fns.and(r.collectionMethodsTestMarker, r.id.eq(1));
    expectTypeOf(condition).toEqualTypeOf<Expression<{ codecId: 'pg/bool@1'; nullable: false }>>();
    return condition;
  });
  readings.where((r) => r.collectionMethodsTestMarker);
  readings.where(() => all());
  // @ts-expect-error
  readings.where((r) => r.id);
});
