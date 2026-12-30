import mongoAdapterDescriptor, { MongoControlAdapterImpl } from '@internal/adapter-mongo/control';
import { coreHash, crossRef, profileHash } from '@internal/contract/types';
import { MongoControlDriver } from '@internal/driver-mongo/control';

import { createMongoFamilyInstance, mongoFamilyDescriptor } from '@internal/family-mongo/control';
import { createControlStack, issueOutcome } from '@internal/framework-components/control';
import { MongoCollection, type MongoContract, MongoIndex } from '@internal/mongo-contract';
import { mongoTargetDescriptor } from '@internal/target-mongo/control';
import { applicationDomainOf, timeouts } from '@repo/test-utils';
import { type Db, MongoClient } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPrismaCollections } from './prisma-collections';

const controlAdapter = new MongoControlAdapterImpl();

const baseContract: MongoContract = {
  target: 'mongo',
  targetFamily: 'mongo',
  roots: { users: crossRef('User') },
  domain: applicationDomainOf({
    models: {
      User: {
        fields: {
          _id: {
            nullable: false,
            many: false,
            type: { kind: 'scalar', codecId: 'mongo/objectId@1' },
          },
          email: {
            nullable: false,
            many: false,
            type: { kind: 'scalar', codecId: 'mongo/string@1' },
          },
        },
        relations: {},
        storage: {
          collection: 'users',
          fields: { _id: { field: '_id' }, email: { field: 'email' } },
        },
      },
    },
  }),
  storage: {
    namespaces: {
      unbound: {
        id: 'unbound' as const,
        kind: 'mongo-namespace' as const,
        entries: {
          collection: {
            users: new MongoCollection({
              indexes: [
                new MongoIndex({
                  name: 'email_1',
                  keys: [{ field: 'email', direction: 1 as const }],
                  unique: true,
                }),
              ],
            }),
          },
        },
      },
    },
    storageHash: coreHash('verify-test'),
  },
  requiredCapabilities: [],
  extensions: {},
  profileHash: profileHash('verify-test'),
  meta: {},
};

function createInstance() {
  const stack = createControlStack({
    family: mongoFamilyDescriptor,
    target: mongoTargetDescriptor,
    adapter: mongoAdapterDescriptor,
  });
  return createMongoFamilyInstance(stack);
}

