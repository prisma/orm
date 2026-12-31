import { AsyncIterableResult, runtimeError } from '@internal/framework-components/runtime';
import { rememberWriteResultFromDriver } from '@internal/mongo-query-ast/document-reads';
import type { MongoQueryExecutor, MongoQueryPlan } from '@internal/mongo-query-ast/execution';
import { describe, expect, it } from 'vitest';
import { createMongoCollection } from '../src/collection';
import { collectionContext } from './collection-context';
import type { Contract } from './fixtures/stored-names-contract';
import storedNamesContractJson from './fixtures/stored-names-contract.json';

const contract = storedNamesContractJson as unknown as Contract;

type Response = readonly unknown[] | Error;

/** Runs `updateAll` over an executor that gives `responses` in turn: to the read of the ids, the update, and the read of the updated documents. */
function updateAll(responses: readonly Response[], has: (codecId: string) => boolean) {
  const sent: MongoQueryPlan[] = [];
  const executor: MongoQueryExecutor = {
    query<Row>(plan: MongoQueryPlan<Row>): AsyncIterableResult<Row> {
      const response = responses[sent.push(plan) - 1] ?? [];
      async function* rows(): AsyncGenerator<Row> {
        if (response instanceof Error) throw response;
        yield* response as Row[];
      }
      return new AsyncIterableResult(rows());
    },
    execute: async () => ({ affectedRows: 0 }),
  };
  const { context } = collectionContext(contract, executor);
  const users = createMongoCollection(
    { context: { ...context, codecs: { ...context.codecs, has } }, runtime: executor },
    'User',
  );
  const rows = users.where({ id: 'u1' }).updateAll({ displayName: 'Eve' }).toArray();
  return { rows, sent };
}

describe('updateAll()', () => {
  const decodeFailed = () =>
    runtimeError('RUNTIME.DECODE_FAILED', 'Cannot read it.', { path: 'email' });

  it('says that the write was stored when an updated document cannot be decoded', async () => {
    const updated = { matchedCount: 1, modifiedCount: 1 };
    rememberWriteResultFromDriver(updated);
    const { rows } = updateAll([[{ _id: 'u1' }], [updated], decodeFailed()], () => true);
    await expect(rows).rejects.toMatchObject({
      code: 'RUNTIME.DECODE_FAILED',
      message: 'Cannot read it. The write took effect, so do not repeat it.',
      details: { path: 'email', write: 'applied' },
    });
  });

  it('says nothing about a write that was not sent', async () => {
    const failure = decodeFailed();
    await expect(updateAll([failure], () => true).rows).rejects.toBe(failure);
    const answered = [[{ _id: 'u1' }], [{ matchedCount: 1, modifiedCount: 1 }], failure];
    await expect(updateAll(answered, () => true).rows).rejects.toBe(failure);
  });

  it('sends nothing when the client lacks the codec of a field that it returns', async () => {
    const { rows, sent } = updateAll([], (codecId) => codecId !== 'mongo/objectId@1');
    await expect(rows).rejects.toMatchObject({
      code: 'RUNTIME.CODEC_DESCRIPTOR_MISSING',
      details: { codecId: 'mongo/objectId@1', collection: 'users', path: '_id' },
    });
    expect(sent).toEqual([]);
  });
});
