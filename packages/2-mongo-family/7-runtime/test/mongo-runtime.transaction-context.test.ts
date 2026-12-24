import type { MongoDriver } from '@internal/mongo-lowering';
import {
  AggregateCommand,
  MongoFieldFilter,
  MongoMatchStage,
  UpdateManyCommand,
} from '@internal/mongo-query-ast/execution';
import { describe, expect, it } from 'vitest';
import {
  isReadCommand,
  type MongoRuntimeTransactionContext,
} from '../src/mongo-transaction-context';
import { baseMeta, createMockDriver } from './mongo-middleware-fixtures';
import { preparedRuntime } from './prepare-fixtures';

const transactionClosed = { code: 'RUNTIME.TRANSACTION_CLOSED' };

async function setUp() {
  const sent: string[] = [];
  const driver: MongoDriver = {
    ...createMockDriver(),
    beginTransaction: async () => ({
      execute: async function* <Row>(command: { readonly kind: string }) {
        sent.push(command.kind);
        if (command.kind === 'updateMany') yield { matchedCount: 1, modifiedCount: 1 } as Row;
        else yield* [{ _id: 1 }, { _id: 2 }] as Row[];
      },
      commit: async () => undefined,
      rollback: async () => undefined,
    }),
  };
  const { runtime } = preparedRuntime({ driver });
  const read = await runtime.prepare({ email: 'test/string@1' }, (p) => ({
    collection: 'users',
    command: new AggregateCommand('users', [
      new MongoMatchStage(MongoFieldFilter.eq('email', p.email)),
    ]),
    meta: baseMeta,
  }));
  const write = await runtime.prepare({ email: 'test/string@1' }, (p) => ({
    collection: 'users',
    command: new UpdateManyCommand('users', MongoFieldFilter.eq('email', p.email), {
      $set: { seen: true },
    }),
    meta: baseMeta,
  }));
  return { runtime, sent, read, write };
}

const params = { email: 'a' };

describe('the context of a MongoDB transaction', () => {
  it('says whether the transaction has ended', async () => {
    const { runtime } = await setUp();
    let context: MongoRuntimeTransactionContext | undefined;
    await runtime.transaction(async (tx) => {
      context = tx;
      expect(tx.invalidated).toBe(false);
    });

    expect(context?.invalidated).toBe(true);
  });

  it('runs prepared statements in the transaction', async () => {
    const { runtime, sent, read, write } = await setUp();

    const results = await runtime.transaction(async (tx) => [
      await read.query(tx, params).toArray(),
      await write.query(tx, params).toArray(),
      await write.execute(tx, params),
    ]);

    expect(results).toEqual([
      [{ _id: 1 }, { _id: 2 }],
      [{ matchedCount: 1, modifiedCount: 1 }],
      { affectedRows: 1 },
    ]);
    expect(sent).toEqual(['aggregate', 'updateMany', 'updateMany']);
  });

  it('says of a write whose result cannot be read that it waits for the commit, and can still commit', async () => {
    const { runtime } = await setUp();
    const plan = {
      collection: 'users',
      command: new UpdateManyCommand('users', MongoFieldFilter.eq('email', 'a'), {
        $set: { seen: true },
      }),
      meta: baseMeta,
      resultShape: {
        kind: 'document',
        fields: { email: { kind: 'leaf', codecId: 'test/string@1', nullable: false } },
      },
    } as const;

    const failure = await runtime.transaction((tx) =>
      tx
        .query(plan)
        .toArray()
        .catch((error: unknown) => error),
    );

    expect(failure).toMatchObject({
      code: 'RUNTIME.DECODE_FAILED',
      details: { reason: 'missing-value', path: 'email', write: 'in-transaction' },
    });
  });

  it('refuses statements, and further rows of a read, after the end', async () => {
    const { runtime, sent, read, write } = await setUp();
    const { tx, rows } = await runtime.transaction(async (tx) => {
      const rows = read.query(tx, params)[Symbol.asyncIterator]();
      await rows.next();
      return { tx, rows };
    });

    await expect(rows.next()).rejects.toMatchObject(transactionClosed);
    await expect(read.query(tx, params).toArray()).rejects.toMatchObject(transactionClosed);
    await expect(write.query(tx, params).toArray()).rejects.toMatchObject(transactionClosed);
    await expect(write.execute(tx, params)).rejects.toMatchObject(transactionClosed);
    expect(sent).toEqual(['aggregate']);
  });
});

describe('isReadCommand', () => {
  it.each(['aggregate', 'rawAggregate'] as const)('is true for %s', (kind) => {
    expect(isReadCommand(kind)).toBe(true);
  });

  it.each([
    'insertOne',
    'insertMany',
    'updateOne',
    'updateMany',
    'deleteOne',
    'deleteMany',
    'findOneAndUpdate',
    'findOneAndDelete',
    'rawInsertOne',
    'rawInsertMany',
    'rawUpdateOne',
    'rawUpdateMany',
    'rawDeleteOne',
    'rawDeleteMany',
    'rawFindOneAndUpdate',
    'rawFindOneAndDelete',
  ] as const)('is false for %s', (kind) => {
    expect(isReadCommand(kind)).toBe(false);
  });
});
