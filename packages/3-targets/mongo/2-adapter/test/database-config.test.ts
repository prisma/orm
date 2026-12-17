import { MongoControlDriver } from '@internal/driver-mongo/control';
import {
  type DatabasePolicies,
  DEFAULT_DATABASE_POLICIES,
  PRISMA_CONTRACT_SPACE_ID,
} from '@internal/framework-components/control';
import { timeouts } from '@repo/test-utils';
import { type Db, type Document, MongoClient } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MongoControlAdapterImpl } from '../src/exports/control';
import { createPrismaCollections } from './prisma-collections-fixture';

const controlAdapter = new MongoControlAdapterImpl();

const MIGRATE_ONLY: DatabasePolicies = {
  change: ['migrate'],
  dataProtection: {
    dataLoss: 'data-loss-forbidden',
    accessWidening: 'access-widening-forbidden',
  },
};

let replSet: MongoMemoryReplSet;
let client: MongoClient;
let db: Db;
let driver: MongoControlDriver;

beforeAll(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
  });
  client = new MongoClient(replSet.getUri());
  await client.connect();
  db = client.db('database_config_test');
  driver = new MongoControlDriver(db, client);
}, timeouts.spinUpMongoMemoryServer);

afterAll(async () => {
  await client?.close();
  await replSet?.stop();
}, timeouts.spinUpMongoMemoryServer);

beforeEach(async () => {
  await db.dropDatabase();
  await createPrismaCollections(db);
});

async function storePolicies(policies: unknown): Promise<void> {
  await db.collection('prisma_config').insertOne({ _id: 1, policies } as Document);
}

describe("the database's config", { timeout: timeouts.databaseOperation }, () => {
  it('names prisma_config as where the policies are recorded', () => {
    expect(controlAdapter.databaseConfigLocation).toBe('the collection prisma_config');
  });

  it('is read from the one document of prisma_config', async () => {
    await storePolicies({ change: ['migrate'] });

    expect(await controlAdapter.readDatabaseConfig(driver)).toEqual({
      policies: { change: ['migrate'] },
    });
  });

  it('records no policies when prisma_config has no document', async () => {
    expect(await controlAdapter.readDatabaseConfig(driver)).toEqual({ policies: undefined });
  });

  it("is not reset by deleting the application space's signature", async () => {
    await controlAdapter.initSignature(driver, 'app', { storageHash: 'a1', profileHash: 'p' });
    await storePolicies({ change: ['migrate'] });
    await db.collection('prisma_signatures').deleteOne({ _id: 'app' } as Document);

    expect(await controlAdapter.readDatabaseConfig(driver)).toEqual({
      policies: { change: ['migrate'] },
    });
  });

  it("is not blocked by a corrupt application space's signature", async () => {
    await db
      .collection('prisma_signatures')
      .insertOne({ _id: 'app', storageHash: 1 } as Document, { bypassDocumentValidation: true });
    await storePolicies({ change: ['migrate'] });

    expect(await controlAdapter.readDatabaseConfig(driver)).toEqual({
      policies: { change: ['migrate'] },
    });
  });
});

