import { expectTypeOf, test } from 'vitest';
import type { Contract } from '../../../../2-mongo-family/1-foundation/mongo-contract/test/fixtures/orm-contract';
import type { MongoClient, MongoTransactionContext } from '../src/exports/runtime';

type Client = MongoClient<Contract>;
type Tx = MongoTransactionContext<Contract>;

declare const db: Client;
declare function takesTransaction(tx: Tx): Promise<void>;

test('each query member of a transaction has the type it has on the client', () => {
  expectTypeOf<Tx['orm']>().toEqualTypeOf<Client['orm']>();
  expectTypeOf<Tx['mql']>().toEqualTypeOf<Client['mql']>();
  expectTypeOf<Tx['raw']>().toEqualTypeOf<Client['raw']>();
  expectTypeOf<Tx['enums']>().toEqualTypeOf<Client['enums']>();
  expectTypeOf<Tx['prepare']>().toEqualTypeOf<Client['prepare']>();
  expectTypeOf<Tx['query']>().toEqualTypeOf<Client['query']>();
  expectTypeOf<Tx['execute']>().toEqualTypeOf<Client['execute']>();
  expectTypeOf<Tx['invalidated']>().toEqualTypeOf<boolean>();
});

test('a transaction has no transaction, lifecycle members or runtime', () => {
  expectTypeOf<
    Extract<keyof Tx, 'transaction' | 'close' | 'connect' | 'runtime' | typeof Symbol.asyncDispose>
  >().toBeNever();
});

test('db.transaction passes a MongoTransactionContext and resolves with the result of the callback', () => {
  const result = db.transaction(async (tx) => {
    expectTypeOf(tx).toEqualTypeOf<Tx>();
    await takesTransaction(tx);
    return 1;
  });
  expectTypeOf(result).toEqualTypeOf<Promise<number>>();
});

test('the client is not accepted as a MongoTransactionContext', () => {
  // @ts-expect-error -- db runs statements outside a transaction
  void takesTransaction(db);
});

test('db.transaction takes no options', () => {
  // @ts-expect-error -- there is no second parameter
  void db.transaction(async () => 1, { timeout: 1000 });
});
