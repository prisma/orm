import mongoAdapterDescriptor, { MongoControlAdapterImpl } from '@internal/adapter-mongo/control';
import { MongoControlDriver } from '@internal/driver-mongo/control';
import { createMongoFamilyInstance, mongoFamilyDescriptor } from '@internal/family-mongo/control';
import type {
  MongoRunnerDependencies,
  PrismaCollectionOperations,
} from '@internal/family-mongo/control-adapter';
import { APP_SPACE_ID, createControlStack } from '@internal/framework-components/control';
import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import type { AnyMongoMigrationOperation } from '@internal/mongo-query-ast/control';
import {
  MongoMigrationRunner,
  mongoTargetDescriptor,
  serializeMongoOps,
} from '@internal/target-mongo/control';
import {
  createCollection,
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
  const dbName = 'unfinished_migration';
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
      readonly inspection?: Partial<MongoRunnerDependencies['inspectionExecutor']>;
      readonly afterOperation?: () => Promise<unknown>;
      readonly onFailure?: (failure: unknown) => void;
    } = {},
  ): Promise<string> {
    const { space = APP_SPACE_ID, dirName = '001_rebuild' } = options;
    const stored = (await adapter.readSignature(driver, space))?.storageHash;
    const from = stored === undefined || stored === EMPTY_CONTRACT_HASH ? undefined : stored;
    const dependencies = adapter.createRunnerDependencies(driver);
    const { inspectionExecutor, driver: queryable } = dependencies;
    const { afterOperation, inspection } = options;
    const result = await new MongoMigrationRunner({
      ...dependencies,
      inspectionExecutor: {
        listCollections:
          inspection?.listCollections ?? ((c) => inspectionExecutor.listCollections(c)),
        listIndexes: (c) => inspectionExecutor.listIndexes(c),
      },
      driver: {
        run: (command) => queryable.run(command),
        async *execute<Row>(command: Parameters<typeof queryable.execute>[0]) {
          yield* queryable.execute<Row>(command);
          await afterOperation?.();
        },
      },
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
    if (result.ok) return 'ok';
    options.onFailure?.(result.failure);
    return result.failure.code;
  }

  /** The record as it is read, or `undefined` when there is none. */
  const record = async (space: string = APP_SPACE_ID) => {
    const read = await adapter.readUnfinishedMigration(driver, space);
    return read.kind === 'found' ? read.unfinished : undefined;
  };
  const setInRecord = (fields: Readonly<Record<string, unknown>>) =>
    db()
      .collection<{ _id: string }>('prisma_signatures')
      .updateOne(
        { _id: APP_SPACE_ID },
        {
          $set: Object.fromEntries(
            Object.entries(fields).map(([name, value]) => [`unfinishedMigration.${name}`, value]),
          ),
        },
      );
  /** As the statement that the messages print does. */
  const removeRecord = () =>
    db()
      .collection<{ _id: string }>('prisma_signatures')
      .updateOne({ _id: APP_SPACE_ID }, { $unset: { unfinishedMigration: '' } });
  const takeOver = async () => {
    const { run: owner } = (await record()) ?? expect.fail();
    await adapter.takeOverUnfinishedMigration(driver, APP_SPACE_ID, owner, 'other-run');
  };
  const collectionNames = async () =>
    (await db().listCollections({}, { nameOnly: true }).toArray()).map(({ name }) => name);

  it.each([
    ['the application', APP_SPACE_ID],
    ['an extension', EXTENSION_SPACE],
  ])('holds them and the collections they left, in the space of %s', async (_name, space) => {
    await sign(space);
    const before = await signatureDocument(space);

    expect(await run(REBUILD, { space })).toBe('MIGRATION.EXECUTION_FAILED');

    const hash = expect.stringMatching(/^[0-9a-f]{64}$/);
    expect(await record(space)).toEqual({
      run: expect.any(String),
      migration: { name: '001_rebuild', from: START, to: END },
      operations: [
        {
          id: COPY.id,
          hash,
          commands: [
            {
              kind: 'rawAggregate',
              collection: 'items',
              copiesInto: { stage: '$out', collection: 'items_new' },
            },
          ],
          unchecked: true,
        },
        {
          id: REBUILD[1]?.id,
          hash,
          commands: [{ kind: 'dropCollection', collection: 'items' }],
          unchecked: false,
        },
        {
          id: REBUILD[2]?.id,
          hash,
          commands: [{ kind: 'renameCollection', collection: 'items_new', to: 'items' }],
          unchecked: false,
        },
        {
          id: COUNT.id,
          hash,
          commands: [{ kind: 'rawUpdateMany', collection: 'counters' }],
          unchecked: true,
        },
      ],
      collections: expect.arrayContaining([
        { name: 'items', uuid: await uuidOf('items') },
        { name: 'counters', uuid: await uuidOf('counters') },
      ]),
    });
    expect(await signatureDocument(space)).toEqual({
      ...before,
      unfinishedMigration: expect.objectContaining({ form: 1, signedAt: before?.['updatedAt'] }),
    });
  });

  it('is removed by the write that moves the signature', async () => {
    await sign();
    await removeDuplicate();
    let recordedBefore: unknown;

    expect(
      await run(REBUILD, {
        override: ({ updateSignature }) => ({
          updateSignature: async (...args) => {
            recordedBefore = (await record())?.operations.length;
            return updateSignature(...args);
          },
        }),
      }),
    ).toBe('ok');

    expect({ recordedBefore, document: await signatureDocument() }).toEqual({
      recordedBefore: REBUILD.length,
      document: expect.not.objectContaining({ unfinishedMigration: expect.anything() }),
    });
  });

  it('is not written while no operation has changed the database', async () => {
    await sign();

    expect(await run([UNIQUE_CODE])).toBe('MIGRATION.EXECUTION_FAILED');

    expect(await record()).toBeUndefined();
  });

  describe('on a database without a signature', () => {
    it('is kept at the empty contract, and the next run finishes from there', async () => {
      expect(await run([COUNT, UNIQUE_CODE])).toBe('MIGRATION.EXECUTION_FAILED');
      expect(await signatureDocument()).toMatchObject({
        storageHash: EMPTY_CONTRACT_HASH,
        invariants: [],
        unfinishedMigration: { operations: [{ unchecked: true }] },
      });

      await removeDuplicate();
      expect(await run([COUNT, UNIQUE_CODE])).toBe('ok');

      const document = await signatureDocument();
      expect(document).toMatchObject({ storageHash: END });
      expect(document).not.toHaveProperty('unfinishedMigration');
      expect(await adapter.readLedger(driver, APP_SPACE_ID)).toMatchObject([
        { migrationName: '001_rebuild', from: null },
      ]);
    });

    it('is no signature to the family, and db sign replaces it only once the record is removed', async () => {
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
      const sign = () =>
        family.signSpaces({
          driver,
          spaces: [{ space: APP_SPACE_ID, contract: contract(END, {}, {}), expected: null }],
        });
      const before = await signatureDocument();
      await expect(sign()).rejects.toMatchObject({
        code: 'MIGRATION.UNFINISHED',
        meta: { spaceId: APP_SPACE_ID, finishedOperations: [COUNT.id] },
      });
      expect(await signatureDocument()).toEqual(before);

      await removeRecord();
      const { outcomes } = await sign();

      expect(outcomes).toMatchObject([{ space: APP_SPACE_ID, status: 'created' }]);
      const document = await signatureDocument();
      expect(document).toMatchObject({ storageHash: END });
      expect(document).not.toHaveProperty('unfinishedMigration');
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
          override: ({ initUnfinishedMigration }) => ({
            initUnfinishedMigration: async (...args) => {
              codes.push(await run([COUNT, UNIQUE_CODE]));
              return initUnfinishedMigration(...args);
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
        unfinishedMigration: expect.anything(),
      });
    });
  });

  describe('when another run applies the same migration', () => {
    it('stops the first run before its next operation once the other has taken the record over', async () => {
      await sign();

      const code = await run([COUNT, COPY, UNIQUE_CODE], {
        override: ({ writeUnfinishedMigration }) => ({
          writeUnfinishedMigration: async (...args) => {
            const written = await writeUnfinishedMigration(...args);
            await takeOver();
            return written;
          },
        }),
      });

      expect(code).toBe('MIGRATION.CONCURRENT_CHANGE');
      expect(await record()).toMatchObject({ run: 'other-run', operations: [{ id: COUNT.id }] });
      expect(await collectionNames()).not.toContain('items_new');
    });

    it('leaves the record to its owner until the other run changes something', async () => {
      await sign();
      await run([COUNT, UNIQUE_CODE]);
      const before = await signatureDocument();

      expect(await run([renameCollection('missing', 'other'), COUNT])).toBe(
        'MIGRATION.PRECHECK_FAILED',
      );

      expect(await signatureDocument()).toEqual(before);
    });

    it('stops the other run when the first has recorded an operation since it read the record', async () => {
      await sign();
      await run([COUNT, COPY, UNIQUE_CODE]);
      const all = (await record())?.operations ?? [];
      await setInRecord({ operations: all.slice(0, 1) });

      const code = await run([COUNT, COPY, UNIQUE_CODE], {
        override: ({ takeOverUnfinishedMigration }) => ({
          takeOverUnfinishedMigration: async (...args) => {
            await setInRecord({ operations: all });
            return takeOverUnfinishedMigration(...args);
          },
        }),
      });

      expect(code).toBe('MIGRATION.CONCURRENT_CHANGE');
      expect((await record())?.operations).toEqual(all);
      expect(await db().collection('counters').findOne()).toMatchObject({ runs: 1 });
    });

    it('does not let a run that lost the record move the signature', async () => {
      await sign();
      await removeDuplicate();

      const code = await run([COUNT, UNIQUE_CODE], {
        override: ({ updateSignature }) => ({
          updateSignature: async (...args) => {
            await takeOver();
            return updateSignature(...args);
          },
        }),
      });

      expect(code).toBe('MIGRATION.CONCURRENT_CHANGE');
      expect(await signatureDocument()).toMatchObject({ storageHash: START });
    });

    it('does not let a run write the record back that db update removed', async () => {
      await sign();

      const code = await run([COUNT, COPY, UNIQUE_CODE], {
        override: ({ addFinishedOperation }) => ({
          addFinishedOperation: async (...args) => {
            await removeRecord();
            return addFinishedOperation(...args);
          },
        }),
      });

      expect(code).toBe('MIGRATION.CONCURRENT_CHANGE');
      expect(await signatureDocument()).not.toHaveProperty('unfinishedMigration');
    });
  });

  describe('a write of it that fails', () => {
    const lost = () => Promise.reject(new Error('connection lost'));

    it.each([
      ['fails', false],
      ['arrives, but whose reply is lost', true],
    ])('stops the run after the operation, when it %s', async (_name, arrives) => {
      await sign();
      let stopped: unknown;

      const code = await run([COUNT, COPY, UNIQUE_CODE], {
        override: ({ addFinishedOperation }) => ({
          addFinishedOperation: async (...args) => {
            if (arrives) await addFinishedOperation(...args);
            return lost();
          },
        }),
        onFailure: (failure) => {
          stopped = failure;
        },
      });

      expect(code).toBe('MIGRATION.EXECUTION_FAILED');
      expect(stopped).toMatchObject({
        message: `The apply stopped after operation ${COPY.id} finished: connection lost`,
        why: expect.stringContaining('could not write down'),
      });
      expect((await record())?.operations.map(({ id }) => id)).toEqual(
        arrives ? [COUNT.id, COPY.id] : [COUNT.id],
      );
    });

    it('names the operation that has finished when the collections cannot be listed after it', async () => {
      await sign();
      let stopped: unknown;

      await run([COUNT, UNIQUE_CODE], {
        inspection: { listCollections: lost },
        onFailure: (failure) => {
          stopped = failure;
        },
      });

      expect(stopped).toMatchObject({
        message: `The apply stopped after operation ${COUNT.id} finished: connection lost`,
      });
    });
  });

  it('holds a collection as missing that somebody dropped right after the operation that made it', async () => {
    await sign();

    await run([COPY, UNIQUE_CODE], {
      afterOperation: () => db().dropCollection('items_new'),
    });

    expect((await record())?.collections).toContainEqual({ name: 'items_new', uuid: null });
  });

  describe('db update and db init', () => {
    const command = { dirName: '' };

    it.each([
      ['an operation', [dropCollection('items')]],
      ['no operation', []],
    ])(
      'refuse while it is there, with %s to run, and change nothing',
      async (_name, operations) => {
        await sign();
        await run([COUNT, UNIQUE_CODE]);
        const before = await signatureDocument();
        let stopped: unknown;

        const code = await run(operations, {
          ...command,
          onFailure: (failure) => {
            stopped = failure;
          },
        });

        expect(code).toBe('MIGRATION.UNFINISHED');
        expect(stopped).toMatchObject({
          message: expect.stringContaining('migration "001_rebuild" is unfinished'),
          meta: { databaseUnchanged: true, finishedOperations: [COUNT.id] },
        });
        expect(await signatureDocument()).toEqual(before);
        expect(await collectionNames()).toContain('items');

        await removeRecord();
        await removeDuplicate();
        expect(await run(operations, command)).toBe('ok');
      },
    );

    it('write none of their own, so one that stopped does not block the next', async () => {
      await sign();

      expect(await run([dropCollection('items'), UNIQUE_CODE], command)).toBe(
        'MIGRATION.EXECUTION_FAILED',
      );
      expect(await signatureDocument()).not.toHaveProperty('unfinishedMigration');

      await removeDuplicate();
      expect(await run([UNIQUE_CODE], command)).toBe('ok');
    });

    it('refuse when db migrate finishes a copy between the check of the record and its use', async () => {
      const operations = [createCollection('notes'), UNIQUE_CODE];
      await sign(EXTENSION_SPACE);
      await run(operations, { space: EXTENSION_SPACE });
      await removeDuplicate();
      const signatures = db().collection<{
        _id: string;
        unfinishedMigration: { operations: object[] };
      }>('prisma_signatures');
      const family = createMongoFamilyInstance(
        createControlStack({
          family: mongoFamilyDescriptor,
          target: mongoTargetDescriptor,
          adapter: mongoAdapterDescriptor,
        }),
      );
      const dependencies = adapter.createRunnerDependencies(driver);
      const { readUnfinishedMigration } = dependencies.prismaCollectionOps;
      let reads = 0;
      const runner = mongoTargetDescriptor.migrations.createRunner({
        ...family,
        createRunnerDependencies: () => ({
          ...dependencies,
          prismaCollectionOps: {
            ...dependencies.prismaCollectionOps,
            readUnfinishedMigration: async (space) => {
              const read = await readUnfinishedMigration(space);
              reads += 1;
              if (reads === 1) {
                await signatures.updateOne(
                  { _id: EXTENSION_SPACE },
                  {
                    $push: {
                      'unfinishedMigration.operations': {
                        id: COPY.id,
                        hash: 'copy',
                        commands: [
                          {
                            kind: 'rawAggregate',
                            collection: 'items',
                            copiesInto: { stage: '$out', collection: 'items_new' },
                          },
                        ],
                        unchecked: true,
                      },
                    },
                  },
                );
              }
              return read;
            },
          },
        }),
      });

      const result = await runner.execute({
        driver,
        perSpaceOptions: [
          {
            space: EXTENSION_SPACE,
            driver,
            plan: {
              targetId: 'mongo',
              spaceId: EXTENSION_SPACE,
              origin: { storageHash: START },
              destination: { storageHash: END },
              operations: JSON.parse(serializeMongoOps(operations)),
            },
            migrationEdges: [
              {
                dirName: '001_rebuild',
                migrationHash: 'h1',
                from: START,
                to: END,
                operationCount: operations.length,
              },
            ],
            destinationContract: contract(END, {}, {}),
            policy: { allowedOperationClasses: ['additive', 'widening', 'destructive'] },
            frameworkComponents: [],
            strictVerification: false,
          },
        ],
      });

      expect(reads).toBeGreaterThan(1);
      expect(result.assertNotOk()).toMatchObject({
        code: 'MIGRATION.UNFINISHED',
        meta: { databaseUnchanged: true, finishedOperations: [operations[0]?.id, COPY.id] },
      });
      expect(await signatureDocument(EXTENSION_SPACE)).toMatchObject({ storageHash: START });
    });

    it('find it in the introspected schema, in every contract space, whatever its form', async () => {
      await sign();
      await sign(EXTENSION_SPACE);
      expect((await adapter.introspectSchema(driver)).unfinishedMigrations).toBeUndefined();

      await run([COUNT, UNIQUE_CODE], { space: EXTENSION_SPACE });
      await run([COUNT, UNIQUE_CODE]);
      await setInRecord({ form: 2, operations: 'other' });

      const { unfinishedMigrations = [] } = await adapter.introspectSchema(driver);
      expect(new Map(unfinishedMigrations.map((each) => [each.space, each]))).toEqual(
        new Map([
          [APP_SPACE_ID, { space: APP_SPACE_ID, finishedOperations: [] }],
          [
            EXTENSION_SPACE,
            {
              space: EXTENSION_SPACE,
              migration: { name: '001_rebuild', from: START, to: END },
              finishedOperations: [COUNT.id],
              copiedOrUnchecked: true,
              collections: ['counters'],
            },
          ],
        ]),
      );
    });
  });

  describe('in a form of a later release', () => {
    beforeEach(async () => {
      await sign();
      await run([COUNT, UNIQUE_CODE]);
      await setInRecord({ form: 2, operations: 'other' });
    });

    it('stops db migrate, which leaves it as it is', async () => {
      const before = await signatureDocument();
      let stopped: unknown;

      const code = await run([COUNT, UNIQUE_CODE], {
        onFailure: (failure) => {
          stopped = failure;
        },
      });

      expect(code).toBe('MIGRATION.PRECHECK_FAILED');
      expect(stopped).toMatchObject({
        message: expect.stringContaining('a later release of Prisma 8'),
        meta: { databaseUnchanged: true },
      });
      expect(await signatureDocument()).toEqual(before);
    });

    it('stops db update as well', async () => {
      expect(await run([UNIQUE_CODE], { dirName: '' })).toBe('MIGRATION.UNFINISHED');
    });

    it('counts as none when it is of an older signature', async () => {
      await setInRecord({ signedAt: new Date(0) });
      await removeDuplicate();

      expect(await run([COUNT, UNIQUE_CODE])).toBe('ok');
    });
  });

  it('is not read once a release that does not know it has written the signature', async () => {
    await sign();
    await run([COUNT, UNIQUE_CODE]);

    await db()
      .collection<{ _id: string }>('prisma_signatures')
      .updateOne({ _id: APP_SPACE_ID }, { $set: { profileHash: 'p2', updatedAt: new Date(0) } });

    expect(await record()).toBeUndefined();
  });
});
