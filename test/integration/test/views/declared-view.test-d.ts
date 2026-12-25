/**
 * The types `defineContract` infers for a view are written separately from those `contract emit` writes. This holds the two together for each thing a view may state in TypeScript.
 */
import type { Scalars } from '@internal/framework-components/runtime';
import type postgres from '@internal/postgres/runtime';
import type { ExtractFieldOutputTypes } from '@internal/sql-contract/types';
import { expectTypeOf, test } from 'vitest';
import type { contract as declared } from './fixtures/declared/contract';
import type { Contract as Emitted, Models } from './fixtures/declared/generated/contract';
import type { contract as withRelations } from './fixtures/declared-relations/contract';
import type { Contract as EmittedRelations } from './fixtures/declared-relations/generated/contract';

type Inferred = typeof declared;
type InferredRelations = typeof withRelations;

type NamespacesOf<C extends { readonly storage: { readonly namespaces: object } }> =
  C['storage']['namespaces'];
// The inferred type also has the type name of a native enum in `typeParams`, on a table too.
type TypeParams<Column> = Column extends { readonly typeParams: infer Params }
  ? Params extends { readonly typeName: string }
    ? 'absent'
    : Params
  : 'absent';
type ColumnFacts<View> = View extends { readonly columns: infer Columns }
  ? {
      [Name in keyof Columns]: {
        [Key in 'codecId' | 'nullable' | 'many']: Columns[Name] extends {
          readonly [K in Key]: infer Value;
        }
          ? Value
          : 'absent';
      } & { typeParams: TypeParams<Columns[Name]> };
    }
  : never;
type RelationFacts<Relations> = {
  [Name in keyof Relations]: {
    [Key in 'to' | 'cardinality' | 'nullable' | 'on' | 'through']: Relations[Name] extends {
      readonly [K in Key]: infer Value;
    }
      ? { [Member in keyof Value]: Value[Member] }
      : 'absent';
  };
};
type ModelsOf<C, Ns extends string> = C extends {
  readonly domain: { readonly namespaces: { readonly [N in Ns]: { readonly models: infer M } } };
}
  ? M
  : never;

declare const inferredDb: ReturnType<typeof postgres<Inferred>>;
declare const emittedDb: ReturnType<typeof postgres<Emitted>>;

test('a view has the same columns, keys and policy', () => {
  type View = NamespacesOf<Inferred>['public']['entries']['view'];
  type EmittedView = NamespacesOf<Emitted>['public']['entries']['view'];
  expectTypeOf<keyof View>().toEqualTypeOf<keyof EmittedView>();
  expectTypeOf<ColumnFacts<View['customer_totals']>>().toEqualTypeOf<
    ColumnFacts<EmittedView['customer_totals']>
  >();
  expectTypeOf<View['customer_totals']['control']>().toEqualTypeOf<
    EmittedView['customer_totals']['control']
  >();
  expectTypeOf<EmittedView['customer_totals']['uniqueKeys']>().toExtend<
    View['customer_totals']['uniqueKeys']
  >();
  expectTypeOf<View['customer_totals']['uniqueKeys'][number]['columns'][number]>().toEqualTypeOf<
    EmittedView['customer_totals']['uniqueKeys'][number]['columns'][number]
  >();
});

test('a view with the policy observed, in a schema of its own', () => {
  type View = NamespacesOf<InferredRelations>['reports']['entries']['view']['yearly'];
  type EmittedView = NamespacesOf<EmittedRelations>['reports']['entries']['view']['yearly'];
  expectTypeOf<View['control']>().toEqualTypeOf<'observed'>();
  expectTypeOf<View['control']>().toEqualTypeOf<EmittedView['control']>();
  expectTypeOf<EmittedView['uniqueKeys']>().toExtend<View['uniqueKeys']>();
  expectTypeOf<ColumnFacts<View>>().toEqualTypeOf<ColumnFacts<EmittedView>>();
});

test('the models have the same storage and relations', () => {
  type Storage = ModelsOf<Inferred, 'public'>['Totals']['storage'];
  type EmittedStorage = ModelsOf<Emitted, 'public'>['Totals']['storage'];
  expectTypeOf<Storage>().toExtend<EmittedStorage>();
  expectTypeOf<EmittedStorage>().toExtend<Storage>();
  type Related = ModelsOf<InferredRelations, 'public'>;
  type EmittedRelated = ModelsOf<EmittedRelations, 'public'>;
  expectTypeOf<RelationFacts<Related['Customer']['relations']>>().toEqualTypeOf<
    RelationFacts<EmittedRelated['Customer']['relations']>
  >();
  expectTypeOf<RelationFacts<Related['Totals']['relations']>>().toEqualTypeOf<
    RelationFacts<EmittedRelated['Totals']['relations']>
  >();
});

test('a row has the same type, enums, lists and an optional relation included', () => {
  expectTypeOf<ExtractFieldOutputTypes<Inferred>['public']['Totals']>().toExtend<
    Scalars<Models.public_Totals>
  >();
  const inferred = inferredDb.orm.public.Totals.include('customer').first();
  const emitted = emittedDb.orm.public.Totals.include('customer').first();
  type Row = Awaited<typeof inferred>;
  expectTypeOf<Row>().toEqualTypeOf<Awaited<typeof emitted>>();
  expectTypeOf<NonNullable<Row>['region']>().toEqualTypeOf<'north' | 'south'>();
  expectTypeOf<NonNullable<Row>['lastState']>().toEqualTypeOf<'open' | 'paid' | null>();
  expectTypeOf<NonNullable<Row>['customer']>().toBeNullable();
});

test('a unique key of the view is a criterion, on one field and on two', () => {
  inferredDb.orm.public.Totals.whereUnique({ customerId: 1 });
  inferredDb.orm.public.Totals.whereUnique({ customerId: 1, region: 'north' });
  // @ts-expect-error `orders` is not a unique key
  inferredDb.orm.public.Totals.whereUnique({ orders: 1n });
});

test('neither client writes to the view', () => {
  // @ts-expect-error nothing writes to a view
  inferredDb.orm.public.Totals.create({});
  // @ts-expect-error nothing writes to a view
  inferredDb.sql.public.customer_totals.insert([]);
  // @ts-expect-error nor through a relation
  inferredDb.orm.public.Customer.create({ id: 1, region: 'north', totals: {} });
});
