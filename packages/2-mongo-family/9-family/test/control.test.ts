import {
  createControlStack,
  DEFAULT_DATABASE_POLICIES,
  hasSchemaView,
} from '@internal/framework-components/control';
import {
  MongoSchemaCollection,
  MongoSchemaCollectionOptions,
  MongoSchemaIndex,
  MongoSchemaIR,
  MongoSchemaValidator,
} from '@internal/mongo-schema-ir';
import { isStructuredError } from '@internal/utils/structured-error';
import { describe, expect, it } from 'vitest';
import type {
  MongoControlAdapter,
  MongoControlAdapterDescriptor,
  MongoRunnerDependencies,
} from '../src/core/control-adapter';
import { mongoFamilyDescriptor } from '../src/core/control-descriptor';
import { createMongoFamilyInstance } from '../src/core/control-instance';
import { mongoContractJson } from './mongo-contract-json-fixture';
import { stubMongoTargetDescriptor } from './test-target-descriptor';

function stubAdapterDescriptor(
  adapter: Partial<MongoControlAdapter<'mongo'>>,
): MongoControlAdapterDescriptor<'mongo'> {
  return {
    kind: 'adapter',
    id: 'mongo-adapter-stub',
    familyId: 'mongo',
    targetId: 'mongo',
    version: '0.0.1',
    create: () => adapter,
  } as MongoControlAdapterDescriptor<'mongo'>;
}

function createMinimalControlStack() {
  return createControlStack({
    family: mongoFamilyDescriptor,
    target: stubMongoTargetDescriptor,
  });
}

describe('mongoFamilyDescriptor', () => {
  it('returns a valid instance from ControlStack', () => {
    const stack = createControlStack({
      family: mongoFamilyDescriptor,
      target: stubMongoTargetDescriptor,
    });

    const instance = mongoFamilyDescriptor.create(stack);

    expect(instance.familyId).toBe('mongo');
    expect(typeof instance.deserializeContract).toBe('function');
  });
});

