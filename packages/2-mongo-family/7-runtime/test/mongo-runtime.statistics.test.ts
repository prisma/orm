import {
  DeleteManyWireCommand,
  DeleteOneWireCommand,
  UpdateManyWireCommand,
  UpdateOneWireCommand,
} from '@internal/mongo-wire';
import { describe, expect, it } from 'vitest';
import { createMongoRuntime } from '../src/mongo-runtime';
import {
  createMockAdapter,
  createMockDriver,
  createPlan,
  makeExecution,
} from './mongo-middleware-fixtures';

describe('MongoRuntime statement statistics', () => {
  it('counts the document updateOne matched, though it did not change it', async () => {
    const adapter = createMockAdapter();
    const runtime = createMongoRuntime({
      ...makeExecution(
        adapter,
        new UpdateOneWireCommand('users', { id: 1 }, { $set: { active: true } }),
      ),
      driver: createMockDriver([{ matchedCount: 1, modifiedCount: 0 }]),
    });

    await expect(runtime.execute(createPlan())).resolves.toEqual({ affectedRows: 1 });
  });

  it('counts the documents updateMany matched, not those it changed', async () => {
    const adapter = createMockAdapter();
    const runtime = createMongoRuntime({
      ...makeExecution(adapter, new UpdateManyWireCommand('users', {}, { $set: { active: true } })),
      driver: createMockDriver([{ matchedCount: 6, modifiedCount: 4 }]),
    });

    await expect(runtime.execute(createPlan())).resolves.toEqual({ affectedRows: 6 });
  });

  it('counts the document an update inserted with upsert as one', async () => {
    const adapter = createMockAdapter();
    const runtime = createMongoRuntime({
      ...makeExecution(
        adapter,
        new UpdateOneWireCommand('users', { id: 1 }, { $set: { active: true } }, true),
      ),
      driver: createMockDriver([{ matchedCount: 0, modifiedCount: 0, upsertedCount: 1 }]),
    });

    await expect(runtime.execute(createPlan())).resolves.toEqual({ affectedRows: 1 });
  });

  it('maps deleteOne deletedCount to affectedRows', async () => {
    const adapter = createMockAdapter();
    const runtime = createMongoRuntime({
      ...makeExecution(adapter, new DeleteOneWireCommand('users', { id: 1 })),
      driver: createMockDriver([{ deletedCount: 1 }]),
    });

    await expect(runtime.execute(createPlan())).resolves.toEqual({ affectedRows: 1 });
  });

  it('maps delete deletedCount to affectedRows', async () => {
    const adapter = createMockAdapter();
    const runtime = createMongoRuntime({
      ...makeExecution(adapter, new DeleteManyWireCommand('users', {})),
      driver: createMockDriver([{ deletedCount: 3 }]),
    });

    await expect(runtime.execute(createPlan())).resolves.toEqual({ affectedRows: 3 });
  });

  it('rejects unsupported statistics commands without a default count', async () => {
    const adapter = createMockAdapter();
    const driver = createMockDriver([{ count: 5 }]);
    const runtime = createMongoRuntime({
      ...makeExecution(adapter),
      driver,
    });

    await expect(runtime.execute(createPlan())).rejects.toMatchObject({
      code: 'RUNTIME.MONGO_STATISTICS_UNSUPPORTED',
    });
  });

  it('rejects zero statistics results', async () => {
    const adapter = createMockAdapter();
    const runtime = createMongoRuntime({
      ...makeExecution(adapter, new DeleteOneWireCommand('users', { id: 1 })),
      driver: createMockDriver([]),
    });

    await expect(runtime.execute(createPlan())).rejects.toMatchObject({
      code: 'RUNTIME.MONGO_STATISTICS_RESULT_INVALID',
    });
  });

  it('rejects multiple statistics results', async () => {
    const adapter = createMockAdapter();
    const runtime = createMongoRuntime({
      ...makeExecution(
        adapter,
        new UpdateOneWireCommand('users', { id: 1 }, { $set: { active: true } }),
      ),
      driver: createMockDriver([{ matchedCount: 1 }, { matchedCount: 2 }]),
    });

    await expect(runtime.execute(createPlan())).rejects.toMatchObject({
      code: 'RUNTIME.MONGO_STATISTICS_RESULT_INVALID',
    });
  });

  it('rejects update statistics whose upsertedCount is not a number', async () => {
    const adapter = createMockAdapter();
    const runtime = createMongoRuntime({
      ...makeExecution(
        adapter,
        new UpdateManyWireCommand('users', { active: true }, { $set: { active: false } }),
      ),
      driver: createMockDriver([{ matchedCount: 0, upsertedCount: '1' }]),
    });

    await expect(runtime.execute(createPlan())).rejects.toMatchObject({
      code: 'RUNTIME.MONGO_STATISTICS_RESULT_INVALID',
      details: { countField: 'upsertedCount' },
    });
  });

  it('rejects update statistics without matchedCount', async () => {
    const adapter = createMockAdapter();
    const runtime = createMongoRuntime({
      ...makeExecution(adapter, new UpdateManyWireCommand('users', {}, { $set: { active: true } })),
      driver: createMockDriver([{ modifiedCount: 2 }]),
    });

    await expect(runtime.execute(createPlan())).rejects.toMatchObject({
      code: 'RUNTIME.MONGO_STATISTICS_RESULT_INVALID',
      details: { countField: 'matchedCount' },
    });
  });
});
