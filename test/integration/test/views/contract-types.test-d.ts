import type { Scalars } from '@internal/framework-components/runtime';
import { expectTypeOf, test } from 'vitest';
import type {
  Contract as OptionalRelation,
  Models as OptionalRelationModels,
} from './fixtures/optional-relation/generated/contract';
import type { Contract, Models, StorageColumnTypes } from './fixtures/view/generated/contract';

type View = Contract['storage']['namespaces']['public']['entries']['view']['customer_totals'];

test('the contract type has the view, its keys and its policy', () => {
  expectTypeOf<View['control']>().toEqualTypeOf<'external'>();
  expectTypeOf<View['uniqueKeys'][number]['columns']>().toEqualTypeOf<
    readonly ['customer_id'] | readonly ['customer_id', 'region']
  >();
  expectTypeOf<View['columns']['spent']['nullable']>().toEqualTypeOf<true>();
});

test('the model is read from the view', () => {
  type Storage = Contract['domain']['namespaces']['public']['models']['Totals']['storage'];
  expectTypeOf<Storage['view']>().toEqualTypeOf<'customer_totals'>();
  expectTypeOf<Storage>().not.toHaveProperty('table');
});

test('fields and columns have their types, enums included', () => {
  expectTypeOf<Scalars<Models.public_Totals>['region']>().toEqualTypeOf<'north' | 'south'>();
  expectTypeOf<Scalars<Models.public_Totals>['lastState']>().toEqualTypeOf<
    'open' | 'paid' | null
  >();
  expectTypeOf<Scalars<Models.public_Totals>['address']>().toEqualTypeOf<{
    readonly city: string;
  } | null>();
  type Columns = StorageColumnTypes['public']['customer_totals'];
  expectTypeOf<Columns['region']>().toEqualTypeOf<'north' | 'south'>();
  expectTypeOf<Columns['orders']>().toEqualTypeOf<bigint>();
});

test('a relation is the row or null when it is optional', () => {
  expectTypeOf<Models.public_Totals['customer']>().toEqualTypeOf<Models.public_Customer | null>();
  expectTypeOf<
    OptionalRelationModels.public_Post['author']
  >().toEqualTypeOf<OptionalRelationModels.public_User | null>();
  type Author =
    OptionalRelation['domain']['namespaces']['public']['models']['Post']['relations']['author'];
  expectTypeOf<Author['nullable']>().toEqualTypeOf<true>();
});
