import { expectTypeOf, test } from 'vitest';
import type { Db, Namespace, TableProxy, TableProxyContract } from '../../src/exports/types';
import type { Contract } from '../fixtures/generated/contract';

declare const db: Db<Contract>;

test('the namespace facet exposes its tables as TableProxy keyed by namespace coordinate', () => {
  expectTypeOf(db.public.users).toEqualTypeOf<TableProxy<Contract, 'public', 'users'>>();
  expectTypeOf<Namespace<Contract, 'public'>['users']>().toEqualTypeOf<
    TableProxy<Contract, 'public', 'users'>
  >();
});

test('code generic over the contract can name the type of a table it looks up, and write to it', () => {
  function clear<
    C extends TableProxyContract,
    Ns extends keyof Db<C> & string,
    Name extends keyof Db<C>[Ns] & string,
  >(client: Db<C>, namespace: Ns, name: Name) {
    const table: TableProxy<C, Ns, Name> = client[namespace][name];
    table.delete();
    table.insert([{} as never]);
    table.update({} as never);
    table.update(() => ({}) as never);
    client[namespace][name].delete();
    return table;
  }
  expectTypeOf(clear).toBeFunction();
});

test('a write can be passed on as a function', () => {
  const pass = (write: typeof db.public.articles.delete) => write();
  expectTypeOf(pass).toBeFunction();
});
