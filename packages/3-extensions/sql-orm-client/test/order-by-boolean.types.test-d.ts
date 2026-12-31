import { boolColumn, int4Column, textColumn } from '@internal/adapter-postgres/column-types';
import { describe, expectTypeOf, test } from 'vitest';
import type { Collection } from '../src/collection';
import type { OrderableFieldNames } from '../src/types';
import { defineContract, field, model } from './contract-builder';

const Account = model('Account', {
  fields: {
    id: field.column(int4Column).id(),
    active: field.column(boolColumn),
    name: field.column(textColumn),
  },
}).sql({ table: 'accounts' });

const contract = defineContract({ models: { Account } });

declare const collection: Collection<typeof contract, 'Account'>;

describe('ordering by a boolean field', () => {
  test('orders ascending and descending by a boolean field', () => {
    expectTypeOf(collection.orderBy((account) => account.active.desc())).not.toBeAny();
    expectTypeOf(collection.orderBy((account) => account.active.asc())).not.toBeAny();
  });

  test('compares a boolean field in an order comparison', () => {
    expectTypeOf(collection.where((account) => account.active.gt(false))).not.toBeAny();
    expectTypeOf(collection.where((account) => account.active.lte(true))).not.toBeAny();
  });

  test('refuses a text match on a boolean field', () => {
    // @ts-expect-error bool has no textual trait → like not available
    collection.where((account) => account.active.like('%'));
  });

  test('names boolean fields among the orderable fields', () => {
    expectTypeOf<OrderableFieldNames<typeof contract, 'Account'>>().toEqualTypeOf<
      'id' | 'active' | 'name'
    >();
  });
});