describe('recordDatabasePolicies', { timeout: timeouts.databaseOperation }, () => {
  it('records the policies in their stored form, given none to check', async () => {
    expect(await controlAdapter.recordDatabasePolicies(driver, MIGRATE_ONLY, undefined)).toBe(true);
    await controlAdapter.recordDatabasePolicies(driver, DEFAULT_DATABASE_POLICIES, undefined);

    expect(await db.collection('prisma_config').find({}).toArray()).toEqual([
      {
        _id: 1,
        policies: {
          change: ['migrate', 'reconcile'],
          dataProtection: {
            dataLoss: 'data-loss-with-consent',
            accessWidening: 'access-widening-with-consent',
          },
        },
      },
    ]);
  });

  describe('given the policies the caller checked', () => {
    const RECONCILE_FIRST = {
      change: ['reconcile', 'migrate'],
      dataProtection: {
        accessWidening: 'access-widening-with-consent',
        dataLoss: 'data-loss-with-consent',
      },
    };

    async function recordWithStored(
      stored: { readonly policies: unknown } | undefined,
      held: DatabasePolicies,
    ): Promise<boolean> {
      if (stored !== undefined) await storePolicies(stored.policies);
      return controlAdapter.recordDatabasePolicies(driver, MIGRATE_ONLY, held);
    }

    it.each([
      ['the same settings', { policies: MIGRATE_ONLY }, MIGRATE_ONLY],
      [
        'the same settings in another field order',
        {
          policies: {
            dataProtection: {
              accessWidening: 'access-widening-forbidden',
              dataLoss: 'data-loss-forbidden',
            },
            change: ['migrate'],
          },
        },
        MIGRATE_ONLY,
      ],
      [
        'the same strategies in another array order',
        { policies: RECONCILE_FIRST },
        DEFAULT_DATABASE_POLICIES,
      ],
      ['no document, when the defaults were checked', undefined, DEFAULT_DATABASE_POLICIES],
      ['no settings, when the defaults were checked', { policies: {} }, DEFAULT_DATABASE_POLICIES],
      [
        'only the settings that differ from the defaults',
        { policies: { change: ['migrate'] } },
        { ...DEFAULT_DATABASE_POLICIES, change: ['migrate'] },
      ],
    ] as const)('records them when prisma_config stores %s', async (_name, stored, held) => {
      expect(await recordWithStored(stored, held)).toBe(true);
      expect(await controlAdapter.readDatabaseConfig(driver)).toEqual({
        policies: {
          change: ['migrate'],
          dataProtection: {
            dataLoss: 'data-loss-forbidden',
            accessWidening: 'access-widening-forbidden',
          },
        },
      });
    });

    it.each([
      ['other settings', { policies: MIGRATE_ONLY }, DEFAULT_DATABASE_POLICIES],
      ['no document, when others were checked', undefined, MIGRATE_ONLY],
      ['policies that are not an object', { policies: 'strict' }, DEFAULT_DATABASE_POLICIES],
      ['policies stored as null', { policies: null }, DEFAULT_DATABASE_POLICIES],
      [
        'data protection that is not an object',
        { policies: { dataProtection: 'x' } },
        DEFAULT_DATABASE_POLICIES,
      ],
      [
        'a change that is not a list',
        { policies: { change: 'migrate' } },
        DEFAULT_DATABASE_POLICIES,
      ],
      [
        'a key the policies may not carry',
        { policies: { change: ['migrate', 'reconcile'], extra: 1 } },
        DEFAULT_DATABASE_POLICIES,
      ],
      [
        'a key data protection may not carry',
        { policies: { dataProtection: { extra: 1 } } },
        DEFAULT_DATABASE_POLICIES,
      ],
    ] as const)('changes nothing when prisma_config stores %s', async (_name, stored, held) => {
      const before = await db.collection('prisma_config').find({}).toArray();

      expect(await recordWithStored(stored, held)).toBe(false);
      expect(await db.collection('prisma_config').find({}).toArray()).toEqual(
        stored === undefined ? before : [{ _id: 1, policies: stored.policies }],
      );
    });

    it('records the policies of only one of two processes that both found no document', async () => {
      const results = await Promise.all([
        controlAdapter.recordDatabasePolicies(driver, MIGRATE_ONLY, DEFAULT_DATABASE_POLICIES),
        controlAdapter.recordDatabasePolicies(
          driver,
          { ...DEFAULT_DATABASE_POLICIES, change: ['reconcile'] },
          DEFAULT_DATABASE_POLICIES,
        ),
      ]);

      expect(results.filter(Boolean)).toHaveLength(1);
    });
  });
});

describe("Prisma's own collections", { timeout: timeouts.databaseOperation }, () => {
  it('reports none missing once the first migration created them', async () => {
    expect(await controlAdapter.missingPrismaCollections(driver)).toEqual([]);
  });

  it('refuses to write a first signature while they are missing, so that it creates none of them', async () => {
    await db.dropCollection('prisma_signatures');
    await db.dropCollection('prisma_ledger');

    await expect(
      controlAdapter.initSignature(driver, 'app', { storageHash: 'a', profileHash: 'p' }),
    ).rejects.toMatchObject({
      code: 'MIGRATION.PRISMA_TABLES_MISSING',
      message:
        "Prisma's own collections are missing from this database: prisma_signatures and prisma_ledger do not exist.",
      why: expect.stringContaining('the collection `_prisma_migrations`'),
    });
    expect(
      (await db.listCollections({}, { nameOnly: true }).toArray()).map(({ name }) => name),
    ).toEqual(['prisma_config']);
  });

  it('names each one missing', async () => {
    await db.dropCollection('prisma_signatures');
    await db.dropCollection('prisma_ledger');

    expect(await controlAdapter.missingPrismaCollections(driver)).toEqual([
      'prisma_signatures',
      'prisma_ledger',
    ]);
  });
});

