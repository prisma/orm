import { AsyncIterableResult, runtimeError } from '@internal/framework-components/runtime';
import { mongoInTransaction } from '@internal/mongo-query-ast/document-reads';
import type { MongoQueryExecutor, MongoQueryPlan } from '@internal/mongo-query-ast/execution';
import { structuredError } from '@internal/utils/structured-error';
import { describe, expect, it } from 'vitest';
import { createMongoCollection } from '../src/collection';
import { collectionContext } from './collection-context';
import type { Contract } from './fixtures/stored-names-contract';
import storedNamesContractJson from './fixtures/stored-names-contract.json';

const contract = storedNamesContractJson as unknown as Contract;

type Response = readonly unknown[] | Error;

function executorReturning(...responses: Response[]): MongoQueryExecutor {
  let index = 0;
  return {
    query<Row>(_plan: MongoQueryPlan<Row>): AsyncIterableResult<Row> {
      const response = responses[index++] ?? [];
      async function* rows(): AsyncGenerator<Row> {
        if (response instanceof Error) throw response;
        yield* response as Row[];
      }
      return new AsyncIterableResult(rows());
    },
    execute: async () => ({ affectedRows: 0 }),
  };
}

function users(...responses: Response[]) {
  return createMongoCollection(
    collectionContext(contract, executorReturning(...responses)),
    'User',
  ).where({ id: 'u1' });
}

function decodeFailed(): Error {
  const cause = new Error('refused');
  const error = runtimeError('RUNTIME.DECODE_FAILED', 'Cannot read it.', { path: 'email' });
  error.cause = cause;
  return error;
}

describe('a read whose select leaves out the id', () => {
  const document = { _id: 'u1', display_name: 'Ada' };

  it('drops the _id that the database returned to name the document', async () => {
    expect(await users([document]).select('displayName').all()).toEqual([{ displayName: 'Ada' }]);
    expect(await users([document]).select('displayName').first()).toEqual({ displayName: 'Ada' });
  });

  it('drops it from the rows of a prepared read', async () => {
    const read = users().select('displayName').prepared.all();
    const { query } = executorReturning([document]);
    expect(await read.consume(query(read.plan))).toEqual([{ displayName: 'Ada' }]);
  });

  it('keeps it when the id is selected', async () => {
    expect(await users([document]).select('id', 'displayName').all()).toEqual([
      { id: 'u1', displayName: 'Ada' },
    ]);
  });
});

describe('updateAll()', () => {
  it('says that the write waits for the commit when its executor belongs to a transaction', async () => {
    const executor = Object.assign(executorReturning([{ _id: 'u1' }], [], decodeFailed()), {
      [mongoInTransaction]: true,
    });
    const collection = createMongoCollection(collectionContext(contract, executor), 'User');
    await expect(
      collection.where({ id: 'u1' }).updateAll({ displayName: 'Eve' }).toArray(),
    ).rejects.toMatchObject({ details: { path: 'email', write: 'in-transaction' } });
  });

  it('returns an error the caller throws into the iterator as it is', async () => {
    const document = { _id: 'u1', display_name: 'Eve' };
    const rows = users([{ _id: 'u1' }], [], [document, document])
      .updateAll({ displayName: 'Eve' })
      [Symbol.asyncIterator]();
    await rows.next();
    const error = decodeFailed();
    const failure = await rows.throw?.(error).catch((thrown: unknown) => thrown);
    expect(failure).toBe(error);
  });

  it('says that the write was applied when a document it changed cannot be read', async () => {
    const failure = decodeFailed();
    await expect(
      users([{ _id: 'u1' }], [], failure)
        .updateAll({ displayName: 'Eve' })
        .toArray(),
    ).rejects.toMatchObject({
      code: 'RUNTIME.DECODE_FAILED',
      message:
        'Cannot read it. The write was applied before its result was read, so do not repeat it.',
      details: { path: 'email', write: 'applied' },
      cause: failure,
    });
  });

  it('says so when sending the read fails with an error of ours', async () => {
    const closed = structuredError('DRIVER.NOT_CONNECTED', 'Runtime is closed', { fix: 'Wait.' });
    await expect(
      users([{ _id: 'u1' }], [], closed)
        .updateAll({ displayName: 'Eve' })
        .toArray(),
    ).rejects.toMatchObject({
      code: 'DRIVER.NOT_CONNECTED',
      message:
        'Runtime is closed. The write was applied before its result was read, so do not repeat it.',
      fix: 'Wait.',
      details: { write: 'applied' },
      cause: closed,
    });
  });

  it('sends nothing when the client lacks the codec of a field it reads back', async () => {
    const sent: MongoQueryPlan[] = [];
    const executor: MongoQueryExecutor = {
      query<Row>(plan: MongoQueryPlan<Row>): AsyncIterableResult<Row> {
        sent.push(plan);
        return new AsyncIterableResult((async function* (): AsyncGenerator<Row> {})());
      },
      execute: async () => ({ affectedRows: 0 }),
    };
    const { context } = collectionContext(contract, executor);
    const codecs = { ...context.codecs, has: (id: string) => id !== 'mongo/objectId@1' };
    const collection = createMongoCollection(
      { context: { ...context, codecs }, runtime: executor },
      'User',
    ).where({ displayName: 'Ada' });
    await expect(collection.updateAll({ displayName: 'Eve' }).toArray()).rejects.toMatchObject({
      code: 'RUNTIME.CODEC_DESCRIPTOR_MISSING',
      details: { codecId: 'mongo/objectId@1', collection: 'users', path: '_id' },
    });
    expect(sent).toEqual([]);
  });

  it('passes an error of the driver through unchanged', async () => {
    const lost = new Error('connection lost');
    await expect(
      users([{ _id: 'u1' }], [], lost)
        .updateAll({ displayName: 'Eve' })
        .toArray(),
    ).rejects.toBe(lost);
  });
});

describe('deleteAll()', () => {
  it('says that nothing was deleted when a document cannot be read, and names deleteAndCount', async () => {
    const error: unknown = await users(decodeFailed())
      .deleteAll()
      .toArray()
      .then(undefined, (reason: unknown) => reason);
    expect(error).toMatchObject({
      code: 'RUNTIME.DECODE_FAILED',
      message:
        'Cannot read it. Nothing was deleted: deleteAll reads the documents first, to return them. deleteAndCount deletes without reading them.',
    });
    expect(error).toHaveProperty('details', { path: 'email' });
  });
});
