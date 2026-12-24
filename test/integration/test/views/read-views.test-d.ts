import type { Contract as AnyContract } from '@internal/contract/types';
import type postgres from '@internal/postgres/runtime';
import type { SqlStorage } from '@internal/sql-contract/types';
import { all, Collection } from '@internal/sql-orm-client';
import type { ComputeColumnJsType } from '@internal/sql-relational-core/types';
import { expectTypeOf, test } from 'vitest';
import type { CodecTypes, Contract } from './fixtures/stock/generated/contract';

declare const db: ReturnType<typeof postgres<Contract>>;
const { Stock, Movement, StockMetadata, StockTotal } = db.orm.public;
const { stock, stock_metadata, stock_total } = db.sql.public;

/** Its type is `any`, as that of a parsed request body. */
declare const body: ReturnType<typeof JSON.parse>;

type RowsOf<Query extends { all(): PromiseLike<readonly unknown[]> }> = Awaited<
  ReturnType<Query['all']>
>[number];

test('a query over a view has the types of its columns', () => {
  const totals = StockTotal.where((total) => total.quantity.gt(1n))
    .orderBy((total) => total.average.desc())
    .select('place', 'quantity');
  expectTypeOf<RowsOf<typeof totals>>().toEqualTypeOf<{ place: string; quantity: bigint }>();
  // @ts-expect-error -- the view has no such field
  StockTotal.where({ missing: 1 });
  // @ts-expect-error -- the field is a string
  StockTotal.where((total) => total.place.eq(1));
  expectTypeOf(
    StockTotal.aggregate((aggregate) => ({ sum: aggregate.sum('quantity') })),
  ).not.toBeAny();
  // @ts-expect-error -- a text field has no sum
  StockTotal.aggregate((aggregate) => ({ sum: aggregate.sum('place') }));
});

test('a unique key the view states finds one row', () => {
  StockMetadata.whereUnique({ stockId: 'a' });
  // @ts-expect-error -- delivered is no unique key
  StockMetadata.whereUnique({ delivered: true });
  // @ts-expect-error -- the view states no unique key
  StockTotal.whereUnique({ stockId: 'a' });
});

test('relations are followed from both sides', () => {
  const stocks = Stock.select('id')
    .include('metadata', (metadata) => metadata.select('delivered'))
    .include('totals', (totals) => totals.select('place'));
  expectTypeOf<RowsOf<typeof stocks>>().toEqualTypeOf<{
    id: string;
    metadata: { delivered: boolean } | null;
    totals: { place: string }[];
  }>();
  const metadata = StockMetadata.select('stockId').include('stock');
  expectTypeOf<RowsOf<typeof metadata>>().toEqualTypeOf<{
    stockId: string;
    stock: { id: string; name: string } | null;
  }>();
  Stock.where((row) => row.metadata.some({ delivered: true }));
  StockTotal.where((total) => total.stock.some((row) => row.name.eq('Apples')));
});

test('a view has the methods extensions add for its fields', () => {
  StockMetadata.using.embedding_nearest([1, 2, 3]).select('stockId');
  expectTypeOf(StockTotal.using).not.toHaveProperty('embedding_nearest');
});

test('the ORM client offers no write on a view', () => {
  const data = { stockId: 'a', delivered: true };
  // @ts-expect-error -- a view is not written
  StockMetadata.create(data);
  // @ts-expect-error -- a view is not written
  StockMetadata.createAll([data]);
  // @ts-expect-error -- a view is not written
  StockMetadata.createAndCount([data]);
  // @ts-expect-error -- a view is not written
  StockMetadata.upsert({ create: data, update: data, conflictOn: ['stockId'] });
  const one = StockMetadata.where({ stockId: 'a' });
  // @ts-expect-error -- a view is not written
  one.updateFirst({ delivered: true });
  // @ts-expect-error -- a view is not written
  one.updateAll({ delivered: true });
  // @ts-expect-error -- a view is not written
  one.updateAndCount({ delivered: true });
  // @ts-expect-error -- a view is not written
  one.deleteFirst();
  // @ts-expect-error -- a view is not written
  one.deleteAll();
  // @ts-expect-error -- a view is not written
  one.deleteAndCount();
});