describe("a release candidate's _prisma_migrations", {
  timeout: timeouts.databaseOperation,
}, () => {
  async function releaseCandidateOnly(): Promise<void> {
    await db.dropDatabase();
    await db.collection('_prisma_migrations').insertOne({
      _id: 'app',
      space: 'app',
      storageHash: 'a',
      profileHash: 'p',
      meta: { policies: MIGRATE_ONLY },
    } as Document);
  }

  const behind = (why: string) => ({
    code: 'CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND',
    why: expect.stringContaining(why),
    meta: { spaceId: PRISMA_CONTRACT_SPACE_ID },
  });

  it('makes every read outside the Prisma contract space report the space as behind', async () => {
    await releaseCandidateOnly();

    await expect(controlAdapter.readDatabaseConfig(driver)).rejects.toMatchObject(
      behind('the collection `_prisma_migrations`'),
    );
    await expect(controlAdapter.readSignature(driver, 'app')).rejects.toMatchObject(
      behind('the collection `_prisma_migrations`'),
    );
    await expect(controlAdapter.readAllSignatures(driver)).rejects.toMatchObject(
      behind('the collection `_prisma_migrations`'),
    );
    await expect(controlAdapter.readLedger(driver, 'app')).rejects.toMatchObject(
      behind('the collection `_prisma_migrations`'),
    );
  });

  it('leaves the reads of the Prisma contract space itself alone', async () => {
    await releaseCandidateOnly();

    expect(await controlAdapter.readSignature(driver, PRISMA_CONTRACT_SPACE_ID)).toBeNull();
    expect(await controlAdapter.readLedger(driver, PRISMA_CONTRACT_SPACE_ID)).toEqual([]);
  });

  it('says the space is behind, with only its id, once its migration created prisma_signatures without writing the space its document, as a run that stopped part way leaves it', async () => {
    await db.collection('_prisma_migrations').insertOne({
      _id: 'app',
      space: 'app',
      storageHash: 'a',
      profileHash: 'p',
    } as Document);

    const error = await controlAdapter.readAllSignatures(driver).catch((thrown: unknown) => thrown);
    expect({ code: Object(error).code, meta: Object(error).meta }).toEqual({
      code: 'CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND',
      meta: { spaceId: PRISMA_CONTRACT_SPACE_ID },
    });
  });

  it('is ignored once the Prisma contract space has its signature', async () => {
    await controlAdapter.initSignature(driver, PRISMA_CONTRACT_SPACE_ID, {
      storageHash: 'prisma',
      profileHash: 'p',
    });
    await db.collection('_prisma_migrations').insertOne({
      _id: 'app',
      space: 'app',
      storageHash: 'older',
      profileHash: 'p',
    } as Document);

    expect(await controlAdapter.readSignature(driver, 'app')).toBeNull();
    expect(await controlAdapter.readDatabaseConfig(driver)).toEqual({ policies: undefined });
  });
});

describe('a read that the server refuses', () => {
  const refused = new Error('not authorized on database_config_test to execute command');
  function failingDriver(options: { readonly listing: boolean }): MongoControlDriver {
    return {
      familyId: 'mongo',
      targetId: 'mongo',
      execute: async function* () {
        yield* [];
        throw refused;
      },
      db: {
        listCollections: () => ({
          toArray: async () => {
            if (!options.listing) throw refused;
            return [];
          },
        }),
      },
    } as unknown as MongoControlDriver;
  }

  it.each([
    ['listing the collections', false],
    ['reading the documents', true],
  ])('fails closed when %s is refused', async (_name, listing) => {
    const driver = failingDriver({ listing });

    await expect(controlAdapter.readDatabaseConfig(driver)).rejects.toMatchObject({
      code: 'CONTRACT.DATABASE_POLICIES_READ_FAILED',
    });
    await expect(controlAdapter.readSignature(driver, 'app')).rejects.toMatchObject({
      code: 'CONTRACT.SIGNATURE_READ_FAILED',
    });
    await expect(controlAdapter.readAllSignatures(driver)).rejects.toMatchObject({
      code: 'CONTRACT.SIGNATURE_READ_FAILED',
    });
    await expect(controlAdapter.readLedger(driver, 'app')).rejects.toMatchObject({
      code: 'CONTRACT.SIGNATURE_READ_FAILED',
      message: 'Could not read the ledger of applied migrations',
    });
  });
});
