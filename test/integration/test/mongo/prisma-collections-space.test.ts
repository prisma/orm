import mongoAdapterDescriptor from '@internal/adapter-mongo/control';
import mongoControlDriver from '@internal/driver-mongo/control';
import { createMongoFamilyInstance, mongoFamilyDescriptor } from '@internal/family-mongo/control';
import {
  APP_SPACE_ID,
  type ControlDriverInstance,
  compareDatabasePolicies,
  createControlStack,
  DEFAULT_DATABASE_POLICIES,
  PRISMA_CONTRACT_SPACE_ID,
} from '@internal/framework-components/control';
import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import { applyInstalledContractSpace } from '@internal/migration-tools/spaces';
import { mongoTargetDescriptor } from '@internal/target-mongo/control';
import { timeouts } from '@repo/test-utils';
import { type Db, type Document, MongoClient, ObjectId } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const contractSpace = mongoTargetDescriptor.contractSpace!;
const headHash = contractSpace.headRef.hash;

const RELEASE_CANDIDATE = '_prisma_migrations';

const migrateOnly = {
  change: ['migrate'],
  dataProtection: {
    dataLoss: 'data-loss-forbidden',
    accessWidening: 'access-widening-with-consent',
  },
};

const ledgerIds = { ext: new ObjectId(), app: new ObjectId() };
const signedAt = new Date('2026-11-01T10:00:00.000Z');
const appliedAt = new Date('2026-11-01T09:00:00.000Z');

