import type { MongoAdapter } from '@internal/mongo-lowering';
import { isDriverErrorOf } from '@internal/mongo-query-ast/driver-errors';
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
