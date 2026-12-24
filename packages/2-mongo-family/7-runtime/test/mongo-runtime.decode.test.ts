import type { PlanMeta } from '@internal/contract/types';
import { type DataTypeValue, dataType, readJsonString } from '@internal/framework-components/codec';
import { mongoCodec, mongoCodecDescriptor } from '@internal/mongo-codec';
import type { MongoDriver, MongoLoweredDraft } from '@internal/mongo-lowering';
import type { MongoQueryPlan } from '@internal/mongo-query-ast/execution';
import type { AnyMongoWireCommand } from '@internal/mongo-wire';
import { structuredError } from '@internal/utils/structured-error';
import { describe, expect, it, vi } from 'vitest';
import {
  createMongoExecutionContext,
  createMongoExecutionStack,
  type MongoRuntimeAdapterInstance,
} from '../src/mongo-execution-stack';
import { createMongoRuntime } from '../src/mongo-runtime';
import { testContract } from './mongo-middleware-fixtures';

const textType = dataType('test/text', { read: (json) => readJsonString('test/text', json) });

const meta: PlanMeta = { target: 'mongo', targetFamily: 'mongo', storageHash: 'test', lane: 'orm' };

const adapterInstance = (command: { readonly kind: string }) =>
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
      async () => ({ ...command, collection: 'users' }) as unknown as AnyMongoWireCommand,
    ),
  }) as unknown as MongoRuntimeAdapterInstance<'mongo'>;

function runtimeOver(driver: MongoDriver, commandKind = 'aggregate') {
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
            mongoCodecDescriptor(
              mongoCodec({
                typeId: 'test/unavailable@1',
                fromWire: (): string => {
                  throw structuredError('RUNTIME.TEMPORAL_UNAVAILABLE', 'No Temporal.', {
                    fix: 'Install a polyfill.',
                    meta: { operation: 'decode' },
                  });
                },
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
      create: () => adapterInstance({ kind: commandKind }),
    },
  });
  const context = createMongoExecutionContext({ contract: testContract, stack });
  return createMongoRuntime({ context, adapter: stack.adapter.create(stack), driver });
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

  it('refuses a plan that names a codec it does not have before it sends the command', async () => {
    const driver = driverYielding([{ name: 'alice' }]);
    await expect(
      runtimeOver(driver, 'insertOne').query(planReading('no/such@1')).toArray(),
    ).rejects.toMatchObject({
      code: 'RUNTIME.CODEC_DESCRIPTOR_MISSING',
      details: { codecId: 'no/such@1', collection: 'users', path: 'name' },
    });
    expect(driver.execute).not.toHaveBeenCalled();
  });

  it.each(['insertOne', 'insertMany', 'findOneAndUpdate', 'findOneAndDelete'])(
    'says that the write was applied when the document %s returns cannot be read',
    async (kind) => {
      await expect(
        runtimeOver(driverYielding([{ _id: 1 }]), kind)
          .query(planReading('test/upper@1'))
          .toArray(),
      ).rejects.toMatchObject({
        code: 'RUNTIME.DECODE_FAILED',
        message: expect.stringMatching(
          / The write was applied before its result was read, so do not repeat it\.$/,
        ),
        details: { problem: 'missing-value', path: 'name', documentId: '1', write: 'applied' },
      });
    },
  );

  it('says so, keeping the code, when a codec fails with another structured error', async () => {
    const read = (kind: string) =>
      runtimeOver(driverYielding([{ _id: 1, name: 'x' }]), kind)
        .query(planReading('test/unavailable@1'))
        .toArray();
    await expect(read('findOneAndUpdate')).rejects.toMatchObject({
      code: 'RUNTIME.TEMPORAL_UNAVAILABLE',
      message:
        'No Temporal. The write was applied before its result was read, so do not repeat it.',
      fix: 'Install a polyfill.',
      meta: { operation: 'decode', write: 'applied' },
    });
    await expect(read('aggregate')).rejects.toMatchObject({
      message: 'No Temporal.',
      meta: { operation: 'decode' },
    });
  });

  it('says nothing about a write when a read fails', async () => {
    const error: unknown = await runtimeOver(driverYielding([{ _id: 1 }]))
      .query(planReading('test/upper@1'))
      .toArray()
      .then(undefined, (failure: unknown) => failure);
    expect(error).toMatchObject({ details: { problem: 'missing-value' } });
    expect(error).not.toHaveProperty('details.write');
  });

  it('closes the driver', async () => {
    const driver = driverYielding([]);
    await runtimeOver(driver).close();
    expect(driver.close).toHaveBeenCalledTimes(1);
  });
});
