import { UNBOUND_NAMESPACE_ID } from '@internal/contract/types';
import { AsyncIterableResult } from '@internal/framework-components/runtime';
import type {
  AnyMongoTypeMaps,
  MongoContract,
  MongoContractWithTypeMaps,
} from '@internal/mongo-contract';
import type * as MongoRuntime from '@internal/mongo-runtime';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  driverConnect: vi.fn(),
  query: vi.fn(),
  mongoOrm: vi.fn(),
}));

vi.mock('@internal/driver-mongo/runtime', () => ({
  default: { id: 'driver', create: () => ({ connect: mocks.driverConnect, close: vi.fn() }) },
}));
vi.mock('@internal/mongo-runtime', async (importOriginal) => ({
  ...(await importOriginal<typeof MongoRuntime>()),
  createMongoExecutionStack: () => ({
    adapter: { create: () => ({}) },
    driver: { create: () => ({ connect: mocks.driverConnect, close: vi.fn() }) },
  }),
  createMongoExecutionContext: ({ contract }: { contract: unknown }) => ({ contract }),
  createMongoRuntime: () => ({ query: mocks.query, close: vi.fn() }),
}));
vi.mock('@internal/family-mongo/ir', () => ({
  MongoContractSerializer: class {
    deserializeContract(contract: unknown) {
      return contract;
    }
  },
}));
vi.mock('@internal/mongo-orm', () => ({ mongoOrm: mocks.mongoOrm, mongoRaw: vi.fn() }));
vi.mock('@internal/mongo-query-builder', () => ({ mongoQuery: vi.fn() }));

import mongo from '../src/runtime/mongo';

const contract = {
  roots: {},
  models: {},
  domain: { namespaces: { [UNBOUND_NAMESPACE_ID]: { models: {} } } },
} as unknown as MongoContractWithTypeMaps<MongoContract, AnyMongoTypeMaps>;

describe('the rows of db.orm', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.driverConnect.mockResolvedValue(undefined);
    mocks.query.mockImplementation(() => {
      const rows = [{ id: 1 }, { id: 2 }];
      return new AsyncIterableResult(
        (async function* () {
          yield* rows;
        })(),
      );
    });
  });

  function setupRows() {
    mongo({ contract, url: 'mongodb://localhost:27017/mydb' });
    const executor: { query(plan: unknown): AsyncIterableResult<{ id: number }> } =
      mocks.mongoOrm.mock.calls[0]?.[0].runtime;
    return { query: mocks.query, rows: () => executor.query({ id: 'plan' }) };
  }

  it('connect and send on the first read, once', async () => {
    const { query, rows } = setupRows();

    const awaited = rows();
    const looped = rows()[Symbol.asyncIterator]();
    expect([mocks.driverConnect.mock.calls.length, query.mock.calls.length]).toEqual([0, 0]);

    expect(await awaited).toEqual([{ id: 1 }, { id: 2 }]);
    expect(await Promise.all([looped.next(), looped.next(), looped.next()])).toEqual([
      { done: false, value: { id: 1 } },
      { done: false, value: { id: 2 } },
      { done: true, value: undefined },
    ]);
    expect([mocks.driverConnect.mock.calls.length, query.mock.calls.length]).toEqual([1, 2]);
  });

  it('reject when the client cannot connect, and are done after it', async () => {
    mocks.driverConnect.mockRejectedValue(new Error('no server'));
    const { query, rows } = setupRows();
    const looped = rows()[Symbol.asyncIterator]();

    await expect(rows().toArray()).rejects.toThrow('no server');
    await expect(looped.next()).rejects.toThrow('no server');
    expect(await looped.next()).toEqual({ done: true, value: undefined });
    expect(query).not.toHaveBeenCalled();
  });

  it('connect to nothing when a loop is stopped before the first read', async () => {
    const { rows } = setupRows();
    const looped = rows()[Symbol.asyncIterator]();

    await looped.return?.();

    expect(await looped.next()).toEqual({ done: true, value: undefined });
    expect(mocks.driverConnect).not.toHaveBeenCalled();
  });
});
