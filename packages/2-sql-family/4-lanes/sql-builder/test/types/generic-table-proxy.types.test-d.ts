import { expectTypeOf, test } from 'vitest';
import type {
  Db,
  DeleteQuery,
  Namespace,
  TableProxy,
  TableProxyContract,
} from '../../src/exports/types';
import type { Contract } from '../fixtures/generated/contract';

/** The type of a value parsed from JSON, such as a request body. */
type Untyped = ReturnType<typeof JSON.parse>;

declare const db: Db<Contract>;
declare const untyped: Db<Untyped>;
declare const body: Untyped;

type Articles = TableProxy<Contract, 'public', 'articles'>;

test('code generic over the contract writes to a table it looks up', () => {
  function clear<
    C extends TableProxyContract,
    Ns extends keyof Db<C> & string,
    Name extends keyof Db<C>[Ns] & string,
  >(client: Db<C>, namespace: Ns, name: Name) {
    const table: TableProxy<C, Ns, Name> = client[namespace][name];
    const query = table.delete();
    query.build();
    table.insert([]).build();
    table.insert([{} as never]).build();
    table.insert([body]).build();
    table.insert(body);
    table.update({} as never).build();
    table.update(body).build();
    table.update(() => ({})).build();
    table.update((_fields, _fns) => ({}) as never).build();
    table.as('other').delete();
    client[namespace][name].delete();
    const again: ReturnType<TableProxy<C, Ns, Name>['delete']> = query;
    return again;
  }
  expectTypeOf(clear).toBeFunction();
});

test('code generic over the contract passes on the values of a write', () => {
  function write<
    C extends TableProxyContract,
    Ns extends keyof Db<C> & string,
    Name extends keyof Db<C>[Ns] & string,
  >(
    table: TableProxy<C, Ns, Name>,
    rows: Parameters<TableProxy<C, Ns, Name>['insert']>[0],
    set: Parameters<TableProxy<C, Ns, Name>['update']>[0],
  ) {
    table.insert(rows);
    table.update(set);
    return table;
  }
  expectTypeOf(write).toBeFunction();
});

test('code generic over the contract wraps a table', () => {
  function logged<
    C extends TableProxyContract,
    Ns extends keyof Db<C> & string,
    Name extends keyof Db<C>[Ns] & string,
  >(table: TableProxy<C, Ns, Name>): TableProxy<C, Ns, Name> {
    return {
      ...table,
      insert: (rows) => table.insert(rows),
      delete: () => table.delete(),
    };
  }
  expectTypeOf(logged).toBeFunction();
});

test('a class generic over the contract implements writes of a table', () => {
  type Writes<
    C extends TableProxyContract,
    Ns extends keyof Db<C> & string,
    Name extends keyof Db<C>[Ns] & string,
  > = Pick<TableProxy<C, Ns, Name>, 'insert' | 'delete'>;

  class Recorder<
    C extends TableProxyContract,
    Ns extends keyof Db<C> & string,
    Name extends keyof Db<C>[Ns] & string,
  > implements Writes<C, Ns, Name>
  {
    constructor(readonly table: TableProxy<C, Ns, Name>) {}
    insert(rows: Parameters<TableProxy<C, Ns, Name>['insert']>[0]) {
      return this.table.insert(rows);
    }
    delete() {
      return this.table.delete();
    }
  }
  expectTypeOf<Recorder<Contract, 'public', 'articles'>['delete']>().toBeFunction();
});

test('code generic over the table writes to it', () => {
  function reset<Name extends keyof Db<Contract>['public'] & string>(
    namespace: Namespace<Contract, 'public'>,
    name: Name,
    rows: Parameters<TableProxy<Contract, 'public', Name>['insert']>[0],
  ) {
    const table: TableProxy<Contract, 'public', Name> = namespace[name];
    table.delete().build();
    return table.insert(rows);
  }
  expectTypeOf(reset).toBeFunction();
  const either = (table: Db<Contract>['public'][keyof Db<Contract>['public']]) => table.delete();
  expectTypeOf(either).toBeFunction();
});

test('a write is passed on, bound, picked and overridden', () => {
  const call = (
    insert: Articles['insert'],
    update: Articles['update'],
    remove: Articles['delete'],
  ) => [insert([]), update({}), remove()];
  expectTypeOf(call).toBeFunction();
  const { articles } = db.public;
  const { delete: detached } = articles;
  detached();
  articles.insert.bind(articles)([]);
  const picked: Pick<Articles, 'insert' | 'update' | 'delete'> = articles;
  picked.insert([]);
  picked.update({});
  picked.delete();
  const removable = (table: { delete(): { build(): unknown } }) => table.delete();
  removable(articles);
  const double: Partial<Articles> = {
    delete() {
      return articles.delete();
    },
    insert: (rows) => articles.insert(rows),
  };
  double.delete?.();
  interface Wrapped extends Articles {
    readonly extra: 1;
    delete(): ReturnType<Articles['delete']>;
  }
  expectTypeOf<Wrapped['extra']>().toEqualTypeOf<1>();
  expectTypeOf<ReturnType<Articles['delete']>>().toExtend<DeleteQuery<Untyped, Untyped, Untyped>>();
});

test('a client whose contract is any writes', () => {
  untyped['public']!['articles']!.delete();
  untyped['public']!['articles']!.insert([{ id: 1 }]);
  untyped['public']!['articles']!.update({ id: 1 });
});