test('the ORM client refuses a write to a view whatever it is given', () => {
  // @ts-expect-error -- a view is not written
  StockMetadata.create(body);
  // @ts-expect-error -- a view is not written
  StockMetadata.createAll(body);
  // @ts-expect-error -- a view is not written
  StockMetadata.createAll([body]);
  // @ts-expect-error -- a view is not written
  StockMetadata.createAll([]);
  // @ts-expect-error -- a view is not written
  StockMetadata.createAndCount(body);
  // @ts-expect-error -- a view is not written
  StockMetadata.createAndCount([body]);
  // @ts-expect-error -- a view is not written
  StockMetadata.createAndCount([]);
  // @ts-expect-error -- a view is not written
  StockMetadata.upsert(body);
  // @ts-expect-error -- a view is not written
  StockMetadata.upsert({ create: body, update: body });
  // @ts-expect-error -- a view is not written
  StockMetadata.where({ stockId: 'a' }).updateFirst(body);
  // @ts-expect-error -- a view is not written
  StockMetadata.where({ stockId: 'a' }).updateAll(body);
  // @ts-expect-error -- a view is not written
  StockMetadata.where({ stockId: 'a' }).updateAndCount(body);
});

test('no write comes back after select, include, a fragment or in a collection class', () => {
  // @ts-expect-error -- a view is not written
  StockMetadata.select('stockId', 'delivered').create({ stockId: 'a', delivered: true });
  // @ts-expect-error -- a view is not written
  StockMetadata.where({ stockId: 'a' }).select('stockId').deleteAll();
  // @ts-expect-error -- a view is not written
  StockMetadata.include('stock').where({ stockId: 'a' }).deleteFirst();
  // @ts-expect-error -- a view is not written
  StockMetadata.fragment((metadata) => metadata.where({ stockId: 'a' }).deleteAndCount());

  class Metadata extends Collection<Contract, 'StockTotal'> {
    delivered() {
      // @ts-expect-error -- a view is not written
      this.where({ place: 'north' }).deleteAll();
      // @ts-expect-error -- a view is not written
      this.createAndCount([{ stockId: 'a', place: 'north', quantity: 1n }]);
      return this.where({ place: 'north' });
    }
  }
  expectTypeOf<ReturnType<Metadata['delivered']>['all']>().toBeFunction();
});

test('a relation to a view takes no nested write', () => {
  Stock.create({ id: 'a', name: 'Apples', movements: () => [] });
  Stock.where({ id: 'a' }).updateFirst({ movements: () => [] });
  // @ts-expect-error -- a view is not written
  Stock.create({ id: 'a', name: 'Apples', metadata: () => [] });
  // @ts-expect-error -- a view is not written
  Stock.where({ id: 'a' }).updateFirst({ totals: () => [] });
  // @ts-expect-error -- a view is not written
  Movement.where({ id: 1 }).updateFirst({ metadata: () => [] });
  const movement = { id: 1, quantity: 1, place: 'north' };
  Stock.create({ id: 'a', name: 'Apples', movements: (movements) => movements.create([movement]) });
  Stock.create({
    id: 'a',
    name: 'Apples',
    // @ts-expect-error -- a view is not written
    movements: (movements) => movements.create([{ ...movement, metadata: () => [] }]),
  });
});

test('a view and a table of two namespaces that share a name keep their fields and writes', () => {
  const { Place } = db.orm.archive;
  Place.create({ id: 1, note: 'closed' });
  Place.select('id').where({ id: 1 }).deleteAll();
  // @ts-expect-error -- a field of the view in the other namespace
  Place.where({ name: 'north' });
  db.orm.public.Place.where({ name: 'north' });
  // @ts-expect-error -- a view is not written
  db.orm.public.Place.where({ name: 'north' }).deleteAll();
});

