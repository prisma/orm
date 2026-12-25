import mongoAdapterDescriptor, { MongoControlAdapterImpl } from '@internal/adapter-mongo/control';
import { MongoControlDriver } from '@internal/driver-mongo/control';
import { createMongoFamilyInstance, mongoFamilyDescriptor } from '@internal/family-mongo/control';
import type { PrismaCollectionOperations } from '@internal/family-mongo/control-adapter';
import { APP_SPACE_ID, createControlStack } from '@internal/framework-components/control';
import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import type { AnyMongoMigrationOperation } from '@internal/mongo-query-ast/control';
import {
  MongoMigrationRunner,
  mongoTargetDescriptor,
  serializeMongoOps,
} from '@internal/target-mongo/control';
import {
  createIndex,
  dataTransform,
  dropCollection,
  rawAggregate,
  rawUpdateMany,
  renameCollection,
} from '@internal/target-mongo/migration';
import { timeouts } from '@repo/test-utils';
import { MongoClient } from 'mongodb';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { contract, useStatementsDatabase } from './runner-statements-fixtures';

const START = 'start';
const END = 'end';
const EXTENSION_SPACE = 'cipherstash';

const UNIQUE_CODE = createIndex('orders', [{ field: 'code', direction: 1 }], {
  name: 'code_unique',
  unique: true,
});
const COPY = dataTransform('copy', {
  run: () =>
    rawAggregate('items', [
      { $match: { at: { $gt: new Date('2020-01-01T00:00:00Z') } } },
      { $out: 'items_new' },
    ]),
});
const COUNT = dataTransform('count', {
  run: () => rawUpdateMany('counters', {}, { $inc: { runs: 1 } }),
});
const REBUILD = [
  COPY,
  dropCollection('items'),
  renameCollection('items_new', 'items'),
  COUNT,
  UNIQUE_CODE,
];

