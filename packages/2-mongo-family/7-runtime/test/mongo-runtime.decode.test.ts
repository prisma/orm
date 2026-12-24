import type { PlanMeta } from '@internal/contract/types';
import { type DataTypeValue, dataType, readJsonString } from '@internal/framework-components/codec';
import { isRuntimeError, type RuntimeErrorEnvelope } from '@internal/framework-components/runtime';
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
import type { MongoMiddleware } from '../src/mongo-middleware';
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

async function failureOf(rows: { toArray(): Promise<unknown> }): Promise<RuntimeErrorEnvelope> {
  const error = await rows.toArray().then(
    () => expect.unreachable('the query fails'),
    (failure: unknown) => failure,
  );
  if (!isRuntimeError(error)) throw error;
  return error;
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
        details: { reason: 'missing-value', path: 'name', documentId: '1', write: 'applied' },
      });
    },
  );

  it.each([
    ['findOneAndDelete', 'The document is deleted, so there is nothing to repair. The write was'],
    ['findOneAndUpdate', 'db.raw reads the document as it is stored. The write was'],
  ])('fits its advice to what %s did', async (kind, advice) => {
    await expect(
      runtimeOver(driverYielding([{ _id: 1 }]), kind)
        .query(planReading('test/upper@1'))
        .toArray(),
    ).rejects.toMatchObject({ message: expect.stringContaining(advice) });
  });

  it('leaves the fate of a document deleted in a transaction to the sentence on the write', async () => {
    const { execute, close } = driverYielding([{ _id: 1 }]);
    const driver = {
      execute,
      close,
      beginTransaction: async () => ({ execute, commit: async () => {}, rollback: async () => {} }),
    } as unknown as MongoDriver;
    const plan = {
      ...planReading('test/upper@1'),
      command: { kind: 'findOneAndDelete' },
    } as unknown as MongoQueryPlan;

    const failure = await runtimeOver(driver, 'findOneAndDelete').transaction((tx) =>
      failureOf(tx.query(plan)),
    );

    expect(failure).toMatchObject({
      message: expect.stringMatching(
        /the field is required\. The write was made in the transaction/,
      ),
      details: { write: 'in-transaction' },
    });
  });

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
      details: { operation: 'decode', write: 'applied' },
      cause: { message: 'No Temporal.' },
    });
    await expect(read('aggregate')).rejects.toMatchObject({
      message: 'No Temporal.',
      meta: { operation: 'decode' },
    });
  });

  describe('an error raised once the driver has answered', () => {
    const applied = 'The write was applied before its result was read, so do not repeat it.';
    const refused = () => structuredError('EXT.REFUSED', 'Not this row.');

    it.each([
      ['findOneAndUpdate', true],
      ['updateMany', true],
      ['aggregate', false],
    ])('by an abort says after %s that the write was applied: %s', async (kind, isWrite) => {
      const controller = new AbortController();
      const driver = {
        execute: async function* () {
          controller.abort();
          yield { _id: 1, name: 'x' };
        },
        close: async () => {},
      } as unknown as MongoDriver;
      const { code, message, details } = await failureOf(
        runtimeOver(driver, kind).query(planReading('test/upper@1'), {
          signal: controller.signal,
        }),
      );
      expect({
        code,
        write: details?.['write'],
        said: message.endsWith(applied),
      }).toEqual({
        code: 'RUNTIME.ABORTED',
        write: isWrite ? 'applied' : undefined,
        said: isWrite,
      });
    });

    it('by onRow says that the write was applied', async () => {
      const middleware: MongoMiddleware = {
        name: 'refuses',
        onRow: async () => {
          throw refused();
        },
      };
      await expect(
        runtimeOver(driverYielding([{ _id: 1 }]), 'insertOne', [middleware])
          .query(planReading('test/upper@1'))
          .toArray(),
      ).rejects.toMatchObject({
        code: 'EXT.REFUSED',
        message: `Not this row. ${applied}`,
        details: { write: 'applied' },
        cause: { message: 'Not this row.' },
      });
    });
  });

  it("passes the application's own error from onRow through as it is, after a write too", async () => {
    class Denied extends Error {
      readonly code = 'APP.DENIED';
    }
    const denied = new Denied('No.');
    const middleware: MongoMiddleware = {
      name: 'denies',
      onRow: async () => {
        throw denied;
      },
    };
    await expect(
      runtimeOver(driverYielding([{ _id: 1 }]), 'insertOne', [middleware])
        .query(planReading('test/upper@1'))
        .toArray(),
    ).rejects.toBe(denied);
  });

  it('says nothing about a write the driver refused, or one a middleware answered', async () => {
    const lost = structuredError('EXT.LOST', 'Lost.');
    const failing = {
      execute: () => ({
        [Symbol.asyncIterator]: () => ({ next: () => Promise.reject(lost) }),
      }),
      close: async () => {},
    } as unknown as MongoDriver;
    await expect(
      runtimeOver(failing, 'insertOne').query(planReading('test/upper@1')).toArray(),
    ).rejects.toBe(lost);

    const cached: MongoMiddleware = {
      name: 'cache',
      intercept: { onQuery: async () => ({ rows: [{ _id: 1 }] }) },
    };
    const { details } = await failureOf(
      runtimeOver(driverYielding([]), 'insertOne', [cached]).query(planReading('test/upper@1')),
    );
    expect(details).toMatchObject({ reason: 'missing-value' });
    expect(details).not.toHaveProperty('write');
  });

  it('says nothing about a write when a read fails', async () => {
    const error: unknown = await runtimeOver(driverYielding([{ _id: 1 }]))
      .query(planReading('test/upper@1'))
      .toArray()
      .then(undefined, (failure: unknown) => failure);
    expect(error).toMatchObject({ details: { reason: 'missing-value' } });
    expect(error).not.toHaveProperty('details.write');
  });

  it('closes the driver', async () => {
    const driver = driverYielding([]);
    await runtimeOver(driver).close();
    expect(driver.close).toHaveBeenCalledTimes(1);
  });
});