test('code generic over the model or the contract still writes', () => {
  class Library<Model extends 'Stock' | 'Movement'> extends Collection<Contract, Model> {
    clear(): Promise<number> {
      return this.where(all()).deleteAndCount();
    }
  }
  expectTypeOf<Library<'Stock'>['clear']>().toEqualTypeOf<() => Promise<number>>();

  function clear<C extends AnyContract<SqlStorage>, Model extends string>(
    collection: Collection<C, Model>,
  ): Promise<number> {
    collection.createAll([{} as never]);
    collection.upsert({ create: {} as never, update: {} as never });
    return collection.where(all()).deleteAndCount();
  }
  expectTypeOf(clear).toBeFunction();
});

test('a write picked from a collection can still be called', () => {
  const writer: Pick<typeof Stock, 'create' | 'createAll' | 'createAndCount'> = Stock;
  writer.create({ id: 'a', name: 'Apples' });
  writer.createAll([{ id: 'a', name: 'Apples' }]);
  writer.createAndCount([{ id: 'a', name: 'Apples' }]);
});

test('a write passed on as a function can still be called', () => {
  const row = { id: 'a', name: 'Apples' };
  const seed = (
    create: typeof Stock.create,
    createAll: typeof Stock.createAll,
    createAndCount: typeof Stock.createAndCount,
    upsert: typeof Stock.upsert,
  ) => [create(row), createAll([row]), createAndCount([row]), upsert({ create: row, update: {} })];
  expectTypeOf(seed).toBeFunction();
});

test('the SQL query builder reads a view, and writes to none', () => {
  const plan = stock_total
    .as('total')
    .innerJoin(stock, (f, fns) => fns.eq(f.total.stock_id, f.stock.id))
    .select('name', 'quantity')
    .build();
  const rows = db.query(plan);
  expectTypeOf<Awaited<typeof rows>[number]>().toEqualTypeOf<{ name: string; quantity: bigint }>();
  stock.innerJoin(stock_metadata, (f, fns) => fns.eq(f.stock_metadata.stock_id, f.stock.id));
  expectTypeOf(stock_metadata.columns.delivered.codecId).toEqualTypeOf<'pg/bool@1'>();
  // @ts-expect-error -- a view is not written
  stock_metadata.insert([{ stock_id: 'a', delivered: true }]);
  // @ts-expect-error -- a view is not written
  stock_metadata.update({ delivered: true });
  // @ts-expect-error -- a view is not written
  stock_metadata.update((f) => ({ delivered: f.delivered }));
  // @ts-expect-error -- a view is not written
  stock_metadata.delete();
  // @ts-expect-error -- a view is not written
  stock_metadata.as('m').delete();
  // @ts-expect-error -- a view is not written
  stock_metadata.insert([]);
  // @ts-expect-error -- a view is not written
  stock_metadata.insert(body);
  // @ts-expect-error -- a view is not written
  stock_metadata.insert([body]);
  // @ts-expect-error -- a view is not written
  stock_metadata.update({});
  // @ts-expect-error -- a view is not written
  stock_metadata.update(body);
  // @ts-expect-error -- a view is not written
  stock_metadata.update(() => body);
  // @ts-expect-error -- a view is not written
  stock_metadata.as('m').insert([]);
  const either = db.sql.public['stock' as 'stock' | 'stock_metadata'];
  // @ts-expect-error -- it can be a view
  either.delete();
  expectTypeOf<keyof typeof stock_metadata.indexes>().toEqualTypeOf<never>();
  db.sql.archive.place.insert([{ id: 1, note: 'closed' }]);
});

test('a column of a table or a view has the type it has in each', () => {
  type ColumnOf<Source extends string, Column extends string> = ComputeColumnJsType<
    Contract,
    'public',
    Source,
    Column,
    CodecTypes
  >;
  expectTypeOf<ColumnOf<'stock' | 'stock_metadata', 'name'>>().toEqualTypeOf<string>();
  expectTypeOf<ColumnOf<'stock' | 'stock_metadata', 'delivered'>>().toEqualTypeOf<boolean>();
});
