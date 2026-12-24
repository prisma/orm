import { expectTypeOf, test } from 'vitest';
import type { MongoRuntime, MongoRuntimeTransactionContext } from '../src/exports';

declare const runtime: MongoRuntime;

test('transaction() resolves with the type of the callback`s result', () => {
  expectTypeOf(runtime.transaction(async () => 1)).toEqualTypeOf<Promise<number>>();
});

test('transaction() takes no options', () => {
  // @ts-expect-error a second argument is refused
  runtime.transaction(async () => 1, {});
});

test('the context has the query members of the runtime, and no transaction()', () => {
  expectTypeOf<Pick<MongoRuntimeTransactionContext, 'query' | 'execute'>>().toEqualTypeOf<
    Pick<MongoRuntime, 'query' | 'execute'>
  >();
  expectTypeOf<MongoRuntimeTransactionContext>().not.toHaveProperty('transaction');
});

test('a runtime is not accepted as a transaction context', () => {
  expectTypeOf<MongoRuntime>().not.toExtend<MongoRuntimeTransactionContext>();
});