describe('createMongoFamilyInstance', () => {
  it('names the signature location its control adapter names', () => {
    const instance = createMongoFamilyInstance(
      createControlStack({
        family: mongoFamilyDescriptor,
        target: stubMongoTargetDescriptor,
        adapter: stubAdapterDescriptor({ signatureLocation: 'stub_signatures' }),
      }),
    );
    expect(instance.signatureLocation).toBe('stub_signatures');
  });

  it('names the config location its control adapter names', () => {
    const instance = createMongoFamilyInstance(
      createControlStack({
        family: mongoFamilyDescriptor,
        target: stubMongoTargetDescriptor,
        adapter: stubAdapterDescriptor({ databaseConfigLocation: 'stub_config' }),
      }),
    );
    expect(instance.databaseConfigLocation).toBe('stub_config');
  });

  it("reads the database's config through its control adapter", async () => {
    const instance = createMongoFamilyInstance(
      createControlStack({
        family: mongoFamilyDescriptor,
        target: stubMongoTargetDescriptor,
        adapter: stubAdapterDescriptor({
          readDatabaseConfig: async () => ({ policies: { change: ['migrate'] } }),
        }),
      }),
    );
    const driver = { targetId: 'mongo' } as Parameters<
      typeof instance.readDatabaseConfig
    >[0]['driver'];

    expect(await instance.readDatabaseConfig({ driver })).toEqual({
      policies: { change: ['migrate'] },
    });
  });

  it('verify() requires a valid contract', async () => {
    const instance = createMongoFamilyInstance(createMinimalControlStack());
    const fakeDriver = {} as Parameters<typeof instance.verify>[0]['driver'];
    await expect(
      instance.verify({
        driver: fakeDriver,
        contract: {},
        expectedTargetId: 'mongo',
        contractPath: '/test',
      }),
    ).rejects.toThrow();
  });

  it('verifySchema() requires a valid contract', () => {
    const instance = createMongoFamilyInstance(createMinimalControlStack());
    expect(() =>
      instance.verifySchema({
        contract: {},
        schema: new MongoSchemaIR([], { fromDatabase: false }),
        strict: false,
        frameworkComponents: [],
      }),
    ).toThrow();
  });

  it('introspect() requires an adapter on the control stack', async () => {
    const instance = createMongoFamilyInstance(createMinimalControlStack());
    const fakeDriver = {} as Parameters<typeof instance.introspect>[0]['driver'];
    await expect(instance.introspect({ driver: fakeDriver })).rejects.toThrow(
      'Mongo family requires an adapter',
    );
  });

  it('implements SchemaViewCapable', () => {
    const instance = createMongoFamilyInstance(createMinimalControlStack());
    expect(hasSchemaView(instance)).toBe(true);
  });

  it('readSignature() with a non-mongo driver raises CONTRACT.TARGET_MISMATCH', async () => {
    const stack = createControlStack({
      family: mongoFamilyDescriptor,
      target: stubMongoTargetDescriptor,
      adapter: stubAdapterDescriptor({}),
    });
    const instance = createMongoFamilyInstance(stack);
    const driver = { targetId: 'postgres' } as Parameters<
      typeof instance.readSignature
    >[0]['driver'];
    try {
      await instance.readSignature({ driver, space: 'app' });
      expect.fail('expected throw');
    } catch (e) {
      expect(isStructuredError(e)).toBe(true);
      if (!isStructuredError(e)) return;
      expect(e.code).toBe('CONTRACT.TARGET_MISMATCH');
      expect(e.message).toBe("Expected Mongo control driver with targetId 'mongo', got 'postgres'");
    }
  });

  it('signSpaces() reports a space whose compare-and-swap update fails as a conflict', async () => {
    const reads = [
      { storageHash: 'stale', profileHash: 'stale' },
      { storageHash: 'moved', profileHash: 'moved-profile' },
    ];
    const adapter = {
      missingPrismaCollections: async () => [],
      readUnfinishedMigration: async () => ({ kind: 'none' }),
      readAllSignatures: async () => new Map(),
      readSignature: async () => reads.shift() ?? null,
      updateSignature: async () => false,
    } as unknown as MongoControlAdapter<'mongo'>;
    const stack = createControlStack({
      family: mongoFamilyDescriptor,
      target: stubMongoTargetDescriptor,
      adapter: stubAdapterDescriptor(adapter),
    });
    const instance = createMongoFamilyInstance(stack);
    const driver = { targetId: 'mongo' } as Parameters<typeof instance.signSpaces>[0]['driver'];
    const contract = instance.deserializeContract(mongoContractJson({}));

    const { outcomes: signatures } = await instance.signSpaces({
      driver,
      spaces: [
        {
          space: 'app',
          contract,
          expected: { storageHash: 'stale', profileHash: 'stale' },
        },
      ],
    });

    expect(signatures).toEqual([
      {
        status: 'conflict',
        reason: 'storageHash',
        space: 'app',
        contract: {
          storageHash: contract.storage.storageHash,
          profileHash: contract.profileHash,
        },
        expected: { storageHash: 'stale', profileHash: 'stale' },
        found: { storageHash: 'moved', profileHash: 'moved-profile' },
      },
    ]);
  });

  it('signSpaces() writes the signature of each space it is given', async () => {
    const writes: string[] = [];
    const adapter = {
      missingPrismaCollections: async () => [],
      readUnfinishedMigration: async () => ({ kind: 'none' }),
      readAllSignatures: async () => new Map(),
      readSignature: async (_driver: unknown, space: string) =>
        space === 'app' ? null : { storageHash: 'old', profileHash: 'old' },
      initSignature: async (_driver: unknown, space: string) => {
        writes.push(`init ${space}`);
        return true;
      },
      updateSignature: async (_driver: unknown, space: string) => {
        writes.push(`update ${space}`);
        return true;
      },
    } as unknown as MongoControlAdapter<'mongo'>;
    const instance = createMongoFamilyInstance(
      createControlStack({
        family: mongoFamilyDescriptor,
        target: stubMongoTargetDescriptor,
        adapter: stubAdapterDescriptor(adapter),
      }),
    );
    const contract = instance.deserializeContract(mongoContractJson({}));
    const driver = { targetId: 'mongo' } as Parameters<typeof instance.signSpaces>[0]['driver'];

    const { outcomes: signatures } = await instance.signSpaces({
      driver,
      spaces: [
        { space: 'app', contract, expected: null },
        { space: 'audit', contract, expected: { storageHash: 'old', profileHash: 'old' } },
      ],
    });

    expect(signatures).toEqual([
      {
        status: 'created',
        space: 'app',
        contract: { storageHash: contract.storage.storageHash, profileHash: contract.profileHash },
      },
      {
        status: 'updated',
        space: 'audit',
        contract: { storageHash: contract.storage.storageHash, profileHash: contract.profileHash },
        previous: { storageHash: 'old', profileHash: 'old' },
      },
    ]);
    expect(writes).toEqual(['init app', 'update audit']);
  });

  it('signSpaces() leaves a signature that changed after verification as it was', async () => {
    const writes: string[] = [];
    const adapter = {
      missingPrismaCollections: async () => [],
      readUnfinishedMigration: async () => ({ kind: 'none' }),
      readAllSignatures: async () => new Map(),
      readSignature: async () => ({ storageHash: 'moved', profileHash: 'moved-profile' }),
      initSignature: async (_driver: unknown, space: string) => {
        writes.push(`init ${space}`);
        return true;
      },
      updateSignature: async (_driver: unknown, space: string) => {
        writes.push(`update ${space}`);
        return true;
      },
    } as unknown as MongoControlAdapter<'mongo'>;
    const instance = createMongoFamilyInstance(
      createControlStack({
        family: mongoFamilyDescriptor,
        target: stubMongoTargetDescriptor,
        adapter: stubAdapterDescriptor(adapter),
      }),
    );
    const contract = instance.deserializeContract(mongoContractJson({}));
    const driver = { targetId: 'mongo' } as Parameters<typeof instance.signSpaces>[0]['driver'];

    const { outcomes: signatures } = await instance.signSpaces({
      driver,
      spaces: [{ space: 'app', contract, expected: null }],
    });

    expect(signatures).toEqual([
      {
        status: 'conflict',
        reason: 'storageHash',
        space: 'app',
        contract: {
          storageHash: contract.storage.storageHash,
          profileHash: contract.profileHash,
        },
        expected: null,
        found: { storageHash: 'moved', profileHash: 'moved-profile' },
      },
    ]);
    expect(writes).toEqual([]);
  });

  describe('signSpaces() given the policies the caller checked', () => {
    const recorded = { change: ['migrate'] };
    const migrateOnly = { ...DEFAULT_DATABASE_POLICIES, change: ['migrate'] as const };
    const expected = { storageHash: 'old', profileHash: 'old-profile' };

    function policiesStore(
      options: { readonly policiesAfterCheck?: unknown; readonly keepsNewSignature?: true } = {},
    ) {
      const writes: unknown[][] = [];
      let policies: unknown = recorded;
      const adapter = {
        missingPrismaCollections: async () => [],
        readUnfinishedMigration: async () => ({ kind: 'none' }),
        readAllSignatures: async () => new Map(),
        readSignature: async () =>
          options.keepsNewSignature && writes.length > 0 ? writes[0]?.at(-1) : expected,
        readDatabaseConfig: async () => {
          const read = { policies };
          if (options.policiesAfterCheck !== undefined) policies = options.policiesAfterCheck;
          return read;
        },
        initSignature: async (...args: unknown[]) => {
          writes.push(['init', ...args.slice(1)]);
          return true;
        },
        updateSignature: async (...args: unknown[]) => {
          writes.push(['update', ...args.slice(1)]);
          return !options.keepsNewSignature || writes.length === 1;
        },
        deleteSignature: async (...args: unknown[]) => {
          writes.push(['delete', ...args.slice(1)]);
          if (args[1] === 'broken') throw new Error('connection lost');
          return args[1] !== 'gone';
        },
      } as unknown as MongoControlAdapter<'mongo'>;
      const instance = createMongoFamilyInstance(
        createControlStack({
          family: mongoFamilyDescriptor,
          target: stubMongoTargetDescriptor,
          adapter: stubAdapterDescriptor(adapter),
        }),
      );
      const contract = instance.deserializeContract(mongoContractJson({}));
      const driver = { targetId: 'mongo' } as Parameters<typeof instance.signSpaces>[0]['driver'];
      const contractHashes = {
        storageHash: contract.storage.storageHash,
        profileHash: contract.profileHash,
      };
      return { instance, contract, driver, contractHashes, writes };
    }

    it('signs no space when the policies moved before the first write, and reports them on the application space', async () => {
      const { instance, contract, driver, writes } = policiesStore();

      const { outcomes: signatures } = await instance.signSpaces({
        driver,
        spaces: [
          { space: 'audit', contract, expected: null },
          { space: 'app', contract, expected },
        ],
        expectedDatabasePolicies: DEFAULT_DATABASE_POLICIES,
      });

      expect({ signatures, writes }).toEqual({
        signatures: [
          {
            status: 'conflict',
            reason: 'databasePolicies',
            space: 'app',
            checked: DEFAULT_DATABASE_POLICIES,
            comparison: { kind: 'moved', found: migrateOnly },
          },
        ],
        writes: [],
      });
    });

    it('writes the application signature unguarded by the policies, which it checked before the first write', async () => {
      const { instance, contract, driver, contractHashes, writes } = policiesStore();

      const {
        outcomes: [signature],
      } = await instance.signSpaces({
        driver,
        spaces: [{ space: 'app', contract, expected }],
        expectedDatabasePolicies: migrateOnly,
      });

      expect({ status: signature?.status, writes }).toEqual({
        status: 'updated',
        writes: [['update', 'app', { ...expected, recordOwner: null }, contractHashes]],
      });
    });

    it('puts the application signature back and reports the change when the policies change between its check and its write', async () => {
      const { instance, contract, driver, contractHashes, writes } = policiesStore({
        policiesAfterCheck: { change: ['reconcile'] },
      });

      const { outcomes: signatures } = await instance.signSpaces({
        driver,
        spaces: [{ space: 'app', contract, expected }],
        expectedDatabasePolicies: migrateOnly,
      });

      expect({ signatures, writes }).toEqual({
        signatures: [
          {
            status: 'conflict',
            reason: 'databasePolicies',
            space: 'app',
            checked: migrateOnly,
            comparison: {
              kind: 'moved',
              found: { ...DEFAULT_DATABASE_POLICIES, change: ['reconcile'] },
            },
          },
        ],
        writes: [
          ['update', 'app', { ...expected, recordOwner: null }, contractHashes],
          ['update', 'app', { ...contractHashes, recordOwner: null }, expected],
        ],
      });
    });

    it('reports a signature as updated that it could not put back, because a migration has begun on it', async () => {
      const { instance, contract, driver, contractHashes } = policiesStore({
        policiesAfterCheck: { change: ['reconcile'] },
        keepsNewSignature: true,
      });

      const { outcomes } = await instance.signSpaces({
        driver,
        spaces: [{ space: 'app', contract, expected }],
        expectedDatabasePolicies: migrateOnly,
      });

      expect(outcomes).toMatchObject([
        { status: 'updated', space: 'app', contract: contractHashes },
        { status: 'conflict', reason: 'databasePolicies' },
      ]);
    });

    it('signs an extension space without the application space, checking the policies all the same', async () => {
      const { instance, contract, driver, contractHashes, writes } = policiesStore();

      const { outcomes: signatures } = await instance.signSpaces({
        driver,
        spaces: [{ space: 'audit', contract, expected }],
        expectedDatabasePolicies: migrateOnly,
      });

      expect({ signatures, writes }).toEqual({
        signatures: [
          { status: 'updated', space: 'audit', contract: contractHashes, previous: expected },
        ],
        writes: [['update', 'audit', { ...expected, recordOwner: null }, contractHashes]],
      });
    });

    it('removes the leftover signatures it is given after signing every space, never the Prisma contract space', async () => {
      const { instance, contract, driver, contractHashes, writes } = policiesStore();

      const result = await instance.signSpaces({
        driver,
        spaces: [{ space: 'app', contract, expected }],
        expectedDatabasePolicies: migrateOnly,
        leftoverSignatures: [
          { space: 'pgvector', storageHash: 'h1' },
          { space: 'gone', storageHash: 'h2' },
          { space: '_prisma', storageHash: 'h3' },
        ],
      });

      expect({ removed: result.removedSignatures, writes }).toEqual({
        removed: [{ space: 'pgvector', storageHash: 'h1' }],
        writes: [
          ['update', 'app', { ...expected, recordOwner: null }, contractHashes],
          ['delete', 'pgvector', 'h1'],
          ['delete', 'gone', 'h2'],
        ],
      });
    });

    it('reports, with the cause, the leftover signatures it could not remove after the signatures were written', async () => {
      const { instance, contract, driver } = policiesStore();

      const result = await instance.signSpaces({
        driver,
        spaces: [{ space: 'app', contract, expected }],
        expectedDatabasePolicies: migrateOnly,
        leftoverSignatures: [
          { space: 'pgvector', storageHash: 'h1' },
          { space: 'broken', storageHash: 'h2' },
          { space: 'citext', storageHash: 'h3' },
        ],
      });

      expect({
        removed: result.removedSignatures,
        notRemoved: result.signaturesNotRemoved,
        signed: result.outcomes.map(({ status }) => status),
      }).toEqual({
        removed: [{ space: 'pgvector', storageHash: 'h1' }],
        notRemoved: [
          { space: 'broken', storageHash: 'h2', reason: 'connection lost' },
          {
            space: 'citext',
            storageHash: 'h3',
            reason: 'Not attempted: removing the signature of space "broken" failed first.',
          },
        ],
        signed: ['updated'],
      });
    });

    it('removes no leftover signature when the policies change between its check and its write', async () => {
      const { instance, contract, driver, writes } = policiesStore({
        policiesAfterCheck: { change: ['reconcile'] },
      });

      const result = await instance.signSpaces({
        driver,
        spaces: [{ space: 'app', contract, expected }],
        expectedDatabasePolicies: migrateOnly,
        leftoverSignatures: [{ space: 'pgvector', storageHash: 'h1' }],
      });

      expect({
        removed: result.removedSignatures,
        deletes: writes.filter(([kind]) => kind === 'delete'),
      }).toEqual({ removed: [], deletes: [] });
    });

    it('signs no extension space without the application space when the policies moved', async () => {
      const { instance, contract, driver, writes } = policiesStore();

      const { outcomes: signatures } = await instance.signSpaces({
        driver,
        spaces: [{ space: 'audit', contract, expected }],
        expectedDatabasePolicies: DEFAULT_DATABASE_POLICIES,
      });

      expect({ signatures, writes }).toEqual({
        signatures: [
          {
            status: 'conflict',
            reason: 'databasePolicies',
            space: 'app',
            checked: DEFAULT_DATABASE_POLICIES,
            comparison: { kind: 'moved', found: migrateOnly },
          },
        ],
        writes: [],
      });
    });
  });

  it('createRunnerDependencies() returns the dependencies the adapter builds for the driver', () => {
    const runnerDeps = {} as MongoRunnerDependencies;
    const driversSeen: unknown[] = [];
    const stack = createControlStack({
      family: mongoFamilyDescriptor,
      target: stubMongoTargetDescriptor,
      adapter: stubAdapterDescriptor({
        createRunnerDependencies: (driver) => {
          driversSeen.push(driver);
          return runnerDeps;
        },
      }),
    });
    const instance = createMongoFamilyInstance(stack);
    const driver = { targetId: 'mongo' } as Parameters<
      typeof instance.createRunnerDependencies
    >[0]['driver'];

    expect(instance.createRunnerDependencies({ driver })).toBe(runnerDeps);
    expect(driversSeen).toEqual([driver]);
  });

  it('createRunnerDependencies() with a non-mongo driver raises CONTRACT.TARGET_MISMATCH', () => {
    const stack = createControlStack({
      family: mongoFamilyDescriptor,
      target: stubMongoTargetDescriptor,
      adapter: stubAdapterDescriptor({}),
    });
    const instance = createMongoFamilyInstance(stack);
    const driver = { targetId: 'postgres' } as Parameters<
      typeof instance.createRunnerDependencies
    >[0]['driver'];

    expect(() => instance.createRunnerDependencies({ driver })).toThrow(
      expect.objectContaining({ code: 'CONTRACT.TARGET_MISMATCH' }),
    );
  });
});