describe('db verify + db sign for Mongo (end-to-end)', {
  timeout: timeouts.spinUpMongoMemoryServer,
}, () => {
  let replSet: MongoMemoryReplSet;
  let client: MongoClient;
  let db: Db;
  const dbName = 'verify_sign_e2e_test';

  beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({
      instanceOpts: [
        { launchTimeout: timeouts.spinUpMongoMemoryServer, storageEngine: 'wiredTiger' },
      ],
      replSet: { count: 1 },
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
    await createPrismaCollections(db);
  }, timeouts.databaseOperation);

  function makeDriver() {
    return new MongoControlDriver(db, client);
  }

  describe('verify (signature-only)', () => {
    it('returns CONTRACT.SIGNATURE_MISSING when no signature exists', async () => {
      const instance = createInstance();
      const result = await instance.verify({
        driver: makeDriver(),
        contract: baseContract,
        expectedTargetId: 'mongo',
        contractPath: '/test/contract.json',
      });

      expect(result.ok).toBe(false);
      expect(result.code).toBe('CONTRACT.SIGNATURE_MISSING');
      expect(result.summary).toContain('missing');
    });

    it('returns ok when signature matches', async () => {
      await controlAdapter.initSignature(new MongoControlDriver(db, client), 'app', {
        storageHash: baseContract.storage.storageHash,
        profileHash: baseContract.profileHash,
      });

      const instance = createInstance();
      const result = await instance.verify({
        driver: makeDriver(),
        contract: baseContract,
        expectedTargetId: 'mongo',
        contractPath: '/test/contract.json',
      });

      expect(result.ok).toBe(true);
      expect(result.summary).toContain('matches');
    });

    it('returns CONTRACT.SIGNATURE_MISMATCH when storage hash differs', async () => {
      await controlAdapter.initSignature(new MongoControlDriver(db, client), 'app', {
        storageHash: coreHash('old-hash'),
        profileHash: baseContract.profileHash,
      });

      const instance = createInstance();
      const result = await instance.verify({
        driver: makeDriver(),
        contract: baseContract,
        expectedTargetId: 'mongo',
        contractPath: '/test/contract.json',
      });

      expect(result.ok).toBe(false);
      expect(result.code).toBe('CONTRACT.SIGNATURE_MISMATCH');
    });

    it('returns CONTRACT.SIGNATURE_MISMATCH when profile hash differs', async () => {
      await controlAdapter.initSignature(new MongoControlDriver(db, client), 'app', {
        storageHash: baseContract.storage.storageHash,
        profileHash: profileHash('old-profile'),
      });

      const instance = createInstance();
      const result = await instance.verify({
        driver: makeDriver(),
        contract: baseContract,
        expectedTargetId: 'mongo',
        contractPath: '/test/contract.json',
      });

      expect(result.ok).toBe(false);
      expect(result.code).toBe('CONTRACT.SIGNATURE_MISMATCH');
    });
  });

  describe('schemaVerify', () => {
    it('returns ok when schema matches contract', async () => {
      await db.createCollection('users');
      await db.collection('users').createIndex({ email: 1 }, { unique: true });

      const instance = createInstance();
      const driver = makeDriver();
      const schema = await instance.introspect({
        driver,
        contract: baseContract,
      });
      const result = instance.verifySchema({
        contract: baseContract,
        schema,
        strict: false,
        frameworkComponents: [],
      });

      expect(result).toMatchObject({
        ok: true,
        schema: { issues: [] },
      });
    });

    it('fails when expected index is missing', async () => {
      await db.createCollection('users');

      const instance = createInstance();
      const driver = makeDriver();
      const schema = await instance.introspect({
        driver,
        contract: baseContract,
      });
      const result = instance.verifySchema({
        contract: baseContract,
        schema,
        strict: false,
        frameworkComponents: [],
      });

      expect(result.ok).toBe(false);
      expect(
        result.schema.issues.some(
          (i) => issueOutcome(i) === 'not-found' && i.path[1]?.startsWith('index:'),
        ),
      ).toBe(true);
    });

    it('passes on extra index in non-strict mode, with no extra-index finding in the result', async () => {
      await db.createCollection('users');
      await db.collection('users').createIndex({ email: 1 }, { unique: true });
      await db.collection('users').createIndex({ createdAt: -1 });

      const instance = createInstance();
      const driver = makeDriver();
      const schema = await instance.introspect({
        driver,
        contract: baseContract,
      });
      const result = instance.verifySchema({
        contract: baseContract,
        schema,
        strict: false,
        frameworkComponents: [],
      });

      expect(result.ok).toBe(true);
      expect(
        result.schema.issues.some(
          (i) => issueOutcome(i) === 'not-expected' && i.path[1]?.startsWith('index:'),
        ),
      ).toBe(false);
    });

    it('fails on extra index in strict mode', async () => {
      await db.createCollection('users');
      await db.collection('users').createIndex({ email: 1 }, { unique: true });
      await db.collection('users').createIndex({ createdAt: -1 });

      const instance = createInstance();
      const driver = makeDriver();
      const schema = await instance.introspect({
        driver,
        contract: baseContract,
      });
      const result = instance.verifySchema({
        contract: baseContract,
        schema,
        strict: true,
        frameworkComponents: [],
      });

      expect(result.ok).toBe(false);
      expect(
        result.schema.issues.some(
          (i) => issueOutcome(i) === 'not-expected' && i.path[1]?.startsWith('index:'),
        ),
      ).toBe(true);
    });

    it('fails when expected collection is missing', async () => {
      const instance = createInstance();
      const driver = makeDriver();
      const schema = await instance.introspect({
        driver,
        contract: baseContract,
      });
      const result = instance.verifySchema({
        contract: baseContract,
        schema,
        strict: false,
        frameworkComponents: [],
      });

      expect(result.ok).toBe(false);
      expect(
        result.schema.issues.some((i) => issueOutcome(i) === 'not-found' && i.path.length === 1),
      ).toBe(true);
    });
  });

  describe('signSpaces', () => {
    const baseSignature = {
      storageHash: baseContract.storage.storageHash,
      profileHash: baseContract.profileHash,
    };
    const signApp = (contract: MongoContract, expected: typeof baseSignature | null) =>
      createInstance()
        .signSpaces({
          driver: makeDriver(),
          spaces: [{ space: 'app', contract, expected }],
        })
        .then(({ outcomes }) => outcomes);
    const updatedContract: MongoContract = {
      ...baseContract,
      storage: {
        ...baseContract.storage,
        storageHash: coreHash('updated-contract'),
      },
    };

    it('creates signature on fresh database', async () => {
      expect(await signApp(baseContract, null)).toEqual([
        {
          space: 'app',
          contract: {
            storageHash: baseContract.storage.storageHash,
            profileHash: baseContract.profileHash,
          },
          status: 'created',
        },
      ]);
    });

    it('signs a database whose validator has its branches in another order', async () => {
      const root = (field: string) => ({
        bsonType: 'object',
        required: ['_id', field],
        properties: { _id: { bsonType: 'objectId' }, [field]: { bsonType: 'string' } },
        additionalProperties: false,
      });
      const validator = (...fields: readonly string[]) => ({
        jsonSchema: { bsonType: 'object', anyOf: fields.map(root) },
        validationLevel: 'strict' as const,
        validationAction: 'error' as const,
      });
      const contract: MongoContract = {
        ...baseContract,
        storage: {
          ...baseContract.storage,
          namespaces: {
            unbound: {
              id: 'unbound' as const,
              kind: 'mongo-namespace' as const,
              entries: {
                collection: {
                  users: new MongoCollection({ validator: validator('email', 'title') }),
                },
              },
            },
          },
        },
      };
      await db.createCollection('users', {
        validator: { $jsonSchema: validator('title', 'email').jsonSchema },
      });
      const instance = createInstance();

      const checked = instance.verifySchema({
        contract,
        schema: await instance.introspect({ driver: makeDriver(), contract }),
        strict: false,
        frameworkComponents: [],
      });

      expect([checked.ok, (await signApp(contract, null))[0]?.status]).toEqual([true, 'created']);
    });

    it('re-signing with same contract is idempotent', async () => {
      await signApp(baseContract, null);

      const [signature] = await signApp(baseContract, baseSignature);

      expect(signature).toMatchObject({ status: 'unchanged' });
    });

    it('updates signature when contract changes', async () => {
      await signApp(baseContract, null);

      const [signature] = await signApp(updatedContract, baseSignature);

      expect(signature).toMatchObject({ status: 'updated', previous: baseSignature });
    });

    it('preserves existing invariants when re-signing with a new contract', async () => {
      // Sign re-anchors the signature hashes; it must not clobber the
      // applied-invariants set. `updateSignature` called without
      // `invariants` leaves the field untouched.
      await controlAdapter.initSignature(new MongoControlDriver(db, client), 'app', {
        storageHash: baseContract.storage.storageHash,
        profileHash: baseContract.profileHash,
        invariants: ['email-verified', 'phone-backfill'],
      });

      const [signature] = await signApp(updatedContract, baseSignature);
      expect(signature).toMatchObject({ status: 'updated' });

      const signatureDoc = await db
        .collection<{ _id: string; invariants?: readonly string[] }>('prisma_signatures')
        .findOne({ _id: 'app' });
      expect(signatureDoc?.invariants).toEqual(['email-verified', 'phone-backfill']);
    });
  });
});