describe('the record of the operations that have finished', {
  timeout: timeouts.spinUpMongoMemoryServer,
}, () => {
  const dbName = 'operation_progress';
  const { db, uri } = useStatementsDatabase(dbName);
  const adapter = new MongoControlAdapterImpl();
  let client: MongoClient;
  let driver: MongoControlDriver;

  beforeAll(async () => {
    client = new MongoClient(uri());
    await client.connect();
    driver = new MongoControlDriver(client.db(dbName), client);
  }, timeouts.spinUpMongoMemoryServer);

  afterAll(async () => {
    await client?.close();
  });

  beforeEach(async () => {
    await db()
      .collection('items')
      .insertMany([{ at: new Date('2021-01-01') }, { at: new Date('2022-01-01') }]);
    await db().collection('counters').insertOne({ runs: 0 });
    await db()
      .collection('orders')
      .insertMany([{ code: 'same' }, { code: 'same' }]);
  });

  const sign = (space: string = APP_SPACE_ID) =>
    adapter.initSignature(driver, space, { storageHash: START, profileHash: 'p1' });
  const removeDuplicate = () =>
    db()
      .collection('orders')
      .updateOne({ code: 'same' }, { $set: { code: 'other' } });
  const signatureDocument = (space: string = APP_SPACE_ID) =>
    db()
      .collection<{ _id: string; [field: string]: unknown }>('prisma_signatures')
      .findOne({ _id: space });
  const uuidOf = async (name: string) => {
    const [listed] = await db().listCollections({ name }).toArray();
    return listed !== undefined && 'info' in listed
      ? listed.info?.uuid?.toString('hex')
      : undefined;
  };

  /** Applies `operations` as one migration, or as `db update` when `dirName` is empty. */
  async function run(
    operations: readonly AnyMongoMigrationOperation[],
    options: {
      readonly space?: string;
      readonly dirName?: string;
      readonly override?: (ops: PrismaCollectionOperations) => Partial<PrismaCollectionOperations>;
    } = {},
  ): Promise<string> {
    const { space = APP_SPACE_ID, dirName = '001_rebuild' } = options;
    const stored = (await adapter.readSignature(driver, space))?.storageHash;
    const from = stored === undefined || stored === EMPTY_CONTRACT_HASH ? undefined : stored;
    const dependencies = adapter.createRunnerDependencies(driver);
    const result = await new MongoMigrationRunner({
      ...dependencies,
      prismaCollectionOps: {
        ...dependencies.prismaCollectionOps,
        ...options.override?.(dependencies.prismaCollectionOps),
      },
    }).execute({
      plan: {
        targetId: 'mongo',
        spaceId: space,
        ...(from === undefined ? {} : { origin: { storageHash: from } }),
        destination: { storageHash: END },
        operations: JSON.parse(serializeMongoOps(operations)),
      },
      migrationEdges: [
        {
          dirName,
          migrationHash: 'h1',
          from: from ?? EMPTY_CONTRACT_HASH,
          to: END,
          operationCount: operations.length,
        },
      ],
      destinationContract: contract(END, {}, {}),
      policy: { allowedOperationClasses: ['additive', 'widening', 'destructive', 'data'] },
      frameworkComponents: [],
      strictVerification: false,
    });
    return result.ok ? 'ok' : result.failure.code;
  }

  const progress = (space?: string) => adapter.readProgress(driver, space ?? APP_SPACE_ID);

  it.each([
    ['the application', APP_SPACE_ID],
    ['an extension', EXTENSION_SPACE],
  ])('holds them and the collections they left, in the space of %s', async (_name, space) => {
    await sign(space);
    const before = await signatureDocument(space);

    expect(await run(REBUILD, { space })).toBe('MIGRATION.EXECUTION_FAILED');

    const stored = JSON.parse(serializeMongoOps(REBUILD));
    expect(await progress(space)).toEqual({
      run: expect.any(String),
      migration: { name: '001_rebuild', from: START, to: END },
      operations: [
        { id: stored[0].id, commands: [stored[0].run[0].command], unchecked: true },
        { id: stored[1].id, commands: [stored[1].execute[0].command], unchecked: false },
        { id: stored[2].id, commands: [stored[2].execute[0].command], unchecked: false },
        { id: stored[3].id, commands: [stored[3].run[0].command], unchecked: true },
      ],
      collections: expect.arrayContaining([
        { name: 'items', uuid: await uuidOf('items') },
        { name: 'counters', uuid: await uuidOf('counters') },
      ]),
    });
    expect(await signatureDocument(space)).toEqual({ ...before, progress: expect.anything() });
  });

  it('is removed by the write that moves the signature', async () => {
    await sign();
    await removeDuplicate();
    let recordedBefore: unknown;

    expect(
      await run(REBUILD, {
        override: ({ updateSignature }) => ({
          updateSignature: async (...args) => {
            recordedBefore = (await progress())?.operations.length;
            return updateSignature(...args);
          },
        }),
      }),
    ).toBe('ok');

    expect({ recordedBefore, document: await signatureDocument() }).toEqual({
      recordedBefore: REBUILD.length,
      document: expect.not.objectContaining({ progress: expect.anything() }),
    });
  });

  it('is not written while no operation has changed the database', async () => {
    await sign();

    expect(await run([UNIQUE_CODE])).toBe('MIGRATION.EXECUTION_FAILED');

    expect(await progress()).toBeUndefined();
  });

  describe('on a database without a signature', () => {
    it('is kept at the empty contract, and the next run finishes from there', async () => {
      expect(await run([COUNT, UNIQUE_CODE])).toBe('MIGRATION.EXECUTION_FAILED');
      expect(await signatureDocument()).toMatchObject({
        storageHash: EMPTY_CONTRACT_HASH,
        invariants: [],
        progress: { operations: [{ unchecked: true }] },
      });

      await removeDuplicate();
      expect(await run([COUNT, UNIQUE_CODE])).toBe('ok');

      const document = await signatureDocument();
      expect(document).toMatchObject({ storageHash: END });
      expect(document).not.toHaveProperty('progress');
      expect(await adapter.readLedger(driver, APP_SPACE_ID)).toMatchObject([
        { migrationName: '001_rebuild', from: null },
      ]);
    });

    it('is no signature to the family, and db sign replaces it', async () => {
      const family = createMongoFamilyInstance(
        createControlStack({
          family: mongoFamilyDescriptor,
          target: mongoTargetDescriptor,
          adapter: mongoAdapterDescriptor,
        }),
      );
      await run([COUNT, UNIQUE_CODE]);

      expect(await family.readSignature({ driver, space: APP_SPACE_ID })).toBeNull();
      expect((await family.readAllSignatures({ driver })).has(APP_SPACE_ID)).toBe(false);
      const { outcomes } = await family.signSpaces({
        driver,
        spaces: [{ space: APP_SPACE_ID, contract: contract(END, {}, {}), expected: null }],
      });

      expect(outcomes).toMatchObject([{ space: APP_SPACE_ID, status: 'created' }]);
      const document = await signatureDocument();
      expect(document).toMatchObject({ storageHash: END });
      expect(document).not.toHaveProperty('progress');
    });

    it('is not written while every operation was found done', async () => {
      await db().createIndex('orders', { code: 1 }, { name: 'code_1' });

      await run([createIndex('orders', [{ field: 'code', direction: 1 }]), UNIQUE_CODE]);

      expect(await signatureDocument()).toBeNull();
    });

    it('belongs to the first of two runs that writes it', async () => {
      const codes: string[] = [];
      codes.push(
        await run([COUNT, UNIQUE_CODE], {
          override: ({ writeProgress }) => ({
            writeProgress: async (...args) => {
              codes.push(await run([COUNT, UNIQUE_CODE]));
              return writeProgress(...args);
            },
          }),
        }),
      );

      expect(codes).toEqual(['MIGRATION.EXECUTION_FAILED', 'MIGRATION.CONCURRENT_CHANGE']);
    });

    it('is written for an extension while the application has a signature', async () => {
      await sign();

      await run([COUNT, UNIQUE_CODE], { space: EXTENSION_SPACE });

      expect(await signatureDocument()).toMatchObject({ storageHash: START });
      expect(await signatureDocument(EXTENSION_SPACE)).toMatchObject({
        storageHash: EMPTY_CONTRACT_HASH,
        progress: expect.anything(),
      });
    });
  });

  describe('when another run applies the same migration', () => {
    it('stops the first run at its next write once the other has taken the record over', async () => {
      await sign();
      let writes = 0;

      const code = await run([COUNT, COPY, UNIQUE_CODE], {
        override: ({ writeProgress, takeOverProgress }) => ({
          writeProgress: async (...args) => {
            writes += 1;
            if (writes === 2) {
              const { run: owner } = (await progress()) ?? expect.fail();
              await takeOverProgress(APP_SPACE_ID, owner, 'other-run');
            }
            return writeProgress(...args);
          },
        }),
      });

      expect(code).toBe('MIGRATION.CONCURRENT_CHANGE');
      expect(await progress()).toMatchObject({ run: 'other-run', operations: [{}] });
    });

    it('keeps an operation the first run adds just before the other takes the record over', async () => {
      await sign();
      await run([COUNT, COPY, UNIQUE_CODE]);
      const all = (await progress())?.operations ?? [];
      const setOperations = (operations: readonly unknown[]) =>
        db()
          .collection<{ _id: string }>('prisma_signatures')
          .updateOne({ _id: APP_SPACE_ID }, { $set: { 'progress.operations': operations } });
      await setOperations(all.slice(0, 1));
      const written: unknown[] = [];

      await run([COUNT, COPY, UNIQUE_CODE], {
        override: ({ takeOverProgress, writeProgress }) => ({
          takeOverProgress: async (...args) => {
            await setOperations(all);
            return takeOverProgress(...args);
          },
          writeProgress: async (...args) => {
            written.push(args[2].operations);
            return writeProgress(...args);
          },
        }),
      });

      expect(written).toEqual([all]);
    });

    it('does not let a run that lost the record move the signature', async () => {
      await sign();
      await removeDuplicate();

      const code = await run([COUNT, UNIQUE_CODE], {
        override: ({ updateSignature, takeOverProgress }) => ({
          updateSignature: async (...args) => {
            const { run: owner } = (await progress()) ?? expect.fail();
            await takeOverProgress(APP_SPACE_ID, owner, 'other-run');
            return updateSignature(...args);
          },
        }),
      });

      expect(code).toBe('MIGRATION.CONCURRENT_CHANGE');
      expect(await signatureDocument()).toMatchObject({ storageHash: START });
    });
  });

  describe('when a run repeats the migration', () => {
    it('stays as it is until the run has passed the last operation it holds', async () => {
      await sign();
      await run([COUNT, COPY, UNIQUE_CODE]);
      const first = await progress();
      const seen: unknown[] = [];

      await run([COUNT, COPY, UNIQUE_CODE], {
        override: ({ writeProgress }) => ({
          writeProgress: async (...args) => {
            seen.push((await progress())?.operations);
            return writeProgress(...args);
          },
        }),
      });

      expect(seen).toEqual([first?.operations]);
      expect((await progress())?.operations).toEqual(first?.operations);
      expect((await progress())?.run).not.toBe(first?.run);
    });

    it.each([
      [
        'an operation only the record can tell was removed from it',
        [COPY, UNIQUE_CODE],
        async () => {},
      ],
      [
        'a collection was replaced since',
        [COUNT, COPY, UNIQUE_CODE],
        async () => {
          await db().dropCollection('counters');
          await db().collection('counters').insertOne({ runs: 0 });
        },
      ],
    ])('is left with its content when %s', async (_name, operations, change) => {
      await sign();
      await run([COUNT, COPY, UNIQUE_CODE]);
      const first = await progress();
      await change();

      await run(operations);

      expect(await progress()).toEqual({ ...first, run: expect.any(String) });
      await removeDuplicate();
      expect(await run(operations)).toBe('ok');
      expect(await progress()).toBeUndefined();
    });
  });

  it('is removed by db update before it changes the database, and not by one that changes nothing', async () => {
    await sign();
    await run([COUNT, UNIQUE_CODE]);

    await run([UNIQUE_CODE], { dirName: '', override: () => ({ removeProgress: async () => {} }) });
    expect(await progress()).toBeDefined();

    await run([renameCollection('missing', 'other')], { dirName: '' });
    expect(await progress()).toBeDefined();

    await run([dropCollection('items'), UNIQUE_CODE], { dirName: '' });
    expect(await progress()).toBeUndefined();
  });

  it('is not read once a release that does not know it has written the signature', async () => {
    await sign();
    await run([COUNT, UNIQUE_CODE]);

    await db()
      .collection<{ _id: string }>('prisma_signatures')
      .updateOne({ _id: APP_SPACE_ID }, { $set: { profileHash: 'p2', updatedAt: new Date(0) } });

    expect(await progress()).toBeUndefined();
  });
});
