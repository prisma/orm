import type { MongoAdapter } from '@internal/mongo-lowering';
import { isDriverErrorOf } from '@internal/mongo-query-ast/driver-errors';
import {
  FindOneAndUpdateCommand,
  MongoFieldFilter,
  type MongoQueryExecutor,
  type MongoQueryPlan,
} from '@internal/mongo-query-ast/execution';
import { FindOneAndUpdateWireCommand } from '@internal/mongo-wire';
import { describe, expect, it } from 'vitest';
import type { MongoMiddleware } from '../src/mongo-middleware';
import { createMongoRuntime } from '../src/mongo-runtime';
import { createMockDriver, createPlan, makeExecution } from './mongo-middleware-fixtures';

const fail = async (error: Error) => {
  throw error;
};

function runtimeOver(
  driver: ReturnType<typeof createMockDriver>,
  middleware: readonly MongoMiddleware[] = [],
) {
  const command = new FindOneAndUpdateWireCommand('users', {}, { $set: { a: 1 } }, true);
  return createMongoRuntime({ ...makeExecution({} as MongoAdapter, command), driver, middleware });
}

describe('an error of a findOneAndUpdate', () => {
  it('is recorded for the plan whose command the driver refused', async () => {
    const failure = new Error('refused');
    const refusing = {
      ...createMockDriver(),
      execute: () => ({ [Symbol.asyncIterator]: () => ({ next: () => fail(failure) }) }),
    } as ReturnType<typeof createMockDriver>;
    const plan = createPlan();
    await expect(runtimeOver(refusing).query(plan).toArray()).rejects.toBe(failure);
    expect(isDriverErrorOf(failure, plan)).toBe(true);
    expect(isDriverErrorOf(failure, createPlan())).toBe(false);
  });

  it.each<[string, (tx: MongoQueryExecutor) => MongoQueryExecutor]>([
    ['a plan sent on tx', (tx) => tx],
    [
      'a plan sent on an executor that wraps tx',
      (tx) => ({ query: (plan) => tx.query(plan), execute: (plan) => tx.execute(plan) }),
    ],
  ])('is not recorded in a transaction, for %s', async (_, executorOver) => {
    const failure = new Error('refused');
    const refusing = {
      ...createMockDriver(),
      beginTransaction: async () => ({
        execute: () => ({ [Symbol.asyncIterator]: () => ({ next: () => fail(failure) }) }),
        commit: async () => undefined,
        rollback: async () => undefined,
      }),
    } as ReturnType<typeof createMockDriver>;
    const filter = MongoFieldFilter.eq('email', 'a');
    const command = new FindOneAndUpdateCommand('users', filter, { $set: { a: 1 } }, true);
    const plan: MongoQueryPlan = { ...createPlan(), command };

    await expect(
      runtimeOver(refusing).transaction((tx) => executorOver(tx).query(plan).toArray()),
    ).rejects.toBe(failure);

    expect(isDriverErrorOf(failure, plan)).toBe(false);
  });

  it.each(['onRow', 'activityEnded'] as const)(
    'is not recorded when %s throws it',
    async (hook) => {
      const failure = new Error('audit');
      const plan = createPlan();
      const runtime = runtimeOver(createMockDriver([{ _id: 1 }]), [
        { name: 'failing', familyId: 'mongo', [hook]: () => fail(failure) },
      ]);
      await expect(runtime.query(plan).toArray()).rejects.toBe(failure);
      expect(isDriverErrorOf(failure, plan)).toBe(false);
    },
  );
});