describe("applying the MongoDB target's _prisma contract space", {
  timeout: timeouts.spinUpMongoMemoryServer,
}, () => {
  let replSet: MongoMemoryReplSet;
  let client: MongoClient;
  let db: Db;
  let driver: ControlDriverInstance<'mongo', 'mongo'>;
  const dbName = 'prisma_collections_space_test';

  const familyInstance = createMongoFamilyInstance(
    createControlStack({
      family: mongoFamilyDescriptor,
      target: mongoTargetDescriptor,
      adapter: mongoAdapterDescriptor,
    }),
  );

  beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({
      instanceOpts: [
        { launchTimeout: timeouts.spinUpMongoMemoryServer, storageEngine: 'wiredTiger' },
      ],
      replSet: { count: 1, storageEngine: 'wiredTiger' },
    });
    client = new MongoClient(replSet.getUri());
    await client.connect();
    db = client.db(dbName);
  }, timeouts.spinUpMongoMemoryServer);

  afterAll(async () => {
    await client?.close();
    await replSet?.stop();
  }, timeouts.spinUpMongoMemoryServer);

  beforeEach(async () => {
    await db.dropDatabase();
    driver = await mongoControlDriver.create(replSet.getUri(dbName));
  });

  afterEach(async () => {
    await driver?.close();
  });

  function apply() {
    return applyInstalledContractSpace({
      spaceId: PRISMA_CONTRACT_SPACE_ID,
      contractSpace,
      driver,
      familyInstance,
      migrations: mongoTargetDescriptor.migrations,
      frameworkComponents: [],
    });
  }

  async function collections(): Promise<readonly string[]> {
    return (await db.listCollections({}, { nameOnly: true }).toArray())
      .map(({ name }) => name)
      .filter((name) => !name.startsWith('system.'))
      .sort();
  }

  async function documents(collection: string): Promise<readonly Document[]> {
    return db.collection(collection).find({}).sort({ appliedAt: 1, _id: 1 }).toArray();
  }

  async function contents() {
    const names = await collections();
    return Object.fromEntries(
      await Promise.all(names.map(async (name) => [name, await documents(name)] as const)),
    );
  }

  /** A database a release candidate signed and migrated: the application's signature with its policies, an extension's, and a ledger entry of each. */
  async function createReleaseCandidateCollection(
    appMeta: Document = { policies: migrateOnly },
  ): Promise<void> {
    await db.collection(RELEASE_CANDIDATE).insertMany([
      {
        _id: 'app',
        space: 'app',
        storageHash: 'app-storage',
        profileHash: 'app-profile',
        contractJson: null,
        canonicalVersion: null,
        updatedAt: signedAt,
        appTag: null,
        meta: appMeta,
        invariants: ['app-inv'],
      },
      { _id: 'ext', space: 'ext', storageHash: 'ext-storage', profileHash: 'ext-profile' },
      {
        _id: ledgerIds.ext,
        type: 'ledger',
        space: 'ext',
        edgeId: '->ext-storage',
        from: '',
        to: 'ext-storage',
        migrationName: '001_ext',
        migrationHash: 'ext-mig',
        operations: [],
        appliedAt,
      },
      {
        _id: ledgerIds.app,
        type: 'ledger',
        space: 'app',
        edgeId: '->app-storage',
        from: '',
        to: 'app-storage',
        migrationName: '001_app',
        migrationHash: 'app-mig',
        operations: [{ id: 'op' }],
        appliedAt,
      },
    ] as Document[]);
  }

  const movedLedger = [
    {
      _id: ledgerIds.ext,
      space: 'ext',
      from: '',
      to: 'ext-storage',
      migrationName: '001_ext',
      migrationHash: 'ext-mig',
      operations: [],
      appliedAt,
    },
    {
      _id: ledgerIds.app,
      space: 'app',
      from: '',
      to: 'app-storage',
      migrationName: '001_app',
      migrationHash: 'app-mig',
      operations: [{ id: 'op' }],
      appliedAt,
    },
  ];

  const prismaContractSpaceSignature = {
    _id: PRISMA_CONTRACT_SPACE_ID,
    storageHash: headHash,
    profileHash: expect.any(String),
    invariants: [],
    updatedAt: expect.any(Date),
  };

  /** One entry for each migration of the Prisma contract space, in order. */
  const prismaContractSpaceLedger = contractSpace.migrations.map(({ dirName, metadata }) => ({
    _id: expect.any(ObjectId),
    space: PRISMA_CONTRACT_SPACE_ID,
    from: metadata.from ?? EMPTY_CONTRACT_HASH,
    to: metadata.to,
    migrationName: dirName,
    migrationHash: expect.any(String),
    operations: expect.any(Array),
    appliedAt: expect.any(Date),
  }));

  /** What a release candidate's database made by `createReleaseCandidateCollection` holds once the Prisma contract space's migration has finished. */
  const upgraded = () => ({
    prisma_config: [{ _id: 1, policies: migrateOnly }],
    prisma_ledger: [...movedLedger, ...prismaContractSpaceLedger],
    prisma_signatures: [
      prismaContractSpaceSignature,
      {
        _id: 'app',
        storageHash: 'app-storage',
        profileHash: 'app-profile',
        invariants: ['app-inv'],
        updatedAt: signedAt,
      },
      {
        _id: 'ext',
        storageHash: 'ext-storage',
        profileHash: 'ext-profile',
        invariants: [],
        updatedAt: expect.any(Date),
      },
    ],
  });

  const firstMigration = contractSpace.migrations[0]!;
  const firstMigrationOps = firstMigration.ops;

  /** Runs the first `count` operations of the space's first migration, then stops before the runner writes the Prisma contract space's signature, as a command interrupted there would. */
  async function applyFirst(count: number): Promise<void> {
    const stop = {
      id: 'test.stop',
      label: 'Stop',
      operationClass: 'additive',
      precheck: [
        {
          description: 'stop here',
          source: { kind: 'listCollections' },
          filter: { kind: 'exists', field: 'name', exists: true },
          expect: 'notExists',
        },
      ],
      execute: [],
      postcheck: [],
    };
    const result = await mongoTargetDescriptor.migrations.createRunner(familyInstance).execute({
      driver,
      perSpaceOptions: [
        {
          space: PRISMA_CONTRACT_SPACE_ID,
          plan: {
            targetId: 'mongo',
            spaceId: PRISMA_CONTRACT_SPACE_ID,
            origin: null,
            destination: { storageHash: firstMigration.metadata.to },
            operations: [...firstMigrationOps.slice(0, count), stop] as never,
          },
          driver,
          destinationContract: familyInstance.deserializeContract(contractSpace.contractJson),
          policy: { allowedOperationClasses: ['additive', 'widening', 'destructive', 'data'] },
          frameworkComponents: [],
          migrationEdges: [
            {
              dirName: firstMigration.dirName,
              migrationHash: 'stopped',
              from: EMPTY_CONTRACT_HASH,
              to: firstMigration.metadata.to,
              operationCount: count + 1,
            },
          ],
          strictVerification: false,
        },
      ],
    });
    expect(result.ok ? 'ok' : result.failure.code).toBe('MIGRATION.PRECHECK_FAILED');
  }

  it('creates prisma_signatures, prisma_config and prisma_ledger, with their validators, and its own documents on a fresh database', async () => {
    const result = await apply();

    expect(result.ok && result.value.outcome).toBe('applied');
    expect(await contents()).toEqual({
      prisma_config: [],
      prisma_ledger: prismaContractSpaceLedger,
      prisma_signatures: [prismaContractSpaceSignature],
    });
    const validated = await db
      .listCollections({ 'options.validator.$jsonSchema': { $exists: true } })
      .toArray();
    expect(validated.map(({ name }) => name).sort()).toEqual([
      'prisma_config',
      'prisma_ledger',
      'prisma_signatures',
    ]);
  });

  it('changes nothing when it runs again', async () => {
    await apply();
    const before = await contents();

    const result = await apply();

    expect(result.ok && result.value.outcome).toBe('atHead');
    expect(await contents()).toEqual(before);
  });

  it("copies a release candidate's signatures, policies and ledger into the collections of the Prisma contract space's current contract and drops _prisma_migrations", async () => {
    await createReleaseCandidateCollection();

    const result = await apply();

    expect(result.ok && result.value.outcome).toBe('applied');
    expect(await contents()).toEqual(upgraded());
    expect(await familyInstance.readDatabaseConfig({ driver })).toEqual({ policies: migrateOnly });
    expect([...(await familyInstance.readAllSignatures({ driver })).keys()].sort()).toEqual([
      PRISMA_CONTRACT_SPACE_ID,
      'app',
      'ext',
    ]);
  });

  it('changes no record when the first migration itself runs again on a database it brought up to date', async () => {
    await createReleaseCandidateCollection();
    await apply();
    await db
      .collection('prisma_signatures')
      .deleteOne({ _id: PRISMA_CONTRACT_SPACE_ID } as Document);
    const before = await contents();

    const result = await apply();

    expect(result.ok && result.value.outcome).toBe('applied');
    const after = await contents();
    expect(after['prisma_config']).toEqual(before['prisma_config']);
    expect(after['prisma_signatures']).toEqual(
      expect.arrayContaining([...(before['prisma_signatures'] ?? [])]),
    );
    expect(after['prisma_ledger']).toEqual(before['prisma_ledger']);
  });

  it("records no policies when the application's signature records none", async () => {
    await createReleaseCandidateCollection({});

    await apply();

    expect(await documents('prisma_config')).toEqual([]);
    expect(await familyInstance.readDatabaseConfig({ driver })).toEqual({ policies: undefined });
  });

  it('copies policies stored as null as they are, so they read as unreadable instead of as the defaults', async () => {
    await createReleaseCandidateCollection({ policies: null });

    await apply();

    expect(await documents('prisma_config')).toEqual([{ _id: 1, policies: null }]);
    expect(
      compareDatabasePolicies(
        await familyInstance.readDatabaseConfig({ driver }),
        DEFAULT_DATABASE_POLICIES,
      ).kind,
    ).toBe('unreadable');
  });

  it.each(Array.from({ length: 8 }, (_, index) => index + 2))(
    "finishes the space's migration after a run that stopped after its first %i operations, copying nothing twice",
    async (count) => {
      await createReleaseCandidateCollection();
      await applyFirst(count);

      if (count < firstMigrationOps.length) {
        await expect(familyInstance.readAllSignatures({ driver })).rejects.toMatchObject({
          code: 'CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND',
          meta: { spaceId: PRISMA_CONTRACT_SPACE_ID },
        });
      } else {
        expect(
          (await familyInstance.readSignature({ driver, space: APP_SPACE_ID }))?.storageHash,
        ).toBe('app-storage');
      }

      const result = await apply();

      expect(result.ok && result.value.outcome).toBe('applied');
      expect(await contents()).toEqual(upgraded());
    },
  );

  it("takes the signatures and policies a release candidate's tool wrote between two runs of the space's migration", async () => {
    await createReleaseCandidateCollection();
    await applyFirst(firstMigrationOps.findIndex(({ id }) => id === '_prisma.move-policies') + 1);
    await db.collection(RELEASE_CANDIDATE).updateOne({ _id: 'app' } as Document, {
      $set: { storageHash: 'app-storage-2', 'meta.policies': DEFAULT_DATABASE_POLICIES },
    });

    const result = await apply();

    expect(result.ok && result.value.outcome).toBe('applied');
    expect({
      signature: (await familyInstance.readSignature({ driver, space: APP_SPACE_ID }))?.storageHash,
      config: await familyInstance.readDatabaseConfig({ driver }),
    }).toEqual({
      signature: 'app-storage-2',
      config: { policies: DEFAULT_DATABASE_POLICIES },
    });
  });

  it.each([1, 2, 3])(
    'two first commands at once each finish or report a concurrent change, and a third leaves one upgrade (round %i)',
    async () => {
      await createReleaseCandidateCollection();

      const results = await Promise.allSettled([apply(), apply()]);

      for (const settled of results) {
        const outcome =
          settled.status === 'rejected'
            ? Reflect.get(Object(settled.reason), 'code')
            : settled.value.ok
              ? 'ok'
              : settled.value.failure.code;
        expect(['ok', 'MIGRATION.CONCURRENT_CHANGE']).toContain(outcome);
      }
      const third = await apply();
      expect(third.ok).toBe(true);
      expect(await contents()).toEqual(upgraded());
    },
  );

  it.each([1, 2, 3])(
    'two commands at once on a database 8.0.1 set up each finish or report a concurrent change, and a third leaves one upgrade (round %i)',
    async () => {
      const [first, ...later] = contractSpace.migrations;
      const applied = await applyInstalledContractSpace({
        spaceId: PRISMA_CONTRACT_SPACE_ID,
        contractSpace: {
          ...contractSpace,
          migrations: [first!],
          headRef: { ...contractSpace.headRef, hash: firstMigration.metadata.to },
        },
        driver,
        familyInstance,
        migrations: mongoTargetDescriptor.migrations,
        frameworkComponents: [],
      });
      expect(applied.ok).toBe(true);
      expect(await documents('prisma_ledger')).toEqual(prismaContractSpaceLedger.slice(0, 1));
      expect(later).toHaveLength(1);

      const results = await Promise.allSettled([apply(), apply()]);

      for (const settled of results) {
        const outcome =
          settled.status === 'rejected'
            ? Reflect.get(Object(settled.reason), 'code')
            : settled.value.ok
              ? 'ok'
              : settled.value.failure.code;
        expect(['ok', 'MIGRATION.CONCURRENT_CHANGE']).toContain(outcome);
      }
      expect((await apply()).ok).toBe(true);
      expect(await contents()).toEqual({
        prisma_config: [],
        prisma_ledger: prismaContractSpaceLedger,
        prisma_signatures: [prismaContractSpaceSignature],
      });
    },
  );

  it("runs on a prisma_signatures a later release of Prisma 8 widened, taking it as Prisma's", async () => {
    await apply();
    await db.command({
      collMod: 'prisma_signatures',
      validator: {
        $jsonSchema: {
          bsonType: 'object',
          properties: {
            _id: { bsonType: 'string' },
            storageHash: { bsonType: 'string' },
            profileHash: { bsonType: 'string' },
            invariants: { bsonType: 'array', items: { bsonType: 'string' } },
            updatedAt: { bsonType: 'date' },
            signedBy: { bsonType: 'string' },
          },
        },
      },
    });
    await db
      .collection('prisma_signatures')
      .deleteOne({ _id: PRISMA_CONTRACT_SPACE_ID } as Document);

    const result = await apply();

    expect(result.ok && result.value.outcome).toBe('applied');
  });

  it("ignores a _prisma_migrations a release candidate created again after the space's migration finished", async () => {
    await createReleaseCandidateCollection();
    await apply();
    await db.collection(RELEASE_CANDIDATE).insertOne({
      _id: 'app',
      space: 'app',
      storageHash: 'older',
      profileHash: 'older',
    } as Document);

    const result = await apply();

    expect(result.ok && result.value.outcome).toBe('atHead');
    expect((await familyInstance.readSignature({ driver, space: APP_SPACE_ID }))?.storageHash).toBe(
      'app-storage',
    );
  });

  describe('a migration of the Prisma contract space that stopped part way', () => {
    /** The state a run leaves when it stops after copying the ledger, before it copies the signatures and drops _prisma_migrations. */
    async function stopAfterLedgerCopy(): Promise<void> {
      await apply();
      await db.collection('prisma_signatures').deleteMany({});
      await db.collection('prisma_ledger').deleteMany({});
      await createReleaseCandidateCollection();
      await db.collection('prisma_ledger').insertMany(movedLedger.map((entry) => ({ ...entry })));
    }

    it("reads as behind, with only the space's id, for every read outside the Prisma contract space", async () => {
      await stopAfterLedgerCopy();

      const reads = [
        () => familyInstance.readSignature({ driver, space: APP_SPACE_ID }),
        () => familyInstance.readAllSignatures({ driver }),
        () => familyInstance.readLedger({ driver }),
        () => familyInstance.readDatabaseConfig({ driver }),
      ];
      for (const read of reads) {
        await expect(read()).rejects.toMatchObject({
          code: 'CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND',
          meta: { spaceId: PRISMA_CONTRACT_SPACE_ID },
        });
      }
      expect(
        await familyInstance.readSignature({ driver, space: PRISMA_CONTRACT_SPACE_ID }),
      ).toBeNull();
    });

    it('is finished by applying the space again, with no document copied twice', async () => {
      await stopAfterLedgerCopy();

      const result = await apply();

      expect(result.ok && result.value.outcome).toBe('applied');
      expect(await collections()).toEqual(['prisma_config', 'prisma_ledger', 'prisma_signatures']);
      expect(await documents('prisma_ledger')).toEqual([
        ...movedLedger,
        ...prismaContractSpaceLedger,
      ]);
      expect((await documents('prisma_signatures')).map(({ _id }) => _id)).toEqual([
        PRISMA_CONTRACT_SPACE_ID,
        'app',
        'ext',
      ]);
    });

    it('reads the copied records once _prisma_migrations is dropped, before the Prisma contract space has its document', async () => {
      await createReleaseCandidateCollection();
      await apply();
      await db
        .collection('prisma_signatures')
        .deleteOne({ _id: PRISMA_CONTRACT_SPACE_ID } as Document);

      expect(
        (await familyInstance.readSignature({ driver, space: APP_SPACE_ID }))?.storageHash,
      ).toBe('app-storage');
      expect(await familyInstance.readDatabaseConfig({ driver })).toEqual({
        policies: migrateOnly,
      });
    });
  });

  it("reads a release candidate's database as behind, naming the collection the release candidates kept the records in", async () => {
    await createReleaseCandidateCollection();

    await expect(familyInstance.readAllSignatures({ driver })).rejects.toMatchObject({
      code: 'CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND',
      why: expect.stringContaining('_prisma_migrations'),
      meta: { spaceId: PRISMA_CONTRACT_SPACE_ID },
    });
    expect(await contents()).toEqual({
      [RELEASE_CANDIDATE]: expect.any(Array),
    });
  });

  describe('stops, changing nothing', () => {
    async function expectStopsNaming(object: string): Promise<void> {
      const before = await contents();

      const result = await apply();

      expect(result.ok).toBe(false);
      expect(result.ok ? undefined : result.failure).toMatchObject({
        code: 'MIGRATION.PRECHECK_FAILED',
        message: expect.stringContaining(object),
      });
      expect(await contents()).toEqual(before);
    }

    it("on a project's own prisma_config with no validator", async () => {
      await db.collection('prisma_config').insertOne({ _id: 'theme', value: 'dark' } as Document);

      await expectStopsNaming('"prisma_config"');
    });

    it("on a project's own prisma_config with another validator", async () => {
      await db.createCollection('prisma_config', {
        validator: { $jsonSchema: { bsonType: 'object', required: ['value'] } },
      });

      await expectStopsNaming('"prisma_config"');
    });

    it("on a project's own prisma_signatures", async () => {
      await db.collection('prisma_signatures').insertOne({ _id: 'x', note: 'mine' } as Document);

      await expectStopsNaming('"prisma_signatures"');
    });

    it('on a view named prisma_ledger', async () => {
      await db.collection('events').insertOne({ at: appliedAt });
      await db.createCollection('prisma_ledger', { viewOn: 'events', pipeline: [] });

      await expectStopsNaming('"prisma_ledger"');
    });

    it('on a document in _prisma_migrations that no release candidate wrote', async () => {
      await createReleaseCandidateCollection();
      await db
        .collection(RELEASE_CANDIDATE)
        .insertOne({ _id: 'note', text: 'keep me' } as Document);

      await expectStopsNaming(`"${RELEASE_CANDIDATE}"`);
    });

    it('on a ledger entry in _prisma_migrations whose _id is not an ObjectId, which prisma_ledger cannot hold', async () => {
      await createReleaseCandidateCollection();
      await db.collection(RELEASE_CANDIDATE).insertOne({
        _id: 'ledger-entry',
        type: 'ledger',
        space: 'app',
        edgeId: '->x',
        from: '',
        to: 'x',
        migrationName: '002_x',
        migrationHash: 'x',
        operations: [],
        appliedAt,
      } as Document);

      await expectStopsNaming(`"${RELEASE_CANDIDATE}"`);
    });

    it("before dropping _prisma_migrations, on a ledger entry a release candidate's command wrote after the copy", async () => {
      await createReleaseCandidateCollection();
      await db.collection('late_ledger_entry').insertOne({
        _id: new ObjectId(),
        type: 'ledger',
        space: 'app',
        from: 'x',
        to: 'y',
        migrationName: '003_late',
        migrationHash: 'late',
        operations: [],
        appliedAt,
      } as Document);
      const operations = firstMigrationOps.filter(
        (op) => op.id !== '_prisma.drop-release-candidate-collection',
      );
      const drop = firstMigrationOps.find(
        (op) => op.id === '_prisma.drop-release-candidate-collection',
      );
      const lateWrite = {
        id: 'test.late-write',
        label: "Write a ledger entry as a release candidate's command would",
        operationClass: 'data',
        name: 'test.late-write',
        precheck: [],
        run: [
          {
            collection: 'late_ledger_entry',
            command: {
              kind: 'rawAggregate',
              collection: 'late_ledger_entry',
              pipeline: [{ $merge: { into: RELEASE_CANDIDATE } }],
            },
            meta: { target: 'mongo', storageHash: '', lane: 'mongo-raw' },
          },
        ],
        postcheck: [],
      };

      const result = await mongoTargetDescriptor.migrations.createRunner(familyInstance).execute({
        driver,
        perSpaceOptions: [
          {
            space: PRISMA_CONTRACT_SPACE_ID,
            plan: {
              targetId: 'mongo',
              spaceId: PRISMA_CONTRACT_SPACE_ID,
              origin: null,
              destination: { storageHash: firstMigration.metadata.to },
              operations: [...operations, lateWrite, drop] as never,
            },
            driver,
            destinationContract: familyInstance.deserializeContract(contractSpace.contractJson),
            policy: { allowedOperationClasses: ['additive', 'widening', 'destructive', 'data'] },
            frameworkComponents: [],
            migrationEdges: [
              {
                dirName: firstMigration.dirName,
                migrationHash: 'late',
                from: EMPTY_CONTRACT_HASH,
                to: firstMigration.metadata.to,
                operationCount: operations.length + 2,
              },
            ],
            strictVerification: false,
          },
        ],
      });

      expect({
        result: result.ok ? 'ok' : result.failure.code,
        lateEntryKept: await db
          .collection(RELEASE_CANDIDATE)
          .countDocuments({ migrationName: '003_late' }),
      }).toEqual({ result: 'MIGRATION.PRECHECK_FAILED', lateEntryKept: 1 });
      expect((await apply()).ok).toBe(true);
      expect(
        await db.collection('prisma_ledger').countDocuments({ migrationName: '003_late' }),
      ).toBe(1);
    });

    it('on a view that reads from _prisma_migrations', async () => {
      await createReleaseCandidateCollection();
      await db.createCollection('migration_history', { viewOn: RELEASE_CANDIDATE, pipeline: [] });

      await expectStopsNaming(`"${RELEASE_CANDIDATE}"`);
    });

    it('on a view that reads from _prisma_migrations in a $lookup nested in its pipeline', async () => {
      await createReleaseCandidateCollection();
      await db.collection('events').insertOne({ at: appliedAt });
      await db.createCollection('event_history', {
        viewOn: 'events',
        pipeline: [
          {
            $unionWith: {
              coll: 'events',
              pipeline: [{ $lookup: { from: RELEASE_CANDIDATE, pipeline: [], as: 'runs' } }],
            },
          },
        ],
      });

      await expectStopsNaming(`"${RELEASE_CANDIDATE}"`);
    });

    it('on a ledger entry in _prisma_migrations whose space is an array, which the query $type would take for a string', async () => {
      await createReleaseCandidateCollection();
      await db.collection(RELEASE_CANDIDATE).insertOne({
        _id: new ObjectId(),
        type: 'ledger',
        space: ['app'],
        edgeId: '->x',
        from: '',
        to: 'x',
        migrationName: '002_x',
        migrationHash: 'x',
        operations: [],
        appliedAt,
      } as Document);

      await expectStopsNaming(`"${RELEASE_CANDIDATE}"`);
    });
  });
});
