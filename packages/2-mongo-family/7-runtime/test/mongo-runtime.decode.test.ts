import type { PlanMeta } from '@internal/contract/types';
import { type DataTypeValue, dataType, readJsonString } from '@internal/framework-components/codec';
import { mongoCodec, mongoCodecDescriptor } from '@internal/mongo-codec';
import type { MongoDriver, MongoLoweredDraft } from '@internal/mongo-lowering';
import type { MongoQueryPlan } from '@internal/mongo-query-ast/execution';
import type { AnyMongoWireCommand } from '@internal/mongo-wire';
import { describe, expect, it, vi } from 'vitest';
import {
  createMongoExecutionContext,
  createMongoExecutionStack,
  type MongoRuntimeAdapterInstance,
} from '../src/mongo-execution-stack';
import type { MongoMiddleware } from '../src/mongo-middleware';
import { createMongoRuntime } from '../src/mongo-runtime';
import { testContract } from './mongo-middleware-fixtures';

const textType = dataType('test/text', { read: (json) => readJsonString('test/text', json) });

const meta: PlanMeta = { target: 'mongo', targetFamily: 'mongo', storageHash: 'test', lane: 'orm' };

const adapterInstance = (kind: string) =>
  ({
    familyId: 'mongo',
    targetId: 'mongo',
    lower: vi.fn(),
    structuralLower: vi.fn(
      (plan: MongoQueryPlan): MongoLoweredDraft => ({
        kind: 'rawAggregate',
        collection: plan.collection,
        pipeline: [],
      }),
    ),
    resolveParams: vi.fn(
      async () => ({ kind, collection: 'users' }) as unknown as AnyMongoWireCommand,
    ),
  }) as unknown as MongoRuntimeAdapterInstance<'mongo'>;

function runtimeOver(
  driver: MongoDriver,
  commandKind = 'aggregate',
  middleware: readonly MongoMiddleware[] = [],
) {
  const stack = createMongoExecutionStack({
    target: {
      kind: 'target',
      id: 'test-target',
      familyId: 'mongo',
      targetId: 'mongo',
      version: '0.0.1',
      types: {
        codecTypes: {
          codecDescriptors: [
            mongoCodecDescriptor(
              mongoCodec({
                typeId: 'test/upper@1',
                fromWire: (wire: string) => wire.toUpperCase(),
                toWire: (value: string) => value,
                dataType: textType,
                fromDataTypeValue: (value: DataTypeValue<string>) => value.value,
              }),
              { traits: [] },
            ),
          ],
        },
      },
      create: () => ({ familyId: 'mongo', targetId: 'mongo' }),
    },
    adapter: {
      kind: 'adapter',
      id: 'test-adapter',
      familyId: 'mongo',
      targetId: 'mongo',
      version: '0.0.1',
      create: () => adapterInstance(commandKind),
    },
  });
  const context = createMongoExecutionContext({ contract: testContract, stack });
  return createMongoRuntime({ context, adapter: stack.adapter.create(stack), driver, middleware });
}

function driverYielding(rows: readonly Record<string, unknown>[]): MongoDriver {
  return {
    execute: vi.fn(async function* <Row>() {
      for (const row of rows) yield row as Row;
    }),
    close: vi.fn(async () => {}),
  } as unknown as MongoDriver;
}

function planReading(codecId: string): MongoQueryPlan {
  return {
    collection: 'users',
    command: { kind: 'find', filter: {} },
    meta,
    resultShape: {
      kind: 'document',
      fields: { name: { kind: 'leaf', codecId, nullable: false } },
    },
  } as unknown as MongoQueryPlan;
}

describe('MongoRuntime', () => {
  it('decodes each row through the plan result shape', async () => {
    const runtime = runtimeOver(driverYielding([{ name: 'alice' }]));
    const rows = await runtime
      .query({
        collection: 'users',
        command: { kind: 'find', filter: {} },
        meta,
        resultShape: {
          kind: 'document',
          fields: { name: { kind: 'leaf', codecId: 'test/upper@1', nullable: false } },
        },
      } as unknown as MongoQueryPlan)
      .toArray();
    expect(rows).toEqual([{ name: 'ALICE' }]);
  });

  it('refuses a plan whose codec it does not have before it sends the command', async () => {
    const driver = driverYielding([{ name: 'alice' }]);
    await expect(
      runtimeOver(driver, 'insertOne').query(planReading('no/such@1')).toArray(),
    ).rejects.toMatchObject({ code: 'RUNTIME.CODEC_DESCRIPTOR_MISSING' });
    expect(driver.execute).not.toHaveBeenCalled();
  });

  describe('when a document cannot be decoded', () => {
    const failureOf = (kind: string, middleware: readonly MongoMiddleware[] = []) =>
      runtimeOver(driverYielding([{ _id: 1 }]), kind, middleware)
        .query(planReading('test/upper@1'))
        .toArray()
        .then(
          () => expect.unreachable('the query fails'),
          (error: { message: string; details: object; nextActions: { label: string }[] }) => error,
        );
    const stored = 'The write took effect, so do not repeat it.';

    it.each(['insertOne', 'insertMany', 'findOneAndUpdate', 'findOneAndDelete'])(
      'says after %s that the write was stored',
      async (kind) => {
        const { message, details } = await failureOf(kind);
        expect(message).toContain(stored);
        expect(details).toEqual({
          collection: 'users',
          path: 'name',
          documentId: '1',
          write: 'applied',
        });
      },
    );

    it('says nothing about other models after an insert, which has just written the document', async () => {
      expect((await failureOf('insertMany')).message).not.toContain('If other models share');
      expect((await failureOf('findOneAndUpdate')).message).toContain('If other models share');
    });

    it('advises a repair after findOneAndUpdate, and none after findOneAndDelete', async () => {
      const repair = expect.objectContaining({ label: 'Repair the field in the stored document' });
      expect((await failureOf('findOneAndUpdate')).nextActions).toContainEqual(repair);
      expect((await failureOf('findOneAndDelete')).nextActions).not.toContainEqual(repair);
    });

    it('says nothing about a write after a read, a command it does not know, or when a middleware answered', async () => {
      const cache: MongoMiddleware = {
        name: 'cache',
        intercept: { onQuery: async () => ({ rows: [{ _id: 1 }] }) },
      };
      for (const { message, details } of [
        await failureOf('aggregate'),
        await failureOf('rawAggregate'),
        await failureOf('findOneAndDelete', [cache]),
      ]) {
        expect(message).toContain('Failed to decode field name');
        expect(message).not.toContain(stored);
        expect(details).not.toHaveProperty('write');
      }
    });
  });

  it('closes the driver', async () => {
    const driver = driverYielding([]);
    await runtimeOver(driver).close();
    expect(driver.close).toHaveBeenCalledTimes(1);
  });
});