describe('toSchemaView', () => {
  function createInstance() {
    return createMongoFamilyInstance(createMinimalControlStack());
  }

  it('returns an empty root for an empty schema', () => {
    const instance = createInstance();
    const ir = new MongoSchemaIR([], { fromDatabase: false });

    const view = instance.toSchemaView(ir);

    expect(view.root.kind).toBe('root');
    expect(view.root.id).toBe('mongo-schema');
    expect(view.root.label).toBe('database');
    expect(view.root.children).toBeUndefined();
  });

  it('maps collections to collection nodes', () => {
    const instance = createInstance();
    const ir = new MongoSchemaIR(
      [new MongoSchemaCollection({ name: 'users' }), new MongoSchemaCollection({ name: 'posts' })],
      { fromDatabase: false },
    );

    const view = instance.toSchemaView(ir);

    expect(view.root.children).toHaveLength(2);
    const userNode = view.root.children!.find((n) => n.id === 'collection-users');
    expect(userNode).toBeDefined();
    expect(userNode!.kind).toBe('collection');
    expect(userNode!.label).toBe('collection users');
  });

  it('maps ascending indexes omitting direction', () => {
    const instance = createInstance();
    const ir = new MongoSchemaIR(
      [
        new MongoSchemaCollection({
          name: 'users',
          indexes: [
            new MongoSchemaIndex({
              name: 'email_1',
              keys: [{ field: 'email', direction: 1 }],
              unique: true,
            }),
            new MongoSchemaIndex({
              name: 'lastName_1_firstName_1',
              keys: [
                { field: 'lastName', direction: 1 },
                { field: 'firstName', direction: 1 },
              ],
            }),
          ],
        }),
      ],
      { fromDatabase: false },
    );

    const view = instance.toSchemaView(ir);

    const usersNode = view.root.children![0]!;
    expect(usersNode.children).toHaveLength(2);

    const emailIdx = usersNode.children![0]!;
    expect(emailIdx.kind).toBe('index');
    expect(emailIdx.label).toBe('unique index (email)');

    const compoundIdx = usersNode.children![1]!;
    expect(compoundIdx.kind).toBe('index');
    expect(compoundIdx.label).toBe('index (lastName, firstName)');
  });

  it('shows descending direction as "desc"', () => {
    const instance = createInstance();
    const ir = new MongoSchemaIR(
      [
        new MongoSchemaCollection({
          name: 'events',
          indexes: [
            new MongoSchemaIndex({
              name: 'userId_1_timestamp_-1',
              keys: [
                { field: 'userId', direction: 1 },
                { field: 'timestamp', direction: -1 },
              ],
            }),
          ],
        }),
      ],
      { fromDatabase: false },
    );

    const view = instance.toSchemaView(ir);

    const eventsNode = view.root.children![0]!;
    expect(eventsNode.children![0]!.label).toBe('index (userId, timestamp desc)');
  });

  it('shows special index types as-is', () => {
    const instance = createInstance();
    const ir = new MongoSchemaIR(
      [
        new MongoSchemaCollection({
          name: 'products',
          indexes: [
            new MongoSchemaIndex({
              name: 'code_hashed',
              keys: [{ field: 'code', direction: 'hashed' }],
            }),
            new MongoSchemaIndex({
              name: 'description_text',
              keys: [
                { field: '_fts', direction: 'text' },
                { field: '_ftsx', direction: 1 },
              ],
            }),
          ],
        }),
      ],
      { fromDatabase: false },
    );

    const view = instance.toSchemaView(ir);

    const productsNode = view.root.children![0]!;
    expect(productsNode.children![0]!.label).toBe('index (code hashed)');
    expect(productsNode.children![1]!.label).toBe('index (_fts text, _ftsx)');
  });

  it('maps validator with labeled level and action', () => {
    const instance = createInstance();
    const ir = new MongoSchemaIR(
      [
        new MongoSchemaCollection({
          name: 'products',
          validator: new MongoSchemaValidator({
            jsonSchema: { bsonType: 'object' },
            validationLevel: 'strict',
            validationAction: 'error',
          }),
        }),
      ],
      { fromDatabase: false },
    );

    const view = instance.toSchemaView(ir);

    const productsNode = view.root.children![0]!;
    const validatorNode = productsNode.children!.find((n) => n.id === 'validator-products');
    expect(validatorNode).toBeDefined();
    expect(validatorNode!.label).toBe('validator (level: strict, action: error)');
  });

  it('expands validator properties as child nodes', () => {
    const instance = createInstance();
    const ir = new MongoSchemaIR(
      [
        new MongoSchemaCollection({
          name: 'users',
          validator: new MongoSchemaValidator({
            jsonSchema: {
              bsonType: 'object',
              required: ['_id', 'email'],
              properties: {
                _id: { bsonType: 'objectId' },
                email: { bsonType: 'string' },
                name: { bsonType: 'string' },
                age: { bsonType: 'int' },
              },
            },
            validationLevel: 'strict',
            validationAction: 'error',
          }),
        }),
      ],
      { fromDatabase: false },
    );

    const view = instance.toSchemaView(ir);

    const usersNode = view.root.children![0]!;
    const validatorNode = usersNode.children!.find((n) => n.id === 'validator-users')!;
    expect(validatorNode.children).toHaveLength(4);

    expect(validatorNode.children![0]!.label).toBe('_id: objectId (required)');
    expect(validatorNode.children![1]!.label).toBe('email: string (required)');
    expect(validatorNode.children![2]!.label).toBe('name: string');
    expect(validatorNode.children![3]!.label).toBe('age: int');
  });

  it('labels a property the validator does not constrain as any', () => {
    const instance = createInstance();
    const ir = new MongoSchemaIR(
      [
        new MongoSchemaCollection({
          name: 'posts',
          validator: new MongoSchemaValidator({
            jsonSchema: {
              bsonType: 'object',
              required: ['meta'],
              properties: { meta: {}, notes: {} },
            },
            validationLevel: 'strict',
            validationAction: 'error',
          }),
        }),
      ],
      { fromDatabase: false },
    );

    const view = instance.toSchemaView(ir);

    const validatorNode = view.root.children![0]!.children!.find(
      (n) => n.id === 'validator-posts',
    )!;
    expect(validatorNode.children!.map((n) => n.label)).toEqual([
      'meta: any (required)',
      'notes: any',
    ]);
  });

  it('joins the types of a property that admits several BSON types with |', () => {
    const instance = createInstance();
    const ir = new MongoSchemaIR(
      [
        new MongoSchemaCollection({
          name: 'posts',
          validator: new MongoSchemaValidator({
            jsonSchema: {
              bsonType: 'object',
              required: ['meta'],
              properties: {
                meta: {
                  bsonType: ['object', 'array', 'string', 'double', 'int', 'long', 'bool', 'null'],
                },
                subtitle: { bsonType: ['null', 'string'] },
              },
            },
            validationLevel: 'strict',
            validationAction: 'error',
          }),
        }),
      ],
      { fromDatabase: false },
    );

    const view = instance.toSchemaView(ir);

    const validatorNode = view.root.children![0]!.children!.find(
      (n) => n.id === 'validator-posts',
    )!;
    expect(validatorNode.children!.map((n) => n.label)).toEqual([
      'meta: object | array | string | double | int | long | bool | null (required)',
      'subtitle: null | string',
    ]);
  });

  it('maps collection options to a child node', () => {
    const instance = createInstance();
    const ir = new MongoSchemaIR(
      [
        new MongoSchemaCollection({
          name: 'logs',
          options: new MongoSchemaCollectionOptions({
            capped: { size: 1048576, max: 1000 },
          }),
        }),
      ],
      { fromDatabase: false },
    );

    const view = instance.toSchemaView(ir);

    const logsNode = view.root.children![0]!;
    const optionsNode = logsNode.children!.find((n) => n.id === 'options-logs');
    expect(optionsNode).toBeDefined();
    expect(optionsNode!.label).toContain('capped');
    expect(optionsNode!.meta!['capped']).toEqual({ size: 1048576, max: 1000 });
  });
});
